import { assertEquals, assertRejects } from "@std/assert";
import { Catalogue } from "../db/catalogue.ts";
import { directory, downloadMembers, endOfDirectory } from "./download.ts";
import { eachCsvRow, splitCsv } from "./lines.ts";
import { build, type Files } from "./run.ts";
import { fetchMissing, MAX_AGE_DAYS, TmdbCache } from "./tmdb.ts";

const dir = Deno.makeTempDirSync();

async function pack(name: string, text: string, format: "gzip" | "deflate-raw"): Promise<string> {
  const path = `${dir}/${name}`;
  await Deno.writeFile(path, new Blob([text]).stream().pipeThrough(new CompressionStream(format)));
  return path;
}
const tsv = (name: string, rows: string[][]) => pack(name, rows.map((r) => r.join("\t") + "\n").join(""), "gzip");
const csv = (name: string, rows: string[]) => pack(name, rows.map((r) => r + "\r\n").join(""), "deflate-raw");

Deno.test("CSV fields can be quoted", () => {
  assertEquals(splitCsv('1,"Good, the Bad, The ""x""",Western'), ["1", 'Good, the Bad, The "x"', "Western"]);
});

Deno.test("the sources become a catalogue", async () => {
  const N = "\\N";
  const files: Files = {
    ratings: await tsv("ratings", [
      ["tconst", "averageRating", "numVotes"],
      ["tt0113277", "8.3", "770000"],
      ["tt0000002", "9.9", "10"],
      ["tt0000003", "8.0", "50000"],
    ]),
    basics: await tsv("basics", [
      [
        "tconst",
        "titleType",
        "primaryTitle",
        "originalTitle",
        "isAdult",
        "startYear",
        "endYear",
        "runtimeMinutes",
        "genres",
      ],
      ["tt0113277", "movie", "Heat", "Heat", "0", "1995", N, "170", "Action,Crime,Drama"],
      ["tt0000002", "movie", "Unseen", "Unseen", "0", "2001", N, N, N],
      ["tt0000003", "tvSeries", "A Show", "A Show", "0", "2001", N, "50", "Drama"],
    ]),
    crew: await tsv("crew", [["tconst", "directors", "writers"], ["tt0113277", "nm0000520", "nm0000520,nm0000999"]]),
    principals: await tsv("principals", [
      ["tconst", "ordering", "nconst", "category", "job", "characters"],
      ["tt0113277", "1", "nm0000199", "actor", N, "[]"],
      ["tt0113277", "2", "nm0000300", "composer", N, N],
      ["tt0000003", "1", "nm0000300", "actor", N, N],
    ]),
    names: await tsv("names", [
      ["nconst", "primaryName", "birthYear", "deathYear", "primaryProfession", "knownForTitles"],
      ["nm0000199", "Al Pacino", N, N, "actor", N],
      ["nm0000300", "Someone Else", N, N, "composer", N],
      ["nm0000520", "Michael Mann", N, N, "director", N],
    ]),
    mlMovies: await csv("movies", ["movieId,title,genres", '6,"Heat, The (1995)",Action|Crime|Thriller']),
    mlLinks: await csv("links", ["movieId,imdbId,tmdbId", "6,0113277,949", "7,0000002,"]),
    mlTags: await csv("tags", ["userId,movieId,tag,timestamp", "1,6,Heist,0", "2,6,heist ,0", "2,6,my dvds,0"]),
    genomeTags: await csv("genome-tags", ["tagId,tag", "1,heist", "2,space"]),
    genomeScores: await csv("genome-scores", ["movieId,tagId,relevance", "6,1,1.0", "6,2,0.1", "7,1,0.5"]),
  };
  const path = `${dir}/movies.db`;
  const cache = new TmdbCache(":memory:");
  const about = {
    tmdbId: 949,
    genres: ["Crime", "TV Movie"],
    poster: "/p.jpg",
    overview: "Cops and robbers.",
    language: "en",
    countries: ["US", "CA"],
  };
  cache.put(113277, { ...about, keywords: ["heist", "rare keyword"] });
  cache.put(3, { ...about, keywords: [] }); // not in the catalogue
  await build(files, path, 1000, undefined, cache);
  cache.close();

  const c = new Catalogue(path);
  // deno-lint-ignore no-explicit-any
  const all = (sql: string) => c.db.prepare(sql).all().map((r) => Object.values(r)) as any;
  assertEquals(all("SELECT id, title, year, runtime, ml_id FROM movie"), [[
    113277,
    "Heat",
    1995,
    170,
    6,
  ]]);
  assertEquals(all("SELECT role, name FROM credit JOIN person ON id = person_id ORDER BY role"), [
    ["actor", "Al Pacino"],
    ["director", "Michael Mann"],
    ["writer", "Michael Mann"], // nm0000999 has no name, so no credit
  ]);
  assertEquals(all("SELECT genre FROM genre_source WHERE source = 'movielens' ORDER BY genre"), [
    ["Action"],
    ["Crime"],
    ["Thriller"],
  ]);
  assertEquals(all("SELECT name, users FROM user_tag JOIN tag ON id = tag_id"), [["heist", 2]]);
  assertEquals(all("SELECT name FROM keyword JOIN tag ON id = tag_id"), [["heist"]]);
  assertEquals(all("SELECT genre FROM genre_source WHERE source = 'tmdb'"), [["Crime"]]);
  assertEquals(all("SELECT poster, overview, language FROM movie"), [["/p.jpg", "Cops and robbers.", "en"]]);
  assertEquals(all("SELECT country FROM movie_country ORDER BY country"), [["CA"], ["US"]]);
  assertEquals([...all("SELECT scores FROM genome")[0][0]], [255, 26]);
  c.close();
});

Deno.test("movies seen stay in the catalogue, however few votes", async () => {
  const N = "\\N";
  const files = {
    ratings: await tsv("k-ratings", [
      ["tconst", "averageRating", "numVotes"],
      ["tt0000002", "6.1", "10"],
      ["tt0000003", "8.0", "50"],
      ["tt0000004", "5.0", "20"],
    ]),
    basics: await tsv("k-basics", [
      [
        "tconst",
        "titleType",
        "primaryTitle",
        "originalTitle",
        "isAdult",
        "startYear",
        "endYear",
        "runtimeMinutes",
        "genres",
      ],
      ["tt0000002", "video", "Sequel 4", "Sequel 4", "0", "2001", N, N, "Horror"],
      ["tt0000003", "tvSeries", "A Show", "A Show", "0", "2001", N, "50", "Drama"],
      ["tt0000004", "movie", "Unseen", "Unseen", "0", "2001", N, N, N],
    ]),
    crew: await tsv("k-crew", [["tconst", "directors", "writers"]]),
    principals: await tsv("k-principals", [["tconst", "ordering", "nconst", "category", "job", "characters"]]),
    names: await tsv("k-names", [[
      "nconst",
      "primaryName",
      "birthYear",
      "deathYear",
      "primaryProfession",
      "knownForTitles",
    ]]),
    mlMovies: await csv("k-movies", ["movieId,title,genres"]),
    mlLinks: await csv("k-links", ["movieId,imdbId,tmdbId"]),
    mlTags: await csv("k-tags", ["userId,movieId,tag,timestamp"]),
    genomeTags: await csv("k-genome-tags", ["tagId,tag"]),
    genomeScores: await csv("k-genome-scores", ["movieId,tagId,relevance"]),
  };
  const path = `${dir}/kept.db`;
  await build(files, path, 1000, undefined, undefined, [2, 3]);
  const c = new Catalogue(path);
  assertEquals(c.titles().map((m) => m.title), ["Sequel 4"]); // a series is still no movie
  c.close();
});

Deno.test("a failed build leaves the current catalogue alone", async () => {
  const path = `${dir}/keep.db`;
  Deno.writeTextFileSync(path, "current");
  await assertRejects(() => build({ ratings: `${dir}/nope` } as Files, path, 0));
  assertEquals(Deno.readTextFileSync(path), "current");
  assertEquals([...Deno.readDirSync(dir)].filter((f) => f.name.endsWith(".new")), []);
});

Deno.test("single files come out of a remote zip", async () => {
  const text = "a,b\n1,2\n";
  const deflated = new Uint8Array(
    await new Response(new Blob([text]).stream().pipeThrough(new CompressionStream("deflate-raw"))).arrayBuffer(),
  );
  const name = new TextEncoder().encode("x/data.csv");
  const local = new Uint8Array(30 + 4), central = new Uint8Array(46), end = new Uint8Array(22);
  const at = (b: Uint8Array) => new DataView(b.buffer);
  at(local).setUint16(26, name.length, true);
  at(local).setUint16(28, 4, true); // an extra field only the local header has
  at(central).setUint32(0, 0x02014b50, true);
  at(central).setUint16(10, 8, true);
  at(central).setUint32(20, deflated.length, true);
  at(central).setUint16(28, name.length, true);
  const body = new Uint8Array(await new Blob([local.slice(0, 30), name, local.slice(30), deflated]).arrayBuffer());
  at(end).setUint32(0, 0x06054b50, true);
  at(end).setUint32(12, 46 + name.length, true);
  at(end).setUint32(16, body.length, true);
  const zip = new Uint8Array(await new Blob([body, central, name, end]).arrayBuffer());
  assertEquals(endOfDirectory(zip).offset, body.length);
  assertEquals([...directory(zip.slice(body.length)).keys()], ["x/data.csv"]);

  const server = Deno.serve({ port: 0, hostname: "127.0.0.1", onListen() {} }, (req) => {
    const m = /bytes=(\d+)-(\d+)/.exec(req.headers.get("range") ?? "");
    const headers = { etag: '"1"', "content-length": String(zip.length) };
    if (!m) return new Response(req.method === "HEAD" ? null : zip, { headers });
    return new Response(zip.slice(+m[1], +m[2] + 1), { status: 206 });
  });
  const url = `http://127.0.0.1:${server.addr.port}/a.zip`;
  const [path] = await downloadMembers(url, dir, { "x/data.csv": "data.deflate" });
  const rows: string[][] = [];
  await eachCsvRow(path, (f) => rows.push(f));
  assertEquals(rows, [["1", "2"]]);
  await assertRejects(() => downloadMembers(url, dir, { "nope": "nope" }), Error, "no nope inside");
  await server.shutdown();
});

Deno.test("TMDB lookups retry, remember and expire", async () => {
  const asked: string[] = [];
  const server = Deno.serve({ port: 0, hostname: "127.0.0.1", onListen() {} }, (req) => {
    const id = new URL(req.url).pathname.split("/").pop()!;
    asked.push(id);
    if (req.headers.get("authorization") !== "Bearer good") return new Response(null, { status: 401 });
    if (id === "tt0000002") return new Response(null, { status: 404 });
    if (asked.length === 1) return new Response(null, { status: 503 });
    return Response.json({
      id: 949,
      genres: [{ name: "Crime" }],
      keywords: { keywords: [{ name: "Heist " }] },
      original_language: "fr",
      origin_country: [],
      production_countries: [{ iso_3166_1: "FR" }, { iso_3166_1: "IT" }],
    });
  });
  const base = `http://127.0.0.1:${server.addr.port}`;
  const cache = new TmdbCache(":memory:");
  await assertRejects(() => fetchMissing(cache, [5], { token: "bad", base }), Error, "refused the token");
  asked.length = 0;
  assertEquals(await fetchMissing(cache, [1, 2], { token: "good", base, perSecond: 1000 }), 2);
  assertEquals(asked.length, 3); // one retry
  assertEquals([...cache.all()], [
    [1, {
      tmdbId: 949,
      genres: ["Crime"],
      keywords: ["heist"],
      poster: null,
      overview: "",
      language: "fr",
      countries: ["FR", "IT"], // no origin given, so where it was made
    }],
  ]);
  assertEquals(cache.missing([1, 2, 3]), [3]); // a 404 is an answer too
  // looked up before language and country were kept: asked again
  cache.put(4, { tmdbId: 1, genres: [], keywords: [], poster: null, overview: "" } as never);
  assertEquals(cache.missing([1, 4]), [4]);
  cache.expire(Date.now() + (MAX_AGE_DAYS + 1) * 864e5);
  assertEquals(cache.missing([1, 2]), [1, 2]);
  cache.close();
  await server.shutdown();
});
