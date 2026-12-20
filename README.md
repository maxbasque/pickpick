# PickPick

Recommends a few movies from whatever you give it: people, genres, a similar movie, a vibe. A local desktop app for Linux and macOS, in TypeScript on Deno, with server-rendered HTML in a native WebKit window.

**Status:** finds movies by similar movie, person, genre, vibe, year and runtime, with posters and summaries from TMDB, and keeps a list of what you've seen. It can import your Letterboxd history (Settings, or `pickpick import-letterboxd export.zip`). Rotten Tomatoes scores are on hold.

```bash
make install   # Linux: binary in ~/.local/bin plus an app menu entry
make dev       # server only, http://127.0.0.1:7474
make test check
make golden    # recommendation quality, against your real catalogue
pickpick rec --like "Heat" --vibe melancholic   # picks in the terminal
```

The first launch downloads about 1.6 GB from IMDb and MovieLens and builds the catalogue (about 110 MB) in a few minutes. With a TMDB token (Settings), it then looks up every movie there too: about 25 minutes the first time, while the app is already usable. TMDB's data is renewed before it is six months old, as its terms require. The data is for personal, non-commercial use, so it can't ship with the app.

See [`PROGRESS.md`](PROGRESS.md) for what's done, the decisions behind it, and what's next.

## Where things are

- `src/ingest/` downloads the sources and builds `movies.db`
- `src/core/` scoring, similarity and genre merging, with no I/O; tuned by the files in `data/`
- `src/engine.ts` runs a request against the catalogue
- `src/web/` the pages; `src/window/` the native window
- Your seen list is in `user.db`, next to `movies.db`, and survives catalogue updates

`packaging/macos/build-app.sh <version>` builds the macOS app and `.dmg` (on a Mac, or in CI).

The window, server plumbing and packaging are adapted from Quark's. Closing the window stops the server; nothing runs in the background.
