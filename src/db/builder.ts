import { DatabaseSync, type SQLInputValue } from "node:sqlite";
import { dirname } from "@std/path";
import { SCHEMA_VERSION } from "./catalogue.ts";

export interface NewMovie {
  id: number;
  title: string;
  originalTitle: string;
  year: number | null;
  runtime: number | null;
  rating: number;
  votes: number;
}

// Builder writes a new catalogue to a temporary file. Nothing the app is
// using changes until finish moves it into place.
export class Builder {
  #db: DatabaseSync;
  #tmp: string;
  #insert: (sql: string) => (...args: SQLInputValue[]) => void;

  constructor(readonly path: string) {
    Deno.mkdirSync(dirname(path), { recursive: true });
    this.#tmp = path + ".new";
    this.#remove();
    this.#db = new DatabaseSync(this.#tmp, { enableForeignKeyConstraints: false });
    // a crash loses only the temporary file, so skip the journal
    this.#db.exec("PRAGMA journal_mode = OFF; PRAGMA synchronous = OFF");
    this.#db.exec(Deno.readTextFileSync(new URL("./schema.sql", import.meta.url)));
    this.#db.exec("BEGIN");
    const prepared = new Map<string, (...args: SQLInputValue[]) => void>();
    this.#insert = (sql) => {
      let run = prepared.get(sql);
      if (!run) {
        const st = this.#db.prepare(sql);
        prepared.set(sql, run = (...args) => void st.run(...args));
      }
      return run;
    };
  }

  movie(m: NewMovie) {
    this.#insert(
      "INSERT INTO movie (id, title, original_title, year, runtime, rating, votes) VALUES (?, ?, ?, ?, ?, ?, ?)",
    )(m.id, m.title, m.originalTitle, m.year, m.runtime, m.rating, m.votes);
  }
  link(id: number, mlId: number) {
    this.#insert("UPDATE movie SET ml_id = ? WHERE id = ?")(mlId, id);
  }
  describe(id: number, poster: string | null, overview: string, language: string | null, countries: string[]) {
    this.#insert("UPDATE movie SET poster = ?, overview = ?, language = ? WHERE id = ?")(
      poster,
      overview || null,
      language,
      id,
    );
    for (const c of countries) this.#insert("INSERT INTO movie_country (movie_id, country) VALUES (?, ?)")(id, c);
  }
  person(id: number, name: string, weight: number) {
    this.#insert("INSERT INTO person (id, name, weight) VALUES (?, ?, ?)")(id, name, weight);
  }
  // someone can be listed twice in one role; the first billing counts
  credit(movie: number, person: number, role: string, ord: number) {
    this.#insert("INSERT OR IGNORE INTO credit (movie_id, person_id, role, ord) VALUES (?, ?, ?, ?)")(
      movie,
      person,
      role,
      ord,
    );
  }
  dropCreditsExcept(people: Set<number>) {
    const rows = this.#db.prepare("SELECT DISTINCT person_id AS id FROM credit").all() as { id: number }[];
    const drop = this.#insert("DELETE FROM credit WHERE person_id = ?");
    for (const { id } of rows) if (!people.has(id)) drop(id);
  }
  genreSource(movie: number, source: string, genre: string) {
    this.#insert("INSERT INTO genre_source (movie_id, source, genre) VALUES (?, ?, ?)")(movie, source, genre);
  }
  genre(movie: number, genre: string, confidence: number) {
    this.#insert("INSERT INTO movie_genre (movie_id, genre, confidence) VALUES (?, ?, ?)")(movie, genre, confidence);
  }
  tag(id: number, name: string, genomeCol: number | null) {
    this.#insert("INSERT INTO tag (id, name, genome_col) VALUES (?, ?, ?)")(id, name, genomeCol);
  }
  tagMovies(id: number, movies: number) {
    this.#insert("UPDATE tag SET movies = ? WHERE id = ?")(movies, id);
  }
  userTag(movie: number, tag: number, users: number) {
    this.#insert("INSERT INTO user_tag (movie_id, tag_id, users) VALUES (?, ?, ?)")(movie, tag, users);
  }
  keyword(movie: number, tag: number) {
    this.#insert("INSERT OR IGNORE INTO keyword (movie_id, tag_id) VALUES (?, ?)")(movie, tag);
  }
  genome(movie: number, scores: Uint8Array) {
    this.#insert("INSERT INTO genome (movie_id, scores) VALUES (?, ?)")(movie, scores);
  }
  sourceDate(source: string, at: Date) {
    this.#insert("INSERT INTO source_date (source, fetched_at) VALUES (?, ?)")(source, at.toISOString());
  }

  // finish indexes the titles and names and swaps the new catalogue in.
  finish() {
    this.#db.exec(`
      INSERT INTO movie_fts (movie_fts) VALUES ('rebuild');
      INSERT INTO person_fts (person_fts) VALUES ('rebuild');
      COMMIT;
      ANALYZE;
      PRAGMA user_version = ${SCHEMA_VERSION};
    `);
    const broken = this.#db.prepare("PRAGMA foreign_key_check").all();
    if (broken.length > 0) throw new Error(`catalogue has ${broken.length} dangling references`);
    this.#db.close();
    Deno.renameSync(this.#tmp, this.path);
  }

  discard() {
    if (this.#db.isOpen) this.#db.close();
    this.#remove();
  }

  #remove() {
    try {
      Deno.removeSync(this.#tmp);
    } catch (err) {
      if (!(err instanceof Deno.errors.NotFound)) throw err;
    }
  }
}
