// The address of what is on screen, so a reload or a shared link lands in the same place.
import { state, type Tab } from "./state";

export function routePath(): string {
  if (state.tab === "usage" && state.days !== 30) return `/usage?days=${state.days}`;
  if (state.tab !== "active") return `/${state.tab}`;
  if (state.view === "list") return state.sel ? `/list/${state.sel}` : "/list";
  return state.sel ? `/rule/${state.sel}` : "/";
}

export function applyRoute(): void {
  const [, page = "", id] = location.pathname.split("/");
  const days = Number(new URLSearchParams(location.search).get("days"));
  state.tab = ["inbox", "usage", "retired", "activity"].includes(page) ? (page as Tab) : "active";
  state.view = page === "list" ? "list" : "neurons";
  if (page === "list" || page === "rule" || page === "") state.sel = id || null;
  state.days = [7, 30, 90].includes(days) ? days : 30;
  state.hits = null;
  state.combine = null;
}

/** Moving between pages can be undone with Back; moving inside one can't. */
export function syncUrl(): void {
  const path = routePath();
  if (path === location.pathname + location.search) return;
  const page = (p: string) => p.split("?")[0]!.split("/")[1] || "";
  history[page(path) === page(location.pathname) ? "replaceState" : "pushState"](null, "", path);
}
