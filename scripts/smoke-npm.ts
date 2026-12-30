// Installs the built npm package the way a user does, in a directory of its own, and runs it:
// catches files left out of the bundle, a broken launcher or a missing dependency.
// Run: bun scripts/build-npm.ts && bun scripts/smoke-npm.ts
import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const pkg = join(import.meta.dir, "..", "dist", "npm");
const dir = mkdtempSync(join(tmpdir(), "garuna-smoke-"));
const PORT = "47993";
const env = { ...process.env, GARUNA_STORE: join(dir, "store"), GARUNA_CONFIG: join(dir, "config.json"), GARUNA_SKIP: "" };

function sh(cmd: string[], stdin = ""): string {
  const p = Bun.spawnSync(cmd, { cwd: dir, env, stdin: new TextEncoder().encode(stdin) });
  if (p.exitCode !== 0) throw new Error(`${cmd.join(" ")} exited ${p.exitCode}\n${p.stdout}\n${p.stderr}`);
  return p.stdout.toString();
}
function check(what: string, ok: boolean): void {
  if (!ok) throw new Error(`failed: ${what}`);
  console.log(`ok  ${what}`);
}

let server: ReturnType<typeof Bun.spawn> | null = null;
try {
  const tarball = sh(["npm", "pack", pkg, "--silent"]).trim();
  sh(["npm", "init", "-y"]);
  sh(["npm", "install", "--no-audit", "--no-fund", join(dir, tarball)]);
  const bin = join(dir, "node_modules", ".bin", "garuna");
  const { version } = JSON.parse(readFileSync(join(pkg, "package.json"), "utf8")) as { version: string };

  check("--version", sh([bin, "--version"]).trim() === version);
  check("list on an empty store", Array.isArray(JSON.parse(sh([bin, "list", "--json"]))));
  check("a hook that gets nonsense exits 0", sh([bin, "hook", "claude", "stop"], "{not json") === "");

  const plugin = join(dir, "node_modules", "zure-garuna", "dist", "opencode-plugin.js");
  sh([
    process.execPath,
    "-e",
    `const p = (await import(${JSON.stringify(plugin)})).default; if (p.id !== "zure-garuna" || typeof p.setup !== "function") process.exit(1);`,
  ]);
  check("the OpenCode plugin loads", true);
  check("OpenCode's SDK is not installed with it", !existsSync(join(dir, "node_modules", "@opencode")));

  server = Bun.spawn([bin, "serve", "--quiet", "--port", PORT], { cwd: dir, env, stdout: "ignore", stderr: "ignore" });
  const url = `http://127.0.0.1:${PORT}`;
  let up = false;
  for (let i = 0; i < 100 && !up; i++) {
    up = await fetch(`${url}/api/health`).then(
      (r) => r.ok,
      () => false,
    );
    if (!up) await Bun.sleep(100);
  }
  check("the server starts", up);
  check("the dashboard's script is in the package", (await (await fetch(new URL("/app.js", url))).text()).includes("garuna.token"));
  check("the dashboard is in the package", (await (await fetch(url)).text()).includes("<title>Zure Garuna"));
  const token = readFileSync(join(dir, "store", ".token"), "utf8").trim();
  const api = (path: string, init: RequestInit = {}) => fetch(url + path, { ...init, headers: { "x-garuna-token": token } });
  check("the api answers", (await api("/api/notes")).ok);
  check("the server stops when asked", (await api("/api/shutdown", { method: "POST" })).ok);
  await server.exited;
} finally {
  server?.kill();
  rmSync(dir, { recursive: true, force: true });
}
