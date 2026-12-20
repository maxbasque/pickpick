import { assertEquals, assertThrows } from "@std/assert";
import { parseSecrets, readSecrets, writeTmdbToken } from "./secrets.ts";

Deno.test("keys are read with or without quotes", () => {
  assertEquals(parseSecrets('tmdb_token: "abc"\n# note\n'), { tmdbToken: "abc" });
  assertEquals(parseSecrets("tmdb_token:\nother: x"), { tmdbToken: undefined });
});

Deno.test("saving a token keeps the rest of the file, private", () => {
  const path = Deno.makeTempDirSync() + "/secrets.yaml";
  Deno.writeTextFileSync(path, "# mine\nother: x");
  writeTmdbToken("first-token-long-enough", path);
  writeTmdbToken("second-token-long-enough", path);
  assertEquals(Deno.readTextFileSync(path), "# mine\nother: x\ntmdb_token: second-token-long-enough\n");
  assertEquals(readSecrets(path).tmdbToken, "second-token-long-enough");
  assertEquals(Deno.statSync(path).mode! & 0o777, 0o600);
  assertThrows(() => writeTmdbToken("x\ny", path));
});
