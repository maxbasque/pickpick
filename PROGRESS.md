# PickPick: progress

What has actually been built, decided and checked. Update it at the end of each work session.

**Last updated:** 2026-12-20, during milestone 7 (polish: the new look).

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
   - **More flair** (2026-12-20):
     - The match is shown as a meter; clicking it shows what the score is made of.
     - Genres, people, vibes and "in common" words on a card add themselves to the request when clicked; each card has "More like this".
     - New picks slide in. A slow load dims the old picks and spins two tape reels, with placeholder cards when there was nothing before.
     - "Don't suggest" (and "Seen it" under New to me) folds the card away and offers Undo for 6 seconds.
     - Posters fade in and lift on hover; a film without a poster gets a tape label with its title.
     - Chips carry a coloured stripe per kind; there's faint grain in the background and the tape icon in the header.
     - Ideas proposed but not built yet: a big card over the backdrop for the top pick and a poster grid, clickable vibe tiles on the start page, a detail drawer (cast, trailer link, where to stream, which needs JustWatch credit), Shuffle, and keyboard shortcuts.
   - **Filters and Surprise me** (2026-12-20):
     - Years and length are dual sliders, with presets: eras (Silent, Golden age, 60s to 2020s) and lengths (Short, 90–120, Long). A slider at its end means no limit.
     - New filters: IMDb rating at least (slider, presets 6.5–8.0); Well known (100,000+ votes, about the top 5%) or Hidden gems (under 20,000 votes and rated 7+); leave a genre out ("No Horror" in the search box, `not=` in the address).
     - Terminal: `--not`, `--rating`, `--known`, `--hidden`.
     - **Surprise me** tab: three questions (mood, time, era), one at a time, then 3 movies drawn at random from the best 30, better matches more likely (score cubed). New to me by default. Spin again redraws; "See all the matches" opens the same request in Find a movie. On "tense, an evening", 6 spins gave 13 different movies.
   - **Language and country** (2026-12-20):
     - TMDB lookups now keep the original language and the countries of origin (production countries when there's no origin). The cache re-fetches entries that lack them; catalogue schema 3 adds `movie.language` and `movie_country`.
     - Find page: Language and From dropdowns, the 12 most common first ("Anything but English", "Anywhere but the US" at the top; Canada leads the countries), then all with 5+ movies by name.
     - Streaming services were built (per-service catalogues from TMDB's JustWatch data, a filter and a Settings section) and then removed by choice: the first fetch took minutes, and a link is enough.
     - Every card links to a JustWatch Canada search for the title ("Where to watch ↗").
   - **Porcupine and bolder colours** (2026-12-20): the name plays on *porc-épic*, so the icon is now a VHS tape with a porcupine's head, feet and a crest of quills in the label colours. The palette moved to deep indigo with neon magenta, orange and yellow (gradient buttons, brand and meters) and teal for selected states; headings are bigger.
   - **Acid look and a bolder layout** (2026-12-20): three looks were tried (a light cream one, an indigo neon one, a charcoal one); Acid was kept as the only one: charcoal, a cyan-to-soft-green gradient (the lime was toned down), pink for what's selected. Picks are cards with a tape-counter number (01, 02…); the top pick is larger with a gradient border; the page is wider and the heading bigger. Logo: after comparing a spiky tape, a spiky reel and a reel porcupine, then six versions of the reel, the plain spiky reel (B1) was chosen: a cream film reel ringed with 22 quills in cyan, mint and green on a charcoal tile.
   - **Hidden IMDb rating** (2026-12-20): each card's IMDb score is blurred until clicked, so it doesn't sway the pick; clicking again hides it.
   - **Director under the title** (2026-12-20): every card says "Directed by …" (up to three names); clicking a name adds that director to the search.
   - **Back to the top** (2026-12-20): a round gradient arrow button floats in at the bottom right once the page has scrolled most of a screen.
   - **Bigger Surprise me** (2026-12-20): 5 picks per spin, drawn from the best 40. Five questions now: 20 moods, 5 lengths, 8 eras (by decade), famous or forgotten (crowd-pleaser, hidden gem, highly rated), and from where (English, subtitles, not Hollywood, France, Japan, Korea, India). Every mood and answer gives 5 picks on the real catalogue.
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

- **Inputs:** similar movies, people (any or all together), genres and genres left out, vibes or any tag, years, runtime, IMDb rating, well known / hidden gems, Anything / New / Rewatch, original language, country of origin.
- **Genres:** each source's claim is kept. Confidence is the weighted share of the sources able to claim it that do (TMDB has no Film Noir; IMDb stops at three genres).
- **Vibes:** `data/vibes.json` maps about 70 moods to Tag Genome tags, and `data/keyword-vibes.json` to TMDB's words for movies outside the genome. A movie needs actual evidence of every vibe asked for.
- **Similarity:** Tag Genome cosine (square-root spread weighting), genre overlap, shared TMDB keywords (rare ones count most) and shared crew. `data/ignored-tags.json` keeps acclaim, formats, people's names and TMDB tone words out of it.
- **How many:** 10 picks, then "Show 10 more" up to 50 (`n` in the address). Longer lists draw on a deeper pool so they stay varied. The terminal version still gives 5 (`--count`).
- **Ranking:** weighted mean of what was asked (`data/weights.json`). IMDb rating counts only for movies that fit, then maximal-marginal-relevance diversity.
- **Seen data:** `user.db`, separate from the catalogue, so rebuilds never touch it.

## Checks

- `make test`: 58 tests (ingest from fixture files, a fake zip server, TMDB retries and expiry, engine, pages, security checks, the Letterboxd parser, matching, re-import and fixes, with a fake TMDB).
- `make check`: type check, lint, formatting.
- `make golden`: 19 requests against the real catalogue, each with movies that should and shouldn't appear. Run it after touching anything in `data/`. All 19 pass.
- UI checked with a headless Chromium (Playwright's, driven from Deno) against `pickpick serve`, with `XDG_DATA_HOME` pointing at copies of the databases. **Never** with a nested KDE session: that broke the desktop's Flatpak document portal. Note that WebKit, used by the real window, may draw some details (the meters) slightly differently.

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
