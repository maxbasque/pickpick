import { join } from "@std/path";
import { Catalogue } from "./db/catalogue.ts";
import { demoMovies } from "./db/demo.ts";
import { cacheDir } from "./paths.ts";

// Quark's uses 7373; this sits beside it.
export const PREFERRED_PORT = 7474;

// openCatalogue opens the database the app serves from: a demo one until the
// ingest exists.
export function openCatalogue(): Catalogue {
  const c = new Catalogue(join(cacheDir(), "demo.db"));
  c.create(demoMovies);
  return c;
}
