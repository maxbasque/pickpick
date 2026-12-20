import { assert, assertEquals, assertStringIncludes } from "@std/assert";
import { App } from "../app.ts";
import { fixture } from "../testutil.ts";
import { routes } from "./server.ts";

const dir = Deno.makeTempDirSync();
const off = { tmdb: `${dir}/tmdb.db`, secrets: `${dir}/secrets.yaml` };
fixture(`${dir}/movies.db`);
const app = new App({ catalogue: `${dir}/movies.db`, user: ":memory:", raw: dir, ...off });
const handler = routes(app);
const base = "http://127.0.0.1:7474";
const get = (path: string, headers = {}) => handler(new Request(base + path, { headers }));
const text = async (path: string) => await (await get(path)).text();
const post = async (path: string, headers = {}) =>
  (await handler(new Request(base + path, { method: "POST", headers }))).status;
const HEAT = 113277;

Deno.test("the request in the URL becomes chips and picks", async () => {
  const body = await text(`/?like=${HEAT}&vibe=neo-noir&genre=Crime`);
  assertStringIncludes(body, "<!doctype html>");
  for (const s of ["Heat (1995)", "Collateral", "In common", 'data-value="Crime"']) assertStringIncludes(body, s);
  const part = await text(`/panel?like=${HEAT}`);
  assert(!part.includes("<!doctype"));
  assertStringIncludes(part, "Collateral");
});

Deno.test("nonsense in the URL is ignored", async () => {
  assertStringIncludes(await text("/?like=abc&like=99&with=-1&genre=Nope&vibe=zzz&from=19x&mode=??"), "For example");
  assertStringIncludes(await text("/?from=2050"), "Nothing fits");
});

Deno.test("suggestions cover every kind", async () => {
  const kinds = async (q: string) => (await (await get("/suggest?q=" + q)).json()).map((s: { kind: string }) => s.kind);
  assertEquals((await kinds("heat"))[0], "like");
  assertEquals((await kinds("mann"))[0], "with");
  assertEquals((await kinds("horror"))[0], "genre");
  assertEquals((await kinds("cozy"))[0], "vibe");
  assert((await kinds("atomic")).includes("vibe"));
  assertEquals(await kinds("%20"), []);
});

Deno.test("marking seen, liked and dismissed changes the picks", async () => {
  assertEquals(await post(`/movie/${HEAT}/liked`), 204);
  assertStringIncludes(await text("/?mode=rewatch"), ">Heat</a>");
  assert(!(await text("/?genre=Crime&mode=new")).includes(">Heat</a>"));
  assertStringIncludes(await text("/seen"), '<b id="seen-count">1</b>');
  assertEquals(await post(`/movie/${HEAT}/unseen`), 204);
  assertStringIncludes(await text("/?mode=rewatch"), "Mark more as seen");
  assertEquals(await post(`/movie/${HEAT}/dismiss`), 204);
  assert(!(await text("/?genre=Crime")).includes(">Heat</a>"));
  assertStringIncludes(await text("/settings"), "not to suggest 1 movie");
  assertEquals(await post("/restore"), 204);
  assertStringIncludes(await text("/?genre=Crime"), ">Heat</a>");
  assertEquals(await post("/movie/42/seen"), 404);
});

Deno.test("text from the URL is escaped", async () => {
  assert(!(await text("/seen?q=" + encodeURIComponent('"><script>x</script>'))).includes("<script>x"));
});

Deno.test("without a catalogue everything leads to setup", async () => {
  const empty = new App({ catalogue: `${dir}/none.db`, user: ":memory:", raw: dir, ...off });
  const ask = (path: string) => routes(empty)(new Request(base + path));
  assertEquals((await ask("/")).headers.get("location"), "/settings");
  assertStringIncludes(await (await ask("/settings")).text(), "Download and build");
  empty.close();
});

Deno.test("a token that can't be one is refused, and never shown", async () => {
  const save = (token: string) =>
    handler(new Request(base + "/tmdb", { method: "POST", body: new URLSearchParams({ token }) }));
  assertEquals((await save("no")).status, 400);
  assertEquals((await save("a-long-enough-token\nomdb_key: x")).status, 400);
  app.setTmdbToken("a-token.long_enough-to-pass");
  const body = await text("/settings");
  assertStringIncludes(body, "A TMDB token is saved");
  assert(!body.includes("long_enough"));
});

Deno.test("static files, unknown paths and methods", async () => {
  const css = await get("/static/style.css");
  assertEquals(css.headers.get("content-type"), "text/css; charset=utf-8");
  assertEquals((await get("/static/../server.ts")).status, 404);
  assertEquals((await get("/nope")).status, 404);
  assertEquals((await handler(new Request(base + "/", { method: "DELETE" }))).status, 405);
});

Deno.test("other sites can't reach it", async () => {
  assertEquals((await get("/", { host: "evil.example" })).status, 403);
  assertEquals(await post(`/movie/${HEAT}/seen`, { "sec-fetch-site": "cross-site" }), 403);
  assertEquals(await post("/ingest", { origin: "https://evil.example" }), 403);
  const open = (url: string) =>
    handler(new Request(base + "/open", { method: "POST", body: new URLSearchParams({ url }) }));
  assertEquals((await open("file:///etc/passwd")).status, 400);
});
