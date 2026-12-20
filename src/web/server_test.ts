import { assert, assertEquals, assertStringIncludes } from "@std/assert";
import { Catalogue } from "../db/catalogue.ts";
import { demoMovies } from "../db/demo.ts";
import { routes } from "./server.ts";

const catalogue = new Catalogue(":memory:");
catalogue.create(demoMovies);
const handler = routes(catalogue);
const base = "http://127.0.0.1:7474";
const get = (path: string, headers = {}) => handler(new Request(base + path, { headers }));

Deno.test("pages and fragments show results", async () => {
  const full = await (await get("/?q=godf")).text();
  assertStringIncludes(full, "<!doctype html>");
  assertStringIncludes(full, "The Godfather");
  const part = await (await get("/results?q=godf")).text();
  assert(!part.includes("<!doctype"));
  assertStringIncludes(part, "The Godfather");
});

Deno.test("the query is escaped", async () => {
  const body = await (await get("/?q=" + encodeURIComponent('"><script>x</script>'))).text();
  assert(!body.includes("<script>x"));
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
  const open = (url: string, headers: HeadersInit) =>
    handler(new Request(base + "/open", { method: "POST", headers, body: new URLSearchParams({ url }) }));
  assertEquals((await open("https://example.com", { "sec-fetch-site": "cross-site" })).status, 403);
  assertEquals((await open("https://example.com", { origin: "https://evil.example" })).status, 403);
  assertEquals((await open("file:///etc/passwd", { "sec-fetch-site": "same-origin" })).status, 400);
});
