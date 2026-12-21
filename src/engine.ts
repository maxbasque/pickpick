import type { Catalogue, Movie } from "./db/catalogue.ts";
import { diversify } from "./core/diversify.ts";
import { clamp, combine, quality, rewatchScore, thinVibeScore, together, vibeScore, weights } from "./core/score.ts";
import {
  type Crew,
  crewOverlap,
  Genome,
  genreOverlap,
  isTopic,
  likeness,
  type Parts,
  userTagStrength,
} from "./core/similarity.ts";
import { FAME, type Query, type Scores, type Seen, type Vibe } from "./core/types.ts";
import type { UserData } from "./db/user.ts";
import { findVibe } from "./core/vibes.ts";

export interface Pick extends Movie {
  runtime: number | null;
  rating: number;
  votes: number;
  poster: string | null;
  overview: string | null;
  scores: Scores;
  people: { id: number; name: string; roles: string[] }[]; // of the ones asked for
  directors: { id: number; name: string }[];
  genres: { name: string; confidence: number; sources: string[] }[];
  shared: string[]; // tags in common with the reference movies
  vibe: string[]; // wanted tags that apply strongly
  seen?: Seen;
  lessCertain: boolean; // judged from a few user tags, not the Tag Genome
}

// KEYWORD is how strongly one TMDB keyword applies: about as much as a tag two
// people chose.
const KEYWORD = 0.75;

interface Row extends Movie {
  runtime: number | null;
  rating: number;
  votes: number;
  poster: string | null;
  overview: string | null;
}

interface Candidate extends Row {
  scores: Scores;
}

// Engine answers requests from a catalogue. It keeps the Tag Genome and the
// merged genres in memory and asks SQL for the rest.
export class Engine {
  readonly #genome: Genome;
  readonly #genres = new Map<number, Map<string, number>>();
  readonly #movies: number;

  constructor(readonly catalogue: Catalogue, readonly user?: UserData) {
    const db = catalogue.db;
    const tags = db.prepare("SELECT name FROM tag WHERE genome_col IS NOT NULL ORDER BY genome_col").all() as {
      name: string;
    }[];
    const movies = db.prepare("SELECT movie_id AS id, scores FROM genome").all() as unknown as {
      id: number;
      scores: Uint8Array;
    }[];
    this.#genome = new Genome(tags.map((t) => t.name), movies);
    this.#movies = catalogue.count();
    for (const r of db.prepare("SELECT movie_id, genre, confidence FROM movie_genre").iterate()) {
      const id = r.movie_id as number;
      let m = this.#genres.get(id);
      if (!m) this.#genres.set(id, m = new Map());
      m.set(r.genre as string, r.confidence as number);
    }
  }

  // vibe resolves a word: one of our vibes, else any tag in the data.
  vibe(word: string): Vibe | undefined {
    const known = findVibe(word);
    if (known) return known;
    const tag = this.catalogue.db.prepare("SELECT name FROM tag WHERE name = ?").get(word.trim().toLowerCase());
    return tag && { name: tag.name as string, tags: [{ name: tag.name as string, weight: 1 }] };
  }

  recommend(q: Query): Pick[] {
    const skip = new Set([...q.similarTo, ...(this.user?.dismissed() ?? [])]);
    const seen = this.user?.seen() ?? new Map<number, Seen>();
    const wanted = (id: number) => !skip.has(id) && (q.mode === "any" || seen.has(id) === (q.mode === "rewatch"));
    const rows = this.#genreFilter(this.#filter(q).filter((m) => wanted(m.id)), q.genres);
    const similar = q.similarTo.map((id) => this.#similarTo(id));
    const vibe = q.vibes.length > 0 ? this.#vibes(q.vibes) : undefined;

    const fits = vibe ? rows.filter((m) => vibe(m.id) !== undefined) : rows;
    const scored: Candidate[] = fits.map((m) => ({
      ...m,
      scores: combine({
        genre: q.genres.length > 0 ? together(q.genres.map((g) => this.#confidence(m.id, g))) : undefined,
        vibe: vibe?.(m.id),
        similar: similar.length > 0 ? together(similar.map((f) => f(m.id))) : undefined,
        quality: quality(m.rating, m.votes),
        rewatch: q.mode === "rewatch" ? rewatchScore(seen.get(m.id)!) : undefined,
      }),
    }));
    scored.sort((a, b) => b.scores.total - a.scores.total || b.votes - a.votes);
    // a longer list needs a deeper pool to stay varied
    const { lambda } = weights.diversity, pool = Math.max(weights.diversity.pool, 3 * q.count);
    return diversify(scored.slice(0, pool), q.count, lambda, (c) => c.scores.total, (a, b) => this.#alike(a.id, b.id))
      .map((c) => ({ ...this.#explain(c, q), seen: seen.get(c.id) }));
  }

  #filter(q: Query): Row[] {
    const where: string[] = [], args: (number | string)[] = [];
    const add = (sql: string, v: number | undefined) => {
      if (v === undefined) return;
      where.push(sql);
      args.push(v);
    };
    add("year >= ?", q.yearFrom);
    add("year <= ?", q.yearTo);
    add("runtime >= ?", q.minRuntime);
    add("runtime <= ?", q.maxRuntime);
    add("rating >= ?", q.minRating);
    if (q.fame === "known") add("votes >= ?", FAME.known);
    if (q.fame === "hidden") {
      add("votes < ?", FAME.hidden);
      add("rating >= ?", FAME.gemRating);
    }
    if (q.language) {
      // a movie whose language TMDB doesn't know is neither in nor out
      where.push(q.language.not ? "language IS NOT NULL AND language <> ?" : "language = ?");
      args.push(q.language.code);
    }
    if (q.country) {
      where.push(`id ${q.country.not ? "NOT IN" : "IN"} (SELECT movie_id FROM movie_country WHERE country = ?)`);
      args.push(q.country.code);
      if (q.country.not) where.push("id IN (SELECT movie_id FROM movie_country)");
    }
    // a genre most sources agree on; one source's say-so doesn't rule a movie out
    for (const g of q.notGenres ?? []) {
      where.push("id NOT IN (SELECT movie_id FROM movie_genre WHERE genre = ? AND confidence >= 0.5)");
      args.push(g);
    }
    if (q.people.length > 0) {
      where.push(`id IN (SELECT movie_id FROM credit WHERE person_id IN (${q.people.map(() => "?").join(", ")})
        GROUP BY movie_id HAVING count(DISTINCT person_id) >= ?)`);
      args.push(...q.people, q.everyone ? new Set(q.people).size : 1);
    }
    return this.catalogue.db.prepare(
      `SELECT id, title, original_title AS originalTitle, year, runtime, rating, votes, poster, overview FROM movie
       ${where.length > 0 ? "WHERE " + where.join(" AND ") : ""}`,
    ).all(...args) as unknown as Row[];
  }

  #confidence(movie: number, genre: string): number {
    return this.#genres.get(movie)?.get(genre) ?? 0;
  }

  // genreFilter wants every requested genre, and accepts more doubtful ones
  // when too little is left.
  #genreFilter(rows: Row[], genres: string[]): Row[] {
    if (genres.length === 0) return rows;
    const { strict, relaxed, enough } = weights.genreConfidence;
    const above = (min: number) => rows.filter((m) => genres.every((g) => this.#confidence(m.id, g) >= min));
    const sure = above(strict);
    return sure.length >= enough ? sure : above(relaxed);
  }

  // userTags maps movie to how strongly people, or TMDB's keywords, apply any
  // of these tags.
  #userTags(tags: string[]): Map<number, Map<string, number>> {
    const out = new Map<number, Map<string, number>>();
    const rows = this.catalogue.db.prepare(
      `WITH wanted AS (SELECT id, name FROM tag WHERE name IN (SELECT value FROM json_each(?)))
       SELECT movie_id, name, users FROM user_tag JOIN wanted ON id = tag_id
       UNION ALL SELECT movie_id, name, NULL FROM keyword JOIN wanted ON id = tag_id`,
    ).iterate(JSON.stringify(tags));
    for (const r of rows) {
      const id = r.movie_id as number;
      let m = out.get(id);
      if (!m) out.set(id, m = new Map());
      const strength = r.users === null ? KEYWORD : userTagStrength(r.users as number);
      m.set(r.name as string, Math.max(strength, m.get(r.name as string) ?? 0));
    }
    return out;
  }

  // relevance looks tags up in the Tag Genome, and falls back on user tags at
  // reduced trust.
  #relevance(tags: string[]): (movie: number, tag: string) => number {
    const user = this.#userTags(tags);
    return (movie, tag) =>
      this.#genome.relevance(movie, tag) ?? weights.userTagTrust * (user.get(movie)?.get(tag) ?? 0);
  }

  // vibes rates movies against every vibe. Undefined means there's no sign of
  // one of them, so the movie is no answer at all.
  #vibes(vibes: Vibe[]): (movie: number) => number | undefined {
    const words = vibes.flatMap((v) => [...v.tags.map((t) => t.name), ...(v.also ?? [])]);
    const relevance = this.#relevance(words), user = this.#userTags(words);
    return (movie) => {
      const scores = vibes.map((v) =>
        this.#genome.has(movie)
          ? vibeScore(v.tags, (tag) => relevance(movie, tag))
          : thinVibeScore(v, (tag) => user.get(movie)?.get(tag) ?? 0)
      );
      return Math.min(...scores) < weights.vibeFloor ? undefined : together(scores);
    };
  }

  #similarTo(ref: number): (movie: number) => number {
    const genres = this.#genres.get(ref) ?? new Map();
    const crew = this.#crew(ref);
    const sharedCrew = this.#sharedCrew(ref);
    const keywords = this.#sharedKeywords(ref);
    const profile = this.#profile(ref);
    const total = profile.reduce((sum, t) => sum + t.weight, 0);
    const relevance = this.#relevance(profile.map((t) => t.name));
    return (movie) => {
      const parts: Parts = { genres: genreOverlap(genres, this.#genres.get(movie) ?? new Map()) };
      const other = sharedCrew.get(movie);
      parts.crew = other ? crewOverlap(crew, other) : 0;
      if (keywords) parts.keywords = keywords.get(movie) ?? 0;
      const cosine = this.#genome.cosine(ref, movie);
      // 0.8 is about as alike as two movies get short of being sequels
      if (cosine !== undefined) parts.tags = clamp(cosine / 0.8);
      else if (total > 0) {
        // thin data never matches on everything, so part of it is plenty
        parts.tags = profile.reduce((sum, t) => sum + t.weight * relevance(movie, t.name), 0) / total / 0.6;
      }
      return likeness(parts);
    };
  }

  // profile is what a movie is about, as its most telling tags.
  #profile(movie: number): { name: string; weight: number }[] {
    const top = this.#genome.top(movie, 12);
    if (top.length > 0) return top;
    const rows = this.catalogue.db.prepare(
      `SELECT name, movies, max(strength) AS users, max(keyword) AS keyword FROM (
         SELECT tag_id, users AS strength, 0 AS keyword FROM user_tag WHERE movie_id = ?1
         UNION ALL SELECT tag_id, 0, 1 FROM keyword WHERE movie_id = ?1
       ) JOIN tag ON tag.id = tag_id GROUP BY tag_id`,
    ).all(movie) as { name: string; users: number; movies: number; keyword: number }[];
    return rows.filter((r) => isTopic(r.name))
      .map((r) => ({
        name: r.name,
        weight: Math.max(userTagStrength(r.users), r.keyword * KEYWORD) * Math.sqrt(Math.log(this.#movies / r.movies)),
      }))
      .sort((a, b) => b.weight - a.weight).slice(0, 20);
  }

  #crew(movie: number): Crew {
    const crew: Crew = { director: new Set(), writer: new Set(), actor: new Set() };
    const rows = this.catalogue.db.prepare(
      "SELECT person_id, role FROM credit WHERE movie_id = ? AND role <> 'self'",
    ).all(movie) as { person_id: number; role: keyof Crew }[];
    for (const r of rows) crew[r.role].add(r.person_id);
    return crew;
  }

  // sharedCrew finds the movies that have anyone in the same role as here.
  #sharedCrew(ref: number): Map<number, Crew> {
    const out = new Map<number, Crew>();
    const rows = this.catalogue.db.prepare(
      `SELECT b.movie_id, b.person_id, b.role FROM credit a
       JOIN credit b ON b.person_id = a.person_id AND b.role = a.role AND b.movie_id <> a.movie_id
       WHERE a.movie_id = ? AND a.role <> 'self'`,
    ).all(ref) as { movie_id: number; person_id: number; role: keyof Crew }[];
    for (const r of rows) {
      let crew = out.get(r.movie_id);
      if (!crew) out.set(r.movie_id, crew = { director: new Set(), writer: new Set(), actor: new Set() });
      crew[r.role].add(r.person_id);
    }
    return out;
  }

  // sharedKeywords rates how much of a movie's TMDB keywords others share,
  // rare ones counting most. Undefined if it has none.
  #sharedKeywords(ref: number): Map<number, number> | undefined {
    const rows = this.catalogue.db.prepare(
      "SELECT tag_id, name, movies FROM keyword JOIN tag ON tag.id = tag_id WHERE movie_id = ?",
    ).all(ref) as { tag_id: number; name: string; movies: number }[];
    const telling = rows.filter((r) => isTopic(r.name))
      .map((r) => ({ id: r.tag_id, weight: Math.log(this.#movies / r.movies) }));
    if (telling.length < 3) return undefined;
    const total = telling.reduce((sum, t) => sum + t.weight, 0);
    const out = new Map<number, number>();
    const carriers = this.catalogue.db.prepare("SELECT movie_id FROM keyword WHERE tag_id = ?");
    for (const t of telling) {
      for (const r of carriers.iterate(t.id)) {
        // even close relatives share only about a third
        const id = r.movie_id as number;
        out.set(id, (out.get(id) ?? 0) + t.weight / total / 0.35);
      }
    }
    return out;
  }

  #alike(a: number, b: number): number {
    const cosine = this.#genome.cosine(a, b);
    if (cosine !== undefined) return clamp(cosine);
    return genreOverlap(this.#genres.get(a) ?? new Map(), this.#genres.get(b) ?? new Map()) * 0.5;
  }

  #explain(c: Candidate, q: Query): Pick {
    const db = this.catalogue.db;
    const people = q.people.flatMap((id) => {
      const rows = db.prepare(
        "SELECT name, role FROM credit JOIN person ON person.id = person_id WHERE movie_id = ? AND person_id = ?",
      ).all(c.id, id) as { name: string; role: string }[];
      return rows.length > 0 ? [{ id, name: rows[0].name, roles: rows.map((r) => r.role) }] : [];
    });
    const directors = db.prepare(
      "SELECT person.id, name FROM credit JOIN person ON person.id = person_id WHERE movie_id = ? AND role = 'director' ORDER BY ord",
    ).all(c.id) as { id: number; name: string }[];
    const sources = db.prepare("SELECT source, genre FROM genre_source WHERE movie_id = ?").all(c.id) as {
      source: string;
      genre: string;
    }[];
    const genres = [...(this.#genres.get(c.id) ?? [])].sort((a, b) => b[1] - a[1]).map(([name, confidence]) => ({
      name,
      confidence,
      sources: sources.filter((s) => s.genre === name).map((s) => s.source),
    }));

    const shared = q.similarTo.flatMap((ref) => {
      const tags = this.#genome.shared(ref, c.id, 6);
      if (tags.length > 0) return tags;
      const profile = this.#profile(ref).map((t) => t.name);
      const relevance = this.#relevance(profile);
      return profile.filter((t) => relevance(c.id, t) > 0.25);
    });
    const wanted = q.vibes.flatMap((v) => [
      ...v.tags.filter((t) => t.weight > 0).map((t) => t.name),
      ...(this.#genome.has(c.id) ? [] : v.also ?? []),
    ]);
    const relevance = this.#relevance(wanted);
    const vibe = wanted.map((t) => ({ t, r: relevance(c.id, t) })).filter((x) => x.r > 0.25)
      .sort((a, b) => b.r - a.r).map((x) => x.t);
    return {
      ...c,
      people,
      directors,
      genres,
      shared: [...new Set(shared)].slice(0, 6),
      vibe: [...new Set(vibe)].slice(0, 6),
      lessCertain: (q.vibes.length > 0 || q.similarTo.length > 0) && !this.#genome.has(c.id),
    };
  }
}
