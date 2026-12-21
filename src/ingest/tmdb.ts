import { DatabaseSync } from "node:sqlite";
import { dirname } from "@std/path";
import { imdbId } from "../db/catalogue.ts";
import { log } from "../log.ts";

// TMDB has no bulk download with genres and keywords, so movies are fetched
// one by one and kept in a cache of their own: it survives catalogue rebuilds,
// and an interrupted run picks up where it stopped.

// TMDB's terms allow keeping its data for at most six months.
export const MAX_AGE_DAYS = 150;

export interface TmdbMovie {
  tmdbId: number;
  genres: string[];
  keywords: string[];
  poster: string | null;
  overview: string;
  language: string | null; // ISO 639-1 of the original version; TMDB says cn for Cantonese
  countries: string[]; // ISO 3166-1, where it's from
}

export class TmdbCache {
  #db: DatabaseSync;

  constructor(path: string) {
    if (path !== ":memory:") Deno.mkdirSync(dirname(path), { recursive: true });
    this.#db = new DatabaseSync(path);
    this.#db.exec(`
      PRAGMA busy_timeout = 5000;
      PRAGMA journal_mode = WAL;
      PRAGMA synchronous = NORMAL;
      CREATE TABLE IF NOT EXISTS movie (
        id         INTEGER PRIMARY KEY, -- IMDb's
        fetched_at INTEGER NOT NULL,    -- ms
        data       TEXT                 -- NULL: TMDB doesn't know it
      ) STRICT;
    `);
  }

  expire(now = Date.now()) {
    this.#db.prepare("DELETE FROM movie WHERE fetched_at < ?").run(now - MAX_AGE_DAYS * 864e5);
  }
  put(id: number, movie: TmdbMovie | null, now = Date.now()) {
    this.#db.prepare("INSERT OR REPLACE INTO movie (id, fetched_at, data) VALUES (?, ?, ?)")
      .run(id, now, movie && JSON.stringify(movie));
  }
  // missing lists the ids not looked up yet, or looked up before the cache
  // kept language and country.
  missing(ids: number[]): number[] {
    const have = new Set(
      this.#db.prepare(`SELECT id FROM movie WHERE data IS NULL OR data LIKE '%"language":%'`).all()
        .map((r) => r.id as number),
    );
    return ids.filter((id) => !have.has(id));
  }
  *all(): Iterable<[number, TmdbMovie]> {
    for (const r of this.#db.prepare("SELECT id, data FROM movie WHERE data IS NOT NULL").iterate()) {
      yield [r.id as number, JSON.parse(r.data as string)];
    }
  }
  oldest(): Date | undefined {
    const t = this.#db.prepare("SELECT min(fetched_at) AS t FROM movie").get()!.t as number | null;
    return t === null ? undefined : new Date(t);
  }
  close() {
    this.#db.close();
  }
}

export interface FetchOptions {
  token: string;
  perSecond?: number;
  base?: string;
  onProgress?: (done: number, total: number) => void;
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

// fetchMissing looks up every movie the cache lacks, in the order given. It
// stays under TMDB's limit of roughly 40 requests a second.
export async function fetchMissing(cache: TmdbCache, ids: number[], opts: FetchOptions): Promise<number> {
  const todo = cache.missing(ids);
  const gap = 1000 / (opts.perSecond ?? 35);
  let next = 0, done = 0, slot = Date.now();
  let failure: unknown;
  const work = async () => {
    while (next < todo.length && failure === undefined) {
      const id = todo[next++];
      slot = Math.max(slot + gap, Date.now());
      await sleep(slot - Date.now());
      try {
        cache.put(id, await lookUp(id, opts));
      } catch (err) {
        failure ??= err;
        return;
      }
      if (++done % 100 === 0) opts.onProgress?.(done, todo.length);
    }
  };
  await Promise.all(Array.from({ length: 16 }, work));
  if (failure !== undefined) throw failure;
  return done;
}

async function lookUp(id: number, opts: FetchOptions): Promise<TmdbMovie | null> {
  const url = `${opts.base ?? "https://api.themoviedb.org/3"}/movie/${imdbId(id)}?append_to_response=keywords`;
  for (let attempt = 1;; attempt++) {
    let problem: string;
    try {
      const resp = await fetch(url, {
        headers: { Authorization: `Bearer ${opts.token}`, Accept: "application/json" },
        signal: AbortSignal.timeout(20_000),
      });
      if (resp.ok) return trim(await resp.json());
      await resp.body?.cancel();
      if (resp.status === 404) return null;
      if (resp.status === 401) throw new BadToken("TMDB refused the token in secrets.yaml");
      problem = `HTTP ${resp.status}`;
      if (resp.status === 429) await sleep(1000 * Math.min(30, Number(resp.headers.get("retry-after")) || 2));
    } catch (err) {
      if (err instanceof BadToken) throw err;
      problem = err instanceof Error ? err.message : String(err);
    }
    if (attempt === 6) throw new Error(`TMDB: ${problem}`);
    log.warn("tmdb retry", { movie: id, problem });
    await sleep(500 * 2 ** attempt);
  }
}

class BadToken extends Error {}

const codes = (list: unknown): string[] =>
  Array.isArray(list) ? [...new Set(list.filter((c) => typeof c === "string" && /^[A-Z]{2}$/.test(c)))] : [];

// deno-lint-ignore no-explicit-any
function trim(m: any): TmdbMovie {
  const names = (list: unknown) => (Array.isArray(list) ? list.map((x) => String(x.name)) : []);
  return {
    tmdbId: m.id,
    genres: names(m.genres),
    keywords: names(m.keywords?.keywords).map((k) => k.trim().toLowerCase()),
    poster: typeof m.poster_path === "string" ? m.poster_path : null,
    overview: typeof m.overview === "string" ? m.overview : "",
    language: typeof m.original_language === "string" && /^[a-z]{2}$/.test(m.original_language) &&
        m.original_language !== "xx"
      ? m.original_language
      : null,
    countries: codes(m.origin_country).length > 0 ? codes(m.origin_country) : codes(
      Array.isArray(m.production_countries)
        ? m.production_countries.map((c: { iso_3166_1?: unknown }) => c.iso_3166_1)
        : [],
    ),
  };
}
