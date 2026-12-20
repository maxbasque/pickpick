import { DatabaseSync } from "node:sqlite";
import { dirname } from "@std/path";

export interface Movie {
  tconst: string;
  title: string;
  originalTitle: string;
  year: number | null;
}

// Catalogue is the movie database.
export class Catalogue {
  #db: DatabaseSync;

  constructor(path: string) {
    if (path !== ":memory:") Deno.mkdirSync(dirname(path), { recursive: true });
    this.#db = new DatabaseSync(path);
    this.#db.exec("PRAGMA busy_timeout = 5000");
  }

  // create builds the schema and fills it, unless that was already done. It is
  // one transaction, so a crash or a second window never sees half a database.
  create(movies: Movie[]) {
    this.#db.exec("BEGIN IMMEDIATE");
    try {
      const exists = this.#db.prepare("SELECT 1 FROM sqlite_master WHERE name = 'movie'").get();
      if (!exists) {
        this.#db.exec(Deno.readTextFileSync(new URL("./schema.sql", import.meta.url)));
        const insert = this.#db.prepare("INSERT INTO movie (tconst, title, original_title, year) VALUES (?, ?, ?, ?)");
        for (const m of movies) insert.run(m.tconst, m.title, m.originalTitle, m.year);
        this.#db.exec("INSERT INTO movie_fts (movie_fts) VALUES ('rebuild')");
      }
      this.#db.exec("COMMIT");
    } catch (err) {
      this.#db.exec("ROLLBACK");
      throw err;
    }
  }

  // search finds movies whose title contains every word of q.
  search(q: string, limit = 20): Movie[] {
    const words = q.split(/\s+/).filter((w) => w !== "");
    if (words.length === 0) return [];
    const cols = "m.tconst, m.title, m.original_title AS originalTitle, m.year";
    // a trigram index can't look up anything under three characters
    const long = words.filter((w) => [...w].length >= 3);
    const short = words.filter((w) => [...w].length < 3);
    const where = short.map(() => `(m.title LIKE ? ESCAPE '\\' OR m.original_title LIKE ? ESCAPE '\\')`);
    const args: (string | number)[] = [];
    let from = "movie m";
    let order = "length(m.title), m.title";
    if (long.length > 0) {
      from = "movie_fts JOIN movie m ON m.id = movie_fts.rowid";
      where.unshift("movie_fts MATCH ?");
      args.push(long.map((w) => `"${w.replaceAll('"', '""')}"`).join(" AND "));
      order = "rank, " + order;
    }
    for (const w of short) {
      const like = `%${w.replace(/[\\%_]/g, "\\$&")}%`;
      args.push(like, like);
    }
    const sql = `SELECT ${cols} FROM ${from} WHERE ${where.join(" AND ")} ORDER BY ${order} LIMIT ?`;
    return this.#db.prepare(sql).all(...args, limit) as unknown as Movie[];
  }

  count(): number {
    return (this.#db.prepare("SELECT count(*) AS n FROM movie").get() as { n: number }).n;
  }

  close() {
    this.#db.close();
  }
}
