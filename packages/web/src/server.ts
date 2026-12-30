import { timingSafeEqual } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { ensureToken, Garuna, releaseModels, VERSION } from "@zure-garuna/core";
import { apiRoutes } from "./api";
import { err, json } from "./router";

const HTML_PATH = new URL("./dashboard.html", import.meta.url);
/** Only in the npm package, which brings the page's script already bundled. */
const BUNDLE_PATH = new URL("./dashboard.js", import.meta.url);
const SCRIPT_ENTRY = new URL("./dashboard/main.ts", import.meta.url);
const ICON_PATH = new URL("./garuna.svg", import.meta.url);

export interface ServeOptions {
  port?: number;
  quiet?: boolean;
}

const PAGES = /^\/(?:inbox|usage|retired|activity|list(?:\/[0-9A-Za-z_-]+)?|rule\/[0-9A-Za-z_-]+)?$/;

const LOGIN_TTL_MS = 60_000;

/** One-time codes that let a browser opened by `garuna ui` get the token: each works once, for a minute. */
function loginCodes() {
  const live = new Map<string, number>();
  const prune = () => {
    for (const [code, until] of live) if (until <= Date.now()) live.delete(code);
  };
  return {
    issue(): string {
      prune();
      const code = Buffer.from(crypto.getRandomValues(new Uint8Array(24))).toString("base64url");
      live.set(code, Date.now() + LOGIN_TTL_MS);
      return code;
    },
    redeem(code: unknown): boolean {
      prune();
      return typeof code === "string" && live.delete(code);
    },
  };
}

function sameToken(given: string | null, token: string): boolean {
  const a = Buffer.from(given ?? "");
  const b = Buffer.from(token);
  return a.length === b.length && timingSafeEqual(a, b);
}

/** The dashboard. Only its own script runs: text from a note can't become code, even if it got into the page as HTML. */
function page(): Response {
  const nonce = Buffer.from(crypto.getRandomValues(new Uint8Array(16))).toString("base64");
  const html = readFileSync(HTML_PATH, "utf8").replace("<script ", `<script nonce="${nonce}" `);
  const policy = [
    "default-src 'none'",
    `script-src 'nonce-${nonce}'`,
    "style-src 'unsafe-inline'", // the charts set style attributes
    "img-src 'self' data:",
    "connect-src 'self'",
    "base-uri 'none'",
    "form-action 'none'",
    "frame-ancestors 'none'",
  ];
  return new Response(html, {
    headers: {
      "content-type": "text/html; charset=utf-8",
      "content-security-policy": policy.join("; "),
      "x-frame-options": "DENY",
      "x-content-type-options": "nosniff",
      "referrer-policy": "no-referrer",
      "cache-control": "no-store",
    },
  });
}

/** The page's script. From source it is bundled each time, so a change shows on reload. */
async function script(): Promise<Response> {
  const headers = { "content-type": "text/javascript; charset=utf-8", "x-content-type-options": "nosniff", "cache-control": "no-store" };
  if (existsSync(BUNDLE_PATH)) return new Response(readFileSync(BUNDLE_PATH), { headers });
  const built = await Bun.build({ entrypoints: [fileURLToPath(SCRIPT_ENTRY)], target: "browser" });
  return new Response(await built.outputs[0]!.text(), { headers });
}

/** Builds the request handler (exported for tests). */
export function createHandler(g: Garuna, token: string, port: number, onShutdown?: () => void) {
  const allowedHosts = new Set([`127.0.0.1:${port}`, `localhost:${port}`]);
  const api = apiRoutes(g, onShutdown);
  const codes = loginCodes();

  return async (req: Request): Promise<Response> => {
    const url = new URL(req.url);
    // DNS-rebinding guard: only answer to our own loopback host names.
    if (!allowedHosts.has(req.headers.get("host") ?? "")) return err(403, "bad host");
    if (url.pathname === "/api/health") return json({ ok: true, version: VERSION });
    if (PAGES.test(url.pathname) && req.method === "GET") return page();
    if (url.pathname === "/app.js" && req.method === "GET") return script();
    if (url.pathname === "/icon.svg" && req.method === "GET")
      return new Response(readFileSync(ICON_PATH), { headers: { "content-type": "image/svg+xml", "cache-control": "max-age=3600" } });
    if (!url.pathname.startsWith("/api/")) return err(404, "not found");
    // The page itself holds no secret (anyone who reaches the port can read it): it trades the
    // one-time code in the link `garuna ui` opens for the token.
    if (url.pathname === "/api/login" && req.method === "POST") {
      const { code } = ((await req.json().catch(() => null)) ?? {}) as { code?: unknown };
      return codes.redeem(code) ? json({ token }) : err(401, "this link was already used or has expired: run `garuna ui` again");
    }
    if (!sameToken(req.headers.get("x-garuna-token"), token)) return err(401, "missing or bad token");
    if (url.pathname === "/api/login-code" && req.method === "POST") return json({ code: codes.issue() });

    return api.handle(req, url);
  };
}

/** Starts the server. Resolves to null if another garuna server already owns the port. */
export async function serve(opts: ServeOptions = {}): Promise<{ url: string; stop: () => void } | null> {
  const g = Garuna.open();
  const port = opts.port ?? g.config.server.port;
  const token = ensureToken(g.config);
  let server: ReturnType<typeof Bun.serve>;
  try {
    // Answer first, then go; the model is freed before exit (Bun crashes on teardown otherwise).
    const shutdown = () =>
      void setTimeout(() => {
        server.stop();
        g.close();
        releaseModels().finally(() => process.exit(0));
      }, 20);
    server = Bun.serve({ hostname: "127.0.0.1", port, fetch: createHandler(g, token, port, shutdown) });
  } catch (e) {
    if ((e as { code?: string }).code === "EADDRINUSE") {
      g.close();
      return null;
    }
    throw e;
  }
  // Warm the embedding model so the first hook call is fast.
  g.embedder.embed(["warmup"], "query").catch(() => {
    // Without a model, retrieval reports it on the first real call.
  });
  const url = `http://127.0.0.1:${port}/`;
  if (!opts.quiet) console.log(`garuna server → ${url} (open the dashboard with: garuna ui)`);
  return {
    url,
    stop: () => {
      server.stop();
      g.close();
    },
  };
}
