import { genres as allGenres } from "../core/genres.ts";
import type { Mode, Place, Query } from "../core/types.ts";
import { vibeNames } from "../core/vibes.ts";
import type { Engine } from "../engine.ts";

// A request lives in the page's URL: like and with hold ids, genre, not and
// vibe hold names, and each can repeat. Anything unknown or malformed is dropped,
// so an old link still opens.

export type Kind = "like" | "with" | "genre" | "vibe" | "not";

export interface Chip {
  kind: Kind;
  value: string;
  label: string;
}

export interface Request {
  query: Query;
  chips: Chip[];
  region?: string; // the user's streaming country, for where-to-watch links
}

const MAX_CHIPS = 12;

// onMyServices gives what's on the user's streaming services, for stream=1;
// undefined if they haven't chosen any.
export function readRequest(
  p: URLSearchParams,
  engine: Engine,
  onMyServices: () => Set<number> | undefined = () => undefined,
): Request {
  const c = engine.catalogue;
  const chips: Chip[] = [];
  const each = <T>(kind: Kind, find: (v: string) => { value: T; label: string } | undefined): T[] => {
    const out: T[] = [];
    for (const v of new Set(p.getAll(kind))) {
      const hit = chips.length < MAX_CHIPS ? find(v) : undefined;
      if (!hit) continue;
      chips.push({ kind, value: v, label: hit.label });
      out.push(hit.value);
    }
    return out;
  };
  const id = (v: string) => (/^\d{1,10}$/.test(v) ? Number(v) : -1);
  const number = (k: string) => {
    const v = p.get(k) ?? "";
    return /^\d{1,4}$/.test(v) ? Number(v) : undefined;
  };

  const similarTo = each("like", (v) => {
    const m = c.movie(id(v));
    return m && { value: m.id, label: m.year ? `${m.title} (${m.year})` : m.title };
  });
  const people = each("with", (v) => {
    const person = c.person(id(v));
    return person && { value: person.id, label: person.name };
  });
  const genres = each("genre", (v) => (allGenres.includes(v) ? { value: v, label: v } : undefined));
  const notGenres = each("not", (v) => (allGenres.includes(v) ? { value: v, label: v } : undefined));
  const vibes = each("vibe", (v) => {
    const vibe = engine.vibe(v);
    return vibe && { value: vibe, label: vibe.name };
  });
  const place = (k: string, code: RegExp): Place | undefined => {
    const v = p.get(k) ?? "";
    const not = v.startsWith("-");
    return code.test(not ? v.slice(1) : v) ? { code: not ? v.slice(1) : v, not } : undefined;
  };
  const mode = p.get("mode");
  const rating = Number(p.get("rating"));
  const fame = p.get("fame");
  const n = number("n");
  return {
    chips,
    query: {
      people,
      genres,
      similarTo,
      vibes,
      everyone: p.get("all") === "1",
      yearFrom: number("from"),
      yearTo: number("to"),
      minRuntime: number("min"),
      maxRuntime: number("max"),
      minRating: /^\d(\.\d)?$/.test(p.get("rating") ?? "") && rating > 0 ? rating : undefined,
      fame: fame === "known" || fame === "hidden" ? fame : undefined,
      notGenres,
      language: place("lang", /^[a-z]{2}$/),
      country: place("country", /^[A-Z]{2}$/),
      only: p.get("stream") === "1" ? onMyServices() : undefined,
      mode: (mode === "new" || mode === "rewatch" ? mode : "any") as Mode,
      count: Math.min(MAX_PICKS, Math.max(PICKS, n ?? PICKS)),
    },
  };
}

// A page of picks, and how far "Show more" goes.
export const PICKS = 10, MAX_PICKS = 50;

// asksSomething tells an empty page from a request.
export function asksSomething({ query: q, chips }: Request): boolean {
  return chips.length > 0 || q.mode === "rewatch" ||
    [q.yearFrom, q.yearTo, q.minRuntime, q.maxRuntime, q.minRating, q.fame, q.language, q.country, q.only]
      .some((v) => v !== undefined);
}

export interface Suggestion extends Chip {
  detail: string;
}

// suggest answers the search box with everything the text could mean.
export function suggest(text: string, engine: Engine): Suggestion[] {
  const q = text.trim().toLowerCase();
  if (q === "") return [];
  const c = engine.catalogue;
  // "dark" should offer Dark before Dark Humor, and both before Film Noir
  const named = (names: string[], n: number) =>
    names.filter((x) => new RegExp("(^|[\\s-])" + q.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")).test(x.toLowerCase()))
      .sort((a, b) => a.length - b.length).slice(0, n);
  const genres = named(allGenres, 3);
  const vibes = named(vibeNames, 4);
  const tags = q.length < 3 ? [] : c.searchTags(q, 12).filter((t) => engine.vibe(t)?.name === t && !vibes.includes(t));
  const out: Suggestion[] = [
    ...genres.map((g) => ({ kind: "genre" as const, value: g, label: g, detail: "Genre" })),
    ...genres.slice(0, 1).map((g) => ({ kind: "not" as const, value: g, label: `No ${g}`, detail: "Leave out" })),
    ...vibes.map((v) => ({ kind: "vibe" as const, value: v, label: v, detail: "Vibe" })),
    ...c.search(q, 5).map((m) => ({
      kind: "like" as const,
      value: String(m.id),
      label: m.title,
      detail: m.year ? `Movie, ${m.year}` : "Movie",
    })),
    ...c.searchPeople(q, 3).map((p) => ({
      kind: "with" as const,
      value: String(p.id),
      label: p.name,
      detail: "Person",
    })),
    ...tags.slice(0, 4).map((t) => ({ kind: "vibe" as const, value: t, label: t, detail: "Tag" })),
  ];
  // whatever was typed in full goes to the top
  return out.sort((a, b) => Number(b.label.toLowerCase() === q) - Number(a.label.toLowerCase() === q));
}
