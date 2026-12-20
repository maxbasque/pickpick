import { parse } from "@std/csv";
import type { LetterboxdFilm, UserData } from "../db/user.ts";
import { log } from "../log.ts";
import { unzip } from "./zip.ts";

// Letterboxd's API is closed to projects like this one, but every account can
// download its data (Settings > Data on letterboxd.com). That export holds no
// IMDb ids, only titles and years, so films are matched by those: in the
// catalogue first, then on TMDB, where Letterboxd gets its titles from.

const FILES = ["watched.csv", "ratings.csv", "diary.csv", "likes/films.csv"];

// readExport merges the export's lists into one entry per film. profile.csv
// and reviews are never read.
export async function readExport(zip: Uint8Array): Promise<LetterboxdFilm[]> {
  const files = await unzip(zip, FILES);
  if (!files.has("watched.csv")) throw new Error("This isn't a Letterboxd export: it has no watched.csv.");
  const films = new Map<string, LetterboxdFilm>();
  const each = (file: string, need: string[], fn: (row: Record<string, string>, film: LetterboxdFilm) => void) => {
    const text = files.get(file);
    if (text === undefined) return;
    const rows = parse(text, { skipFirstRow: true }) as Record<string, string>[];
    const missing = need.filter((c) => rows.length > 0 && !(c in rows[0]));
    if (missing.length > 0) {
      throw new Error(`${file} has no ${missing.join(" or ")} column; has Letterboxd changed it?`);
    }
    for (const row of rows) {
      const uri = row["Letterboxd URI"]?.trim(), name = row.Name?.trim();
      if (!uri || !name) continue;
      // diary rows have their own address, so files are joined on name and year
      const key = `${name}\u0000${row.Year}`;
      let film = films.get(key);
      if (!film) {
        const year = /^\d{4}$/.test(row.Year ?? "") ? Number(row.Year) : null;
        films.set(key, film = { uri, name, year, rating: null, liked: false, lastWatched: null });
      }
      fn(row, film);
    }
  };
  const columns = ["Name", "Year", "Letterboxd URI"];
  each("watched.csv", columns, () => {});
  each("ratings.csv", [...columns, "Rating"], (row, f) => {
    const r = Number(row.Rating);
    if (r > 0 && r <= 5) f.rating = r;
  });
  each("likes/films.csv", columns, (_, f) => f.liked = true);
  each("diary.csv", [...columns, "Watched Date"], (row, f) => {
    const d = row["Watched Date"];
    if (/^\d{4}-\d{2}-\d{2}$/.test(d) && (f.lastWatched === null || d > f.lastWatched)) f.lastWatched = d;
  });
  return [...films.values()];
}

// norm makes titles comparable: no accents, case, punctuation, spaces or
// leading article ("Mind Killer" is IMDb's "Mindkiller").
export function norm(title: string): string {
  return title.normalize("NFKD").replace(/\p{M}/gu, "").toLowerCase().replace(/&/g, " and ")
    .replace(/[^\p{L}\p{N}]+/gu, " ").trim().replace(/^(the|a|an) /, "").replaceAll(" ", "");
}

export interface Titled {
  id: number;
  title: string;
  originalTitle: string;
  year: number | null;
  votes: number;
}

// Matcher finds a film by title and year: the same year first, then one year
// either side, as festival and release years differ. When several fit, the
// best known wins only if it's far better known.
export class Matcher {
  #by = new Map<string, Titled[]>();

  constructor(movies: Iterable<Titled>) {
    for (const m of movies) {
      for (const t of new Set([norm(m.title), norm(m.originalTitle)])) {
        const list = this.#by.get(t) ?? [];
        list.push(m);
        this.#by.set(t, list);
      }
    }
  }

  match(name: string, year: number | null): number | undefined {
    const all = this.#by.get(norm(name)) ?? [];
    if (year === null) return clearWinner(all);
    for (const gap of [0, 1]) {
      const fits = all.filter((m) => m.year !== null && Math.abs(m.year - year) === gap);
      if (fits.length > 0) return clearWinner(fits);
    }
    return undefined;
  }
}

function clearWinner(movies: Titled[]): number | undefined {
  const [a, b] = [...movies].sort((x, y) => y.votes - x.votes);
  return a && (!b || a.votes >= 10 * b.votes) ? a.id : undefined;
}

export interface TmdbOptions {
  token: string;
  base?: string;
}

// findOnTmdb looks a film up by Letterboxd's title and year, and returns its
// IMDb id as a number.
export async function findOnTmdb(name: string, year: number | null, opts: TmdbOptions): Promise<number | undefined> {
  const base = opts.base ?? "https://api.themoviedb.org/3";
  const get = async (path: string) => {
    const resp = await fetch(base + path, {
      headers: { Authorization: `Bearer ${opts.token}`, Accept: "application/json" },
      signal: AbortSignal.timeout(15_000),
    });
    if (resp.status === 401) throw new BadToken("TMDB refused the token");
    if (!resp.ok) throw new Error(`TMDB: HTTP ${resp.status}`);
    return await resp.json();
  };
  const search = async (withYear: boolean) => {
    const q = new URLSearchParams({ query: name, include_adult: "false" });
    if (withYear && year !== null) q.set("primary_release_year", String(year));
    // deno-lint-ignore no-explicit-any
    return ((await get(`/search/movie?${q}`)).results ?? []) as any[];
  };
  const released = (r: { release_date?: string }) => Number(r.release_date?.slice(0, 4)) || null;
  const named = (r: { title?: string; original_title?: string }) =>
    norm(r.title ?? "") === norm(name) || norm(r.original_title ?? "") === norm(name);

  let hit = year === null ? undefined : (await search(true)).find(named);
  if (!hit) {
    hit = (await search(false)).find((r) =>
      named(r) && (year === null || (released(r) !== null && Math.abs(released(r)! - year) <= 1))
    );
  }
  if (!hit) return undefined;
  const imdb = (await get(`/movie/${Number(hit.id)}`)).imdb_id;
  return typeof imdb === "string" && /^tt\d+$/.test(imdb) ? Number(imdb.slice(2)) : undefined;
}

export class BadToken extends Error {}

export interface Summary {
  films: number;
  matched: number; // in the catalogue and counted as seen
  waiting: number; // found, but not in the catalogue yet
  open: number; // not found: for the user to check
  skipped: number;
}

export interface ImportOptions {
  user: UserData;
  movies: Titled[]; // the catalogue
  tmdb?: TmdbOptions;
}

// importLetterboxd replaces the previous import. Matches made or skipped by
// hand, and TMDB's answers, carry over; films marked in the app keep their
// "liked".
export async function importLetterboxd(zip: Uint8Array, opts: ImportOptions): Promise<Summary> {
  const films = await readExport(zip);
  const before = new Map(opts.user.letterboxd().map((e) => [e.uri, e]));
  const matcher = new Matcher(opts.movies);
  const entries = films.map((f) => {
    const old = before.get(f.uri);
    if (old && old.how !== "auto" && old.how !== "open") return { ...f, movieId: old.movieId, how: old.how };
    const id = matcher.match(f.name, f.year);
    return { ...f, movieId: id ?? null, how: id === undefined ? "open" as const : "auto" as const };
  });

  const ask = entries.filter((e) => e.how === "open");
  if (opts.tmdb && ask.length > 0) {
    let next = 0, stop = false;
    const work = async () => {
      while (next < ask.length && !stop) {
        const e = ask[next++];
        try {
          const id = await findOnTmdb(e.name, e.year, opts.tmdb!);
          if (id !== undefined) Object.assign(e, { movieId: id, how: "tmdb" });
        } catch (err) {
          if (err instanceof BadToken) stop = true;
          log.warn("letterboxd: tmdb lookup failed", { err: String(err) });
        }
      }
    };
    await Promise.all(Array.from({ length: 4 }, work));
  }

  opts.user.saveLetterboxd(entries);
  return summarize(opts.user, new Set(opts.movies.map((m) => m.id)));
}

export function summarize(user: UserData, catalogue: Set<number>): Summary {
  const s: Summary = { films: 0, matched: 0, waiting: 0, open: 0, skipped: 0 };
  for (const e of user.letterboxd()) {
    s.films++;
    if (e.how === "skipped") s.skipped++;
    else if (e.movieId === null) s.open++;
    else if (catalogue.has(e.movieId)) s.matched++;
    else s.waiting++;
  }
  return s;
}
