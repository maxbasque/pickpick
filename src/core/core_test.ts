import { assert, assertAlmostEquals, assertEquals } from "@std/assert";
import { diversify } from "./diversify.ts";
import { combine, quality, rewatchScore, together, vibeScore } from "./score.ts";
import { likeness, saysSomething } from "./similarity.ts";
import { findVibe } from "./vibes.ts";

Deno.test("only what was asked for counts", () => {
  assertAlmostEquals(combine({ quality: 0.4 }).total, 0.4);
  assert(combine({ quality: 0.4, vibe: 1 }).total > 0.7);
});

Deno.test("a few rave votes don't beat many good ones", () => {
  assert(quality(9.1, 1000) < quality(8.5, 500_000));
});

Deno.test("unwanted tags subtract", () => {
  const tags = [{ name: "sweet", weight: 1 }, { name: "violent", weight: -1 }];
  assertEquals(vibeScore(tags, (t) => (t === "sweet" ? 1 : 0)), 1);
  assertEquals(vibeScore(tags, () => 1), 0.5);
});

Deno.test("fitting both wishes beats nailing one", () => {
  assert(together([0.6, 0.6]) > together([1, 0.2]));
});

Deno.test("likeness ignores parts that can't be compared", () => {
  assertEquals(likeness({ tags: 1 }), 1);
  assertEquals(likeness({}), 0);
});

Deno.test("diversify skips a near copy for something different", () => {
  const items = [{ n: "a", s: 1 }, { n: "a2", s: 0.95 }, { n: "b", s: 0.9 }];
  const alike = (x: { n: string }, y: { n: string }) => (x.n[0] === y.n[0] ? 1 : 0);
  assertEquals(diversify(items, 2, 0.7, (i) => i.s, alike).map((i) => i.n), ["a", "b"]);
});

Deno.test("rewatch prefers liked movies not seen lately", () => {
  const now = Date.parse("2026-12-20");
  const at = (lastWatched: string, rating: number) => rewatchScore({ liked: false, rating, lastWatched }, now);
  assert(at("2015-01-01", 9) > at("2026-12-01", 9));
  assert(at("2015-01-01", 9) > at("2015-01-01", 5));
});

Deno.test("vibes are found however they're spelled", () => {
  assertEquals(findVibe("Slow-Burn")?.name, "slow burn");
  assertEquals(findVibe("feel good")?.name, "feel-good");
  assertEquals(findVibe("nope"), undefined);
});

Deno.test("tags about acclaim and makers say nothing about likeness", () => {
  for (const t of ["imdb top 250", "good acting", "oscar (best actor)", "miyazaki", "c.s. lewis"]) {
    assert(!saysSomething(t), t);
  }
  for (const t of ["neo-noir", "slow paced", "goofy"]) assert(saysSomething(t), t);
});
