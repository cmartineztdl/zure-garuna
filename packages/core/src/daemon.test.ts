import { describe, expect, test } from "bun:test";
import { ConfigSchema } from "./config";
import { ensureServer, ensureToken, serverVersion, VERSION } from "./daemon";
import { tempDir } from "./testing";

/** A stand-in for `garuna serve`: answers health with `version` (omitted: a 0.1.0 server) and may accept shutdown. */
function fakeServer(version: string | undefined, stoppable: boolean) {
  const server = Bun.serve({
    hostname: "127.0.0.1",
    port: 0,
    fetch(req) {
      const path = new URL(req.url).pathname;
      if (path === "/api/health") return Response.json({ ok: true, ...(version === undefined ? {} : { version }) });
      if (path === "/api/shutdown" && stoppable) {
        setTimeout(() => server.stop(true), 10);
        return Response.json({ ok: true });
      }
      return Response.json({ error: "not found" }, { status: 404 });
    },
  });
  const config = ConfigSchema.parse({ storePath: tempDir(), server: { port: server.port } });
  ensureToken(config);
  return { server, config };
}

describe("ensureServer", () => {
  test("starts one when nothing answers", async () => {
    const { server, config } = fakeServer(VERSION, false);
    server.stop(true);
    let started = 0;
    expect(await ensureServer(config, () => void started++)).toBe("started");
    expect(started).toBe(1);
  });

  test("leaves a server of this version alone", async () => {
    const { server, config } = fakeServer(VERSION, true);
    let started = 0;
    expect(await ensureServer(config, () => void started++)).toBe("running");
    expect(started).toBe(0);
    expect(await serverVersion(config)).toBe(VERSION);
    server.stop(true);
  });

  test("replaces a server left running by another version", async () => {
    const { config } = fakeServer("0.0.1", true);
    let started = 0;
    expect(await ensureServer(config, () => void started++)).toBe("replaced");
    expect(started).toBe(1);
    expect(await serverVersion(config)).toBeNull();
  });

  test("a server too old to be asked to stop is left, and nothing is started over it", async () => {
    const { server, config } = fakeServer(undefined, false);
    let started = 0;
    expect(await serverVersion(config)).toBe("");
    expect(await ensureServer(config, () => void started++)).toBe("stale");
    expect(started).toBe(0);
    server.stop(true);
  });
});
