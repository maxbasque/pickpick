# PickPick: progress

What has actually been built, decided and checked. Update it at the end of each work session.

**Last updated:** 2026-12-20, after milestone 6 (Letterboxd import).

## Milestones

1. **Done: bare app on both systems.** Native window, local server in a worker, packaging, CI. The macOS app builds on GitHub's Mac, passes smoke tests, and quits cleanly.
2. **Done: catalogue.** 49,789 movies with at least 1,000 IMDb votes, 250,401 people. 20 of 20 hand-picked movies have the correct IDs, years, directors and links. Builds in about 40 seconds once downloaded.
3. **Done: engine and terminal version.** `pickpick rec --like "Heat" --vibe melancholic`. Requests take 30-450 ms.
4. **Done: TMDB.** Posters, summaries, a third genre source, and keywords for recent movies. All 49,489 lookups done; 87 movies unknown to TMDB.
5. **Done: interface.** Chips and autocomplete, year and runtime filters, Anything / New to me / Rewatch, Seen page, "Don't suggest", Settings with first-run setup and token entry.
6. **Done: Letterboxd import.** Settings > Letterboxd, or `pickpick import-letterboxd <zip>`. On the real export of 1,009 films: 976 matched by title and year, 31 more found through TMDB (low-vote films, videos and TV movies, which the next catalogue update adds), 2 left to check (a TV miniseries and a film IMDb doesn't list). Re-importing changes nothing.
7. **Polish, in progress.**
   - **Weights checked against real ratings:** 80 "like this" requests for films rated 4★+, scoring the picks you've also rated. More weight on IMDb rating raised the average (3.90★ to 4.03★ at 0.2), but mostly by suggesting famous films: *Anora* brought *The Godfather Part II*, *Le Samouraï* lost its French noirs. Weights stay as they were; other changes were within noise.
   - **Installed** on the Bazzite machine with `make install` (2026-12-20).
   - **Releases:** a `v*` tag builds the `.dmg` and publishes a GitHub release. First one: v0.1.0.
   - **Still open:** use it for a while and adjust from what feels wrong; maybe a "from my watchlist" filter (the Letterboxd watchlist has 312 films).

## Decisions

- **Stack:** TypeScript on Deno 2, as in Quark's. Server-rendered HTML with plain JS, no React. SQLite through `node:sqlite`. One compiled binary per system.
- **Window:** copied and adapted from Quark's, not shared. Closing the window stops everything; nothing runs in the background.
- **Data, per user:** IMDb's and TMDB's terms are personal and non-commercial, so the app can't ship with data. Each machine downloads about 1.6 GB and builds its own catalogue.
- **MovieLens `ml-latest`, not the Tag Genome 2021 release:** the 2021 file has almost nothing after 2013. `ml-latest` covers 15,085 movies through mid-2023. Only the needed files are fetched out of the zip with range requests (about 119 MB of 351 MB).
- **TMDB:** looked up by IMDb id at 35 requests a second (about 25 minutes the first time), kept in its own cache, and renewed before the 6-month limit in its terms. The app shows the attribution and logo its terms require.
- **No AI or LLM features:** TMDB's terms forbid using its data in AI-based apps. Free-typed requests ("like Heat but sadder") are out unless TMDB is dropped.
- **Rotten Tomatoes / OMDb:** dropped for now, by choice.
- **Letterboxd:** its API is closed to personal projects, so the app imports the account's data export (Settings > Data on letterboxd.com). No scraping, no account access. Reads `watched.csv`, `ratings.csv`, `diary.csv` (last watch date) and `likes/films.csv`; never `profile.csv` or reviews. The watchlist isn't used yet.
- **Matching an import:** title and year in the catalogue (accents, punctuation, spaces and leading articles ignored; one year either side; several hits only if one is 10x better known). The rest are looked up on TMDB, where Letterboxd gets its titles, which gives the IMDb id. What's left is fixed or skipped by hand on the import page. Hand-made matches, skips and TMDB's answers survive re-imports.
- **Seen movies are always in the catalogue,** whatever their votes, so Letterboxd films under the 1,000-vote floor (or IMDb videos and TV movies) join at the next update.
- **Seen list and the app:** a re-import rebuilds the rows Letterboxd added. A movie marked in the app keeps its "liked"; Letterboxd only adds a rating and a date to it.
- **Repo:** private, `maxbasque/pickpick`. CI runs Linux checks on every push; the macOS build runs on `v*` tags or by hand (Actions > build > Run workflow), because Mac minutes cost more.

## How recommendations work

- **Inputs:** similar movies, people (any or all together), genres, vibes or any tag, years, runtime, Anything / New / Rewatch.
- **Genres:** each source's claim is kept. Confidence is the weighted share of the sources able to claim it that do (TMDB has no Film Noir; IMDb stops at three genres).
- **Vibes:** `data/vibes.json` maps about 70 moods to Tag Genome tags, and `data/keyword-vibes.json` to TMDB's words for movies outside the genome. A movie needs actual evidence of every vibe asked for.
- **Similarity:** Tag Genome cosine (square-root spread weighting), genre overlap, shared TMDB keywords (rare ones count most) and shared crew. `data/ignored-tags.json` keeps acclaim, formats, people's names and TMDB tone words out of it.
- **How many:** 10 picks, then "Show 10 more" up to 50 (`n` in the address). Longer lists draw on a deeper pool so they stay varied. The terminal version still gives 5 (`--count`).
- **Ranking:** weighted mean of what was asked (`data/weights.json`). IMDb rating counts only for movies that fit, then maximal-marginal-relevance diversity.
- **Seen data:** `user.db`, separate from the catalogue, so rebuilds never touch it.

## Checks

- `make test`: 50 tests (ingest from fixture files, a fake zip server, TMDB retries and expiry, engine, pages, security checks, the Letterboxd parser, matching, re-import and fixes, with a fake TMDB).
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
- **Catalogue and seen list:** `~/.local/share/pickpick/` (`movies.db`, `user.db`; the Letterboxd import lives in `user.db` too)
- **Downloads and TMDB cache:** `~/.cache/pickpick/`
- **TMDB token:** `~/.config/pickpick/secrets.yaml`, mode 600, never committed
- On macOS, all of these go in `~/Library/Application Support/pickpick`, except caches in `~/Library/Caches/pickpick`.
