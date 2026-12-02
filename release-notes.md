RiddimX 0.7.1 — updates install again

Updates
- Fixed "Couldn't update · ENOTEMPTY: directory not empty" when downloading a new version: what was left from the last update is now cleared properly.
- Coming from 0.7.0 or older and seeing that error: in Terminal run
  rm -rf ~/Library/Application\ Support/VirtualX/updates
  then press TRY AGAIN (once; later updates do not need it).
