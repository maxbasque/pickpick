import type { IngestStatus } from "../app.ts";
import type { Seen } from "../core/types.ts";
import type { LetterboxdEntry } from "../db/user.ts";
import { norm, type Summary } from "../import/letterboxd.ts";
import { imdbId, type Movie } from "../db/catalogue.ts";
import type { Pick } from "../engine.ts";
import { html, type Safe } from "./html.ts";
import { asksSomething, type Chip, MAX_PICKS, PICKS, type Request } from "./query.ts";

type Tab = "pick" | "seen" | "settings";

function page(tab: Tab, title: string, body: Safe): string {
  const link = (to: Tab, href: string, text: string) =>
    html`
      <a href="${href}" ${to === tab && html`
        aria-current="page"
      `}>${text}</a>
    `;
  return html`
    <!doctype html>
    <html lang="en">
      <head>
        <meta charset="utf-8">
        <meta name="viewport" content="width=device-width, initial-scale=1">
        <title>${title}</title>
        <link rel="icon" href="/static/icon.svg" type="image/svg+xml">
        <link rel="stylesheet" href="/static/style.css">
        <script src="/static/app.js" type="module"></script>
      </head>
      <body>
        <header><a class="brand" href="/"><img src="/static/icon.svg" alt="" width="26" height="26">PickPick</a>
    <nav>${link("pick", "/", "Find a movie")}${link("seen", "/seen", "Seen")}${link(
      "settings",
      "/settings",
      "Settings",
    )}</nav></header>
        <main>${body}</main>
        <p id="status" role="status"></p>
        <div id="toast" role="status" hidden><span></span><button type="button">Undo</button></div>
      </body>
    </html>
  `.value;
}

// ---- finding a movie ----------------------------------------------------------

export function findPage(r: Request, picks: Pick[], examples: { href: string; text: string }[]): string {
  const q = r.query;
  const mode = (value: string, text: string) =>
    html`<label><input type="radio" name="mode" value="${value}"${
      q.mode === value && html`
        checked
      `
    }><span>${text}</span></label>`;
  const number = (name: string, label: string, value: number | undefined, hint: string) =>
    html`
      <input name="${name}" aria-label="${label}" inputmode="numeric" pattern="[0-9]*" maxlength="4"
        placeholder="${hint}" value="${value ?? ""}">
    `;
  return page(
    "pick",
    "PickPick",
    html`
      <h1>What do you feel like?</h1>
      <div class="search">
        <input id="ask" type="search" role="combobox" aria-expanded="false" aria-controls="options" aria-autocomplete="list"
          aria-label="Add a movie, person, genre or vibe" placeholder="Add a movie, person, genre or vibe" autocomplete="off"
          spellcheck="false" autofocus>
        <ul id="options" role="listbox" hidden></ul>
      </div>
      <form id="filters">
        <fieldset class="modes"><legend class="sr">Seen or not</legend>${mode("any", "Anything")}${mode(
          "new",
          "New to me",
        )}${mode("rewatch", "Rewatch")}</fieldset>
        <span class="range">Years ${number("from", "From year", q.yearFrom, "from")}–${number(
          "to",
          "To year",
          q.yearTo,
          "to",
        )}</span>
        <span class="range">Minutes ${number("min", "At least, in minutes", q.minRuntime, "min")}–${number(
          "max",
          "At most, in minutes",
          q.maxRuntime,
          "max",
        )}</span>
        <span id="rewind" aria-hidden="true">${reels}<span>Rewinding…</span></span>
      </form>
      <div id="panel">${panel(r, picks, examples)}</div>
    `,
  );
}

// two tape reels, spun while picks load
const reels = html`
  <svg viewBox="0 0 64 24" width="64"
    height="24">${[12, 52].map((x) =>
      html`
        <g transform="translate(${x} 12)">
          <g class="reel"><circle r="10"/><circle class="hub" r="3.5"/>${[0, 120, 240].map((a) =>
            html`
              <rect class="spoke" x="-1.2" y="-9" width="2.4" height="4.5" transform="rotate(${a})" />
            `
          )}</g>
        </g>
      `
    )}<rect class="tape" x="12" y="20" width="40" height="2"/></svg>
`;

const chipText: Record<Chip["kind"], string> = { like: "like ", with: "with ", genre: "", vibe: "" };

// panel is what changes with each request: the chips and the picks.
export function panel(r: Request, picks: Pick[], examples: { href: string; text: string }[]): Safe {
  const chips = r.chips.length > 0 &&
    html`<ul class="chips" aria-label="Looking for">${
      r.chips.map((c) =>
        html`<li><button type="button" class="chip" data-kind="${c.kind}" data-value="${c.value}" aria-label="Remove ${c.label}">${
          chipText[c.kind]
        }<b>${c.label}</b> <span aria-hidden="true">×</span></button></li>`
      )
    }${
      r.query.people.length > 1 &&
      html`<li><label class="all"><input type="checkbox" name="all"${
        r.query.everyone && html`
          checked
        `
      }> all together in one movie</label></li>`
    }</ul>`;
  // a full page may have more behind it
  const more = picks.length === r.query.count && r.query.count < MAX_PICKS &&
    html`<button type="button" id="more-picks" data-n="${r.query.count + PICKS}">Show ${PICKS} more</button>`;
  return html`${chips}${
    !asksSomething(r)
      ? intro(examples)
      : picks.length === 0
      ? nothing(r)
      : html`${picks.map((p, i) => card(p, r, i >= r.query.count - PICKS))}${more}`
  }`;
}

function intro(examples: { href: string; text: string }[]): Safe {
  return html`<p class="muted">Mix as many as you like. For example:</p>
<ul class="examples">${examples.map((e) => html`<li><a href="${e.href}">${e.text}</a></li>`)}</ul>`;
}

function nothing(r: Request): Safe {
  if (r.query.mode === "rewatch") {
    return html`<p class="muted">No movie you've seen fits. <a href="/seen">Mark more as seen</a>, or remove something above.</p>`;
  }
  return html`<p class="muted">Be kind, rewind: nothing fits all of that. Try removing something above.</p>`;
}

const sourceNames: Record<string, string> = { imdb: "IMDb", movielens: "MovieLens", tmdb: "TMDB" };

const POSTERS = "https://image.tmdb.org/t/p/w342";

// what each part of the score is called, in the order they're shown
const scoreNames: [keyof Pick["scores"], string][] = [
  ["similar", "Like your movies"],
  ["vibe", "Vibe"],
  ["genre", "Genre"],
  ["rewatch", "Worth a rewatch"],
  ["quality", "Well liked"],
];

function card(p: Pick, r: Request, fresh: boolean): Safe {
  const asked = (kind: Chip["kind"], value: string) => r.chips.some((c) => c.kind === kind && c.value === value);
  // a word from the card that adds itself to the request, unless it's already there
  const add = (kind: Chip["kind"], value: string, text: string, note?: string) =>
    asked(kind, value)
      ? html`
        <span class="tag asked" ${note && html`
          title="${note}"
        `}>${text}</span>
      `
      : html`
        <button type="button" class="tag" data-add="${kind}" data-value="${value}" ${note && html`
          title="${note}"
        `}
          aria-label="Add ${text}">${text}</button>
      `;
  const genres = p.genres.map((g) =>
    g.confidence === 1
      ? add("genre", g.name, g.name)
      : html`<span class="disputed">${
        add("genre", g.name, g.name, `Only ${g.sources.map((s) => sourceNames[s]).join(" and ")} call it that`)
      }</span>`
  );
  const match = Math.round(p.scores.total * 100);
  const parts = scoreNames.filter(([k]) => p.scores[k] !== undefined);
  const line = (label: string, tags: Safe[]) =>
    tags.length > 0 && html`<p class="tags"><span class="why">${label}</span> ${tags}</p>`;
  // the poster repeats the title, so it's decoration to a screen reader
  return html`<article class="pick${fresh && " fresh"}" data-id="${p.id}">
${
    p.poster
      ? html`<img class="poster" src="${POSTERS + p.poster}" alt="" width="132" height="198" loading="lazy">`
      : html`
        <div class="poster blank"
          aria-hidden="true"><span class="stripes"></span><span class="label">${p
            .title}</span><span class="label-year">${p.year}</span></div>
      `
  }
<div class="about">
<h2><a href="https://www.imdb.com/title/${
    imdbId(p.id)
  }/" target="_blank" rel="noreferrer">${p.title}</a> <span class="year">${p.year}</span></h2>
<details class="score"><summary><meter min="0" max="1" value="${
    p.scores.total.toFixed(3)
  }"></meter><span class="match">${match}% match</span></summary>
<dl>${
    parts.map(([k, label]) =>
      html`
        <div>
          <dt>${label}</dt>
          <dd><meter min="0" max="1" value="${p.scores[k]!.toFixed(3)}"></meter><span>${Math.round(
            p.scores[k]! * 100,
          )}</span></dd>
        </div>
      `
    )
  }</dl></details>
<p class="facts"><span>IMDb ${p.rating.toFixed(1)}</span>${p.runtime && html`<span>${p.runtime} min</span>`}${
    p.originalTitle !== p.title && html`<span>${p.originalTitle}</span>`
  }</p>
${p.overview && html`<p class="overview">${p.overview}</p>`}
${line("Genre", genres)}
${line("With", p.people.map((x) => add("with", String(x.id), `${x.name} (${x.roles.join(", ")})`)))}
${line("Vibe", p.vibe.map((t) => add("vibe", t, t)))}
${line("In common", p.shared.map((t) => add("vibe", t, t)))}
${p.lessCertain && html`<p class="muted">Less certain: few people have described this one.</p>`}
<div class="actions"><button type="button" class="tag more-like" data-add="like" data-value="${p.id}">More like this</button>${
    seenButtons(p.seen)
  }<button type="button" data-do="dismiss">Don't suggest</button></div>
</div></article>`;
}

function seenButtons(seen: Seen | undefined): Safe {
  return html`
    <button type="button" data-do="seen" aria-pressed="${seen
      ? "true"
      : "false"}">Seen it</button><button type="button" data-do="liked"
      aria-pressed="${seen?.liked ? "true" : "false"}">Liked it</button>
  `;
}

// ---- seen ---------------------------------------------------------------------

export interface SeenView {
  q: string;
  movies: Movie[];
  seen: Map<number, Seen>;
  next: number | null; // the next page of popular movies
}

export function seenPage(v: SeenView): string {
  return page(
    "seen",
    "Seen · PickPick",
    html`
      <h1>What have you seen?</h1>
      <p
        class="muted">You've marked <b id="seen-count">${v.seen
          .size}</b>. This is what “New to me” hides and “Rewatch” picks from.</p>
      <div
        class="search"><input id="seen-search" type="search" value="${v
          .q}" placeholder="Find a title" aria-label="Find a title" autocomplete="off" spellcheck="false" autofocus></div>
      <div id="seen-list">${seenList(v)}</div>
    `,
  );
}

export function seenList(v: SeenView): Safe {
  if (v.movies.length === 0) return html`<p class="muted">No title matches “${v.q}”.</p>`;
  return html`<ul class="rows">${
    v.movies.map((m) =>
      html`
        <li
          data-id="${m.id}"><span class="name">${m.title} <span class="year">${m
            .year}</span></span><span class="actions">${seenButtons(v.seen.get(m.id))}</span></li>
      `
    )
  }</ul>${v.next !== null && html`<button type="button" id="more" data-page="${v.next}">Show more</button>`}`;
}

// ---- settings -----------------------------------------------------------------

export interface SettingsView {
  ingest: IngestStatus;
  movies: number | null; // null before the first catalogue
  dates: { source: string; at: string }[];
  dismissed: number;
  hasTmdbToken: boolean;
  letterboxd: Summary | undefined;
}

export function settingsPage(v: SettingsView): string {
  const first = v.movies === null;
  return page(
    "settings",
    "Settings · PickPick",
    html`
      <h1>${first ? "Get the movies first" : "Settings"}</h1>
      <section>${!first && html`<h2>Movie catalogue</h2>`}
      ${first
        ? html`<p>PickPick builds its own catalogue from IMDb and MovieLens data. That downloads about 1.6 GB and takes a few minutes, once.</p>`
        : html`<p>${v.movies!.toLocaleString("en")} movies. ${
          v.dates.map((d) => `${sourceNames[d.source] ?? d.source} from ${d.at.slice(0, 10)}`).join(", ")
        }.</p>`}
      <div id="ingest">${ingestPanel(v.ingest, first)}</div></section>
      ${v.dismissed > 0 &&
        html`<section><h2>Not suggested</h2><p>You've told PickPick not to suggest ${v.dismissed} ${
          v.dismissed === 1 ? "movie" : "movies"
        }.</p><button type="button" id="restore">Allow them again</button></section>`}
      <section>
        <h2>Posters and recent movies</h2>
        <p>${v.hasTmdbToken ? "A TMDB token is saved. Paste another to replace it." : html`
          With a free <a href="https://www.themoviedb.org/settings/api" target="_blank"
            rel="noreferrer">TMDB token</a>, PickPick adds posters, summaries and the moods of recent movies. Paste the “API Read Access Token”.
        `}</p>
        <form id="tmdb"
          class="inline"><input name="token" type="password" aria-label="TMDB token" placeholder="TMDB token" autocomplete="off" required><button type="submit">Save</button></form>
      </section>
      ${!first && letterboxdSection(v.letterboxd)}
      <section>
        <h2>Data</h2>
        <p
          class="muted"><img class="tmdb" src="/static/tmdb.svg" alt="TMDB" width="92" height="12"> This product uses the TMDB API but is not endorsed or certified by TMDB.</p>
        <p
          class="muted">Information courtesy of <a href="https://www.imdb.com" target="_blank" rel="noreferrer">IMDb</a>, used with permission. Tags and moods from <a href="https://grouplens.org/datasets/movielens/" target="_blank" rel="noreferrer">MovieLens</a> by GroupLens. For personal use.</p>
      </section>
    `,
  );
}

function letterboxdSection(s: Summary | undefined): Safe {
  return html`<section id="letterboxd">
<h2>Letterboxd</h2>
<p>Bring in what you've watched, rated and liked. On letterboxd.com, open Settings, then Data, and export your data. Choose that ZIP file here; nothing is sent to Letterboxd.</p>
${
    s && s.films > 0 &&
    html`<p>Last import: ${s.films.toLocaleString("en")} films, ${s.matched.toLocaleString("en")} matched${
      s.open > 0 && html`, <b>${s.open} to check</b>`
    }. <a href="/import">See the import</a></p>`
  }
<form id="lb" class="inline" method="post" action="/import/letterboxd" enctype="multipart/form-data"><input type="file" name="export" accept=".zip,application/zip" aria-label="Letterboxd export" required><button type="submit">Import</button></form>
</section>`;
}

// ---- Letterboxd import --------------------------------------------------------

export interface ImportView {
  entries: LetterboxdEntry[];
  movie: (id: number) => Movie | undefined; // undefined: not in the catalogue
  ingest: IngestStatus;
  hasTmdbToken: boolean;
  fix?: { entry: LetterboxdEntry; q: string; movies: Movie[] };
}

const named = (e: { name: string; year: number | null }) =>
  html`${e.name}${
    e.year !== null && html`
      <span class="year">${e.year}</span>
    `
  }`;

export function importPage(v: ImportView): string {
  const live = v.entries.filter((e) => e.how !== "skipped");
  const open = live.filter((e) => e.movieId === null);
  const waiting = live.filter((e) => e.movieId !== null && !v.movie(e.movieId));
  const matched = live.filter((e) => e.movieId !== null && v.movie(e.movieId));
  const skipped = v.entries.filter((e) => e.how === "skipped");
  // a match worth a look: the catalogue calls it something else
  const unlike = matched.filter((e) => {
    const m = v.movie(e.movieId!)!;
    return e.how !== "manual" &&
      (m.year !== e.year || (norm(m.title) !== norm(e.name) && norm(m.originalTitle) !== norm(e.name)));
  });
  const fixLink = (e: LetterboxdEntry, text: string) =>
    html`<a href="/import?fix=${encodeURIComponent(e.uri)}#fix">${text}</a>`;
  const button = (action: string, e: LetterboxdEntry, text: string, extra?: Safe) =>
    html`
      <form method="post"
        action="/import/${action}"><input type="hidden" name="uri" value="${e
          .uri}">${extra}<button type="submit">${text}</button></form>
    `;

  return page(
    "settings",
    "Letterboxd import · PickPick",
    html`
      <h1>Letterboxd import</h1>
      <p>${v.entries.length.toLocaleString("en")} films. <b>${matched.length.toLocaleString(
        "en",
      )}</b> are matched and count as seen, with your ratings, likes and last watch dates.</p>
      ${v.fix && html`<section id="fix"><h2>Which is ${named(v.fix.entry)}?</h2>
<form class="inline" method="get" action="/import"><input type="hidden" name="fix" value="${v.fix.entry.uri}"><input type="search" name="q" value="${v.fix.q}" aria-label="Title" autofocus><button type="submit">Search</button></form>
${
        v.fix.movies.length === 0
          ? html`<p class="muted">Nothing in the catalogue is called that.</p>`
          : html`<ul class="rows">${
            v.fix.movies.map((m) =>
              html`<li><span class="name">${named({ name: m.title, year: m.year })}${
                m.originalTitle !== m.title && html`
                  <span class="muted">${m.originalTitle}</span>
                `
              }</span><span class="actions">${
                button("match", v.fix!.entry, "This one", html`<input type="hidden" name="movie" value="${m.id}">`)
              }</span></li>`
            )
          }</ul>`
      }
<p class="muted">Not there? Series, shorts and movies IMDb doesn't list can't be matched. <a href="/import">Cancel</a></p></section>`}
      ${open.length > 0 && html`
        <section>
          <h2>To check</h2>
          <p class="muted">${v.hasTmdbToken
            ? "Neither the catalogue nor TMDB"
            : "The catalogue doesn't"} know these by their Letterboxd title and year.${!v.hasTmdbToken &&
            " With a TMDB token (Settings), most are found by themselves."}</p>
          <ul class="rows">${open.map((e) =>
            html`<li><span class="name">${named(e)}</span><span class="actions">${fixLink(e, "Find")}${
              button("skip", e, "Skip")
            }</span></li>`
          )}</ul>
        </section>
      `}
      ${waiting.length > 0 && html`
        <section>
          <h2>Added at the next update</h2>
          <p
            class="muted">${waiting
              .length} are on IMDb with fewer votes than the catalogue's limit, or as videos or TV movies. Updating the catalogue adds them.</p>
          <div id="ingest" data-after="/import">${ingestPanel(v.ingest, false)}</div>
          <details>
            <summary>Show them</summary>
            <ul class="rows">${waiting.map((e) => html`<li><span class="name">${named(e)}</span></li>`)}</ul>
          </details>
        </section>
      `}
      ${unlike.length > 0 && html`
        <section>
          <h2>Matched under another name</h2>
          <p
            class="muted">Most are right: titles differ between countries, and years between festival and release. Fix any that aren't.</p>
          <details>
            <summary>Show ${unlike.length}</summary>
            <ul class="rows">${unlike.map((e) => {
              const m = v.movie(e.movieId!)!;
              return html`<li><span class="name">${named(e)} <span class="muted">is</span> ${
                named({ name: m.title, year: m.year })
              }</span><span class="actions">${fixLink(e, "Fix")}</span></li>`;
            })}</ul>
          </details>
        </section>
      `}
      ${skipped.length > 0 && html`
        <section>
          <h2>Skipped</h2>
          <details>
            <summary>Show ${skipped.length}</summary>
            <ul class="rows">${skipped.map((e) =>
              html`<li><span class="name">${named(e)}</span><span class="actions">${
                button("reopen", e, "Check again")
              }</span></li>`
            )}</ul>
          </details>
        </section>
      `}
      <p><a href="/settings#letterboxd">Import again</a> after exporting a newer file. Your matches and skips are kept.</p>
    `,
  );
}

export function ingestPanel(s: IngestStatus, first: boolean): Safe {
  if (s.running) {
    return html`<p class="working" data-running="true"><span class="spinner" aria-hidden="true"></span>${s.stage}…</p>${
      !first && html`<p class="muted">You can <a href="/">keep using PickPick</a> meanwhile.</p>`
    }`;
  }
  return html`${
    s.error && html`<p class="error">That didn't work: ${s.error}</p>`
  }<button type="button" id="build" class="primary">${
    s.error ? "Try again" : first ? "Download and build" : "Update the catalogue"
  }</button>`;
}
