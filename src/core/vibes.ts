import vibes from "../../data/vibes.json" with { type: "json" };
import keywords from "../../data/keyword-vibes.json" with { type: "json" };
import type { Vibe } from "./types.ts";

const table: Record<string, Record<string, number>> = vibes;
// TMDB's words for the same moods, for movies the Tag Genome doesn't cover
const also: Record<string, string[]> = keywords;

export const vibeNames = Object.keys(table);

const plain = (s: string) => s.trim().toLowerCase().replace(/[-_\s]+/g, " ");
const byPlain = new Map(vibeNames.map((n) => [plain(n), n]));

// findVibe understands a name from vibes.json, however it's hyphenated.
export function findVibe(word: string): Vibe | undefined {
  const name = byPlain.get(plain(word));
  return name === undefined
    ? undefined
    : { name, tags: Object.entries(table[name]).map(([name, weight]) => ({ name, weight })), also: also[name] ?? [] };
}

// Every tag the table relies on, for checking against the real data.
export const vibeTags = [...new Set(vibeNames.flatMap((n) => Object.keys(table[n])))];
