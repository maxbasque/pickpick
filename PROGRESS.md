# PickPick: progress

What has actually been built, decided and checked. Update it at the end of each work session.

**Last updated:** 2026-12-20, after milestone 4 (TMDB).

## Milestones

1. **Done: bare app on both systems.** Native window, local server in a worker, packaging, CI. The macOS app builds on GitHub's Mac, passes smoke tests, and quits cleanly.
2. **Done: catalogue.** 49,789 movies with at least 1,000 IMDb votes, 250,401 people. 20 of 20 hand-picked movies have the correct IDs, years, directors and links. Builds in about 40 seconds once downloaded.
3. **Done: engine and terminal version.** `pickpick rec --like "Heat" --vibe melancholic`. Requests take 30-450 ms.
4. **Done: TMDB.** Posters, summaries, a third genre source, and keywords for recent movies. All 49,489 lookups done; 87 movies unknown to TMDB.
5. **Done: interface.** Chips and autocomplete, year and runtime filters, Anything / New to me / Rewatch, Seen page, "Don't suggest", Settings with first-run setup and token entry.
6. **Next: Letterboxd import.** Waiting on a real export ZIP to confirm the CSV columns before writing the parser.
7. **Later: polish.** Weight tuning from real use, `make install` on the main machine, a tagged `.dmg` release.

## Decisions

- **Stack:** TypeScript on Deno 2, as in Quark's. Server-rendered HTML with plain JS, no React. SQLite through `node:sqlite`. One compiled binary per system.
- **Window:** copied and adapted from Quark's, not shared. Closing the window stops everything; nothing runs in the background.
- **Data, per user:** IMDb's and TMDB's terms are personal and non-commercial, so the app can't ship with data. Each machine downloads about 1.6 GB and builds its own catalogue.
- **MovieLens `ml-latest`, not the Tag Genome 2021 release:** the 2021 file has almost nothing after 2013. `ml-latest` covers 15,085 movies through mid-2023. Only the needed files are fetched out of the zip with range requests (about 119 MB of 351 MB).
- **TMDB:** looked up by IMDb id at 35 requests a second (about 25 minutes the first time), kept in its own cache, and renewed before the 6-month limit in its terms. The app shows the attribution and logo its terms require.
- **No AI or LLM features:** TMDB's terms forbid using its data in AI-based apps. Free-typed requests ("like Heat but sadder") are out unless TMDB is dropped.
- **Rotten Tomatoes / OMDb:** dropped for now, by choice.
- **Letterboxd:** its API is closed to personal projects, so the plan is an optional import of the account's data export (Settings > Data). No scraping.
- **Repo:** private, `maxbasque/pickpick`. CI runs Linux checks on every push; the macOS build runs on `v*` tags or by hand (Actions > build > Run workflow), because Mac minutes cost more.

## How recommendations work

- **Inputs:** similar movies, people (any or all together), genres, vibes or any tag, years, runtime, Anything / New / Rewatch.
- **Genres:** each source's claim is kept. Confidence is the weighted share of the sources able to claim it that do (TMDB has no Film Noir; IMDb stops at three genres).
- **Vibes:** `data/vibes.json` maps about 70 moods to Tag Genome tags, and `data/keyword-vibes.json` to TMDB's words for movies outside the genome. A movie needs actual evidence of every vibe asked for.
- **Similarity:** Tag Genome cosine (square-root spread weighting), genre overlap, shared TMDB keywords (rare ones count most) and shared crew. `data/ignored-tags.json` keeps acclaim, formats, people's names and TMDB tone words out of it.
- **Ranking:** weighted mean of what was asked (`data/weights.json`). IMDb rating counts only for movies that fit, then maximal-marginal-relevance diversity.
- **Seen data:** `user.db`, separate from the catalogue, so rebuilds never touch it.

## Checks

- `make test`: 39 tests (ingest from fixture files, a fake zip server, TMDB retries and expiry, engine, pages, security checks).
- `make check`: type check, lint, formatting.
- `make golden`: 19 requests against the real catalogue, each with movies that should and shouldn't appear. Run it after touching anything in `data/`. All 19 pass.
- UI checked with screenshots of the real window, run in a hidden nested KDE session.

## Known weak spots

- **Brand-new movies:** "similar to" for films after mid-2023 relies on TMDB keywords only, which are patchier than the Tag Genome. Vibes work well for them.
- **Vote floor:** movies under 1,000 IMDb votes aren't in the catalogue at all.
- **Golden checks reflect one person's guesses**, and some were loosened during tuning. Real use will tell more.
- **macOS:** builds and smoke tests pass on CI, but nobody has used the window on a real Mac yet.

## Where things live

- **Code:** `~/Projects/pickpick`
- **Catalogue and seen list:** `~/.local/share/pickpick/` (`movies.db`, `user.db`)
- **Downloads and TMDB cache:** `~/.cache/pickpick/`
- **TMDB token:** `~/.config/pickpick/secrets.yaml`, mode 600, never committed
- On macOS, all of these go in `~/Library/Application Support/pickpick`, except caches in `~/Library/Caches/pickpick`.
