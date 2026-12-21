import { parseArgs } from "@std/cli/parse-args";
import { genres as allGenres } from "./core/genres.ts";
import type { Query } from "./core/types.ts";
import { type Catalogue, type Movie } from "./db/catalogue.ts";
import { Engine, type Pick } from "./engine.ts";

// The command-line version: names in, picks out.

export const recUsage = `usage: pickpick rec [options]
  --like TITLE      a movie to resemble; "Heat (1995)" picks the year
  --with NAME       an actor, director or writer
  --all             movies with all the people named, not just one
  --genre GENRE     ${allGenres.join(", ")}
  --vibe WORD       a mood or style, or any tag
  --from, --to      years
  --min, --max      runtime in minutes
  --not GENRE       leave a genre out
  --rating N        IMDb rating at least N
  --known           only well-known movies
  --hidden          only hidden gems: few votes, rated 7 or more
  --count N         how many picks (default 5)
--like, --with, --genre, --not and --vibe can be repeated.`;

const list = ["like", "with", "genre", "vibe", "not"] as const;
const numbers = ["from", "to", "min", "max", "count"] as const;

export function findMovie(c: Catalogue, title: string): Movie {
  const m = /^(.*?)\s*\((\d{4})\)$/.exec(title);
  const found = c.search(m ? m[1] : title, m ? 200 : 1).find((x) => !m || x.year === +m[2]);
  if (!found) throw new Error(`no movie called "${title}" in the catalogue`);
  return found;
}

export function parseQuery(argv: string[], engine: Engine): { query: Query; readAs: string[] } {
  const args = parseArgs(argv, {
    string: [...list, ...numbers, "rating"],
    boolean: ["all", "known", "hidden"],
    collect: [...list],
    unknown: (arg) => {
      throw new Error(`unknown option ${arg}\n${recUsage}`);
    },
  });
  const number = (k: (typeof numbers)[number]) => {
    if (args[k] === undefined) return undefined;
    const n = Number(args[k]);
    if (!args[k] || !Number.isInteger(n) || n < 0) throw new Error(`--${k}: want a whole number`);
    return n;
  };
  const c = engine.catalogue;
  const readAs: string[] = [];
  const similar = args.like.map((t) => findMovie(c, String(t)));
  for (const m of similar) readAs.push(`like ${m.title} (${m.year})`);
  const people = args.with.map((n) => {
    const p = c.searchPeople(String(n), 1)[0];
    if (!p) throw new Error(`nobody called "${n}" in the catalogue`);
    readAs.push(`with ${p.name}`);
    return p;
  });
  const genre = (g: unknown) => {
    const found = allGenres.find((x) => x.toLowerCase() === String(g).toLowerCase());
    if (!found) throw new Error(`no genre "${g}". There is: ${allGenres.join(", ")}`);
    return found;
  };
  const genres = args.genre.map(genre);
  const notGenres = args.not.map(genre);
  const rating = args.rating === undefined ? undefined : Number(args.rating);
  if (rating !== undefined && !(rating >= 0 && rating <= 10)) throw new Error("--rating: want a number from 0 to 10");
  if (args.known && args.hidden) throw new Error("--known and --hidden don't go together");
  const vibes = args.vibe.map((w) => {
    const v = engine.vibe(String(w));
    if (!v) throw new Error(`no vibe or tag called "${w}"`);
    return v;
  });
  readAs.push(...genres, ...notGenres.map((g) => "no " + g), ...vibes.map((v) => v.name));
  return {
    readAs,
    query: {
      people: people.map((p) => p.id),
      everyone: args.all,
      genres,
      similarTo: similar.map((m) => m.id),
      vibes,
      mode: "any",
      yearFrom: number("from"),
      yearTo: number("to"),
      minRuntime: number("min"),
      maxRuntime: number("max"),
      minRating: rating,
      fame: args.known ? "known" : args.hidden ? "hidden" : undefined,
      notGenres,
      count: Math.max(1, number("count") ?? 5),
    },
  };
}

export function describe(p: Pick): string {
  const lines = [
    `${p.title} (${p.year})  ${Math.round(p.scores.total * 100)}%  IMDb ${p.rating}${
      p.runtime ? `  ${p.runtime} min` : ""
    }`,
    `  ${p.genres.map((g) => g.name + (g.confidence < 1 ? ` (${g.sources.join(", ")} only)` : "")).join(", ")}`,
  ];
  if (p.people.length > 0) lines.push(`  ${p.people.map((x) => `${x.name}: ${x.roles.join(", ")}`).join("; ")}`);
  if (p.shared.length > 0) lines.push(`  in common: ${p.shared.join(", ")}`);
  if (p.vibe.length > 0) lines.push(`  vibe: ${p.vibe.join(", ")}`);
  if (p.lessCertain) lines.push("  less certain: few people have tagged this one");
  return lines.join("\n");
}
