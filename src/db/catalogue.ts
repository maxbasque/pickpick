import { DatabaseSync } from "node:sqlite";

// SCHEMA_VERSION goes up whenever schema.sql changes; an older file has to be
// rebuilt by the ingest.
export const SCHEMA_VERSION = 3;

export interface Movie {
  id: number;
  title: string;
  originalTitle: string;
  year: number | null;
}

export interface Person {
  id: number;
  name: string;
}

// imdbId turns our numeric movie id back into IMDb's.
export function imdbId(id: number): string {
  return "tt" + String(id).padStart(7, "0");
}

export class NoCatalogue extends Error {}

// Catalogue reads the movie database.
export class Catalogue {
  readonly db: DatabaseSync;

  constructor(path: string) {
    try {
      Deno.statSync(path);
    } catch (err) {
      if (err instanceof Deno.errors.NotFound) throw new NoCatalogue("There is no movie catalogue yet.");
      throw err;
    }
    this.db = new DatabaseSync(path, { readOnly: true });
    const { user_version: v } = this.db.prepare("PRAGMA user_version").get() as { user_version: number };
    if (v !== SCHEMA_VERSION) {
      this.db.close();
      throw new NoCatalogue("The movie catalogue was built by another version of PickPick.");
    }
  }

  // search finds movies whose title contains every word of q: exact titles
  // first, then titles with a word starting with q, the best known leading.
  search(q: string, limit = 20): Movie[] {
    return this.#match("movie", ["title", "original_title"], "votes", q, limit).map((r) => ({
      id: r.id,
      title: r.title,
      originalTitle: r.original_title,
      year: r.year,
    }));
  }

  searchPeople(q: string, limit = 20): Person[] {
    return this.#match("person", ["name"], "weight", q, limit).map(({ id, name }) => ({ id, name }));
  }

  // deno-lint-ignore no-explicit-any
  #match(table: string, columns: string[], weight: string, q: string, limit: number): any[] {
    const words = q.split(/\s+/).filter((w) => w !== "");
    if (words.length === 0) return [];
    // a trigram index can't look up anything under three characters
    const long = words.filter((w) => [...w].length >= 3);
    const like = (w: string) => w.replace(/[\\%_]/g, "\\$&");
    const where: string[] = [];
    const args: (string | number)[] = [];
    let from = `${table} t`;
    if (long.length > 0) {
      from = `${table}_fts JOIN ${table} t ON t.id = ${table}_fts.rowid`;
      where.push(`${table}_fts MATCH ?`);
      args.push(long.map((w) => `"${w.replaceAll('"', '""')}"`).join(" AND "));
    }
    for (const w of words.filter((w) => !long.includes(w))) {
      where.push("(" + columns.map((c) => `t.${c} LIKE ? ESCAPE '\\'`).join(" OR ") + ")");
      for (const _ of columns) args.push(`%${like(w)}%`);
    }
    const whole = like(words.join(" "));
    const first = `t.${columns[0]}`;
    const sql = `SELECT t.* FROM ${from} WHERE ${where.join(" AND ")}
      ORDER BY ${first} LIKE ? ESCAPE '\\' DESC,
        (${first} LIKE ? ESCAPE '\\' OR ${first} LIKE ? ESCAPE '\\') DESC, t.${weight} DESC LIMIT ?`;
    return this.db.prepare(sql).all(...args, whole, whole + "%", "% " + whole + "%", limit);
  }

  // searchTags finds tags containing q, the most used first.
  searchTags(q: string, limit: number): string[] {
    const like = `%${q.replace(/[\\%_]/g, "\\$&")}%`;
    return this.db.prepare(
      "SELECT name FROM tag WHERE name LIKE ? ESCAPE '\\' ORDER BY genome_col IS NULL, movies DESC LIMIT ?",
    ).all(like, limit).map((r) => r.name as string);
  }

  movie(id: number): Movie | undefined {
    return this.db.prepare(
      "SELECT id, title, original_title AS originalTitle, year FROM movie WHERE id = ?",
    ).get(id) as unknown as Movie | undefined;
  }
  // titles lists every movie, for matching imported lists.
  titles(): { id: number; title: string; originalTitle: string; year: number | null; votes: number }[] {
    return this.db.prepare("SELECT id, title, original_title AS originalTitle, year, votes FROM movie").all() as // deno-lint-ignore no-explicit-any
    any[];
  }

  // languages and countries list what the catalogue has, the most common first.
  languages(): { code: string; movies: number }[] {
    return this.db.prepare(
      "SELECT language AS code, count(*) AS movies FROM movie WHERE language IS NOT NULL GROUP BY 1 ORDER BY 2 DESC",
    ).all() as unknown as { code: string; movies: number }[];
  }
  countries(): { code: string; movies: number }[] {
    return this.db.prepare(
      "SELECT country AS code, count(*) AS movies FROM movie_country GROUP BY 1 ORDER BY 2 DESC",
    ).all() as unknown as { code: string; movies: number }[];
  }

  person(id: number): Person | undefined {
    return this.db.prepare("SELECT id, name FROM person WHERE id = ?").get(id) as unknown as Person | undefined;
  }

  // popular lists the best-known movies, page by page.
  popular(limit: number, offset: number): Movie[] {
    return this.db.prepare(
      "SELECT id, title, original_title AS originalTitle, year FROM movie ORDER BY votes DESC LIMIT ? OFFSET ?",
    ).all(limit, offset) as unknown as Movie[];
  }

  sourceDates(): { source: string; at: string }[] {
    return this.db.prepare("SELECT source, fetched_at AS at FROM source_date ORDER BY source").all() as unknown as {
      source: string;
      at: string;
    }[];
  }

  count(): number {
    return (this.db.prepare("SELECT count(*) AS n FROM movie").get() as { n: number }).n;
  }

  close() {
    this.db.close();
  }
}
