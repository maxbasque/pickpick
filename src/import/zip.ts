import { directory, endOfDirectory } from "../ingest/download.ts";

// unzip reads the named text files out of a zip held in memory. A name
// matches a file at the top or inside one folder, as archives sometimes wrap
// everything in one. Missing files are left out of the result.
export async function unzip(bytes: Uint8Array, names: string[]): Promise<Map<string, string>> {
  const { offset, size } = endOfDirectory(bytes.subarray(Math.max(0, bytes.length - 65557)));
  if (offset + size > bytes.length) throw new Error("the zip file is incomplete");
  const entries = directory(bytes.subarray(offset, offset + size));
  const out = new Map<string, string>();
  for (const name of names) {
    const found = [...entries].find(([path]) => path === name || path.replace(/^[^/]+\//, "") === name);
    if (!found) continue;
    const e = found[1];
    if (e.offset + 30 > bytes.length) throw new Error("the zip file is damaged");
    const local = new DataView(bytes.buffer, bytes.byteOffset + e.offset, 30);
    if (local.getUint32(0, true) !== 0x04034b50) throw new Error("the zip file is damaged");
    const start = e.offset + 30 + local.getUint16(26, true) + local.getUint16(28, true);
    const data = bytes.slice(start, start + e.compressed);
    if (data.length !== e.compressed) throw new Error("the zip file is incomplete");
    let raw: Uint8Array;
    if (e.method === 0) raw = data;
    else if (e.method === 8) {
      raw = new Uint8Array(
        await new Response(new Blob([data]).stream().pipeThrough(new DecompressionStream("deflate-raw"))).arrayBuffer(),
      );
    } else throw new Error(`${name} is compressed in a way PickPick can't read`);
    out.set(name, new TextDecoder().decode(raw)); // drops a byte-order mark
  }
  return out;
}
