import { assertEquals, assertRejects } from "@std/assert";
import { UserData } from "../db/user.ts";
import { findOnTmdb, importLetterboxd, Matcher, norm, readExport, type Titled } from "./letterboxd.ts";

// zipOf builds a small zip in memory, the first file stored, the rest deflated.
export async function zipOf(files: Record<string, string>): Promise<Uint8Array<ArrayBuffer>> {
  const parts: Uint8Array[] = [], central: Uint8Array[] = [];
  let offset = 0;
  for (const [i, [name, text]] of Object.entries(files).entries()) {
    const raw = new TextEncoder().encode(text), path = new TextEncoder().encode(name);
    const data = i === 0 ? raw : new Uint8Array(
      await new Response(new Blob([raw]).stream().pipeThrough(new CompressionStream("deflate-raw"))).arrayBuffer(),
    );
    const header = (size: number, sig: number) => {
      const b = new Uint8Array(size), v = new DataView(b.buffer);
      v.setUint32(0, sig, true);
      return { b, v };
    };
    const local = header(30, 0x04034b50);
    local.v.setUint16(8, i === 0 ? 0 : 8, true);
    local.v.setUint32(18, data.length, true);
    local.v.setUint16(26, path.length, true);
    const dir = header(46, 0x02014b50);
    dir.v.setUint16(10, i === 0 ? 0 : 8, true);
    dir.v.setUint32(20, data.length, true);
    dir.v.setUint16(28, path.length, true);
    dir.v.setUint32(42, offset, true);
    parts.push(local.b, path, data);
    central.push(dir.b, path);
    offset += 30 + path.length + data.length;
  }
  const size = central.reduce((n, b) => n + b.length, 0);
  const end = new Uint8Array(22), v = new DataView(end.buffer);
  v.setUint32(0, 0x06054b50, true);
  v.setUint32(12, size, true);
  v.setUint32(16, offset, true);
  const all = [...parts, ...central, end];
  const out = new Uint8Array(all.reduce((n, b) => n + b.length, 0));
  all.reduce((at, b) => (out.set(b, at), at + b.length), 0);
  return out;
}

const H = "Date,Name,Year,Letterboxd URI";
export const exportFiles = {
  "watched.csv": `\ufeff${H}\n2020-01-01,Heat,1995,https://boxd.it/a\n2020-01-01,"Amelie",2001,https://boxd.it/b\n` +
    `2020-01-01,"Alien, Director's Cut",1979,https://boxd.it/c\n2020-01-01,Sequel 4,2001,https://boxd.it/d\n` +
    `2020-01-01,Nowhere,2010,https://boxd.it/e\n`,
  "ratings.csv": `${H},Rating\n2020-01-02,Heat,1995,https://boxd.it/a,4.5\n2020-01-02,Amelie,2001,https://boxd.it/b,\n`,
  "likes/films.csv": `${H}\n2020-01-03,Heat,1995,https://boxd.it/a\n`,
  "diary.csv": `Date,Name,Year,Letterboxd URI,Rating,Rewatch,Tags,Watched Date\n` +
    `2021-05-01,Heat,1995,https://boxd.it/x1,4.5,,,2019-04-30\n2022-05-01,Heat,1995,https://boxd.it/x2,4.5,Yes,,2022-04-30\n`,
  "profile.csv": "Date Joined,Username,Email Address\n2020-01-01,someone,private@example.com\n",
};

Deno.test("an export becomes one entry per film", async () => {
  const films = await readExport(await zipOf(exportFiles));
  assertEquals(films.length, 5);
  assertEquals(films[0], {
    uri: "https://boxd.it/a",
    name: "Heat",
    year: 1995,
    rating: 4.5,
    liked: true,
    lastWatched: "2022-04-30",
  });
  assertEquals(films[1].rating, null);
  assertEquals(films[2].name, "Alien, Director's Cut");
  // a folder around everything is fine; a zip without watched.csv isn't
  assertEquals((await readExport(await zipOf({ "export/watched.csv": exportFiles["watched.csv"] }))).length, 5);
  await assertRejects(() => readExport(new Uint8Array(100)), Error, "not a zip");
  await assertRejects(async () => await readExport(await zipOf({ "ratings.csv": H })), Error, "watched.csv");
  await assertRejects(async () => await readExport(await zipOf({ "watched.csv": "Film,Year\nx,1" })), Error, "column");
});

const movie = (id: number, title: string, year: number, votes = 1000, originalTitle = title): Titled => ({
  id,
  title,
  originalTitle,
  year,
  votes,
});

Deno.test("films are matched by title and year", () => {
  const m = new Matcher([
    movie(1, "Heat", 1995, 700000),
    movie(2, "Heat", 1986),
    movie(3, "Amélie", 2001, 800000, "Le fabuleux destin d'Amélie Poulain"),
    movie(4, "The Thing", 1982),
    movie(5, "Mindkiller", 1987),
    movie(6, "Twins", 1990, 1000),
    movie(7, "Twins", 1990, 2000),
  ]);
  assertEquals(m.match("Heat", 1995), 1);
  assertEquals(m.match("Heat", 1986), 2);
  assertEquals(m.match("amelie", 2002), 3); // a year off is fine
  assertEquals(m.match("Le Fabuleux Destin d’Amélie Poulain", 2001), 3);
  assertEquals(m.match("Thing", 1982), 4);
  assertEquals(m.match("Mind Killer", 1987), 5);
  assertEquals(m.match("Heat", 2000), undefined);
  assertEquals(m.match("Twins", 1990), undefined); // too close to call
  assertEquals(norm("Naked Gun 33⅓ & Co."), "nakedgun3313andco");
});

Deno.test("importing twice changes nothing, and choices made by hand stay", async () => {
  const user = new UserData(":memory:");
  const movies = [movie(113277, "Heat", 1995), movie(211915, "Amélie", 2001), movie(78748, "Alien", 1979)];
  const zip = await zipOf(exportFiles);
  user.markSeen(211915, false); // marked in the app before
  const first = await importLetterboxd(zip, { user, movies });
  assertEquals(first, { films: 5, matched: 2, waiting: 0, open: 3, skipped: 0 });
  assertEquals(user.seen().get(113277), { liked: true, rating: 9, lastWatched: "2022-04-30" });
  assertEquals(user.seen().get(211915)?.liked, false);

  user.matchLetterboxd("https://boxd.it/c", 78748, "manual");
  user.matchLetterboxd("https://boxd.it/e", null, "skipped");
  user.markSeen(113277, false); // changed their mind in the app
  const before = [...user.seen()];
  assertEquals(await importLetterboxd(zip, { user, movies }), {
    films: 5,
    matched: 3,
    waiting: 0,
    open: 1,
    skipped: 1,
  });
  assertEquals([...user.seen()], before);
  assertEquals(user.seen().get(113277), { liked: false, rating: 9, lastWatched: "2022-04-30" });

  // a film gone from the export is gone from the seen list, unless marked in the app
  const fewer = await zipOf({ "watched.csv": `${H}\n2020-01-01,Amelie,2001,https://boxd.it/b\n` });
  await importLetterboxd(fewer, { user, movies });
  assertEquals([...user.seen().keys()].sort(), [113277, 211915]);
  user.close();
});

Deno.test("TMDB finds the rest by Letterboxd's own titles", async () => {
  const asked: string[] = [];
  const server = Deno.serve({ port: 0, hostname: "127.0.0.1", onListen() {} }, (req) => {
    const url = new URL(req.url);
    asked.push(url.pathname + url.search);
    if (req.headers.get("authorization") !== "Bearer t0k") return new Response(null, { status: 401 });
    if (url.pathname === "/search/movie") {
      const q = url.searchParams.get("query");
      const year = url.searchParams.get("primary_release_year");
      const results = q === "Sequel 4" && !year
        ? [{ id: 1, title: "Other", release_date: "2001-01-01" }, {
          id: 44,
          title: "Sequel IV",
          release_date: "2001-05-01",
        }]
        : q === "Sequel 4"
        ? [{ id: 44, title: "Sequel 4", release_date: "2001-05-01" }]
        : [];
      return Response.json({ results });
    }
    if (url.pathname === "/movie/44") return Response.json({ id: 44, imdb_id: "tt0000002" });
    return new Response(null, { status: 404 });
  });
  const tmdb = { token: "t0k", base: `http://127.0.0.1:${server.addr.port}` };
  try {
    assertEquals(await findOnTmdb("Sequel 4", 2001, tmdb), 2);
    assertEquals(await findOnTmdb("Nowhere", 2010, tmdb), undefined);
    const user = new UserData(":memory:");
    const s = await importLetterboxd(await zipOf(exportFiles), { user, movies: [movie(113277, "Heat", 1995)], tmdb });
    assertEquals(s, { films: 5, matched: 1, waiting: 1, open: 3, skipped: 0 }); // Sequel 4 waits for the catalogue
    assertEquals(user.letterboxd().find((e) => e.name === "Sequel 4")?.how, "tmdb");
    const n = asked.length;
    await importLetterboxd(await zipOf(exportFiles), { user, movies: [movie(113277, "Heat", 1995)], tmdb });
    assertEquals(asked.length - n, 2 * 3, "TMDB's answers are kept: only the open ones are asked again");
    await assertRejects(() => findOnTmdb("x", 1, { ...tmdb, token: "bad" }), Error, "refused");
    user.close();
  } finally {
    await server.shutdown();
  }
});
