import { join } from "@std/path";
import { Catalogue, NoCatalogue } from "./db/catalogue.ts";
import { UserData } from "./db/user.ts";
import { Engine } from "./engine.ts";
import { log } from "./log.ts";
import { MAX_AGE_DAYS } from "./ingest/tmdb.ts";
import { cacheDir, dataDir } from "./paths.ts";
import { importLetterboxd, summarize, type Summary } from "./import/letterboxd.ts";
import { readSecrets, secretsPath, writeTmdbToken } from "./secrets.ts";

// Quark's uses 7373; this sits beside it.
export const PREFERRED_PORT = 7474;

export const cataloguePath = () => join(dataDir(), "movies.db");
export const userPath = () => join(dataDir(), "user.db");
export const tmdbPath = () => join(cacheDir(), "tmdb.db");
export const rawDir = () => join(cacheDir(), "raw");

export interface IngestStatus {
  running: boolean;
  stage: string;
  error: string;
}

// App is what the server works with: the user's data, the engine once there
// is a catalogue, and the job that builds one.
export class App {
  readonly user: UserData;
  readonly ingest: IngestStatus = { running: false, stage: "", error: "" };
  #engine: Engine | undefined;

  constructor(readonly paths: { catalogue: string; user: string; raw: string; tmdb: string; secrets: string }) {
    this.user = new UserData(paths.user);
  }

  // engine is undefined until there is a catalogue this version can read.
  get engine(): Engine | undefined {
    if (this.#engine) return this.#engine;
    try {
      this.#engine = new Engine(new Catalogue(this.paths.catalogue), this.user);
    } catch (err) {
      if (!(err instanceof NoCatalogue)) throw err;
    }
    return this.#engine;
  }

  // startIngest rebuilds the catalogue in the background. The current one
  // stays in use until the new one is complete.
  startIngest(minVotes = 1000) {
    if (this.ingest.running) return;
    Object.assign(this.ingest, { running: true, stage: "Starting", error: "" });
    const worker = new Worker(new URL("./ingest/worker.ts", import.meta.url), { type: "module" });
    const end = (error = "") => {
      worker.terminate();
      Object.assign(this.ingest, { running: false, stage: "", error });
      if (error) log.error("ingest failed", { error });
    };
    worker.onmessage = ({ data }) => {
      if (data.stage) this.ingest.stage = data.stage;
      if (data.error) end(data.error);
      if (data.ready || data.done) {
        this.#engine?.catalogue.close();
        this.#engine = undefined;
      }
      if (data.done) end();
    };
    worker.onerror = (e) => {
      e.preventDefault();
      end(e.message);
    };
    worker.postMessage({
      rawDir: this.paths.raw,
      dbPath: this.paths.catalogue,
      minVotes,
      tmdb: { token: readSecrets(this.paths.secrets).tmdbToken, cachePath: this.paths.tmdb },
      keep: [...this.user.seen().keys()],
    });
  }

  // refreshIfStale renews TMDB's data before the six months its terms allow
  // are up. Call it once at startup.
  refreshIfStale() {
    const tmdb = this.engine?.catalogue.sourceDates().find((d) => d.source === "tmdb");
    if (tmdb && Date.now() - Date.parse(tmdb.at) > MAX_AGE_DAYS * 864e5) this.startIngest();
  }

  // importLetterboxd reads a Letterboxd export into the seen list.
  async importLetterboxd(zip: Uint8Array): Promise<Summary> {
    const engine = this.engine;
    if (!engine) throw new Error("Build the movie catalogue first.");
    const token = readSecrets(this.paths.secrets).tmdbToken;
    return await importLetterboxd(zip, {
      user: this.user,
      movies: engine.catalogue.titles(),
      tmdb: token ? { token } : undefined,
    });
  }
  letterboxdSummary(): Summary | undefined {
    const engine = this.engine;
    return engine && summarize(this.user, new Set(engine.catalogue.titles().map((m) => m.id)));
  }

  get hasTmdbToken(): boolean {
    return readSecrets(this.paths.secrets).tmdbToken !== undefined;
  }
  setTmdbToken(token: string) {
    writeTmdbToken(token, this.paths.secrets);
  }

  close() {
    this.#engine?.catalogue.close();
    this.user.close();
  }
}

export const openApp = () =>
  new App({
    catalogue: cataloguePath(),
    user: userPath(),
    raw: rawDir(),
    tmdb: tmdbPath(),
    secrets: secretsPath(),
  });
