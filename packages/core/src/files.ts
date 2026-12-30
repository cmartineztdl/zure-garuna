import { chmodSync, statSync } from "node:fs";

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
