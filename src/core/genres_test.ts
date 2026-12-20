import { assertAlmostEquals, assertEquals } from "@std/assert";
import { canonical, mergeGenres } from "./genres.ts";

Deno.test("labels map to the shared list and non-genres drop out", () => {
  assertEquals(canonical("movielens", ["Children", "Sci-Fi", "IMAX"]), ["Family", "Science Fiction"]);
  assertEquals(canonical("tmdb", ["TV Movie"]), []);
});

Deno.test("a source that can't claim a genre doesn't vote against it", () => {
  const m = mergeGenres({ imdb: ["Crime", "Drama", "Film Noir"], movielens: ["Crime", "Film Noir"], tmdb: ["Crime"] });
  assertEquals(m.get("Film Noir"), 1);
  assertEquals(m.get("Crime"), 1);
  assertAlmostEquals(m.get("Drama")!, 1 / 2.8);
});

Deno.test("a full IMDb list isn't a no, a short one is", () => {
  const full = mergeGenres({ imdb: ["Action", "Crime", "Drama"], tmdb: ["Thriller"] });
  assertEquals(full.get("Thriller"), 1);
  const short = mergeGenres({ imdb: ["Action"], tmdb: ["Action", "Thriller"] });
  assertEquals(short.get("Thriller"), 0.5);
});

Deno.test("silent sources are ignored", () => {
  assertEquals(mergeGenres({ imdb: ["Drama"], movielens: [], tmdb: undefined }).get("Drama"), 1);
});
