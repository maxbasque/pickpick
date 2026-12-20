# PickPick

Recommends a few movies from whatever you give it: people, genres, a similar movie, a vibe. A local desktop app for Linux and macOS, in TypeScript on Deno, with server-rendered HTML in a native WebKit window.

**Status:** finds movies by similar movie, person, genre, vibe, year and runtime, with posters and summaries from TMDB, and keeps a list of what you've seen. It can import your Letterboxd history (Settings, or `pickpick import-letterboxd export.zip`). Rotten Tomatoes scores are on hold.

## Install

- **Linux:** `make install` (needs Deno). It puts `pickpick` in `~/.local/bin` and adds PickPick to the app menu, for your user only. `make install` again updates it; `make uninstall` removes it and keeps your data.
- **macOS:** download `PickPick-<version>.dmg` from the repo's Releases and drag the app to Applications. It isn't signed with an Apple certificate, so the first time, right-click it and choose Open (or run `xattr -dr com.apple.quarantine /Applications/PickPick.app`).
- **New release:** push a tag such as `v0.2.0`. CI tests it, builds the `.dmg` on a Mac and publishes the release.

## Develop

```bash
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

`packaging/macos/build-app.sh <version>` builds the macOS app and `.dmg` (on a Mac, or in CI, from a tag).

The window, server plumbing and packaging are adapted from Quark's. Closing the window stops the server; nothing runs in the background.
