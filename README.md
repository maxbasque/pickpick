# PickPick

Recommends a few movies from whatever you give it: people, genres, a similar movie, a vibe. A local desktop app for Linux and macOS, in TypeScript on Deno, with server-rendered HTML in a native WebKit window.

**Status:** finds movies by similar movie, person, genre, vibe, year and runtime, and keeps a list of what you've seen. Still to come: TMDB (posters, a third opinion on genres, recent movies' keywords), Rotten Tomatoes scores, and a Letterboxd import.

```bash
make install   # Linux: binary in ~/.local/bin plus an app menu entry
make dev       # server only, http://127.0.0.1:7474
make test check
make golden    # recommendation quality, against your real catalogue
pickpick rec --like "Heat" --vibe melancholic   # picks in the terminal
```

The first launch downloads about 1.6 GB from IMDb and MovieLens and builds the catalogue (about 90 MB) in a few minutes. The data is for personal, non-commercial use, so it can't ship with the app.

## Where things are

- `src/ingest/` downloads the sources and builds `movies.db`
- `src/core/` scoring, similarity and genre merging, with no I/O; tuned by the files in `data/`
- `src/engine.ts` runs a request against the catalogue
- `src/web/` the pages; `src/window/` the native window
- Your seen list is in `user.db`, next to `movies.db`, and survives catalogue updates

`packaging/macos/build-app.sh <version>` builds the macOS app and `.dmg` (on a Mac, or in CI).

The window, server plumbing and packaging are adapted from Quark's. Closing the window stops the server; nothing runs in the background.
