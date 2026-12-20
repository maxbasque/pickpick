// PickPick. With no arguments it opens the app window, with the server
// inside the same process; closing the window stops everything.
//
//   pickpick                      open the window
//   pickpick serve [--port N]     just the server, for development and CI
//   pickpick rec --like "Heat"    recommendations in the terminal
//   pickpick ingest               download the sources and build the catalogue
//   pickpick import-letterboxd Z  read a Letterboxd export into the seen list

import { parseArgs } from "@std/cli/parse-args";
import { cataloguePath, openApp, PREFERRED_PORT, rawDir, tmdbPath, userPath } from "../src/app.ts";
import { readSecrets } from "../src/secrets.ts";

const usage = `usage:
  pickpick                    open the app window
  pickpick serve [--port N]   run only the server (default port ${PREFERRED_PORT})
  pickpick rec [options]          recommendations in the terminal (rec --help)
  pickpick ingest [--min-votes N] download the sources and build the movie catalogue (default 1000 votes)
  pickpick import-letterboxd ZIP  read a Letterboxd data export into the seen list`;

async function runServer(argv: string[]) {
  const { serve } = await import("../src/web/server.ts");
  const args = parseArgs(argv, { string: ["port"], default: { port: String(PREFERRED_PORT) } });
  const port = Number(args.port);
  if (!Number.isInteger(port) || port < 0 || port > 65535) throw new Error(`--port: not a port: ${args.port}`);
  const ctl = new AbortController();
  for (const sig of ["SIGINT", "SIGTERM"] as const) Deno.addSignalListener(sig, () => ctl.abort());
  const app = openApp();
  try {
    await serve(app, ctl.signal, port);
  } finally {
    app.close();
  }
}

async function runIngest(argv: string[]) {
  const { ingest } = await import("../src/ingest/run.ts");
  const args = parseArgs(argv, { string: ["min-votes"], default: { "min-votes": "1000" } });
  const minVotes = Number(args["min-votes"]);
  if (!Number.isInteger(minVotes) || minVotes < 0) throw new Error("--min-votes: want a whole number");
  const { UserData } = await import("../src/db/user.ts");
  const user = new UserData(userPath());
  const keep = [...user.seen().keys()];
  user.close();
  let last = "";
  await ingest({
    keep,
    rawDir: rawDir(),
    dbPath: cataloguePath(),
    minVotes,
    tmdb: { token: readSecrets().tmdbToken, cachePath: tmdbPath() },
    onStage: (stage) => {
      const step = stage.replace(/\d00 of/, "000 of"); // one line per thousand movies
      if (step !== last) console.log(stage);
      last = step;
    },
  });
}

async function runImport(argv: string[]) {
  if (argv.length !== 1) throw new Error("usage: pickpick import-letterboxd <export.zip>");
  const app = openApp();
  try {
    const s = await app.importLetterboxd(Deno.readFileSync(argv[0]));
    console.log(
      `${s.films} films: ${s.matched} matched, ${s.waiting} added at the next catalogue update ` +
        `(pickpick ingest), ${s.open} to check in the app (Settings), ${s.skipped} skipped.`,
    );
  } finally {
    app.close();
  }
}

async function runRec(argv: string[]) {
  const { describe, parseQuery, recUsage } = await import("../src/rec.ts");
  if (argv.length === 0 || argv.includes("--help")) return console.log(recUsage);
  const { Catalogue } = await import("../src/db/catalogue.ts");
  const { Engine } = await import("../src/engine.ts");
  const engine = new Engine(new Catalogue(cataloguePath()));
  const { query, readAs } = parseQuery(argv, engine);
  if (readAs.length > 0) console.log(readAs.join(" + ") + "\n");
  const picks = engine.recommend(query);
  console.log(picks.length > 0 ? picks.map(describe).join("\n\n") : "Nothing matches all of that.");
}

// report shows a startup failure. An app opened from Finder has no terminal,
// so on macOS it's a dialog as well; the text goes in as an argument, not as
// part of the script.
function report(msg: string) {
  console.error("pickpick:", msg);
  if (Deno.build.os !== "darwin" || Deno.stderr.isTerminal()) return;
  const script = 'on run argv\ndisplay dialog (item 1 of argv) with title "PickPick" buttons {"OK"} default button 1 ' +
    "with icon caution\nend run";
  new Deno.Command("/usr/bin/osascript", { args: ["-e", script, `PickPick couldn't start.\n\n${msg}`] })
    .outputSync();
}

if (import.meta.main) {
  const [cmd, ...rest] = Deno.args;
  try {
    // older macOS versions pass -psn_… to apps opened from Finder
    if (cmd === undefined || cmd.startsWith("-psn_")) {
      const { openWindow } = await import("../src/window/window.ts");
      await openWindow().catch((err) => {
        report(err instanceof Error ? err.message : String(err));
        Deno.exit(1);
      });
    } else if (cmd === "serve") {
      await runServer(rest);
    } else if (cmd === "rec") {
      await runRec(rest);
    } else if (cmd === "ingest") {
      await runIngest(rest);
    } else if (cmd === "import-letterboxd") {
      await runImport(rest);
    } else {
      console.error(usage);
      Deno.exit(cmd === "help" || cmd === "--help" ? 0 : 2);
    }
  } catch (err) {
    console.error("pickpick:", err instanceof Error ? err.message : err);
    Deno.exit(1);
  }
  Deno.exit(0);
}
