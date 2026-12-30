import { existsSync, mkdirSync } from "node:fs";
import { join } from "node:path";
import { configPath, Garuna, loadConfig, serverVersion, VERSION, writeDefaultConfig } from "@zure-garuna/core";
import {
  claudeStatus,
  installClaude,
  installOpencode,
  legacyOpencodePluginPath,
  opencodePluginPath,
  uninstallClaude,
  uninstallOpencode,
} from "../agents";
import { type Call, fail, out } from "../io";
import { runSetup, terminalIO } from "../setup";

/** One line per check, "ok", "--" (optional, off) or "FAIL" first. */
async function doctorLines(opts: { skipModel?: boolean } = {}): Promise<string[]> {
  const cfg = loadConfig();
  const ok = (b: boolean) => (b ? "ok  " : "FAIL");
  const lines: string[] = [];
  lines.push(`${ok(existsSync(configPath()))} config        ${configPath()}${existsSync(configPath()) ? "" : " (run garuna setup)"}`);
  const g = Garuna.open({ config: cfg, llm: null });
  try {
    const { notes, errors } = g.store.list();
    lines.push(
      `${ok(errors.length === 0)} store         ${cfg.storePath} (${notes.length} notes${errors.length ? `, ${errors.length} unreadable` : ""})`,
    );
    const noExamples = notes.filter((n) => ["active", "inbox"].includes(n.meta.status) && !n.meta.examples?.length).length;
    lines.push(
      `${noExamples ? "--  " : "ok  "} examples      ${noExamples ? `${noExamples} notes without example prompts (found less often; filled during learning, or run garuna examples)` : "every note has example prompts"}`,
    );
    if (opts.skipModel) lines.push(`--   embeddings    ${cfg.embedding.model} (not loaded now; downloads on first use)`);
    else
      try {
        const t = performance.now();
        await g.embedder.embed(["doctor"], "query");
        lines.push(`ok   embeddings    ${cfg.embedding.model} (${Math.round(performance.now() - t)} ms)`);
      } catch (e) {
        lines.push(`FAIL embeddings    ${(e as Error).message}`);
      }
    const ex = cfg.extractor;
    if (ex.provider === "claude-cli") lines.push(`${ok(!!Bun.which(ex.bin))} extractor     claude -p --model ${ex.model}`);
    else if (ex.provider === "none") lines.push("ok   extractor     none (learning disabled)");
    else lines.push(`ok   extractor     ${ex.provider}:${ex.model}`);
    const sv = await serverVersion(cfg);
    const stale = sv !== null && sv !== VERSION;
    lines.push(
      `${sv === null ? "--  " : stale ? "FAIL" : "ok  "} server        http://127.0.0.1:${cfg.server.port} ${sv === null ? "not running (starts automatically with agent sessions)" : stale ? `running version ${sv || "0.1.0"}, this is ${VERSION}: ${sv ? "run `garuna serve` to replace it" : `stop it once with: kill $(lsof -t -iTCP:${cfg.server.port} -sTCP:LISTEN)`}` : "running"}`,
    );
    const cs = claudeStatus();
    lines.push(
      `${cs === "none" ? "--  " : "ok  "} claude code   ${cs === "plugin" ? "plugin enabled" : cs === "settings" ? "hooks in settings.json" : "not connected (garuna setup)"}`,
    );
    const oc = opencodePluginPath();
    const ocOld = legacyOpencodePluginPath();
    lines.push(
      existsSync(oc)
        ? `ok   opencode      ${oc}`
        : existsSync(ocOld)
          ? `ok   opencode      ${ocOld} (name from before the rename; garuna setup updates it)`
          : "--   opencode      not connected (garuna setup)",
    );
    lines.push(
      `${Bun.which("garuna") ? "ok  " : "FAIL"} PATH          ${Bun.which("garuna") ?? "garuna is not on PATH; hooks cannot run (npm install -g zure-garuna)"}`,
    );
    lines.push(`ok   runtime       Bun ${Bun.version}`);
  } finally {
    g.close();
  }
  return lines;
}

export async function init({ o }: Call): Promise<void> {
  const created = writeDefaultConfig();
  const cfg = loadConfig();
  mkdirSync(join(cfg.storePath, "notes"), { recursive: true });
  out(`${created ? "created" : "exists "}  config  ${configPath()}`);
  out(`ready    store   ${cfg.storePath}`);
  if (o.claude) {
    const { path, backup } = installClaude();
    out(`added    Claude Code hooks → ${path}${backup ? ` (backup: ${backup})` : ""}`);
  }
  if (o.opencode) out(`added    OpenCode plugin → ${installOpencode()}`);
  if (!o.claude && !o.opencode) {
    out("\nNext: connect your agents with `garuna setup` (guided), or by hand:");
    out("  Claude Code:  garuna init --claude     (adds hooks to ~/.claude/settings.json)");
    out("  OpenCode:     garuna init --opencode");
  }
}

export async function uninstall({ o }: Call): Promise<void> {
  if (!o.claude && !o.opencode) fail("pass --claude and/or --opencode");
  if (o.claude) out(`removed  Claude Code hooks from ${uninstallClaude()}`);
  if (o.opencode) {
    uninstallOpencode();
    out("removed  OpenCode plugin");
  }
  out("Your memory was not touched.");
}

export async function doctor(): Promise<void> {
  for (const l of await doctorLines()) out(l);
}

export async function setup({ o }: Call): Promise<void> {
  const opts = { yes: o.yes, noModel: o["no-model"] };
  if (!(await runSetup(opts, terminalIO(opts, doctorLines)))) process.exitCode = 1;
}
