// Runs one ingest off the server's thread, so the app stays responsive.
//
//	in   {rawDir, dbPath, minVotes, tmdb}
//	out  {stage} … {ready: true} {stage} …  then  {done: true} | {error}

/// <reference lib="deno.worker" />

import { ingest } from "./run.ts";

self.onmessage = async (e: MessageEvent) => {
  try {
    await ingest({
      ...e.data,
      onStage: (stage) => self.postMessage({ stage }),
      onReady: () => self.postMessage({ ready: true }),
    });
    self.postMessage({ done: true });
  } catch (err) {
    self.postMessage({ error: err instanceof Error ? err.message : String(err) });
  }
};
