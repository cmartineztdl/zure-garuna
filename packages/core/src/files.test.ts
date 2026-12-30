import { describe, expect, test } from "bun:test";
import { chmodSync, existsSync, mkdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { loadConfig, writeDefaultConfig } from "./config";
import { logError } from "./files";
import { Store } from "./store";
import { tempDir } from "./testing";

const mode = (p: string) => statSync(p).mode & 0o777;

describe("only the owner can read what garuna keeps", () => {
  test("a new store is closed to other users", () => {
    const root = join(tempDir(), "store");
    new Store(root);
    expect(mode(root)).toBe(0o700);
  });

  test("a store created open by an earlier version is closed when it is opened", () => {
    const root = join(tempDir(), "store");
    mkdirSync(root);
    chmodSync(root, 0o755);
    new Store(root);
    expect(mode(root)).toBe(0o700);
  });

  test("the config file is closed when written, and when read if it was open", () => {
    const path = join(tempDir(), "garuna", "config.json");
    writeDefaultConfig(path);
    expect(mode(path)).toBe(0o600);
    chmodSync(path, 0o644);
    loadConfig(path);
    expect(mode(path)).toBe(0o600);
  });

  test("errors are logged in the store, also when the config can't be read", () => {
    const root = join(tempDir(), "store");
    logError({ storePath: root }, "test", new Error("first"));
    expect(readFileSync(join(root, "logs", "garuna.log"), "utf8")).toContain("test Error: first");
    expect(mode(root)).toBe(0o700);

    const before = process.env.GARUNA_STORE;
    process.env.GARUNA_STORE = join(tempDir(), "fallback");
    try {
      logError(null, "test", "no config");
      expect(existsSync(join(process.env.GARUNA_STORE, "logs", "garuna.log"))).toBe(true);
    } finally {
      if (before === undefined) delete process.env.GARUNA_STORE;
      else process.env.GARUNA_STORE = before;
    }
  });

  test("logging never throws", () => {
    const file = join(tempDir(), "file");
    writeFileSync(file, "");
    expect(() => logError({ storePath: file }, "test", "x")).not.toThrow();
  });
});
