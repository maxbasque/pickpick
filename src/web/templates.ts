import type { IngestStatus } from "../app.ts";
import type { Seen } from "../core/types.ts";
import type { LetterboxdEntry } from "../db/user.ts";
import { norm, type Summary } from "../import/letterboxd.ts";
import { imdbId, type Movie } from "../db/catalogue.ts";
import type { Pick } from "../engine.ts";
import { html, type Safe } from "./html.ts";
import { asksSomething, type Chip, MAX_PICKS, PICKS, type Request } from "./query.ts";
import type { Place } from "../core/types.ts";
import { popularFirst, type Region, type Service } from "../streaming.ts";
import { type Answers, asParams, newSeed, questions } from "./surprise.ts";

type Tab = "pick" | "surprise" | "seen" | "settings";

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
    <nav>${link("pick", "/", "Find a movie")}${link("surprise", "/surprise", "Surprise me")}${link(
      "seen",
      "/seen",
      "Seen",
    )}${link("settings", "/settings", "Settings")}</nav></header>
        <main>${body}</main>
        <p id="status" role="status"></p>
        <div id="toast" role="status" hidden><span></span><button type="button">Undo</button></div>
      </body>
    </html>
  `.value;
}

// ---- finding a movie ----------------------------------------------------------

// FindExtras is what the filters offer beyond the request itself.
export interface FindExtras {
  languages: { code: string; movies: number }[];
  countries: { code: string; movies: number }[];
  region: string; // the user's streaming region
  hasServices: boolean;
}

export function findPage(
  r: Request,
  picks: Pick[],
  examples: { href: string; text: string }[],
  x: FindExtras,
): string {
  const q = r.query;
  const mode = (value: string, text: string) =>
    html`<label><input type="radio" name="mode" value="${value}"${
      q.mode === value && html`
        checked
      `
    }><span>${text}</span></label>`;
  const fame = (value: string, text: string) =>
    html`<label><input type="radio" name="fame" value="${value}"${
      (q.fame ?? "") === value && html`
        checked
      `
    }><span>${text}</span></label>`;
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
        <fieldset class="modes"><legend class="sr">How well known</legend>${fame("", "Any")}${fame(
          "known",
          "Well known",
        )}${fame("hidden", "Hidden gems")}</fieldset>
        ${x.hasServices
          ? html`<fieldset class="modes"><legend class="sr">Where to watch</legend>${streamChoice(q, "", "Anywhere")}${
            streamChoice(q, "1", "On my services")
          }</fieldset>`
          : html`<a class="add-services" href="/settings#streaming">+ Your streaming services</a>`}
        <span class="places">${languageSelect(q, x)}${countrySelect(q, x)}</span>
        <div class="sliders">${yearSlider(q)}${runtimeSlider(q)}${ratingSlider(q)}</div>
        <span id="rewind" aria-hidden="true">${reels}<span>Rewinding…</span></span>
      </form>
      <div id="panel">${panel(r, picks, examples)}</div>
    `,
  );
}

// ---- the sliders ----
// A slider at its end means no limit; that end's value is in data-any, and the
// script drops it from the address. app.js has the same wording for the labels.

export const YEARS = { min: 1910, max: new Date().getFullYear() };
export const MINUTES = { min: 60, max: 240 };

const eras: [string, number, number][] = [
  ["Silent", YEARS.min, 1929],
  ["Golden age", 1930, 1959],
  ["60s", 1960, 1969],
  ["70s", 1970, 1979],
  ["80s", 1980, 1989],
  ["90s", 1990, 1999],
  ["2000s", 2000, 2009],
  ["2010s", 2010, 2019],
  ["2020s", 2020, YEARS.max],
];
const lengths: [string, number, number][] = [
  ["Short", MINUTES.min, 90],
  ["90–120", 90, 120],
  ["Long", 150, MINUTES.max],
];

const clamp = (v: number | undefined, lo: number, hi: number, fallback: number) =>
  v === undefined ? fallback : Math.min(hi, Math.max(lo, v));

export function rangeText(kind: "years" | "minutes", lo: number, hi: number): string {
  const b = kind === "years" ? YEARS : MINUTES, unit = kind === "years" ? "" : " min";
  const low = lo > b.min, high = hi < b.max;
  if (low && high) return lo === hi ? `${lo}${unit}` : `${lo}–${hi}${unit}`;
  if (low) return kind === "years" ? `${lo} on` : `${lo}${unit} or more`;
  if (high) return kind === "years" ? `up to ${hi}` : `up to ${hi}${unit}`;
  return kind === "years" ? "Any year" : "Any length";
}

function dual(
  kind: "years" | "minutes",
  names: [string, string],
  labels: [string, string],
  bounds: { min: number; max: number },
  step: number,
  lo: number,
  hi: number,
  presets: [string, number, number][],
  title: string,
): Safe {
  return html`
    <div class="slider" data-kind="${kind}">
      <div class="slider-head"><span>${title}</span><output>${rangeText(kind, lo, hi)}</output></div>
      <div class="track">${names.map((name, i) =>
        html`
          <input type="range" name="${name}" aria-label="${labels[i]}" min="${bounds.min}" max="${bounds
            .max}" step="${step}"
            value="${i === 0 ? lo : hi}" data-any="${i === 0 ? bounds.min : bounds.max}">
        `
      )}</div>
      <div class="presets">${presets.map(([text, from, to]) =>
        html`<button type="button" data-from="${from}" data-to="${to}" aria-pressed="${
          lo === from && hi === to ? "true" : "false"
        }">${text}</button>`
      )}</div>
    </div>
  `;
}

const yearSlider = (q: Request["query"]) =>
  dual(
    "years",
    ["from", "to"],
    ["From year", "To year"],
    YEARS,
    1,
    clamp(q.yearFrom, YEARS.min, YEARS.max, YEARS.min),
    clamp(q.yearTo, YEARS.min, YEARS.max, YEARS.max),
    eras,
    "Years",
  );
const runtimeSlider = (q: Request["query"]) =>
  dual(
    "minutes",
    ["min", "max"],
    ["At least, in minutes", "At most, in minutes"],
    MINUTES,
    5,
    clamp(q.minRuntime, MINUTES.min, MINUTES.max, MINUTES.min),
    clamp(q.maxRuntime, MINUTES.min, MINUTES.max, MINUTES.max),
    lengths,
    "Length",
  );

function ratingSlider(q: Request["query"]): Safe {
  const v = clamp(q.minRating, 5, 9, 5);
  return html`
    <div class="slider" data-kind="rating">
      <div class="slider-head"><span>IMDb rating</span><output>${v > 5
        ? `${v.toFixed(1)} or more`
        : "Any rating"}</output></div>
      <div
        class="track single"><input type="range" name="rating" aria-label="IMDb rating at least" min="5" max="9" step="0.5" value="${v}" data-any="5"></div>
      <div class="presets">${[6.5, 7, 7.5, 8].map((x) =>
        html`<button type="button" data-rating="${x}" aria-pressed="${v === x ? "true" : "false"}">${
          x.toFixed(1)
        }+</button>`
      )}</div>
    </div>
  `;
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

// ---- language and country ----

const languageNames = new Intl.DisplayNames(["en"], { type: "language" });
const regionNames = new Intl.DisplayNames(["en"], { type: "region" });
// TMDB's own codes, and countries that are gone
const oddLanguages: Record<string, string> = { cn: "Cantonese", zh: "Mandarin" };
const oddCountries: Record<string, string> = {
  SU: "Soviet Union",
  XC: "Czechoslovakia",
  XG: "East Germany",
  YU: "Yugoslavia",
  CS: "Serbia and Montenegro",
};
const displayName = (names: Intl.DisplayNames, code: string) => {
  try {
    return names.of(code) ?? code;
  } catch {
    return code;
  }
};
export const languageName = (code: string) => oddLanguages[code] ?? displayName(languageNames, code);
export const countryName = (code: string) => oddCountries[code] ?? displayName(regionNames, code);

// a short list of the most common first, so English and the like are at the
// top, then everything with a few movies, by name
const COMMON = 12, FEW = 5;

function placeSelect(
  name: string,
  label: string,
  current: Place | undefined,
  list: { code: string; movies: number }[],
  nameOf: (code: string) => string,
  first: { value: string; text: string }[],
  all: string,
): Safe {
  const value = current ? (current.not ? "-" : "") + current.code : "";
  const option = (v: string, text: string) =>
    html`
      <option value="${v}" ${v === value && html`
        selected
      `}>${text}</option>
    `;
  const common = list.slice(0, COMMON).map((l) => l.code);
  const rest = list.filter((l) => l.movies >= FEW && !common.includes(l.code))
    .map((l) => ({ code: l.code, name: nameOf(l.code) })).sort((a, b) => a.name.localeCompare(b.name));
  // whatever's in the address is offered, even if it's rare
  const odd = value !== "" && ![...first.map((f) => f.value), ...common, ...rest.map((r) => r.code)].includes(value);
  return html`
    <label
      class="select"><span>${label}</span><select name="${name}">${option("", "Any")}${odd &&
        option(value, (current!.not ? "Not " : "") + nameOf(current!.code))}<optgroup label="Most common">${first.map((
          f,
        ) => option(f.value, f.text))}${common.map((c) =>
          option(c, nameOf(c))
        )}</optgroup><optgroup label="${all}">${rest.map((r) => option(r.code, r.name))}</optgroup></select></label>
  `;
}

const languageSelect = (q: Request["query"], x: FindExtras) =>
  placeSelect("lang", "Language", q.language, x.languages, languageName, [
    { value: "-en", text: "Anything but English" },
  ], "All languages");

function countrySelect(q: Request["query"], x: FindExtras): Safe {
  // the user's own country leads
  const home = x.countries.find((c) => c.code === x.region);
  const list = home ? [home, ...x.countries.filter((c) => c !== home)] : x.countries;
  return placeSelect("country", "From", q.country, list, countryName, [
    { value: "-US", text: "Anywhere but the US" },
  ], "All countries");
}

function streamChoice(q: Request["query"], value: string, text: string): Safe {
  const on = q.only !== undefined;
  return html`<label><input type="radio" name="stream" value="${value}"${
    (value === "1") === on && html`
      checked
    `
  }><span>${text}</span></label>`;
}

const chipText: Record<Chip["kind"], string> = { like: "like ", with: "with ", genre: "", vibe: "", not: "no " };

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
      : html`${picks.map((p, i) => card(p, r, i >= r.query.count - PICKS))}${more}${
        (r.query.only || picks.some((p) => p.services?.length)) && justWatch
      }`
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
const LOGOS = "https://image.tmdb.org/t/p/w92";

// TMDB's terms: where-to-watch data must credit JustWatch
const justWatch = html`
  <p
    class="muted justwatch">Streaming data from <a href="https://www.justwatch.com" target="_blank" rel="noreferrer">JustWatch</a>, through TMDB.</p>
`;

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
${
    p.services && p.services.length > 0 &&
    html`<p class="streams"><span class="why">Stream on</span> ${
      p.services.map((s) =>
        html`<span class="service">${
          s.logo && html`<img src="${LOGOS + s.logo}" alt="" width="22" height="22" loading="lazy">`
        }${s.name}</span>`
      )
    }</p>`
  }
${p.lessCertain && html`<p class="muted">Less certain: few people have described this one.</p>`}
<div class="actions"><button type="button" class="tag more-like" data-add="like" data-value="${p.id}">More like this</button>${
    seenButtons(p.seen)
  }<button type="button" data-do="dismiss">Don't suggest</button><a class="where" href="https://www.justwatch.com/${
    (r.region ?? "CA").toLowerCase()
  }/search?q=${encodeURIComponent(p.title)}" target="_blank" rel="noreferrer">Where to watch ↗</a></div>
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

// ---- surprise me --------------------------------------------------------------

export function surprisePage(
  answers: Answers | undefined,
  result: { request: Request; picks: Pick[] } | undefined,
  hasServices: boolean,
): string {
  if (!answers || !result) return page("surprise", "Surprise me · PickPick", quiz(hasServices));
  const all = asParams(answers);
  const again = new URLSearchParams(all);
  again.delete("mode");
  for (const [i, q] of questions.entries()) again.set(q.name, answers.chosen[i].value);
  if (!answers.unseen) again.set("new", "0");
  again.set("seed", String(newSeed()));
  return page(
    "surprise",
    "Surprise me · PickPick",
    html`
      <h1 class="tonight">Tonight: ${answers.chosen.filter((c) => c.value !== "any").map((c, i) =>
        html`${i > 0 && html`<span class="dot">·</span>`}<span>${c.text}</span>`
      )}</h1>
      <div class="spin-actions">
        <a class="button primary" id="spin" href="/surprise?${again
          .toString()}"><span aria-hidden="true">↻</span> Spin again</a>
        <a class="button" href="/?${all.toString()}">See all the matches</a>
        <a href="/surprise">Start over</a>
      </div>
      <div id="surprise-results" data-base="${all.toString()}">${result.picks.length > 0
        ? html`${result.picks.map((p) => card(p, result.request, true))}${
          (answers.stream || result.picks.some((p) => p.services?.length)) && justWatch
        }`
        : html`<p class="muted">Be kind, rewind: nothing fits all three. <a href="/surprise">Try other answers</a>.</p>`}</div>
    `,
  );
}

function quiz(hasServices: boolean): Safe {
  return html`
    <h1>Surprise me</h1>
    <p
      class="muted">Three quick questions, then three movies drawn at random from the best matches. Spin again for three more.</p>
    <form id="quiz" action="/surprise" method="get">
      <input type="hidden" name="seed" value="${newSeed()}">
      ${questions.map((q, i) =>
        html`<fieldset class="step" data-step="${i}">
<legend><span class="count">${i + 1} of ${questions.length}</span> ${q.text}</legend>
<div class="tiles">${
          q.choices.map((c) =>
            html`
              <label class="tile"
                data-value="${c.value}"><input type="radio" name="${q.name}" value="${c
                  .value}" required><span class="t">${c.text}</span>${c.hint &&
                  html`<span class="h">${c.hint}</span>`}</label>
            `
          )
        }</div>
${
          i > 0 && html`<button type="button" class="back">← Back</button>`
        }
</fieldset>`
      )}
      <p class="quiz-end"><span class="checks"><label><input type="checkbox" name="new" value="0"> Include movies I've seen</label>${hasServices &&
        html`<label><input type="checkbox" name="stream" value="1"> Only what's on my services</label>`}</span>
      <button class="primary" type="submit">Spin</button></p>
    </form>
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
  streaming: StreamingView;
}

export interface StreamingView {
  region: string;
  chosen: number[];
  regions: Region[];
  services: Service[]; // in the region
  updated: number | undefined; // the oldest of the chosen services' lists
  status: IngestStatus;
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
      ${!first && v.hasTmdbToken && streamingSection(v.streaming)}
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

// popular regions first in the list
const REGIONS = ["CA", "US", "GB", "FR", "AU", "DE", "IE", "NZ", "BE", "CH", "ES", "IT", "NL", "MX", "BR", "JP"];

function streamingSection(v: StreamingView): Safe {
  const { popular, rest } = popularFirst(v.services);
  const box = (s: Service) =>
    html`
      <label
        class="service-choice"><input type="checkbox" name="service" value="${s.id}"${v.chosen.includes(s.id) && html`
          checked
        `}>${s.logo && html`<img src="${LOGOS + s.logo}" alt="" width="28" height="28" loading="lazy">`}<span>${s
          .name}</span></label>
    `;
  const region = (r: Region) =>
    html`
      <option value="${r.code}" ${r.code === v.region && html`
        selected
      `}>${r.name}</option>
    `;
  const regions = v.regions.length > 0 ? v.regions : [{ code: v.region, name: countryName(v.region) }];
  const top = REGIONS.flatMap((c) => regions.filter((r) => r.code === c));
  return html`<section id="streaming">
<h2>Streaming services</h2>
<p>Pick what you subscribe to, and “On my services” on the Find page keeps to what they're showing. Each service's list is renewed every week.</p>
<form method="post" action="/streaming">
<label class="select"><span>Country</span><select name="region" id="stream-region">${
    top.map(region)
  }<optgroup label="All countries">${
    regions.filter((r) => !REGIONS.includes(r.code)).map(region)
  }</optgroup></select></label>
${
    v.services.length === 0 ? html`<p class="muted">The list of services is on its way. Reload in a moment.</p>` : html`
      <div class="service-grid">${popular.map(box)}</div>
      <details>
        <summary>More services (${rest.length})</summary>
        <div class="service-grid">${rest.map(box)}</div>
      </details>
    `
  }
<p><button class="primary" type="submit">Save</button></p>
</form>
<div id="stream-status">${streamingStatus(v)}</div>
${justWatch}
</section>`;
}

export function streamingStatus(v: Omit<StreamingView, "region" | "regions" | "services">): Safe {
  if (v.status.running) {
    return html`<p class="working" data-running><span class="spinner" aria-hidden="true"></span>${v.status.stage}</p>`;
  }
  return html`${v.status.error && html`<p class="error">That didn't work: ${v.status.error}</p>`}${
    v.chosen.length > 0 && v.updated &&
    html`<p class="muted">Lists from ${
      new Date(v.updated).toISOString().slice(0, 10)
    }. <button type="button" id="stream-refresh">Renew now</button></p>`
  }`;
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
