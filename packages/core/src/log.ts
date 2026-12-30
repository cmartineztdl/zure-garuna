import { appendFileSync, mkdirSync } from "node:fs";
import { join } from "node:path";
import { type Config, defaultStorePath } from "./config";
import { ownerOnly } from "./files";

/** Appends an error to `<store>/logs/garuna.log`; to the default store when the config can't be read. Never throws. */
export function logError(cfg: Pick<Config, "storePath"> | null, source: string, err: unknown): void {
  try {
    const root = cfg?.storePath ?? defaultStorePath();
    const dir = join(root, "logs");
    mkdirSync(dir, { recursive: true, mode: 0o700 });
    ownerOnly(root);
    appendFileSync(join(dir, "garuna.log"), `${new Date().toISOString()} ${source} ${(err as Error)?.stack ?? err}\n`, { mode: 0o600 });
  } catch {
    // Logging must never be what breaks a hook.
  }
}
