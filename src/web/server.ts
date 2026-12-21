import { extname, fromFileUrl, join, relative } from "@std/path";
import type { App } from "../app.ts";
import { log } from "../log.ts";
import { asksSomething, readRequest, suggest } from "./query.ts";
import { readAnswers, surprise } from "./surprise.ts";
import {
  findPage,
  importPage,
  ingestPanel,
  panel,
  seenList,
  seenPage,
  type SeenView,
  settingsPage,
  streamingStatus,
  type StreamingView,
  surprisePage,
} from "./templates.ts";
import type { Engine, Pick } from "../engine.ts";

type Handler = (req: Request) => Response | Promise<Response>;

const SEEN_PAGE = 60;
const MAX_UPLOAD = 50e6; // a Letterboxd export with years of diary is well under 1 MB

// routes is the whole app. It has no login: it is only safe because nothing
// but this user's machine can reach it, so state-changing requests from other
// sites are refused, as are Host names other than localhost or an IP literal
// (DNS rebinding).
export function routes(app: App): Handler {
  const files = loadStatic();
  const onMyServices = () => app.onMyServices();
  const hasServices = () => app.user.streaming().services.length > 0;
  // which of the user's services each pick is on
  const withServices = (picks: Pick[]) => {
    const on = app.servicesOf(picks.map((p) => p.id));
    for (const p of picks) p.services = on.get(p.id);
    return picks;
  };
  // the languages and countries in the catalogue, counted once per catalogue
  const places = new WeakMap<
    Engine,
    { languages: { code: string; movies: number }[]; countries: { code: string; movies: number }[] }
  >();
  const placesOf = (engine: Engine) => {
    let p = places.get(engine);
    if (!p) {
      places.set(engine, p = { languages: engine.catalogue.languages(), countries: engine.catalogue.countries() });
    }
    return p;
  };
  const streamingView = (): StreamingView => {
    const { region, services } = app.user.streaming();
    const dates = services.map((id) => app.streaming.fetchedAt(region, id));
    return {
      region,
      chosen: services,
      regions: app.streaming.regions(),
      services: app.streaming.services(region),
      updated: dates.some((d) => d === undefined) ? undefined : Math.min(...(dates as number[])),
      status: app.streamStatus,
    };
  };

  const get = (pathname: string, params: URLSearchParams): Response => {
    if (pathname.startsWith("/static/")) {
      const file = files.get(pathname.slice("/static/".length));
      if (!file) return httpError("not found", 404);
      return new Response(file.body, { headers: { "Content-Type": file.type, "Cache-Control": "no-cache" } });
    }
    const engine = app.engine;
    if (pathname === "/settings") {
      return page(settingsPage({
        ingest: app.ingest,
        movies: engine?.catalogue.count() ?? null,
        dates: engine?.catalogue.sourceDates() ?? [],
        dismissed: app.user.dismissed().length,
        hasTmdbToken: app.hasTmdbToken,
        letterboxd: app.letterboxdSummary(),
        streaming: streamingView(),
      }));
    }
    if (pathname === "/streaming/status") return page(streamingStatus(streamingView()).value);
    if (pathname === "/ingest") return page(ingestPanel(app.ingest, !engine).value);
    // everything else needs a catalogue
    if (!engine) return new Response(null, { status: 303, headers: { Location: "/settings" } });

    if (pathname === "/" || pathname === "/panel") {
      const r = { ...readRequest(params, engine, onMyServices), region: app.user.streaming().region };
      const picks = withServices(asksSomething(r) ? engine.recommend(r.query) : []);
      if (pathname === "/panel") return page(panel(r, picks, examples).value);
      return page(findPage(r, picks, examples, {
        ...placesOf(engine),
        region: app.user.streaming().region,
        hasServices: hasServices(),
      }));
    }
    if (pathname === "/surprise") {
      const answers = readAnswers(params);
      const result = answers && surprise(answers, engine, onMyServices);
      if (result) {
        withServices(result.picks);
        result.request.region = app.user.streaming().region;
      }
      return page(surprisePage(answers, result, hasServices()));
    }
    if (pathname === "/suggest") {
      return Response.json(suggest((params.get("q") ?? "").slice(0, 100), engine), {
        headers: { "Cache-Control": "no-store" },
      });
    }
    if (pathname === "/import") {
      const entries = app.user.letterboxd();
      if (entries.length === 0) return see("/settings#letterboxd");
      const fixing = entries.find((e) => e.uri === params.get("fix"));
      const q = (params.get("q") ?? fixing?.name ?? "").trim().slice(0, 100);
      return page(importPage({
        entries,
        movie: (id) => engine.catalogue.movie(id),
        ingest: app.ingest,
        hasTmdbToken: app.hasTmdbToken,
        fix: fixing && { entry: fixing, q, movies: q ? engine.catalogue.search(q, 12) : [] },
      }));
    }
    if (pathname === "/seen" || pathname === "/seen/list") {
      const q = (params.get("q") ?? "").trim().slice(0, 100);
      const n = /^\d{1,4}$/.test(params.get("page") ?? "") ? Number(params.get("page")) : 0;
      const movies = q ? engine.catalogue.search(q, SEEN_PAGE) : engine.catalogue.popular(SEEN_PAGE, n * SEEN_PAGE);
      const next = !q && movies.length === SEEN_PAGE ? n + 1 : null;
      const view: SeenView = { q, movies, seen: app.user.seen(), next };
      return page(pathname === "/seen" ? seenPage(view) : seenList(view).value);
    }
    return httpError("not found", 404);
  };

  const post = async (pathname: string, req: Request): Promise<Response> => {
    const done = () => new Response(null, { status: 204 });
    if (pathname === "/open") {
      const target = String((await req.formData()).get("url") ?? "");
      if (!/^https?:\/\//i.test(target)) return httpError("only http(s) links can be opened", 400);
      openInBrowser(target);
      return done();
    }
    if (pathname === "/ingest") {
      app.startIngest();
      return done();
    }
    if (pathname === "/tmdb") {
      try {
        app.setTmdbToken(String((await req.formData()).get("token") ?? "").trim());
      } catch (err) {
        return httpError(err instanceof Error ? err.message : String(err), 400);
      }
      app.startIngest();
      return done();
    }
    if (pathname === "/import/letterboxd") {
      if (Number(req.headers.get("content-length") ?? 0) > MAX_UPLOAD) return httpError("that file is too big", 413);
      const file = (await req.formData()).get("export");
      if (!(file instanceof File)) return httpError("choose your Letterboxd export first", 400);
      try {
        await app.importLetterboxd(new Uint8Array(await file.arrayBuffer()));
      } catch (err) {
        return httpError(err instanceof Error ? err.message : String(err), 400);
      }
      return see("/import");
    }
    // /import/match, skip or reopen: a decision about one imported film
    const fix = /^\/import\/(match|skip|reopen)$/.exec(pathname);
    if (fix) {
      const form = await req.formData();
      const uri = String(form.get("uri") ?? "");
      if (!app.user.letterboxd().some((e) => e.uri === uri)) return httpError("no such film in the import", 404);
      if (fix[1] === "match") {
        const id = Number(form.get("movie"));
        if (!Number.isInteger(id) || !app.engine?.catalogue.movie(id)) return httpError("no such movie", 404);
        app.user.matchLetterboxd(uri, id, "manual");
      } else app.user.matchLetterboxd(uri, null, fix[1] === "skip" ? "skipped" : "open");
      return see("/import");
    }
    if (pathname === "/streaming") {
      const form = await req.formData();
      const region = String(form.get("region") ?? "");
      const services = form.getAll("service").map(Number);
      if (!/^[A-Z]{2}$/.test(region) || services.some((s) => !Number.isInteger(s) || s <= 0) || services.length > 50) {
        return httpError("that's not a country and a list of services", 400);
      }
      app.setStreaming(region, services);
      return see("/settings#streaming");
    }
    if (pathname === "/streaming/refresh") {
      app.refreshStreaming(true);
      return done();
    }
    if (pathname === "/restore") {
      app.user.restoreDismissed();
      return done();
    }
    // /movie/<id>/seen, liked, unseen, dismiss or undismiss
    const m = /^\/movie\/(\d{1,10})\/(seen|liked|unseen|dismiss|undismiss)$/.exec(pathname);
    if (!m) return httpError("not found", 404);
    const id = Number(m[1]);
    if (!app.engine?.catalogue.movie(id)) return httpError("no such movie", 404);
    if (m[2] === "dismiss") app.user.dismiss(id);
    else if (m[2] === "undismiss") app.user.undismiss(id);
    else if (m[2] === "unseen") app.user.unmarkSeen(id);
    else app.user.markSeen(id, m[2] === "liked");
    return done();
  };

  return checkHost(crossOriginProtection((req) => {
    const { pathname, searchParams } = new URL(req.url);
    if (req.method === "POST") return post(pathname, req);
    if (req.method !== "GET" && req.method !== "HEAD") return httpError("method not allowed", 405);
    return get(pathname, searchParams);
  }));
}

const examples = [
  { href: "/?like=113277&vibe=melancholic", text: "Like Heat, but melancholic" },
  { href: "/?genre=Comedy&vibe=cozy&max=110", text: "A cozy comedy under 110 minutes" },
  { href: "/?vibe=neon+noir&from=2010", text: "Neon noir since 2010" },
  { href: "/?genre=Horror&vibe=slow+burn", text: "Slow burn horror" },
  { href: "/?with=199&with=134&all=1", text: "Al Pacino and Robert De Niro together" },
];

// serve runs the app on 127.0.0.1 until signal is aborted. If the preferred
// port is busy and fallback is set, any free port is used.
export async function serve(
  app: App,
  signal: AbortSignal,
  port: number,
  opts: { fallback?: boolean; onListen?: (port: number) => void } = {},
) {
  const handler = routes(app);
  const listen = (port: number) =>
    Deno.serve({
      hostname: "127.0.0.1",
      port,
      signal,
      onListen: (addr) => {
        log.info("listening", { addr: `http://127.0.0.1:${addr.port}` });
        opts.onListen?.(addr.port);
      },
      onError: (err) => {
        log.error("request failed", { err });
        return httpError("internal error", 500);
      },
    }, handler);
  let server: Deno.HttpServer;
  try {
    server = listen(port);
  } catch (err) {
    if (!opts.fallback || !(err instanceof Deno.errors.AddrInUse)) throw err;
    server = listen(0);
  }
  await server.finished;
}

function page(body: string): Response {
  return new Response(body, {
    headers: {
      "Content-Type": "text/html; charset=utf-8",
      "Content-Security-Policy":
        "default-src 'self'; img-src 'self' https://image.tmdb.org; frame-ancestors 'none'; base-uri 'none'",
      "Cache-Control": "no-store",
    },
  });
}

// see sends the browser on to another page, as after a form is posted.
function see(location: string): Response {
  return new Response(null, { status: 303, headers: { Location: location } });
}

function httpError(msg: string, status: number): Response {
  return new Response(msg + "\n", {
    status,
    headers: { "Content-Type": "text/plain; charset=utf-8", "X-Content-Type-Options": "nosniff" },
  });
}

function checkHost(next: Handler): Handler {
  return (req) => {
    let host = req.headers.get("host") ?? new URL(req.url).host;
    const m = /^(\[[^\]]*\]|[^:]*)(?::\d*)?$/.exec(host);
    if (m) host = m[1];
    host = host.replace(/^\[/, "").replace(/\]$/, "");
    if (host !== "localhost" && !isIP(host)) return httpError("unrecognized host", 403);
    return next(req);
  };
}

function isIP(h: string): boolean {
  if (/^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.test(h)) return h.split(".").every((p) => +p <= 255);
  if (!h.includes(":")) return false;
  try {
    new URL(`http://[${h}]/`);
    return true;
  } catch {
    return false;
  }
}

// crossOriginProtection refuses state-changing cross-site requests.
// Sec-Fetch-Site decides when the browser
// sends it, else an Origin that doesn't match the Host.
function crossOriginProtection(next: Handler): Handler {
  return (req) => {
    if (["GET", "HEAD", "OPTIONS"].includes(req.method)) return next(req);
    const site = req.headers.get("sec-fetch-site") ?? "";
    if (site === "same-origin" || site === "none") return next(req);
    if (site !== "") return httpError("cross-origin request detected from Sec-Fetch-Site header", 403);
    const origin = req.headers.get("origin") ?? "";
    if (origin === "") return next(req);
    try {
      if (new URL(origin).host === (req.headers.get("host") ?? new URL(req.url).host)) return next(req);
    } catch { /* unparseable origin: refuse */ }
    return httpError(
      "cross-origin request detected, and/or browser is out of date: " +
        "Sec-Fetch-Site is missing, and Origin does not match Host",
      403,
    );
  };
}

const contentTypes: Record<string, string> = {
  ".css": "text/css; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".woff2": "font/woff2",
  ".txt": "text/plain; charset=utf-8",
};

// loadStatic reads the static files into memory; they ship inside the compiled
// binary.
function loadStatic(): Map<string, { body: Uint8Array<ArrayBuffer>; type: string }> {
  const root = fromFileUrl(new URL("./static/", import.meta.url));
  const files = new Map<string, { body: Uint8Array<ArrayBuffer>; type: string }>();
  const walk = (dir: string) => {
    for (const e of Deno.readDirSync(dir)) {
      const p = join(dir, e.name);
      if (e.isDirectory) walk(p);
      else {
        files.set(relative(root, p), {
          body: Deno.readFileSync(p),
          type: contentTypes[extname(p)] ?? "application/octet-stream",
        });
      }
    }
  };
  walk(root);
  return files;
}

// openInBrowser opens url in the default browser.
function openInBrowser(url: string) {
  const cmd = Deno.build.os === "darwin" ? "open" : "xdg-open";
  new Deno.Command(cmd, { args: [url], stdin: "null" }).spawn().status.catch(() => {});
}
