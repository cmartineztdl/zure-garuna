import { spawnSync } from "node:child_process";
import { dashboardUrl, loadConfig, serverAlive, serverUrl, serverVersion, stopServer, VERSION } from "@zure-garuna/core";
import { type Call, fail, out } from "../io";

/** serve and ui. */
export async function serveOrOpen({ cmd, o }: Call): Promise<void> {
  const { serve } = await import("@zure-garuna/web");
  const cfg = loadConfig();
  // A server left running by another version (after an upgrade) is replaced, not joined.
  const at = { ...cfg, server: { port: o.port ? Number(o.port) : cfg.server.port } };
  const running = await serverVersion(at);
  if (running !== null && running !== VERSION && !(await stopServer(at))) {
    if (o.quiet) return;
    fail(
      `a garuna server from version ${running || "0.1.0"} is running on port ${at.server.port} and can't be asked to stop. Stop it once by hand:\n  kill $(lsof -t -iTCP:${at.server.port} -sTCP:LISTEN)`,
    );
  }
  const s = await serve({ port: o.port ? Number(o.port) : undefined, quiet: o.quiet });
  if (!s && !(await serverAlive(at))) fail("port in use by something else");
  if (!s && !o.quiet) out(`garuna server already running → ${serverUrl(at)}/`);
  if (cmd === "ui") {
    const url = await dashboardUrl(at);
    if (o["no-open"]) out(`open within a minute (works once) → ${url}`);
    else spawnSync(process.platform === "darwin" ? "open" : "xdg-open", [url]);
  }
  if (!s) return;
  await Promise.withResolvers<never>().promise; // run until killed
}

export async function tui(): Promise<void> {
  const { runTui } = await import("@zure-garuna/tui");
  await runTui();
}
