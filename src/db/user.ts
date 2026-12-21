import { DatabaseSync } from "node:sqlite";
import { dirname } from "@std/path";
import type { Seen } from "../core/types.ts";

// A film from a Letterboxd export. Ratings are Letterboxd's, out of 5.
export interface LetterboxdFilm {
  uri: string;
  name: string;
  year: number | null;
  rating: number | null;
  liked: boolean;
  lastWatched: string | null;
}

// How a film was matched: auto (title and year), tmdb, by hand (manual), not
// yet (open), or never (skipped).
export type How = "auto" | "tmdb" | "manual" | "open" | "skipped";

export interface LetterboxdEntry extends LetterboxdFilm {
  movieId: number | null; // may not be in the catalogue yet
  how: How;
}

// UserData is what the user told us: movies seen, and ones never to suggest.
// It lives apart from the catalogue, which the ingest replaces wholesale.
export class UserData {
  #db: DatabaseSync;

  constructor(path: string) {
    if (path !== ":memory:") Deno.mkdirSync(dirname(path), { recursive: true });
    this.#db = new DatabaseSync(path);
    this.#db.exec(`
      PRAGMA busy_timeout = 5000;
      PRAGMA journal_mode = WAL;
      CREATE TABLE IF NOT EXISTS seen (
        movie_id     INTEGER PRIMARY KEY,
        liked        INTEGER NOT NULL DEFAULT 0,
        rating       REAL,
        last_watched TEXT,
        source       TEXT NOT NULL CHECK (source IN ('manual', 'letterboxd'))
      ) STRICT;
      CREATE TABLE IF NOT EXISTS dismissed (movie_id INTEGER PRIMARY KEY, at TEXT NOT NULL) STRICT;
      CREATE TABLE IF NOT EXISTS letterboxd (
        uri          TEXT PRIMARY KEY,
        name         TEXT NOT NULL,
        year         INTEGER,
        rating       REAL,
        liked        INTEGER NOT NULL,
        last_watched TEXT,
        movie_id     INTEGER,
        how          TEXT NOT NULL CHECK (how IN ('auto', 'tmdb', 'manual', 'open', 'skipped'))
      ) STRICT;
      CREATE TABLE IF NOT EXISTS setting (key TEXT PRIMARY KEY, value TEXT NOT NULL) STRICT;
    `);
  }

  // ---- settings ----

  // streaming is the user's region and services, in the order they're listed.
  streaming(): { region: string; services: number[] } {
    const get = (k: string) =>
      this.#db.prepare("SELECT value FROM setting WHERE key = ?").get(k)?.value as string | undefined;
    return {
      region: get("streaming.region") ?? "CA",
      services: (get("streaming.services") ?? "").split(",").filter((s) => /^\d+$/.test(s)).map(Number),
    };
  }
  setStreaming(region: string, services: number[]) {
    const set = this.#db.prepare("INSERT OR REPLACE INTO setting (key, value) VALUES (?, ?)");
    set.run("streaming.region", region);
    set.run("streaming.services", services.join(","));
  }

  seen(): Map<number, Seen> {
    const rows = this.#db.prepare("SELECT movie_id, liked, rating, last_watched FROM seen").all();
    return new Map(rows.map((r) => [r.movie_id as number, {
      liked: r.liked === 1,
      rating: r.rating as number | null,
      lastWatched: r.last_watched as string | null,
    }]));
  }

  // markSeen records a choice made in the app, keeping any rating or date an
  // import brought.
  markSeen(movie: number, liked: boolean) {
    this.#db.prepare(
      `INSERT INTO seen (movie_id, liked, source) VALUES (?, ?, 'manual')
       ON CONFLICT (movie_id) DO UPDATE SET liked = excluded.liked, source = 'manual'`,
    ).run(movie, liked ? 1 : 0);
  }
  unmarkSeen(movie: number) {
    this.#db.prepare("DELETE FROM seen WHERE movie_id = ?").run(movie);
  }

  dismissed(): number[] {
    return this.#db.prepare("SELECT movie_id FROM dismissed").all().map((r) => r.movie_id as number);
  }
  dismiss(movie: number) {
    this.#db.prepare("INSERT OR IGNORE INTO dismissed (movie_id, at) VALUES (?, ?)")
      .run(movie, new Date().toISOString());
  }
  undismiss(movie: number) {
    this.#db.prepare("DELETE FROM dismissed WHERE movie_id = ?").run(movie);
  }
  restoreDismissed() {
    this.#db.exec("DELETE FROM dismissed");
  }

  // ---- Letterboxd ----

  letterboxd(): LetterboxdEntry[] {
    return this.#db.prepare("SELECT * FROM letterboxd ORDER BY name, year").all().map((r) => ({
      uri: r.uri as string,
      name: r.name as string,
      year: r.year as number | null,
      rating: r.rating as number | null,
      liked: r.liked === 1,
      lastWatched: r.last_watched as string | null,
      movieId: r.movie_id as number | null,
      how: r.how as How,
    }));
  }

  // saveLetterboxd replaces the last import and what it said was seen.
  saveLetterboxd(entries: LetterboxdEntry[]) {
    this.#write(() => {
      this.#db.exec("DELETE FROM letterboxd");
      const add = this.#db.prepare(
        `INSERT OR REPLACE INTO letterboxd (uri, name, year, rating, liked, last_watched, movie_id, how)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
      );
      for (const e of entries) {
        add.run(e.uri, e.name, e.year, e.rating, e.liked ? 1 : 0, e.lastWatched, e.movieId, e.how);
      }
    });
  }

  // matchLetterboxd sets a film's movie by hand; skipped and open take it away.
  matchLetterboxd(uri: string, movieId: number | null, how: "manual" | "skipped" | "open") {
    this.#write(() => {
      this.#db.prepare("UPDATE letterboxd SET movie_id = ?, how = ? WHERE uri = ?").run(movieId, how, uri);
    });
  }

  // #write runs a change to the import and then brings the seen list in line:
  // Letterboxd's rows are rebuilt; on rows marked in the app, Letterboxd only
  // adds a rating and a date.
  #write(change: () => void) {
    this.#db.exec("BEGIN");
    try {
      change();
      this.#db.exec(`
        DELETE FROM seen WHERE source = 'letterboxd';
        INSERT INTO seen (movie_id, liked, rating, last_watched, source)
          SELECT movie_id, max(liked), max(rating) * 2, max(last_watched), 'letterboxd'
          FROM letterboxd WHERE movie_id IS NOT NULL AND how != 'skipped' GROUP BY movie_id
          ON CONFLICT (movie_id) DO UPDATE SET
            rating = coalesce(excluded.rating, seen.rating),
            last_watched = max(coalesce(seen.last_watched, ''), coalesce(excluded.last_watched, ''));
        UPDATE seen SET last_watched = NULL WHERE last_watched = '';
      `);
      this.#db.exec("COMMIT");
    } catch (err) {
      this.#db.exec("ROLLBACK");
      throw err;
    }
  }

  close() {
    this.#db.close();
  }
}
