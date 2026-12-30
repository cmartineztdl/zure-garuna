import { expect, test } from "bun:test";
import { ConfigSchema, callServer, ensureToken, Garuna } from "@zure-garuna/core";
import { FakeEmbedder, tempDir } from "@zure-garuna/core/testing";
import { createHandler } from "./server";

/**
 * What a hook waits for on every prompt, over real HTTP and with a large store. The model is a
 * stand-in (it adds a few ms). The hook gives up at 800 ms; this bound is far under it so that a
 * slowdown is seen long before, and far over the usual 1–5 ms so that a busy CI machine passes.
 */
const BUDGET_MS = 60;

test("a warm injection stays within the latency budget with 500 rules", async () => {
  const config = ConfigSchema.parse({ storePath: tempDir() });
  const g = Garuna.open({ config, embedder: new FakeEmbedder(), llm: null });
  for (let i = 0; i < 500; i++) g.store.create({ body: `Rule ${i}: run suite ${i} with tool${i % 40} before deploy.`, scope: "global" });
  const token = ensureToken(config);
  let handle: (req: Request) => Promise<Response>;
  const server = Bun.serve({ hostname: "127.0.0.1", port: 0, fetch: (req) => handle(req) });
  handle = createHandler(g, token, server.port!);
  const cfg = { ...config, server: { port: server.port! } };
  const ask = (i: number) =>
    callServer(cfg, "/api/inject", { prompt: `run suite ${i} with tool${i % 40}`, cwd: "/tmp", agent: "test", session: `s${i}` }, 10_000);
  try {
    expect(await ask(0)).not.toBeNull(); // the first one builds the index
    const ms: number[] = [];
    for (let i = 1; i <= 30; i++) {
      const t = performance.now();
      expect(await ask(i)).not.toBeNull();
      ms.push(performance.now() - t);
    }
    ms.sort((a, b) => a - b);
    expect(ms[15]!).toBeLessThan(BUDGET_MS);
  } finally {
    server.stop(true);
    g.close();
  }
}, 30_000);
