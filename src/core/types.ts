export type Mode = "any" | "new" | "rewatch";

// Place is a language or country asked for, or one to avoid.
export interface Place {
  code: string;
  not: boolean;
}

// Fame: well known is the most-voted 5% or so; hidden gems are little-voted
// but well rated.
export type Fame = "known" | "hidden";
export const FAME = { known: 100_000, hidden: 20_000, gemRating: 7 };

// Query is one request, already resolved to ids and known names.
export interface Query {
  people: number[];
  everyone: boolean; // all the people in one movie, rather than any of them
  genres: string[];
  similarTo: number[];
  vibes: Vibe[];
  yearFrom?: number;
  yearTo?: number;
  minRuntime?: number;
  maxRuntime?: number;
  minRating?: number; // IMDb
  fame?: Fame;
  notGenres?: string[]; // leave these out
  language?: Place; // of the original version, ISO 639-1
  country?: Place; // where it's from, ISO 3166-1
  only?: Set<number>; // only these movies, such as what's on the user's streaming services
  mode: Mode;
  count: number;
}

// Vibe is a mood as weighted tags; a negative weight means "and not this".
export interface Vibe {
  name: string;
  tags: { name: string; weight: number }[];
  also?: string[]; // further words that mean it, where data is thin
}

export interface Scores {
  genre?: number;
  vibe?: number;
  similar?: number;
  rewatch?: number;
  quality: number;
  total: number;
}

// Seen is what we know about a movie the user has watched.
export interface Seen {
  liked: boolean;
  rating: number | null; // out of 10
  lastWatched: string | null; // YYYY-MM-DD
}
