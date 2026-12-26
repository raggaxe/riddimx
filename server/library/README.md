# The music on your own server

The music kept on the DJ's own server is in RiddimX's library with the rest, on any computer with the app.
The server is the [Sunnify](https://github.com/sunnypatell/sunnify-spotify-downloader) web app (Flask) plus `riddimx_library.py`.

Copy `riddimx_library.py` next to its `app.py`, and before `app.run(...)` add:

```python
import riddimx_library

riddimx_library.register(
    app, tasks, lock,
    library_dir="/srv/musicas",
    download_dir=DOWNLOAD_DIR,
    tasks_file="/home/USER/sunnify-web/tasks.json",
    index_file=dedup.INDEX_FILE,   # optional: tags already read by the duplicate check
    read_file=dedup.read_file,     # optional: reads tags with mutagen
    ready_dir="/home/USER/riddimx-prep/ready",  # optional: what prep.ts makes (below)
)
```

Then restart the service. In RiddimX: Library → Connect server… → the server's address.

There is no password: whoever reaches the address can list and download the music. Keep it on the home
network or Tailscale, never open to the internet.

## BPM, key and stems made ahead of time

`prep.ts` runs the app's own analysis and stem models on the server's processor, so every computer gets
tracks that are ready to play: BPM and key show in the library, and the stems come over with the file.
It does BPM and key of everything first, then the stems, then LEAD / BACKING; playlists before the rest,
newest first. New music is picked up by itself. Expect about 700 MB per hour of music, and, on an old quad core,
2 to 3 times the length of the music to make everything.

1. On this computer: `npm run server:prep`. It writes `release/server/riddimx-prep.mjs`.
2. On the server, in `~/riddimx-prep`: that file, Node 22 or newer, `npm install onnxruntime-node`, `ffmpeg`, and
   `models/` with `htdemucs.onnx` and `UVR_MDXNET_KARA_2.onnx` (from `public/models/`).
3. `riddimx-prep.service` in `/etc/systemd/system/` (change the user), then `systemctl enable --now riddimx-prep`.
   It runs at the lowest priority; `--threads` and `CPUQuota` set how much of the processor it may take.

`journalctl -u riddimx-prep -f` shows what it is doing.
