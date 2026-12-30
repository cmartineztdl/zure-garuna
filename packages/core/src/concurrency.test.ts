// The hooks, the server and `garuna learn` are different processes on one store.
import { expect, test } from "bun:test";
import { join } from "node:path";
import { Store } from "./store";
import { tempDir } from "./testing";

const PROCESSES = 6;

/** Runs `body` in several processes on one store, all starting at the same moment, and returns what each one printed. */
async function together(root: string, body: string): Promise<string[]> {
  const file = (name: string) => JSON.stringify(join(import.meta.dir, name));
  const start = Date.now() + 700;
  const script = `
    const { Store } = await import(${file("store.ts")});
    const { ensureToken } = await import(${file("daemon.ts")});
    const store = new Store(${JSON.stringify(root)});
    const me = Number(process.env.ME);
    while (Date.now() < ${start});
    ${body}`;
  const running = Array.from({ length: PROCESSES }, (_, me) =>
    Bun.spawn([process.execPath, "-e", script], { env: { ...process.env, ME: String(me) }, stdout: "pipe", stderr: "pipe" }),
  );
  return Promise.all(
    running.map(async (p) => {
      const [text, err, code] = await Promise.all([new Response(p.stdout).text(), new Response(p.stderr).text(), p.exited]);
      if (code) throw new Error(err);
      return text.trim();
    }),
  );
}

test("a state file is always whole for who reads it", async () => {
  const root = tempDir();
  new Store(root).setState("shared", { by: -1, text: "" });
  const bad = await together(
    root,
    `let bad = 0;
     for (let i = 0; i < 300; i++) {
       if (me % 2) store.setState("shared", { by: me, text: "x".repeat(20000 * me) });
       else if (store.getState("shared") === null) bad++;
     }
     console.log(bad);`,
  );
  expect(bad).toEqual(Array(PROCESSES).fill("0"));
}, 20_000);

test("notes and events written at once are all kept", async () => {
  const root = tempDir();
  await together(root, `for (let i = 0; i < 30; i++) store.create({ body: "rule " + me + "." + i, scope: "global" });`);
  const store = new Store(root);
  const { notes, errors } = store.list();
  expect(errors).toEqual([]);
  expect(new Set(notes.map((n) => n.body)).size).toBe(30 * PROCESSES);
  expect(store.events().filter((e) => e.type === "created")).toHaveLength(30 * PROCESSES);
}, 20_000);

test("only one process gets a piece of work, and all agree on the token", async () => {
  const root = tempDir();
  const got = await together(root, `console.log(store.claim("lock-x", 60000), ensureToken({ storePath: store.root }));`);
  expect(got.filter((x) => x.startsWith("true"))).toHaveLength(1);
  expect(new Set(got.map((x) => x.split(" ")[1])).size).toBe(1);
}, 20_000);

test("work can be taken again once given back, or when its owner died", async () => {
  const store = new Store(tempDir());
  expect([store.claim("k", 1000), store.claim("k", 1000)]).toEqual([true, false]);
  store.deleteState("k");
  expect(store.claim("k", 1000)).toBe(true);
  await Bun.sleep(5);
  expect(store.claim("k", 1)).toBe(true);
});
