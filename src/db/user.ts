import { DatabaseSync } from "node:sqlite";
import { dirname } from "@std/path";
import type { Seen } from "../core/types.ts";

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
    `);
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
  restoreDismissed() {
    this.#db.exec("DELETE FROM dismissed");
  }

  close() {
    this.#db.close();
  }
}
