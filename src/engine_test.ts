import { assert, assertEquals } from "@std/assert";
import type { Query } from "./core/types.ts";
import { Catalogue } from "./db/catalogue.ts";
import { UserData } from "./db/user.ts";
import { Engine } from "./engine.ts";
import { fixture } from "./testutil.ts";

const path = Deno.makeTempDirSync() + "/movies.db";
fixture(path);
const HEAT = 113277;

function ask(q: Partial<Query>, user?: UserData) {
  const engine = new Engine(new Catalogue(path), user);
  return engine.recommend({
    people: [],
    everyone: false,
    genres: [],
    similarTo: [],
    vibes: [],
    mode: "any",
    count: 3,
    ...q,
  });
}
const titles = (q: Partial<Query>, user?: UserData) => ask(q, user).map((p) => p.title);

Deno.test("similar movies lead, without the movie itself", () => {
  const picks = ask({ similarTo: [HEAT] });
  assertEquals(picks[0].title, "Collateral");
  assert(picks[0].shared.includes("neo-noir"));
  assert(!picks.some((p) => p.shared.includes("imdb top 250")), "acclaim isn't a likeness");
  assert(!picks.some((p) => p.id === HEAT));
});

Deno.test("a vibe changes the order", () => {
  const vibe = { name: "melancholic", tags: [{ name: "melancholic", weight: 1 }] };
  assertEquals(titles({ similarTo: [HEAT], vibes: [vibe] })[0], "Le Samouraï");
});

Deno.test("people, years and genres filter", () => {
  assertEquals(titles({ people: [520] }).sort(), ["Collateral", "Heat"]);
  assertEquals(titles({ people: [520, 631], everyone: true }), []);
  assertEquals(titles({ yearFrom: 2010 }), ["Oppenheimer"]);
  assertEquals(titles({ genres: ["Horror"] }), ["Alien"]);
});

Deno.test("language and country filter, either way", () => {
  const all = titles({ count: 20 });
  assertEquals(titles({ language: { code: "fr", not: false }, count: 20 }).sort(), ["Amélie", "Le Samouraï"]);
  const notEnglish = titles({ language: { code: "en", not: true }, count: 20 });
  assertEquals(notEnglish.sort(), ["Amélie", "Le Samouraï"]); // unknown language is neither
  assertEquals(titles({ country: { code: "GB", not: false }, count: 20 }), ["Alien"]);
  const notUs = titles({ country: { code: "US", not: true }, count: 20 });
  assertEquals(notUs.sort(), ["Amélie", "Le Samouraï"]);
  assert(all.includes("Heathers at the Beach"));
});

Deno.test("only keeps to the movies given", () => {
  assertEquals(titles({ only: new Set([113277, 78748]), count: 20 }).sort(), ["Alien", "Heat"]);
});

Deno.test("rating, fame and genres left out filter", () => {
  const all = titles({ count: 20 });
  assertEquals(titles({ minRating: 9, count: 20 }), ["The Godfather"]);
  const known = titles({ fame: "known", count: 20 });
  assert(!known.includes("Le Samouraï") && !known.includes("Heathers at the Beach") && known.includes("Heat"));
  assertEquals(titles({ fame: "hidden", count: 20 }), []); // the one little-known movie is rated 5.1
  const noHorror = titles({ notGenres: ["Horror"], count: 20 });
  assert(!noHorror.includes("Alien"));
  assertEquals(noHorror.length, all.length - 1);
});

Deno.test("user tags stand in when the genome is missing, and say so", () => {
  const vibe = { name: "atomic bomb", tags: [{ name: "atomic bomb", weight: 1 }] };
  const [first] = ask({ vibes: [vibe] });
  assertEquals(first.title, "Oppenheimer");
  assert(first.lessCertain);
});

Deno.test("seen, rewatch and dismissed", () => {
  const user = new UserData(":memory:");
  user.markSeen(HEAT, true);
  user.markSeen(78748, false);
  user.dismiss(68646);
  assert(!titles({ mode: "new", count: 20 }, user).includes("Heat"));
  assertEquals(titles({ mode: "rewatch", count: 20 }, user), ["Heat", "Alien"]);
  assert(!titles({ count: 20 }, user).includes("The Godfather"));
  user.close();
});
