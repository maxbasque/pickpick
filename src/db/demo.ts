import type { Movie } from "./catalogue.ts";

// A few movies to search until the real ingest exists (milestone 2).
const rows: [string, string, number, string?][] = [
  ["tt0068646", "The Godfather", 1972],
  ["tt0113277", "Heat", 1995],
  ["tt0083658", "Blade Runner", 1982],
  ["tt0078748", "Alien", 1979],
  ["tt0120737", "The Lord of the Rings: The Fellowship of the Ring", 2001],
  ["tt0211915", "Amélie", 2001, "Le fabuleux destin d'Amélie Poulain"],
  ["tt0245429", "Spirited Away", 2001, "Sen to Chihiro no kamikakushi"],
  ["tt0047478", "Seven Samurai", 1954, "Shichinin no samurai"],
  ["tt0118694", "In the Mood for Love", 2000, "Faa yeung nin wah"],
  ["tt0110912", "Pulp Fiction", 1994],
  ["tt0116282", "Fargo", 1996],
  ["tt1856101", "Blade Runner 2049", 2017],
];

export const demoMovies: Movie[] = rows.map(([tconst, title, year, original]) => ({
  tconst,
  title,
  originalTitle: original ?? title,
  year,
}));
