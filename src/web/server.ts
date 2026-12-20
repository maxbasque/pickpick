import { extname, fromFileUrl, join, relative } from "@std/path";
import type { Catalogue } from "../db/catalogue.ts";
import { log } from "../log.ts";
import { home, results } from "./templates.ts";

type Handler = (req: Request) => Response | Promise<Response>;

// routes is the whole app. It has no login: it is only safe because nothing
// but this user's machine can reach it, so state-changing requests from other
// sites are refused, as are Host names other than localhost or an IP literal
// (DNS rebinding).
export function routes(catalogue: Catalogue): Handler {
  const files = loadStatic();

  const handle: Handler = async (req) => {
    const { pathname, searchParams } = new URL(req.url);
    if (req.method === "POST" && pathname === "/open") {
      const target = String((await req.formData()).get("url") ?? "");
      if (!/^https?:\/\//i.test(target)) return httpError("only http(s) links can be opened", 400);
      openInBrowser(target);
      return new Response(null, { status: 204 });
    }
    if (pathname === "/open") return httpError("method not allowed", 405);
    if (req.method !== "GET" && req.method !== "HEAD") return httpError("method not allowed", 405);

    // a title is never this long; the cap keeps a stray paste cheap
    const q = (searchParams.get("q") ?? "").trim().slice(0, 200);
    if (pathname === "/") return page(home(q, catalogue.search(q), catalogue.count()));
    if (pathname === "/results") return page(results(q, catalogue.search(q)).value);

    const file = pathname.startsWith("/static/") ? files.get(pathname.slice("/static/".length)) : undefined;
    if (!file) return httpError("not found", 404);
    return new Response(file.body, { headers: { "Content-Type": file.type, "Cache-Control": "no-cache" } });
  };
  return checkHost(crossOriginProtection(handle));
}

// serve runs the app on 127.0.0.1 until signal is aborted. If the preferred
// port is busy and fallback is set, any free port is used.
export async function serve(
  catalogue: Catalogue,
  signal: AbortSignal,
  port: number,
  opts: { fallback?: boolean; onListen?: (port: number) => void } = {},
) {
  const handler = routes(catalogue);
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
      "Content-Security-Policy": "default-src 'self'; frame-ancestors 'none'; base-uri 'none'",
      "Cache-Control": "no-store",
    },
  });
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
