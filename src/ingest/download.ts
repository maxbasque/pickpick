import { join } from "@std/path";
import { log } from "../log.ts";

// Downloads go to <dir>/<name>, written to a .part file first so an
// interrupted one is never mistaken for a whole file. The ETag beside it says
// whether the server has something newer.

async function ok(resp: Response, url: string, status = 200): Promise<Response> {
  if (resp.status === status) return resp;
  await resp.body?.cancel();
  throw new Error(`${url}: HTTP ${resp.status}`);
}

function readText(path: string): string | undefined {
  try {
    return Deno.readTextFileSync(path);
  } catch (err) {
    if (err instanceof Deno.errors.NotFound) return undefined;
    throw err;
  }
}

function exists(path: string): boolean {
  try {
    return Deno.statSync(path).isFile;
  } catch {
    return false;
  }
}

interface Remote {
  etag: string;
  size: number;
}

async function head(url: string): Promise<Remote> {
  const resp = await ok(await fetch(url, { method: "HEAD" }), url);
  const size = Number(resp.headers.get("content-length"));
  return { size, etag: `${resp.headers.get("etag") ?? resp.headers.get("last-modified") ?? ""} ${size}` };
}

async function save(body: ReadableStream<Uint8Array>, path: string, etag: string, size: number) {
  const part = path + ".part";
  await Deno.writeFile(part, body);
  const got = Deno.statSync(part).size;
  if (size > 0 && got !== size) throw new Error(`${path}: got ${got} bytes, expected ${size}`);
  Deno.renameSync(part, path);
  Deno.writeTextFileSync(path + ".etag", etag);
}

// download fetches url unless the copy on disk is current.
export async function download(url: string, dir: string, name: string): Promise<string> {
  const path = join(dir, name);
  const remote = await head(url);
  if (exists(path) && readText(path + ".etag") === remote.etag) return path;
  log.info("downloading", { name, megabytes: Math.round(remote.size / 1e6) });
  const resp = await ok(await fetch(url), url);
  await save(resp.body!, path, remote.etag, remote.size);
  return path;
}

// downloadMembers fetches single files out of a remote zip with range
// requests: two MovieLens archives hold gigabytes of ratings and reviews we
// don't use. Each is stored as it was in the archive, raw deflate.
export async function downloadMembers(url: string, dir: string, members: Record<string, string>): Promise<string[]> {
  const remote = await head(url);
  const paths = Object.values(members).map((name) => join(dir, name));
  if (paths.every((p) => exists(p) && readText(p + ".etag") === remote.etag)) return paths;

  const range = async (from: number, to: number) =>
    await ok(await fetch(url, { headers: { Range: `bytes=${from}-${to - 1}` } }), url, 206);
  const bytes = async (from: number, to: number) => new Uint8Array(await (await range(from, to)).arrayBuffer());

  const tail = await bytes(Math.max(0, remote.size - 65557), remote.size);
  const { offset, size } = endOfDirectory(tail);
  const entries = directory(await bytes(offset, offset + size));
  for (const [member, name] of Object.entries(members)) {
    const e = entries.get(member);
    if (!e) throw new Error(`${url}: no ${member} inside`);
    if (e.method !== 8) throw new Error(`${url}: ${member} isn't deflated`);
    log.info("downloading", { name: member, megabytes: Math.round(e.compressed / 1e6) });
    // the local header repeats the name but can have its own extra field
    const local = new DataView((await bytes(e.offset, e.offset + 30)).buffer);
    const start = e.offset + 30 + local.getUint16(26, true) + local.getUint16(28, true);
    const resp = await range(start, start + e.compressed);
    await save(resp.body!, join(dir, name), remote.etag, e.compressed);
  }
  return paths;
}

export interface ZipEntry {
  method: number;
  compressed: number;
  offset: number;
}

const view = (b: Uint8Array) => new DataView(b.buffer, b.byteOffset, b.byteLength);

// endOfDirectory finds the zip's central directory from the file's last bytes.
export function endOfDirectory(tail: Uint8Array): { offset: number; size: number } {
  const v = view(tail);
  for (let i = tail.length - 22; i >= 0; i--) {
    if (v.getUint32(i, true) !== 0x06054b50) continue;
    const size = v.getUint32(i + 12, true), offset = v.getUint32(i + 16, true);
    if (offset === 0xffffffff) throw new Error("zip64 archives aren't supported");
    return { offset, size };
  }
  throw new Error("not a zip archive");
}

// directory lists the archive's files from its central directory.
export function directory(b: Uint8Array): Map<string, ZipEntry> {
  const v = view(b);
  const out = new Map<string, ZipEntry>();
  for (let i = 0; i + 46 <= b.length && v.getUint32(i, true) === 0x02014b50;) {
    const name = v.getUint16(i + 28, true);
    out.set(new TextDecoder().decode(b.subarray(i + 46, i + 46 + name)), {
      method: v.getUint16(i + 10, true),
      compressed: v.getUint32(i + 20, true),
      offset: v.getUint32(i + 42, true),
    });
    i += 46 + name + v.getUint16(i + 30, true) + v.getUint16(i + 32, true);
  }
  return out;
}
