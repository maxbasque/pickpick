import { Builder } from "./db/builder.ts";
import { mergeGenres } from "./core/genres.ts";

// A tiny catalogue for tests, and for CI's smoke test of the built app:
//
//   deno run -A src/testutil.ts <path>

const tags = ["neo-noir", "melancholic", "heist", "space", "heartwarming", "violent", "imdb top 250"];
type Row = [
  id: number,
  title: string,
  year: number,
  rating: number,
  votes: number,
  genres: string[],
  director: number,
  scores: number[] | null,
];
const movies: Row[] = [
  [113277, "Heat", 1995, 8.3, 770000, ["Crime", "Thriller"], 520, [240, 120, 230, 5, 5, 200, 250]],
  [369339, "Collateral", 2004, 7.5, 450000, ["Crime", "Thriller"], 520, [250, 130, 90, 5, 10, 190, 20]],
  [62229, "Le Samouraï", 1967, 8, 60000, ["Crime", "Drama"], 578483, [245, 240, 80, 5, 5, 90, 100]],
  [68646, "The Godfather", 1972, 9.2, 2100000, ["Crime", "Drama"], 338, [60, 110, 20, 5, 20, 200, 255]],
  [211915, "Amélie", 2001, 8.3, 830000, ["Comedy", "Romance"], 466, [5, 120, 5, 5, 240, 5, 220]],
  [78748, "Alien", 1979, 8.5, 1000000, ["Horror", "Science Fiction"], 631, [20, 40, 5, 250, 5, 180, 240]],
  [15398776, "Oppenheimer", 2023, 8.3, 950000, ["Drama", "History"], 634240, null],
  [114000, "Heathers at the Beach", 1996, 5.1, 1200, ["Comedy"], 1, null],
];
const people: [number, string][] = [
  [520, "Michael Mann"],
  [578483, "Jean-Pierre Melville"],
  [338, "Francis Ford Coppola"],
  [466, "Jean-Pierre Jeunet"],
  [631, "Ridley Scott"],
  [634240, "Christopher Nolan"],
  [1, "Nobody Special"],
];

export function fixture(path: string) {
  const db = new Builder(path);
  tags.forEach((t, i) => db.tag(i + 1, t, i));
  db.tag(tags.length + 1, "atomic bomb", null);
  for (const [id, title, year, rating, votes, genres, director, scores] of movies) {
    const originalTitle = id === 211915 ? "Le fabuleux destin d'Amélie Poulain" : title;
    db.movie({ id, title, originalTitle, year, runtime: 120, rating, votes });
    for (const g of genres) db.genreSource(id, "imdb", g);
    for (const [g, c] of mergeGenres({ imdb: genres })) db.genre(id, g, c);
    db.credit(id, director, "director", 0);
    if (scores) db.genome(id, new Uint8Array(scores));
    // the French ones are from France; Alien is British and American; Heathers is unknown to TMDB
    const french = id === 62229 || id === 211915;
    if (id !== 114000) {
      db.describe(id, null, "", french ? "fr" : "en", french ? ["FR"] : id === 78748 ? ["GB", "US"] : ["US"]);
    }
  }
  db.userTag(15398776, 2, 3);
  db.userTag(15398776, 8, 13);
  for (const [id, name] of people) db.person(id, name, 1000);
  db.finish();
}

if (import.meta.main) fixture(Deno.args[0]);
