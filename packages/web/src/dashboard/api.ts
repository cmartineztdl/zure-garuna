// Talking to the server that sent this page.

const KEY = "garuna.token";
// Kept in localStorage, not a cookie: storage is separate per port, cookies are sent to every local server.
let token = localStorage.getItem(KEY) || "";

/** `garuna ui` opens the page with a one-time code after the #, traded here for the token. */
export async function login(): Promise<void> {
  const code = new URLSearchParams(location.hash.slice(1)).get("login");
  if (!code) return;
  history.replaceState(null, "", location.pathname + location.search);
  const res = await fetch("/api/login", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ code }),
  });
  const data = await res.json();
  if (res.ok) {
    token = data.token;
    localStorage.setItem(KEY, token);
  } else if (!token) throw new Error(data.error);
}

async function call<T>(method: string, path: string, body?: unknown): Promise<T> {
  const res = await fetch(path, {
    method,
    headers: { "content-type": "application/json", "x-garuna-token": token },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
  const data = await res.json();
  if (res.status === 401) throw new Error("This browser is not signed in. Run `garuna ui` in a terminal to open the dashboard.");
  if (!res.ok) throw new Error(data.error || res.statusText);
  return data;
}

export const get = <T>(path: string) => call<T>("GET", path);
export const post = <T = unknown>(path: string, body?: unknown) => call<T>("POST", path, body);
export const patch = <T = unknown>(path: string, body: unknown) => call<T>("PATCH", path, body);
