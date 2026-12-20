// Readers for the source files. They are big (title.principals is gigabytes
// unpacked) and we keep a small part of them, so lines are scanned as bytes
// and only the ones a caller wants become strings.

type OnLine = (buf: Uint8Array, start: number, end: number) => void;

// eachLine calls onLine for every line of a compressed file, header included.
// The buffer is only valid during the call.
export async function eachLine(path: string, format: "gzip" | "deflate-raw", onLine: OnLine) {
  const file = await Deno.open(path);
  let rest = new Uint8Array(0);
  for await (const chunk of file.readable.pipeThrough(new DecompressionStream(format))) {
    let buf: Uint8Array = chunk;
    if (rest.length > 0) {
      buf = new Uint8Array(rest.length + chunk.length);
      buf.set(rest);
      buf.set(chunk, rest.length);
    }
    let start = 0;
    for (let nl = buf.indexOf(10, start); nl !== -1; nl = buf.indexOf(10, start)) {
      onLine(buf, start, nl);
      start = nl + 1;
    }
    rest = buf.slice(start);
  }
  if (rest.length > 0) onLine(rest, 0, rest.length);
}

const utf8 = new TextDecoder();

// eachImdbRow reads an IMDb TSV, whose first column is an id like tt0113277
// or nm0000134. Only rows whose numeric id passes keep are decoded. IMDb's \N
// (no value) comes through as "".
export async function eachImdbRow(
  path: string,
  keep: (id: number) => boolean,
  onRow: (id: number, f: string[]) => void,
) {
  let header = true;
  await eachLine(path, "gzip", (buf, start, end) => {
    if (header) {
      header = false;
      return;
    }
    let id = 0;
    for (let i = start + 2; i < end && buf[i] !== 9; i++) id = id * 10 + buf[i] - 48;
    if (!keep(id)) return;
    onRow(id, utf8.decode(buf.subarray(start, end)).split("\t").map((f) => (f === "\\N" ? "" : f)));
  });
}

// eachCsvRow reads a deflated CSV with a header line.
export async function eachCsvRow(path: string, onRow: (f: string[]) => void) {
  let header = true;
  await eachLine(path, "deflate-raw", (buf, start, end) => {
    if (buf[end - 1] === 13) end--;
    if (!header) onRow(splitCsv(utf8.decode(buf.subarray(start, end))));
    header = false;
  });
}

// splitCsv splits one CSV line, honouring "quoted, fields" and "" escapes.
export function splitCsv(line: string): string[] {
  if (!line.includes('"')) return line.split(",");
  const out: string[] = [];
  let field = "", quoted = false;
  for (let i = 0; i < line.length; i++) {
    const c = line[i];
    if (quoted) {
      if (c !== '"') field += c;
      else if (line[i + 1] === '"') field += line[++i];
      else quoted = false;
    } else if (c === '"') quoted = true;
    else if (c === ",") {
      out.push(field);
      field = "";
    } else field += c;
  }
  out.push(field);
  return out;
}
