import type { z } from "zod";

export const json = (data: unknown, status = 200) => Response.json(data, { status });
export const err = (status: number, message: string) => json({ error: message }, status);

export interface RouteContext<Body> {
  /** The checked body; `undefined` for a route without a schema. */
  body: Body;
  query: URLSearchParams;
  /** What `:id` matched. Only letters, digits, `-` and `_`, so it can't leave the notes directory. */
  id: string;
}

interface Route {
  method: string;
  path: RegExp;
  run: (req: Request, query: URLSearchParams, id: string) => Promise<Response>;
}

type Handler<Body> = (c: RouteContext<Body>) => unknown;

/** The first problem, naming the field: "ids: Too small…". */
function problem(e: z.ZodError): string {
  const issue = e.issues[0];
  if (!issue) return "bad request";
  return issue.path.length ? `${issue.path.join(".")}: ${issue.message}` : issue.message;
}

/**
 * Routes that say what body they take. A body that doesn't fit is answered with 400 before the
 * handler runs, so a handler never sees unchecked input. What a handler returns is sent as JSON,
 * unless it is already a Response.
 */
export class Router {
  private routes: Route[] = [];

  get(path: string, handler: Handler<undefined>): this {
    return this.add("GET", path, null, handler);
  }

  post(path: string, handler: Handler<undefined>): this;
  post<S extends z.ZodType>(path: string, schema: S, handler: Handler<z.output<S>>): this;
  post<S extends z.ZodType>(path: string, a: S | Handler<undefined>, b?: Handler<z.output<S>>): this {
    return typeof a === "function" ? this.add("POST", path, null, a) : this.add("POST", path, a as unknown as z.ZodType<z.output<S>>, b!);
  }

  patch<S extends z.ZodType>(path: string, schema: S, handler: Handler<z.output<S>>): this {
    return this.add("PATCH", path, schema as unknown as z.ZodType<z.output<S>>, handler);
  }

  private add<Body>(method: string, path: string, schema: z.ZodType<Body> | null, handler: Handler<Body>): this {
    this.routes.push({
      method,
      path: new RegExp(`^${path.replace(":id", "([0-9A-Za-z_-]+)")}$`),
      run: async (req, query, id) => {
        let body = undefined as Body;
        if (schema) {
          const read = schema.safeParse(await req.json().catch(() => ({})));
          if (!read.success) return err(400, problem(read.error));
          body = read.data;
        }
        const res = await handler({ body, query, id });
        return res instanceof Response ? res : json(res);
      },
    });
    return this;
  }

  async handle(req: Request, url: URL): Promise<Response> {
    for (const r of this.routes) {
      const m = r.method === req.method ? r.path.exec(url.pathname) : null;
      if (!m) continue;
      try {
        return await r.run(req, url.searchParams, m[1] ?? "");
      } catch (e) {
        return err(500, (e as Error).message);
      }
    }
    return err(404, "not found");
  }
}
