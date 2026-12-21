import { assert, assertEquals, assertStringIncludes } from "@std/assert";
import { App } from "../app.ts";
import { fixture } from "../testutil.ts";
import { routes } from "./server.ts";
import { exportFiles, zipOf } from "../import/letterboxd_test.ts";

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
  assertStringIncludes(await text("/?from=2050"), "nothing fits");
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

Deno.test("a Letterboxd export can be imported and fixed by hand", async () => {
  // an earlier test saved a token: no asking the real TMDB from here
  try {
    Deno.removeSync(off.secrets);
  } catch { /* no token */ }
  assertEquals((await get("/import")).headers.get("location"), "/settings#letterboxd");
  assertStringIncludes(await text("/settings"), 'action="/import/letterboxd"');
  const form = new FormData();
  form.set("export", new File([await zipOf(exportFiles)], "letterboxd.zip"));
  const send = (path: string, body: FormData | URLSearchParams) =>
    handler(new Request(base + path, { method: "POST", body, headers: { "sec-fetch-site": "same-origin" } }));
  const resp = await send("/import/letterboxd", form);
  assertEquals([resp.status, resp.headers.get("location")], [303, "/import"]);
  let body = await text("/import");
  for (const s of ["<b>2</b> are matched", "To check", "Alien, Director", "Nowhere"]) assertStringIncludes(body, s);

  const c = "https://boxd.it/c";
  assertStringIncludes(await text("/import?q=alien&fix=" + encodeURIComponent(c)), "This one");
  assertEquals((await send("/import/match", new URLSearchParams({ uri: c, movie: "78748" }))).status, 303);
  assertEquals((await send("/import/match", new URLSearchParams({ uri: c, movie: "1" }))).status, 404);
  assertEquals((await send("/import/skip", new URLSearchParams({ uri: "nope" }))).status, 404);
  assertEquals((await send("/import/skip", new URLSearchParams({ uri: "https://boxd.it/e" }))).status, 303);
  body = await text("/import");
  for (const s of ["<b>3</b> are matched", "Skipped", "Check again"]) assertStringIncludes(body, s);
  assert(app.user.seen().has(78748));
  // another site can't import into the seen list
  const evil = await handler(
    new Request(base + "/import/letterboxd", {
      method: "POST",
      body: form,
      headers: { "sec-fetch-site": "cross-site" },
    }),
  );
  assertEquals(evil.status, 403);
});

Deno.test("picks come ten at a time, up to fifty", async () => {
  const count = (body: string) => body.split('<article class="pick').length - 1;
  const first = await text("/panel?genre=Crime");
  assertEquals(count(first), 4); // the fixture has only four crime movies
  assert(!first.includes("more-picks"));
  const engine = app.engine!;
  const { readRequest } = await import("./query.ts");
  const q = (s: string) => readRequest(new URLSearchParams(s), engine).query.count;
  assertEquals([q(""), q("n=20"), q("n=3"), q("n=999"), q("n=x")], [10, 20, 10, 50, 10]);
});

Deno.test("a card's words add themselves to the request", async () => {
  const body = await text(`/panel?like=${HEAT}`);
  assertStringIncludes(body, `data-add="like"`);
  assertStringIncludes(body, `data-add="vibe"`);
  assertStringIncludes(body, `<meter min="0" max="1"`);
  // what's asked already is shown, not offered again
  const crime = await text("/panel?genre=Crime");
  assert(/<span class="tag asked"\s*>Crime<\/span>/.test(crime));
});

Deno.test("a dismissed movie can come back", async () => {
  assertEquals(await post(`/movie/${HEAT}/dismiss`), 204);
  assert(app.user.dismissed().includes(HEAT));
  assertEquals(await post(`/movie/${HEAT}/undismiss`), 204);
  assert(!app.user.dismissed().includes(HEAT));
});
