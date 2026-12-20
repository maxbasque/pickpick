import { assertEquals, assertThrows } from "@std/assert";
import { fixture } from "../testutil.ts";
import { Catalogue, imdbId, NoCatalogue } from "./catalogue.ts";

const path = Deno.makeTempDirSync() + "/movies.db";
fixture(path);
const c = new Catalogue(path);
const titles = (q: string) => c.search(q).map((m) => m.title);

Deno.test("search matches inside words, in any order, in either title", () => {
  assertEquals(titles("godf"), ["The Godfather"]);
  assertEquals(titles("father the"), ["The Godfather"]);
  assertEquals(titles("poulain"), ["Amélie"]);
  assertEquals(titles("amelie"), ["Amélie"]);
  assertEquals(titles("nothing here"), []);
  assertEquals(titles("  "), []);
});

Deno.test("exact titles come first, then the best known", () => {
  assertEquals(titles("heat"), ["Heat", "Heathers at the Beach"]);
  assertEquals(c.searchPeople("jean-pierre").length, 2);
});

Deno.test("short words and query syntax are plain text", () => {
  assertEquals(titles("he").sort(), ["Heat", "Heathers at the Beach", "Oppenheimer", "The Godfather"]);
  for (const q of ['"', "%", "_", "\\", 'heat" OR "alien', "title:heat", "heat*"]) assertEquals(titles(q), [], q);
});

Deno.test("ids turn back into IMDb's", () => {
  assertEquals(imdbId(68646), "tt0068646");
  assertEquals(imdbId(15398776), "tt15398776");
});

Deno.test("a missing catalogue is its own error", () => {
  assertThrows(() => new Catalogue(path + ".nope"), NoCatalogue);
});
