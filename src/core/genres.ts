import map from "../../data/genre-map.json" with { type: "json" };

// Cross-referencing genres. Each source's labels map to one shared list, and a
// genre's confidence is the weighted share of the sources able to claim it
// that do.

export type Source = "imdb" | "movielens" | "tmdb";
export const sources: Source[] = ["imdb", "movielens", "tmdb"];

const labels: Record<Source, Record<string, string>> = { imdb: map.imdb, movielens: map.movielens, tmdb: map.tmdb };
const maxGenres: Partial<Record<Source, number>> = map.maxGenres;

const vocabulary = Object.fromEntries(sources.map((s) => [s, new Set(Object.values(labels[s]))])) as Record<
  Source,
  Set<string>
>;

export const genres: string[] = [...new Set(sources.flatMap((s) => [...vocabulary[s]]))].sort();

// canonical translates a source's labels, dropping ones that aren't genres
// ("IMAX", "TV Movie").
export function canonical(source: Source, raw: string[]): string[] {
  return [...new Set(raw.map((g) => labels[source][g]).filter((g) => g !== undefined))];
}

// mergeGenres combines what each source says about one movie. A source that
// says nothing at all is left out, as is one that couldn't have claimed the
// genre: TMDB has no Film Noir, and IMDb stops at three genres, so a full
// list that omits one isn't a "no".
export function mergeGenres(claims: Partial<Record<Source, string[]>>): Map<string, number> {
  const out = new Map<string, number>();
  for (const g of new Set(Object.values(claims).flat())) {
    let yes = 0, able = 0;
    for (const s of sources) {
      const list = claims[s];
      if (!list || list.length === 0) continue;
      if (list.includes(g)) yes += map.weights[s];
      else if (!vocabulary[s].has(g) || list.length >= (maxGenres[s] ?? Infinity)) continue;
      able += map.weights[s];
    }
    out.set(g, yes / able);
  }
  return out;
}
