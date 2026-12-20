export type Mode = "any" | "new" | "rewatch";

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
