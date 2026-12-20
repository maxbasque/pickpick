import { join } from "@std/path";

// Where the app keeps its files. Linux follows the XDG directories; macOS
// keeps config and data together in Application Support.

const APP = "pickpick";
const mac = Deno.build.os === "darwin";

export function homeDir(): string {
  return Deno.env.get("HOME") ?? ".";
}

// dataDir holds the databases.
export function dataDir(): string {
  if (mac) return join(homeDir(), "Library", "Application Support", APP);
  return join(Deno.env.get("XDG_DATA_HOME") || join(homeDir(), ".local", "share"), APP);
}

// cacheDir holds what can be deleted and rebuilt at any time.
export function cacheDir(): string {
  if (mac) return join(homeDir(), "Library", "Caches", APP);
  return join(Deno.env.get("XDG_CACHE_HOME") || join(homeDir(), ".cache"), APP);
}

export function logPath(): string {
  if (mac) return join(homeDir(), "Library", "Logs", `${APP}.log`);
  return join(Deno.env.get("XDG_STATE_HOME") || join(homeDir(), ".local", "state"), APP, `${APP}.log`);
}
