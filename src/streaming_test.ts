import { assert, assertEquals } from "@std/assert";
import { fetchCatalogue, popularFirst, StreamingDb, Tmdb } from "./streaming.ts";

Deno.test("a long catalogue is fetched in slices of years", async () => {
  // a fake discover: 30 movies a year from 1990 to 2019, 20 a page, so the
  // whole span is 45 pages; with a page limit of 500 in the real thing,
  // here anything over 10 pages has to be split
  const asked: string[] = [];
  const server = Deno.serve({ port: 0, hostname: "127.0.0.1", onListen() {} }, (req) => {
    const u = new URL(req.url);
    asked.push(u.search);
    assertEquals(u.searchParams.get("watch_region"), "CA");
    const from = Number((u.searchParams.get("primary_release_date.gte") ?? "1870").slice(0, 4));
    const to = Number((u.searchParams.get("primary_release_date.lte") ?? "2100").slice(0, 4));
    const ids: number[] = [];
    for (let y = Math.max(from, 1990); y <= Math.min(to, 2019); y++) for (let i = 0; i < 30; i++) ids.push(y * 100 + i);
    const page = Number(u.searchParams.get("page"));
    return Response.json({
      results: ids.slice((page - 1) * 20, page * 20).map((id) => ({ id })),
      total_pages: Math.ceil(ids.length / 20),
    });
  });
  const tmdb = new Tmdb({ token: "t", base: `http://127.0.0.1:${server.addr.port}`, perSecond: 10_000 });
  const ids = await fetchCatalogue(tmdb, "CA", 8, () => {}, 10);
  assertEquals(ids.size, 30 * 30);
  assert(asked.some((q) => q.includes("primary_release_date")), "it split by date");
  await server.shutdown();
});

Deno.test("streaming lists are kept per region and service", () => {
  const db = new StreamingDb(":memory:");
  db.saveServices("CA", [{ id: 8, name: "Netflix", logo: "/n.png" }, { id: 230, name: "Crave", logo: null }]);
  db.replace("CA", 8, [1, 2]);
  db.replace("CA", 230, [2, 3]);
  db.replace("US", 8, [9]);
  assertEquals([...db.movies("CA", [8])].sort(), [1, 2]);
  assertEquals([...db.movies("CA", [8, 230])].sort(), [1, 2, 3]);
  assertEquals(db.on("CA", [230, 8], [2]).get(2)!.map((s) => s.name), ["Crave", "Netflix"]);
  db.replace("CA", 8, [5]); // a new week's list replaces the old one
  assertEquals([...db.movies("CA", [8])], [5]);
  db.expire(Date.now() + 151 * 864e5);
  assertEquals(db.movies("CA", [8, 230]).size, 0);
  db.close();
});

Deno.test("the best-known services come first", () => {
  const { popular, rest } = popularFirst([{ name: "Zeta" }, { name: "Crave" }, { name: "Netflix" }, { name: "Alpha" }]);
  assertEquals(popular.map((s) => s.name), ["Netflix", "Crave"]);
  assertEquals(rest.map((s) => s.name), ["Alpha", "Zeta"]);
});
