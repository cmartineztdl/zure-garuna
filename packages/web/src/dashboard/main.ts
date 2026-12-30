// The dashboard's own script: bundled into one file and served as /app.js. This part connects the
// fixed elements of dashboard.html and starts everything.
import type { Hit } from "../wire";
import { isEditing, onDraw, refresh, render } from "./actions";
import { login, post } from "./api";
import { byId, showError } from "./dom";
import { step } from "./inbox";
import { pulse } from "./neurons";
import { draw, goHome } from "./page";
import { applyRoute } from "./route";
import { state } from "./state";
import { commas } from "./text";

byId("home").addEventListener("click", (ev) => {
  ev.preventDefault();
  goHome();
});
for (const b of document.querySelectorAll<HTMLElement>("#view button"))
  b.addEventListener("click", () => {
    state.view = b.dataset.view === "list" ? "list" : "neurons";
    render();
  });
byId("sort").addEventListener("change", (ev) => {
  state.sort = (ev.currentTarget as HTMLSelectElement).value;
  render();
});

// The panel behind the header's "i".
const infoBtn = byId("infoBtn");
const info = byId("info");
const showPanel = (open: boolean) => {
  info.hidden = !open;
  infoBtn.setAttribute("aria-expanded", String(open));
};
infoBtn.addEventListener("click", (ev) => {
  ev.stopPropagation();
  showPanel(!!info.hidden);
});
document.addEventListener("click", (ev) => {
  if (!info.hidden && !info.contains(ev.target as Node)) showPanel(false);
});
document.addEventListener("keydown", (ev) => {
  if (ev.key !== "Escape" || info.hidden) return;
  showPanel(false);
  infoBtn.focus();
});

// Reviewing one by one: a letter presses the button that shows it; J and K (or the arrows) move.
document.addEventListener("keydown", (ev) => {
  const reviewing = state.tab === "inbox" && !state.hits && state.one && state.units > 1 && !state.busy;
  if (!reviewing || ev.metaKey || ev.ctrlKey || ev.altKey) return;
  if ((ev.target as Element).closest?.("input, textarea, select, summary, [contenteditable]")) return;
  const key = ev.key.toLowerCase();
  const open = document.querySelector(".editor, .hold");
  const by = key === "j" || key === "arrowright" ? 1 : key === "k" || key === "arrowleft" ? -1 : 0;
  if (by) {
    if (open) return;
    ev.preventDefault();
    return step(by);
  }
  if (key === "escape" && open) return render(true);
  if (key.length !== 1 || document.querySelector(".editor")) return;
  const btn = document.querySelector<HTMLButtonElement>(`.unit.single [data-key="${CSS.escape(key)}"]:not(:disabled)`);
  if (!btn) return;
  ev.preventDefault();
  btn.click();
});

let searchTimer: ReturnType<typeof setTimeout> | undefined;
byId("q").addEventListener("input", (ev) => {
  clearTimeout(searchTimer);
  const query = (ev.currentTarget as HTMLInputElement).value.trim();
  searchTimer = setTimeout(async () => {
    try {
      state.hits = query ? (await post<{ hits: Hit[] }>("/api/search", { query })).hits : null;
      render();
    } catch (e) {
      showError(e);
    }
  }, 250);
});

const addForm = byId<HTMLFormElement>("addForm");
byId("addToggle").addEventListener("click", () => {
  if (addForm.classList.toggle("open")) byId("addBody").focus();
});
addForm.addEventListener("submit", async (ev) => {
  ev.preventDefault();
  try {
    await post("/api/notes", {
      body: byId<HTMLTextAreaElement>("addBody").value,
      scope: byId<HTMLSelectElement>("addScope").value || "global",
      tags: commas(byId<HTMLInputElement>("addTags").value),
    });
    addForm.reset();
    addForm.classList.remove("open");
    state.tab = "active";
    await refresh();
  } catch (e) {
    showError(e);
  }
});

addEventListener("popstate", () => {
  const { days } = state;
  applyRoute();
  if (state.days !== days) refresh();
  else if (state.stats) draw();
});
const start = () => login().then(refresh, showError);
// The link pasted into a tab that already shows the dashboard changes the hash without a reload.
addEventListener("hashchange", start);

onDraw(draw);
applyRoute();
start();
setInterval(pulse, 2000);
setInterval(() => {
  const writing = document.querySelector(".choose textarea") || document.activeElement?.matches("textarea, input, select");
  if (!document.hidden && !state.busy && !isEditing() && !writing) refresh();
}, 10_000);
