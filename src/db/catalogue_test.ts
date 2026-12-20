import { assertEquals } from "@std/assert";
import { Catalogue } from "./catalogue.ts";
import { demoMovies } from "./demo.ts";

function demo(): Catalogue {
  const c = new Catalogue(":memory:");
  c.create(demoMovies);
  return c;
}
const titles = (c: Catalogue, q: string) => c.search(q).map((m) => m.title).sort();

Deno.test("search matches inside words, in any order, in either title", () => {
  const c = demo();
  assertEquals(titles(c, "godf"), ["The Godfather"]);
  assertEquals(titles(c, "runner blade"), ["Blade Runner", "Blade Runner 2049"]);
  assertEquals(titles(c, "chihiro"), ["Spirited Away"]);
  assertEquals(titles(c, "amelie"), ["Amélie"]);
  assertEquals(titles(c, "nothing here"), []);
  assertEquals(titles(c, "  "), []);
  c.close();
});

Deno.test("search handles short words and query syntax as plain text", () => {
  const c = demo();
  assertEquals(titles(c, "he"), [
    "Heat",
    "In the Mood for Love",
    "The Godfather",
    "The Lord of the Rings: The Fellowship of the Ring",
  ]);
  assertEquals(titles(c, "of rings"), ["The Lord of the Rings: The Fellowship of the Ring"]);
  for (const q of ['"', "%", "_", "\\", 'heat" OR "alien', "title:heat", "heat*"]) assertEquals(titles(c, q), [], q);
  c.close();
});

Deno.test("create only fills an empty database", () => {
  const c = demo();
  c.create(demoMovies);
  assertEquals(c.count(), demoMovies.length);
  c.close();
});
