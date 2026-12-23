"""The music folder of a Sunnify server, for the MY SERVER page of RiddimX's library.

Adds to the Sunnify web app (Flask):
  GET /api/riddimx/library     every track (tags, length, size, date), the playlists and the downloads
  GET /api/riddimx/tasks       the downloads alone: what is under way, what each one brought
  GET /api/riddimx/file/<id>   one track (id: the SHA-1 of its content, the same on every computer)
  GET /api/riddimx/ready/<id>  what prep.ts made of it: the models its stems come from
  GET /api/riddimx/ready/<id>/<name>  one of its stems (.m4a)

It only reads the music folder. The downloads list is also kept in a file, so it outlives a restart.
"""
import hashlib
import json
import os
import threading
import time
from datetime import datetime

from flask import abort, jsonify, send_file

AUDIO_EXT = (".mp3", ".m4a", ".flac", ".wav", ".opus", ".ogg", ".aac", ".aiff", ".aif")
MANIFEST = ".sunnify-manifest.jsonl"
STATUS = {"Concluído": "done", "Erro": "error"}


class MusicLibrary:
    def __init__(self, library_dir, download_dir, index_file=None, read_file=None):
        self.root = os.path.realpath(library_dir)
        self.downloads = os.path.realpath(download_dir)
        self.index_file = index_file  # tags already read by the duplicate check (never written here)
        self.read_file = read_file or self._read_plain
        self.known = {}  # path → info
        self.index_seen = None
        self.paths = {}  # id → path
        self.lock = threading.Lock()

    @staticmethod
    def _read_plain(path):
        st = os.stat(path)
        h = hashlib.sha1()
        with open(path, "rb") as f:
            for b in iter(lambda: f.read(1 << 20), b""):
                h.update(b)
        title = os.path.splitext(os.path.basename(path))[0]
        return {"size": st.st_size, "mtime": st.st_mtime, "artist": "", "title": title, "dur": 0, "sha1": h.hexdigest()}

    def _walk(self):
        for d, dirs, files in os.walk(self.root):
            dirs[:] = [x for x in dirs if not x.startswith(".")]
            for f in files:
                if f.lower().endswith(AUDIO_EXT) and not f.startswith("."):
                    yield os.path.join(d, f)

    def _load_index(self):
        """Takes in the duplicate check's index when it changed."""
        try:
            seen = os.stat(self.index_file).st_mtime_ns
            if seen == self.index_seen:
                return
            with open(self.index_file) as f:
                rows = json.load(f)
            self.index_seen = seen
        except (OSError, TypeError, ValueError):
            return
        for p, r in rows.items():
            if r.get("sha1"):
                self.known[os.path.realpath(p)] = r

    def scan(self):
        with self.lock:
            self._load_index()
            tracks, by_path, known = {}, {}, {}
            for p in self._walk():
                try:
                    st = os.stat(p)
                    r = self.known.get(p)
                    if not r or r.get("size") != st.st_size or r.get("mtime") != st.st_mtime:
                        if time.time() - st.st_mtime < 5:
                            continue  # still being written: next time
                        r = self.read_file(p)
                except OSError:
                    continue
                known[p] = r
                i = by_path[p] = r["sha1"]
                if i in tracks:
                    continue  # the same file twice: listed once
                tracks[i] = {
                    "id": i,
                    "title": r.get("title") or os.path.splitext(os.path.basename(p))[0],
                    "artist": r.get("artist") or "",
                    "dur": r.get("dur") or 0,
                    "size": st.st_size,
                    "added": int(max(st.st_ctime, st.st_mtime) if p.startswith(self.downloads + os.sep) else st.st_mtime),
                    "name": os.path.basename(p),
                }
            self.known = known
            self.paths = {i: p for p, i in reversed(list(by_path.items()))}
            return {"tracks": list(tracks.values()), "lists": self._lists(by_path)}

    def _lists(self, by_path):
        """Playlists: a folder of the downloads with Sunnify's manifest, which also names tracks kept elsewhere."""
        out = []
        try:
            folders = sorted(os.scandir(self.downloads), key=lambda d: d.name.lower())
        except OSError:
            return out
        for d in folders:
            if not d.is_dir() or d.name.startswith("."):
                continue
            paths = []
            try:
                with open(os.path.join(d.path, MANIFEST)) as f:
                    for line in f:
                        try:
                            paths.append(os.path.realpath(os.path.join(d.path, json.loads(line)["file"])))
                        except (ValueError, KeyError, TypeError):
                            pass
            except OSError:
                pass
            inside = os.path.realpath(d.path) + os.sep
            paths += sorted(p for p in by_path if p.startswith(inside))
            ids = list(dict.fromkeys(by_path[p] for p in paths if p in by_path))
            if ids:
                out.append({"name": d.name, "ids": ids})
        return out

    def path(self, track_id):
        p = self.paths.get(track_id)
        if p is None or not os.path.isfile(p):
            self.scan()
            p = self.paths.get(track_id)
        full = os.path.realpath(p) if p else ""
        return full if full.startswith(self.root + os.sep) and os.path.isfile(full) else None

    def arrived(self, since):
        """Audio files written to the downloads folder since then, and the playlist folder they went to."""
        n, where = 0, None
        for d, _dirs, files in os.walk(self.downloads):
            for f in files:
                if not f.lower().endswith(AUDIO_EXT):
                    continue
                try:
                    if os.stat(os.path.join(d, f)).st_ctime >= since:
                        n += 1
                        if d != self.downloads:
                            where = os.path.relpath(d, self.downloads).split(os.sep)[0]
                except OSError:
                    pass
        return n, where


STEMS = ("drums", "bass", "other", "vocals", "lead", "backing")


class Ready:
    """What prep.ts has made of each track: <folder>/<id>/meta.json, model.txt, vox.txt and the stems."""

    def __init__(self, folder):
        self.root = folder and os.path.realpath(folder)
        self.metas = {}

    def _text(self, track_id, name):
        try:
            with open(os.path.join(self.root, track_id, name)) as f:
                return f.read().strip()
        except (OSError, TypeError):
            return ""

    def models(self, track_id):
        return self._text(track_id, "model.txt"), self._text(track_id, "vox.txt")

    def add_to(self, tracks):
        try:
            there = set(os.listdir(self.root)) if self.root else set()
        except OSError:
            there = set()
        for t in tracks:
            if t["id"] not in there:
                continue
            m = self.metas.get(t["id"])
            if m is None:
                try:
                    m = json.loads(self._text(t["id"], "meta.json"))
                except ValueError:
                    m = None
                if m:
                    self.metas[t["id"]] = m
            if m:
                t.update(bpm=m.get("bpm"), key=m.get("key"))
            t["ready"] = os.path.exists(os.path.join(self.root, t["id"], "model.txt"))
        return tracks


def register(app, tasks, lock, library_dir, download_dir, tasks_file, index_file=None, read_file=None, ready_dir=None):
    prepared = Ready(ready_dir)
    music = MusicLibrary(library_dir, download_dir, index_file, read_file)

    # The downloads list, from before a restart. One that was under way then did not finish.
    try:
        with open(tasks_file) as f:
            old = json.load(f)
    except (OSError, ValueError):
        old = []
    with lock:
        for t in old:
            if t.get("status") not in STATUS:
                t["status"] = "Erro"
                t["output"] = "O servidor reiniciou no meio do download. Envie o link de novo: ele continua de onde parou."
            tasks.setdefault(t["id"], t)

    def keep():
        saved = None
        while True:
            with lock:
                now = json.dumps(list(tasks.values())[-100:], ensure_ascii=False)
            if now != saved:
                try:
                    with open(tasks_file + ".tmp", "w") as f:
                        f.write(now)
                    os.replace(tasks_file + ".tmp", tasks_file)
                    saved = now
                except OSError:
                    pass
            time.sleep(3)

    threading.Thread(target=keep, daemon=True).start()

    def jobs():
        with lock:
            rows = [dict(t) for t in list(tasks.values())[-20:]]
        out = []
        for t in reversed(rows):
            state = STATUS.get(t.get("status"), "running")
            files = t.get("files") or []
            here = next((f.split("/")[0] for f in files if "/" in f), None)
            count = len(files)
            if state == "running" and t.get("status") == "Baixando":
                count, here = music.arrived(datetime.fromisoformat(t["created"]).timestamp())
            out.append({
                "id": t["id"],
                "url": t.get("url", ""),
                "state": state,
                "list": here,
                "new": count,
                "had": len(t.get("ja_tinha") or []) + len(t.get("repetidas") or []),
                "note": (t.get("output") or "").strip().split("\n")[-1][:300] if state == "error" else "",
                "at": t.get("created", ""),
            })
        return out

    @app.route("/api/riddimx/library")
    def riddimx_library():
        found = music.scan()
        prepared.add_to(found["tracks"])
        return jsonify(version=2, prepares=bool(prepared.root), jobs=jobs(), **found)

    @app.route("/api/riddimx/tasks")
    def riddimx_tasks():
        return jsonify(jobs())

    @app.route("/api/riddimx/file/<track_id>")
    def riddimx_file(track_id):
        p = music.path(track_id)
        if not p:
            abort(404)
        return send_file(p, as_attachment=True, download_name=os.path.basename(p), conditional=True)

    def known(track_id):
        if not prepared.root or len(track_id) != 40 or not all(c in "0123456789abcdef" for c in track_id):
            abort(404)

    @app.route("/api/riddimx/ready/<track_id>")
    def riddimx_ready(track_id):
        known(track_id)
        model, vox = prepared.models(track_id)
        if not model:
            abort(404)
        return jsonify(model=model, vox=vox)

    @app.route("/api/riddimx/ready/<track_id>/<name>")
    def riddimx_stem(track_id, name):
        known(track_id)
        p = os.path.join(prepared.root, track_id, name + ".m4a")
        if name not in STEMS or not os.path.isfile(p):
            abort(404)
        return send_file(p, mimetype="audio/mp4", conditional=True)

    return music
