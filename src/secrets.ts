import { dirname, join } from "@std/path";
import { configDir } from "./paths.ts";

// API keys live in secrets.yaml, as plain "name: value" lines.

export interface Secrets {
  tmdbToken?: string;
}

export const secretsPath = () => join(configDir(), "secrets.yaml");

export function parseSecrets(text: string): Secrets {
  const get = (name: string) => new RegExp(`^${name}:[ \\t]*["']?([^"'\\s#]+)`, "m").exec(text)?.[1];
  return { tmdbToken: get("tmdb_token") };
}

export function readSecrets(path = secretsPath()): Secrets {
  try {
    return parseSecrets(Deno.readTextFileSync(path));
  } catch (err) {
    if (err instanceof Deno.errors.NotFound) return {};
    throw err;
  }
}

// writeTmdbToken changes that one line and leaves the rest of the file alone.
export function writeTmdbToken(token: string, path = secretsPath()) {
  if (!/^[\w.-]{20,1000}$/.test(token)) throw new Error("that doesn't look like a TMDB token");
  let text = "";
  try {
    text = Deno.readTextFileSync(path);
  } catch (err) {
    if (!(err instanceof Deno.errors.NotFound)) throw err;
  }
  const line = `tmdb_token: ${token}`;
  if (/^tmdb_token:/m.test(text)) text = text.replace(/^tmdb_token:.*$/m, line);
  else text += (text === "" || text.endsWith("\n") ? "" : "\n") + line + "\n";
  Deno.mkdirSync(dirname(path), { recursive: true });
  Deno.writeTextFileSync(path, text, { mode: 0o600 });
  Deno.chmodSync(path, 0o600); // mode only applies to a new file
}
