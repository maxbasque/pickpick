// PickPick. With no arguments it opens the app window, with the server
// inside the same process; closing the window stops everything.
//
//   pickpick                      open the window
//   pickpick serve [--port N]     just the server, for development and CI

import { parseArgs } from "@std/cli/parse-args";
import { openCatalogue, PREFERRED_PORT } from "../src/app.ts";

const usage = `usage:
  pickpick                    open the app window
  pickpick serve [--port N]   run only the server (default port ${PREFERRED_PORT})`;

async function runServer(argv: string[]) {
  const { serve } = await import("../src/web/server.ts");
  const args = parseArgs(argv, { string: ["port"], default: { port: String(PREFERRED_PORT) } });
  const port = Number(args.port);
  if (!Number.isInteger(port) || port < 0 || port > 65535) throw new Error(`--port: not a port: ${args.port}`);
  const ctl = new AbortController();
  for (const sig of ["SIGINT", "SIGTERM"] as const) Deno.addSignalListener(sig, () => ctl.abort());
  const catalogue = openCatalogue();
  try {
    await serve(catalogue, ctl.signal, port);
  } finally {
    catalogue.close();
  }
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
