import { canonical, mergeGenres, type Source } from "../core/genres.ts";
import { Builder } from "../db/builder.ts";
import { log } from "../log.ts";
import { download, downloadMembers } from "./download.ts";
import { eachCsvRow, eachImdbRow } from "./lines.ts";

export interface Options {
  rawDir: string;
  dbPath: string;
  minVotes: number;
  onStage?: (stage: string) => void; // for showing progress
}

export interface Files {
  basics: string;
  ratings: string;
  crew: string;
  principals: string;
  names: string;
  mlMovies: string;
  mlLinks: string;
  mlTags: string;
  genomeTags: string;
  genomeScores: string;
}

const imdb = "https://datasets.imdbws.com/";
// The rolling MovieLens release: its Tag Genome is the newest there is (July
// 2023). The stand-alone Tag Genome 2021 hardly has a movie after 2013.
const movielens = "https://files.grouplens.org/datasets/movielens/ml-latest.zip";

async function fetchAll(dir: string): Promise<Files> {
  Deno.mkdirSync(dir, { recursive: true });
  const tsv = (name: string) => download(`${imdb}${name}.tsv.gz`, dir, `${name}.tsv.gz`);
  const [basics, ratings, crew, principals, names, ml] = await Promise.all([
    tsv("title.basics"),
    tsv("title.ratings"),
    tsv("title.crew"),
    tsv("title.principals"),
    tsv("name.basics"),
    downloadMembers(
      movielens,
      dir,
      Object.fromEntries(
        ["movies", "links", "tags", "genome-tags", "genome-scores"].map((
          f,
        ) => [`ml-latest/${f}.csv`, `ml-${f}.csv.deflate`]),
      ),
    ),
  ]);
  const [mlMovies, mlLinks, mlTags, genomeTags, genomeScores] = ml;
  return { basics, ratings, crew, principals, names, mlMovies, mlLinks, mlTags, genomeTags, genomeScores };
}

// ingest downloads the sources and builds the catalogue beside the current
// one, replacing it only once complete.
export async function ingest(opts: Options) {
  opts.onStage?.("Downloading about 1.6 GB from IMDb and MovieLens");
  const files = await fetchAll(opts.rawDir);
  await build(files, opts.dbPath, opts.minVotes, opts.onStage);
}

export async function build(
  files: Files,
  dbPath: string,
  minVotes: number,
  onStage: (stage: string) => void = () => {},
) {
  const started = Date.now();
  const db = new Builder(dbPath);
  try {
    onStage("Reading movies");
    const movies = await loadMovies(files, db, minVotes);
    log.info("movies", { count: movies.size });
    const byMl = await loadLinks(files, db, movies);
    await loadGenres(files, db, movies, byMl);
    onStage("Reading cast and crew");
    await loadCredits(files, db, movies);
    onStage("Reading moods and styles");
    const tags = await loadGenome(files, db, byMl);
    await loadUserTags(files, db, byMl, tags);
    for (const [source, file] of [["imdb", files.ratings], ["movielens", files.mlTags]]) {
      db.sourceDate(source, Deno.statSync(file).mtime ?? new Date());
    }
    onStage("Building the search index");
    db.finish();
  } catch (err) {
    db.discard();
    throw err;
  }
  log.info("catalogue built", { path: dbPath, seconds: Math.round((Date.now() - started) / 1000) });
}

interface Kept {
  votes: number;
  genres: Partial<Record<Source, string[]>>;
}

async function loadMovies(files: Files, db: Builder, minVotes: number): Promise<Map<number, Kept>> {
  const ratings = new Map<number, [rating: number, votes: number]>();
  await eachImdbRow(files.ratings, () => true, (id, f) => {
    if (+f[2] >= minVotes) ratings.set(id, [+f[1], +f[2]]);
  });
  const movies = new Map<number, Kept>();
  await eachImdbRow(files.basics, (id) => ratings.has(id), (id, f) => {
    const [, type, title, originalTitle, adult, year, , runtime, genres] = f;
    if (type !== "movie" || adult === "1") return;
    const [rating, votes] = ratings.get(id)!;
    db.movie({ id, title, originalTitle, year: +year || null, runtime: +runtime || null, rating, votes });
    movies.set(id, { votes, genres: { imdb: canonical("imdb", genres.split(",")) } });
  });
  return movies;
}

// loadLinks joins MovieLens ids to ours and returns the mapping.
async function loadLinks(files: Files, db: Builder, movies: Map<number, Kept>): Promise<Map<number, number>> {
  const byMl = new Map<number, number>();
  await eachCsvRow(files.mlLinks, ([ml, imdbId, tmdb]) => {
    const id = +imdbId;
    if (!movies.has(id)) return;
    byMl.set(+ml, id);
    db.link(id, +ml, +tmdb || null);
  });
  return byMl;
}

async function loadGenres(files: Files, db: Builder, movies: Map<number, Kept>, byMl: Map<number, number>) {
  await eachCsvRow(files.mlMovies, ([ml, , genres]) => {
    const id = byMl.get(+ml);
    if (id !== undefined) movies.get(id)!.genres.movielens = canonical("movielens", genres.split("|"));
  });
  for (const [id, m] of movies) {
    for (const [source, list] of Object.entries(m.genres)) for (const g of list) db.genreSource(id, source, g);
    for (const [g, confidence] of mergeGenres(m.genres)) db.genre(id, g, confidence);
  }
}

async function loadCredits(files: Files, db: Builder, movies: Map<number, Kept>) {
  const people = new Map<number, number>(); // id -> total votes of their movies
  const credit = (movie: number, person: string, role: string, ord: number) => {
    const id = +person.slice(2);
    db.credit(movie, id, role, ord);
    people.set(id, (people.get(id) ?? 0) + movies.get(movie)!.votes);
  };
  const isOurs = (id: number) => movies.has(id);
  // title.crew has every director and writer; title.principals the main cast
  await Promise.all([
    eachImdbRow(files.crew, isOurs, (id, [, directors, writers]) => {
      if (directors) directors.split(",").forEach((p, i) => credit(id, p, "director", i));
      if (writers) writers.split(",").forEach((p, i) => credit(id, p, "writer", i));
    }),
    eachImdbRow(files.principals, isOurs, (id, [, ord, person, category]) => {
      const role = category === "actress" ? "actor" : category;
      if (role === "actor" || role === "self") credit(id, person, role, +ord);
    }),
  ]);
  const named = new Set<number>();
  await eachImdbRow(files.names, (id) => people.has(id), (id, f) => {
    db.person(id, f[1], people.get(id)!);
    named.add(id);
  });
  // a handful of credits point at people IMDb has since removed
  db.dropCreditsExcept(named);
  log.info("people", { count: named.size });
}

// loadGenome stores each movie's tag scores as one byte per tag, and returns
// the tags' ids by name.
async function loadGenome(files: Files, db: Builder, byMl: Map<number, number>): Promise<Map<string, number>> {
  const ids = new Map<string, number>();
  const columns = new Map<number, number>(); // their tag id -> our column
  await eachCsvRow(files.genomeTags, ([tagId, name]) => {
    const col = columns.size;
    columns.set(+tagId, col);
    ids.set(name.toLowerCase(), col + 1);
    db.tag(col + 1, name.toLowerCase(), col);
  });
  const rows = new Map<number, Uint8Array>();
  await eachCsvRow(files.genomeScores, ([ml, tagId, relevance]) => {
    const id = byMl.get(+ml);
    if (id === undefined) return;
    let row = rows.get(id);
    if (!row) rows.set(id, row = new Uint8Array(columns.size));
    row[columns.get(+tagId)!] = Math.round(255 * +relevance);
  });
  for (const [id, row] of rows) db.genome(id, row);
  log.info("tag genome", { movies: rows.size, tags: columns.size });
  return ids;
}

// Tags outside the genome's list are kept once this many movies carry them;
// the rest are mostly one person's private notes.
const minMoviesPerTag = 20;

async function loadUserTags(files: Files, db: Builder, byMl: Map<number, number>, genome: Map<string, number>) {
  const counts = new Map<string, Map<number, number>>(); // tag -> movie -> users
  await eachCsvRow(files.mlTags, ([, ml, tag]) => {
    const id = byMl.get(+ml);
    const name = tag?.trim().toLowerCase();
    if (id === undefined || !name) return;
    let movies = counts.get(name);
    if (!movies) counts.set(name, movies = new Map());
    movies.set(id, (movies.get(id) ?? 0) + 1);
  });
  let next = genome.size + 1, kept = 0;
  for (const [name, movies] of counts) {
    let tagId = genome.get(name);
    if (tagId === undefined) {
      if (movies.size < minMoviesPerTag) continue;
      tagId = next++;
      db.tag(tagId, name, null);
    }
    db.tagMovies(tagId, movies.size);
    for (const [movie, users] of movies) db.userTag(movie, tagId, users);
    kept++;
  }
  log.info("user tags", { kept, seen: counts.size });
}
