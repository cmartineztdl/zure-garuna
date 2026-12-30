import { appendFileSync, chmodSync, mkdirSync, statSync } from "node:fs";
import { join } from "node:path";
import { type Config, defaultStorePath } from "./config";

/**
 * Takes away what the group and other users can do with a file or directory. On the store's root
 * directory this closes everything inside it, whatever mode each file has. Best effort: a file
 * system without modes, or a path owned by someone else, is left as it is.
 */
export function ownerOnly(path: string): void {
  try {
    const mode = statSync(path).mode & 0o777;
    if (mode & 0o077) chmodSync(path, mode & 0o700);
  } catch {
    // Nothing to do about it here.
  }
}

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
