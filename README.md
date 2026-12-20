# PickPick

Recommends a few movies from whatever you give it: people, genres, a similar movie, a vibe. A local desktop app for Linux and macOS, in TypeScript on Deno, with server-rendered HTML in a native WebKit window.

**Status:** milestone 1, the bare app. It searches a 12-movie demo catalogue; recommendations don't exist yet.

```bash
make dev       # server only, http://127.0.0.1:7474
make test check
make build     # standalone ./pickpick
make install   # Linux: binary in ~/.local/bin plus an app menu entry
```

`packaging/macos/build-app.sh <version>` builds the macOS app and `.dmg` (on a Mac, or in CI).

The window, server plumbing and packaging are adapted from Quark's. Closing the window stops the server; nothing runs in the background.
