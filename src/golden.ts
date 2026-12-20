import golden from "../data/golden.json" with { type: "json" };
import { cataloguePath } from "./app.ts";
import { Catalogue } from "./db/catalogue.ts";
import { Engine } from "./engine.ts";
import { parseQuery } from "./rec.ts";

// Checks recommendations against taste: each request should turn up at least
// two of the movies in want (or the only one), and none of never. Run it
// after touching weights.json, vibes.json or the scoring.

const engine = new Engine(new Catalogue(cataloguePath()));
let failed = 0;
for (const { ask, want, never = [] } of golden as { ask: string[]; want: string[]; never?: string[] }[]) {
  const { query, readAs } = parseQuery(ask, engine);
  const titles = engine.recommend({ ...query, count: 8 }).map((p) => p.title);
  const hits = want.filter((t) => titles.includes(t)).length;
  const bad = never.filter((t) => titles.includes(t));
  const ok = hits >= Math.min(2, want.length) && bad.length === 0;
  if (!ok) failed++;
  console.log(
    `${ok ? "ok  " : "FAIL"} ${readAs.join(" + ")}: ${titles.join(", ")}${bad.length ? `  (never ${bad})` : ""}`,
  );
}
console.log(`${golden.length - failed} of ${golden.length} as expected`);
Deno.exit(failed > 0 ? 1 : 0);
