// The server half of the windowed app. The window's event loop owns the main
// thread and blocks it, so the server runs here and they talk by messages:
//
//	main → worker   {cmd: "start", logPath}  →  {type: "listening", port} | {type: "failed", message}
//	main → worker   {cmd: "stop"}            →  {type: "stopped"}

/// <reference lib="deno.worker" />

import { openCatalogue, PREFERRED_PORT } from "./app.ts";
import type { Catalogue } from "./db/catalogue.ts";
import { Logger, setDefaultLogger } from "./log.ts";
import { serve } from "./web/server.ts";

const ctl = new AbortController();
let serving: Promise<void> | undefined;
let catalogue: Catalogue | undefined;

self.onmessage = async (e: MessageEvent) => {
  if (e.data.cmd === "stop") {
    ctl.abort();
    await serving;
    catalogue?.close();
    self.postMessage({ type: "stopped" });
    return;
  }
  setDefaultLogger(Logger.toFile(e.data.logPath));
  try {
    catalogue = openCatalogue();
    serving = serve(catalogue, ctl.signal, PREFERRED_PORT, {
      fallback: true,
      onListen: (port) => self.postMessage({ type: "listening", port }),
    });
    await serving;
  } catch (err) {
    self.postMessage({ type: "failed", message: err instanceof Error ? err.message : String(err) });
  }
};
