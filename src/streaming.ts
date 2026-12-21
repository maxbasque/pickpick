import { DatabaseSync } from "node:sqlite";
import { dirname } from "@std/path";
import { log } from "./log.ts";

// What's on the user's streaming services, from TMDB's watch-provider data,
// which comes from JustWatch: pages showing it must credit JustWatch. Each
// chosen service's whole catalogue for the region is listed with TMDB's
// discover search, so filtering needs no lookups per movie. It's renewed
// weekly; availability changes too often to keep it longer.

export const REFRESH_DAYS = 7;
const MAX_AGE_DAYS = 150; // TMDB's terms: six months at most
const MAX_PAGE = 500; // TMDB's discover stops there

export interface Service {
  id: number;
  name: string;
  logo: string | null; // path on TMDB's image server
}

export interface Region {
  code: string; // ISO 3166-1
  name: string;
}

// The best-known services first, as their names appear on TMDB; the rest
// follow by name.
const POPULAR = [
  "Netflix",
  "Amazon Prime Video",
  "Disney Plus",
  "Crave",
  "Apple TV",
  "Paramount Plus",
  "Max",
  "Hulu",
  "Peacock",
  "MUBI",
  "Criterion Channel",
  "CBC Gem",
  "Tubi TV",
  "Plex",
  "Pluto TV",
  "Kanopy",
  "Hoopla",
  "Shudder",
  "Hollywood Suite",
  "BritBox",
];

export function popularFirst<T extends { name: string }>(list: T[]): { popular: T[]; rest: T[] } {
  const rank = (s: T) => POPULAR.indexOf(s.name);
  return {
    popular: list.filter((s) => rank(s) >= 0).sort((a, b) => rank(a) - rank(b)),
    rest: list.filter((s) => rank(s) < 0).sort((a, b) => a.name.localeCompare(b.name)),
  };
}

export class StreamingDb {
  #db: DatabaseSync;

  constructor(path: string) {
    if (path !== ":memory:") Deno.mkdirSync(dirname(path), { recursive: true });
    this.#db = new DatabaseSync(path);
    this.#db.exec(`
      PRAGMA busy_timeout = 5000;
      PRAGMA journal_mode = WAL;
      CREATE TABLE IF NOT EXISTS region (code TEXT PRIMARY KEY, name TEXT NOT NULL) STRICT;
      CREATE TABLE IF NOT EXISTS service (
        region TEXT NOT NULL, id INTEGER NOT NULL, name TEXT NOT NULL, logo TEXT,
        PRIMARY KEY (region, id)
      ) STRICT;
      CREATE TABLE IF NOT EXISTS stream (
        region TEXT NOT NULL, service_id INTEGER NOT NULL, movie_id INTEGER NOT NULL,
        PRIMARY KEY (region, service_id, movie_id)
      ) STRICT, WITHOUT ROWID;
      CREATE TABLE IF NOT EXISTS fetched (
        region TEXT NOT NULL, service_id INTEGER NOT NULL, at INTEGER NOT NULL,
        PRIMARY KEY (region, service_id)
      ) STRICT;
      CREATE TABLE IF NOT EXISTS listed (what TEXT PRIMARY KEY, at INTEGER NOT NULL) STRICT;
    `);
    this.expire();
  }

  expire(now = Date.now()) {
    const old = now - MAX_AGE_DAYS * 864e5;
    for (const r of this.#db.prepare("SELECT region, service_id FROM fetched WHERE at < ?").all(old)) {
      this.#db.prepare("DELETE FROM stream WHERE region = ? AND service_id = ?").run(r.region, r.service_id);
    }
    this.#db.prepare("DELETE FROM fetched WHERE at < ?").run(old);
  }

  regions(): Region[] {
    return this.#db.prepare("SELECT code, name FROM region ORDER BY name").all() as unknown as Region[];
  }
  services(region: string): Service[] {
    return this.#db.prepare("SELECT id, name, logo FROM service WHERE region = ? ORDER BY name").all(
      region,
    ) as unknown as Service[];
  }
  // listedAt says when a list (regions, or one region's services) was fetched.
  listedAt(what: string): number | undefined {
    return this.#db.prepare("SELECT at FROM listed WHERE what = ?").get(what)?.at as number | undefined;
  }
  saveRegions(list: Region[], now = Date.now()) {
    this.#tx(() => {
      this.#db.exec("DELETE FROM region");
      for (const r of list) this.#db.prepare("INSERT INTO region (code, name) VALUES (?, ?)").run(r.code, r.name);
      this.#db.prepare("INSERT OR REPLACE INTO listed (what, at) VALUES ('regions', ?)").run(now);
    });
  }
  saveServices(region: string, list: Service[], now = Date.now()) {
    this.#tx(() => {
      this.#db.prepare("DELETE FROM service WHERE region = ?").run(region);
      for (const s of list) {
        this.#db.prepare("INSERT OR IGNORE INTO service (region, id, name, logo) VALUES (?, ?, ?, ?)")
          .run(region, s.id, s.name, s.logo);
      }
      this.#db.prepare("INSERT OR REPLACE INTO listed (what, at) VALUES (?, ?)").run("services:" + region, now);
    });
  }

  fetchedAt(region: string, service: number): number | undefined {
    return this.#db.prepare("SELECT at FROM fetched WHERE region = ? AND service_id = ?").get(region, service)
      ?.at as number | undefined;
  }
  replace(region: string, service: number, movies: Iterable<number>, now = Date.now()) {
    this.#tx(() => {
      this.#db.prepare("DELETE FROM stream WHERE region = ? AND service_id = ?").run(region, service);
      const insert = this.#db.prepare("INSERT OR IGNORE INTO stream (region, service_id, movie_id) VALUES (?, ?, ?)");
      for (const m of movies) insert.run(region, service, m);
      this.#db.prepare("INSERT OR REPLACE INTO fetched (region, service_id, at) VALUES (?, ?, ?)").run(
        region,
        service,
        now,
      );
    });
  }

  // movies is everything on any of the services.
  movies(region: string, services: number[]): Set<number> {
    if (services.length === 0) return new Set();
    return new Set(
      this.#db.prepare(
        `SELECT DISTINCT movie_id FROM stream WHERE region = ? AND service_id IN (${
          services.map(() => "?").join(",")
        })`,
      ).all(region, ...services).map((r) => r.movie_id as number),
    );
  }
  // on says which of the services each movie is on.
  on(region: string, services: number[], movies: number[]): Map<number, Service[]> {
    const out = new Map<number, Service[]>();
    if (services.length === 0 || movies.length === 0) return out;
    const rows = this.#db.prepare(
      `SELECT movie_id, service.id, name, logo FROM stream JOIN service ON service.region = stream.region AND service.id = service_id
       WHERE stream.region = ? AND service_id IN (${services.map(() => "?").join(",")})
       AND movie_id IN (${movies.map(() => "?").join(",")})`,
    ).all(region, ...services, ...movies);
    for (const r of rows) {
      const list = out.get(r.movie_id as number) ?? [];
      list.push({ id: r.id as number, name: r.name as string, logo: r.logo as string | null });
      out.set(r.movie_id as number, list);
    }
    // in the order the user's services are listed
    for (const list of out.values()) list.sort((a, b) => services.indexOf(a.id) - services.indexOf(b.id));
    return out;
  }

  close() {
    this.#db.close();
  }

  #tx(fn: () => void) {
    this.#db.exec("BEGIN");
    try {
      fn();
      this.#db.exec("COMMIT");
    } catch (err) {
      this.#db.exec("ROLLBACK");
      throw err;
    }
  }
}

// ---- asking TMDB ----

export interface TmdbOptions {
  token: string;
  base?: string;
  perSecond?: number;
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

// Tmdb is a small client: it keeps under the rate limit and retries.
export class Tmdb {
  #slot = 0;
  constructor(readonly opts: TmdbOptions) {}

  async get(path: string, params: Record<string, string | number> = {}): Promise<unknown> {
    const url = new URL((this.opts.base ?? "https://api.themoviedb.org/3") + path);
    for (const [k, v] of Object.entries(params)) url.searchParams.set(k, String(v));
    for (let attempt = 1;; attempt++) {
      this.#slot = Math.max(this.#slot + 1000 / (this.opts.perSecond ?? 35), Date.now());
      await sleep(this.#slot - Date.now());
      let problem: string;
      try {
        const resp = await fetch(url, {
          headers: { Authorization: `Bearer ${this.opts.token}`, Accept: "application/json" },
          signal: AbortSignal.timeout(20_000),
        });
        if (resp.ok) return await resp.json();
        await resp.body?.cancel();
        if (resp.status === 401) throw new Error("TMDB refused the token");
        problem = `HTTP ${resp.status}`;
        if (resp.status === 429) await sleep(1000 * Math.min(30, Number(resp.headers.get("retry-after")) || 2));
      } catch (err) {
        if (err instanceof Error && err.message === "TMDB refused the token") throw err;
        problem = err instanceof Error ? err.message : String(err);
      }
      if (attempt === 5) throw new Error(`TMDB: ${problem}`);
      log.warn("tmdb retry", { path, problem });
      await sleep(500 * 2 ** attempt);
    }
  }
}

// deno-lint-ignore no-explicit-any
type Json = any;

export async function fetchRegions(tmdb: Tmdb): Promise<Region[]> {
  const data: Json = await tmdb.get("/watch/providers/regions", { language: "en-US" });
  return (data.results ?? []).map((r: Json) => ({ code: String(r.iso_3166_1), name: String(r.english_name) }))
    .filter((r: Region) => /^[A-Z]{2}$/.test(r.code));
}

export async function fetchServices(tmdb: Tmdb, region: string): Promise<Service[]> {
  const data: Json = await tmdb.get("/watch/providers/movie", { watch_region: region, language: "en-US" });
  return (data.results ?? []).map((p: Json) => ({
    id: Number(p.provider_id),
    name: String(p.provider_name),
    logo: typeof p.logo_path === "string" ? p.logo_path : null,
  }));
}

// fetchCatalogue lists the TMDB ids of every movie a service streams in a
// region, by subscription or free. Discover stops at page 500, so a long list
// is fetched in slices of release dates.
export async function fetchCatalogue(
  tmdb: Tmdb,
  region: string,
  service: number,
  onPage: (pages: number) => void = () => {},
  maxPage = MAX_PAGE,
): Promise<Set<number>> {
  const ids = new Set<number>();
  let pages = 0;
  const page = async (n: number, from?: string, to?: string): Promise<number> => {
    const data: Json = await tmdb.get("/discover/movie", {
      watch_region: region,
      with_watch_providers: service,
      with_watch_monetization_types: "flatrate|free|ads",
      include_adult: "false",
      sort_by: "popularity.desc",
      page: n,
      ...(from ? { "primary_release_date.gte": from } : {}),
      ...(to ? { "primary_release_date.lte": to } : {}),
    });
    for (const m of data.results ?? []) ids.add(Number(m.id));
    onPage(++pages);
    return Number(data.total_pages ?? 0);
  };
  const slice = async (from?: number, to?: number) => {
    const date = (y: number | undefined, end: boolean) =>
      y === undefined ? undefined : `${y}-${end ? "12-31" : "01-01"}`;
    const total = await page(1, date(from, false), date(to, true));
    if (total > maxPage) {
      const lo = from ?? 1870, hi = to ?? new Date().getFullYear() + 2;
      if (hi > lo) {
        const mid = Math.floor((lo + hi) / 2);
        await slice(lo, mid);
        await slice(mid + 1, hi);
        return;
      }
    }
    const rest = Array.from({ length: Math.min(total, maxPage) - 1 }, (_, i) => i + 2);
    // a few pages at once; the client keeps the pace
    for (let i = 0; i < rest.length; i += 8) {
      await Promise.all(rest.slice(i, i + 8).map((n) => page(n, date(from, false), date(to, true))));
    }
  };
  await slice();
  return ids;
}
