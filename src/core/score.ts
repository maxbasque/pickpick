import weights from "../../data/weights.json" with { type: "json" };
import type { Scores, Seen, Vibe } from "./types.ts";

export { weights };

// combine averages the scores that apply to this request; what you didn't ask
// about has no influence. A great movie that hardly fits is still no answer, so
// quality counts in full only from a fair fit up.
export function combine(parts: Omit<Scores, "total">): Scores {
  let sum = 0, of = 0;
  for (const [k, w] of Object.entries(weights.total)) {
    const v = parts[k as keyof typeof parts];
    if (v === undefined) continue;
    sum += w * v;
    of += w;
  }
  const { quality: q, rewatch: _, ...asked } = parts;
  const fits = Object.values(asked).filter((v) => v !== undefined);
  if (fits.length > 0) {
    const fit = fits.reduce((a, b) => a + b, 0) / fits.length;
    sum -= weights.total.quality * q * (1 - Math.min(1, fit / 0.5));
  }
  return { ...parts, total: sum / of };
}

// quality is the IMDb rating pulled towards the average movie until enough
// people have voted, stretched so 5.0 is 0 and 8.7 is 1.
export function quality(rating: number, votes: number): number {
  const prior = 25_000, average = 6.2;
  return clamp(((votes * rating + prior * average) / (votes + prior) - 5) / 3.7);
}

// vibeScore rates a movie against one vibe. relevance says how strongly a tag
// applies, 0 to 1. Unwanted tags subtract.
export function vibeScore(tags: { name: string; weight: number }[], relevance: (tag: string) => number): number {
  let want = 0, wantOf = 0, avoid = 0, avoidOf = 0;
  for (const { name, weight } of tags) {
    if (weight > 0) {
      want += weight * relevance(name);
      wantOf += weight;
    } else {
      avoid -= weight * relevance(name);
      avoidOf -= weight;
    }
  }
  return clamp((wantOf ? want / wantOf : 0) - (avoidOf ? 0.5 * avoid / avoidOf : 0));
}

// thinVibeScore does the same from a handful of tags. There, a missing tag
// means nobody bothered, so any hit counts and more hits add up.
export function thinVibeScore(vibe: Vibe, strength: (tag: string) => number): number {
  let miss = 1, avoid = 0;
  const wanted = new Map((vibe.also ?? []).map((name) => [name, 0.8]));
  for (const { name, weight } of vibe.tags) {
    if (weight > 0) wanted.set(name, Math.max(weight, wanted.get(name) ?? 0));
    else avoid = Math.max(avoid, -weight * strength(name));
  }
  for (const [name, weight] of wanted) miss *= 1 - 0.8 * weight * strength(name);
  return clamp(weights.userTagTrust * (1 - miss) * 1.3 - 0.5 * avoid);
}

// rewatchScore says how much someone might want to see a movie again: did they
// like it, and has it been a while? Unknowns sit in the middle.
export function rewatchScore(seen: Seen, now = Date.now()): number {
  const liking = seen.rating !== null ? seen.rating / 10 : seen.liked ? 0.9 : 0.5;
  const years = seen.lastWatched ? (now - Date.parse(seen.lastWatched)) / (365.25 * 864e5) : 2;
  return clamp(liking * (0.4 + 0.6 * clamp(years / 2)) + (seen.liked ? 0.1 : 0));
}

// together scores several wishes at once. Half is the weakest one, so a movie
// that nails one and misses the other loses to one that fits both.
export function together(scores: number[]): number {
  const mean = scores.reduce((a, b) => a + b, 0) / scores.length;
  return (mean + Math.min(...scores)) / 2;
}

export function clamp(x: number): number {
  return Math.min(1, Math.max(0, x));
}
