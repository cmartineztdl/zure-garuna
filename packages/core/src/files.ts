import { chmodSync, linkSync, renameSync, rmSync, statSync, writeFileSync } from "node:fs";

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

/** Beside the file, so that the rename stays in one file system. */
function draft(path: string, text: string): string {
  const tmp = `${path}.${process.pid}.tmp`;
  writeFileSync(tmp, text, { mode: 0o600 });
  return tmp;
}

/** Replaces a file in one step: whoever reads it, or a crash in the middle, finds the old text or the new one. */
export function writeWhole(path: string, text: string): void {
  renameSync(draft(path, text), path);
}

/** Writes a file only if there is none, in one step. false: another process had already written it. */
export function writeOnce(path: string, text: string): boolean {
  const tmp = draft(path, text);
  try {
    linkSync(tmp, path);
    return true;
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code === "EEXIST") return false;
    // A file system without hard links.
    writeFileSync(path, text, { mode: 0o600, flag: "wx" });
    return true;
  } finally {
    rmSync(tmp, { force: true });
  }
}
