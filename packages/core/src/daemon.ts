import { spawn } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import pkg from "../package.json" with { type: "json" };
import type { Config } from "./config";
import { writeOnce } from "./files";

/** The version of this code (every package shares one). */
export const VERSION: string = pkg.version;

/** Shared secret between the local server and its clients (hooks, dashboard). */
export function tokenPath(cfg: Config): string {
  return join(cfg.storePath, ".token");
}

export function ensureToken(cfg: Config): string {
  const saved = readToken(cfg);
  if (saved !== null) return saved;
  const token = Buffer.from(crypto.getRandomValues(new Uint8Array(24))).toString("base64url");
  // Two processes may start at once: both must end up with the token of the first.
  return writeOnce(tokenPath(cfg), token) ? token : readFileSync(tokenPath(cfg), "utf8").trim();
}

export function readToken(cfg: Config): string | null {
  try {
    return readFileSync(tokenPath(cfg), "utf8").trim();
  } catch {
    return null;
  }
}

export function serverUrl(cfg: Config): string {
  return `http://127.0.0.1:${cfg.server.port}`;
}

/** Calls the warm server. Returns null when it is not running or too slow, so callers can fall back. */
export async function callServer<T>(cfg: Config, path: string, body: unknown, timeoutMs: number): Promise<T | null> {
  const token = readToken(cfg);
  if (!token) return null;
  try {
    const res = await fetch(serverUrl(cfg) + path, {
      method: "POST",
      headers: { "content-type": "application/json", "x-garuna-token": token },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(timeoutMs),
    });
    if (!res.ok) return null;
    return (await res.json()) as T;
  } catch {
    return null;
  }
}

/**
 * The address that opens the dashboard signed in: a one-time code goes after the `#`, so it is
 * never sent as part of a request. The plain address when the server can't give one (0.2.0 and older).
 */
export async function dashboardUrl(cfg: Config): Promise<string> {
  const res = await callServer<{ code: string }>(cfg, "/api/login-code", {}, 2000);
  return `${serverUrl(cfg)}/${res?.code ? `#login=${res.code}` : ""}`;
}

export async function serverAlive(cfg: Config, timeoutMs = 300): Promise<boolean> {
  try {
    const res = await fetch(`${serverUrl(cfg)}/api/health`, { signal: AbortSignal.timeout(timeoutMs) });
    return res.ok;
  } catch {
    return false;
  }
}

/** The version of the server that answers: null when none does, "" for one from before versions were reported (0.1.0). */
export async function serverVersion(cfg: Config, timeoutMs = 300): Promise<string | null> {
  try {
    const res = await fetch(`${serverUrl(cfg)}/api/health`, { signal: AbortSignal.timeout(timeoutMs) });
    if (!res.ok) return null;
    const v = ((await res.json().catch(() => ({}))) as { version?: unknown }).version;
    return typeof v === "string" ? v : "";
  } catch {
    return null;
  }
}

/** Asks the running server to exit. True once nothing answers on the port; false if it can't be asked (0.1.0) or won't go. */
export async function stopServer(cfg: Config, waitMs = 1500): Promise<boolean> {
  if ((await callServer(cfg, "/api/shutdown", {}, 500)) === null) return false;
  for (const end = Date.now() + waitMs; Date.now() < end; ) {
    if (!(await serverAlive(cfg, 100))) return true;
    await new Promise((r) => setTimeout(r, 50));
  }
  return false;
}

/**
 * Makes sure the server that answers runs this version. After an upgrade the old process would
 * otherwise keep answering hooks with the old code, and serve the new dashboard over the old
 * routes. `start` launches a server (detached). "stale": another version answers and can't be
 * asked to stop; it is left alone and callers fall back to working in-process.
 */
export async function ensureServer(cfg: Config, start: () => void, timeoutMs = 200): Promise<"running" | "started" | "replaced" | "stale"> {
  const v = await serverVersion(cfg, timeoutMs);
  if (v === VERSION) return "running";
  if (v === null) {
    start();
    return "started";
  }
  if (!(await stopServer(cfg))) return "stale";
  start();
  return "replaced";
}

/** Fire-and-forget: runs `argv` detached from the calling process (hooks must return fast). */
export function spawnDetached(argv: string[], env: Record<string, string | undefined> = {}): void {
  const [cmd, ...args] = argv;
  const child = spawn(cmd!, args, { detached: true, stdio: "ignore", env: { ...process.env, ...env } });
  child.unref();
}

/** The command that re-invokes this same CLI (works for linked, installed and source runs). */
export function selfCommand(): string[] {
  const script = process.argv[1];
  // Compiled binaries have no separate script; source/linked runs (incl. symlinks without extension) do.
  const isScript = !!script && script !== process.execPath && existsSync(script) && !script.startsWith("/$bunfs");
  return isScript ? [process.execPath, script] : [process.execPath];
}
