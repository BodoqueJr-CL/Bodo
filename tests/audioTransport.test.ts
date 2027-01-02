import { test } from "bun:test";
import { fileURLToPath } from "node:url";

test("transport preserves seek, pause and gain across overlapping loads and fades", () => {
  // Isolate the engine from the module mocks in player.test.ts and the fake clock.
  const fixture = fileURLToPath(new URL("./fixtures/audioTransport.ts", import.meta.url));
  const result = Bun.spawnSync([process.execPath, fixture]);
  if (result.exitCode !== 0) throw new Error(result.stderr.toString());
});

test("cold start applies saved crossfade, volume and speed before the first track", () => {
  const fixture = fileURLToPath(new URL("./fixtures/audioTransport.ts", import.meta.url));
  const result = Bun.spawnSync([process.execPath, fixture, "restart"]);
  if (result.exitCode !== 0) throw new Error(result.stderr.toString());
});
