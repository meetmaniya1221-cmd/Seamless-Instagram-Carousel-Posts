/*
 * App shell: global state, screen routing, photo upload + tray.
 */

import { ingestFiles, refreshBatchStats, makeSamplePhotos, pickMip } from "./imaging.js";
import { loadFonts } from "./render.js";
import { initFeed, refreshFeed } from "./feed.js";
import { initEditor, openEditor } from "./editor.js";
import { initExport } from "./export.js";

export const state = {
  photos: [],
  filters: { slides: 0, tags: new Set() },
  batch: 0,
  draft: null,          // the DesignDoc being edited (survives going back to feed)
  screen: "upload",
};

export const ctx = {
  state,
  photoMap() {
    const m = new Map();
    for (const p of state.photos) m.set(p.id, p);
    return m;
  },
  goto,
  refreshTray,
  refreshFeed: () => refreshFeed(ctx),
  openEditor: doc => openEditor(ctx, doc),
  toast,
  addFiles,
};

const $ = s => document.querySelector(s);

function goto(screen) {
  state.screen = screen;
  for (const s of ["upload", "feed", "editor"]) {
    $("#screen-" + s).classList.toggle("hidden", s !== screen);
  }
  document.body.dataset.screen = screen;
  if (screen === "feed") ctx.refreshFeed();
  window.scrollTo(0, 0);
}

/* ---------------- toast ---------------- */

let toastTimer = null;
function toast(msg) {
  const el = $("#toast");
  el.textContent = msg;
  el.classList.add("show");
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => el.classList.remove("show"), 2600);
}

/* ---------------- upload / tray ---------------- */

async function addFiles(fileList) {
  const files = Array.from(fileList || []);
  if (!files.length) return;
  const bar = $("#ingest-bar");
  bar.classList.remove("hidden");
  let done = 0, errors = [];
  const added = await ingestFiles(files, state.photos, (photo, err) => {
    done++;
    bar.textContent = `Analyzing ${done} / ${files.length}…`;
    if (err && !err.dup) errors.push(err);
  });
  state.photos.push(...added);
  refreshBatchStats(state.photos);
  bar.classList.add("hidden");
  refreshTray();
  if (errors.length) toast(errors.map(e => `${e.name}: ${e.error}`).join(" · "));
  if (state.photos.length && state.screen === "upload") goto("feed");
  else if (state.screen === "feed") ctx.refreshFeed();
  else if (state.screen === "editor") document.dispatchEvent(new CustomEvent("editor:redraw"));
}

export function removePhoto(id) {
  state.photos = state.photos.filter(p => p.id !== id);
  refreshBatchStats(state.photos);
  if (state.draft) {
    for (const pl of state.draft.placements) if (pl.photoId === id) pl.photoId = null;
  }
  refreshTray();
  if (state.screen === "feed") ctx.refreshFeed();
  document.dispatchEvent(new CustomEvent("editor:redraw"));
}

function usedCounts() {
  const used = new Map();
  if (state.draft) {
    for (const pl of state.draft.placements) {
      if (pl.photoId) used.set(pl.photoId, (used.get(pl.photoId) || 0) + 1);
    }
  }
  return used;
}

function refreshTray() {
  const used = usedCounts();
  for (const trayEl of document.querySelectorAll(".tray-items")) {
    const inEditor = trayEl.closest("#screen-editor") !== null;
    trayEl.textContent = "";
    for (const p of state.photos) {
      const cell = document.createElement("div");
      cell.className = "tcell";
      cell.dataset.photoId = p.id;
      const c = document.createElement("canvas");
      const S = 116;
      const scale = Math.min(S / p.w, S / p.h);
      c.width = Math.max(1, Math.round(p.w * scale));
      c.height = Math.max(1, Math.round(p.h * scale));
      const g = c.getContext("2d");
      g.imageSmoothingEnabled = true;
      g.imageSmoothingQuality = "high";
      const mip = pickMip(p, scale);
      g.drawImage(mip.source, 0, 0, c.width, c.height);
      cell.appendChild(c);

      const badges = document.createElement("div");
      badges.className = "tbadges";
      if (inEditor) {
        const n = used.get(p.id) || 0;
        if (n) { const b = document.createElement("span"); b.className = "tb used"; b.textContent = n > 1 ? "✓" + n : "✓"; badges.appendChild(b); }
      }
      if (p.lowRes) { const b = document.createElement("span"); b.className = "tb warn"; b.textContent = "LOW-RES"; badges.appendChild(b); }
      if (p.dupOf) { const b = document.createElement("span"); b.className = "tb"; b.textContent = "DUP"; badges.appendChild(b); }
      cell.appendChild(badges);

      const del = document.createElement("button");
      del.className = "tdel";
      del.textContent = "×";
      del.title = "Remove photo";
      del.addEventListener("click", e => { e.stopPropagation(); removePhoto(p.id); });
      cell.appendChild(del);

      cell.addEventListener("click", () => {
        document.dispatchEvent(new CustomEvent("tray:pick", { detail: { photoId: p.id, inEditor } }));
      });
      trayEl.appendChild(cell);
    }
    const add = document.createElement("button");
    add.className = "tadd";
    add.innerHTML = "+<span>Add</span>";
    add.addEventListener("click", () => $("#file-input").click());
    trayEl.appendChild(add);
  }
  for (const el of document.querySelectorAll(".tray-count")) {
    el.textContent = state.photos.length ? `${state.photos.length} photo${state.photos.length > 1 ? "s" : ""}` : "";
  }
}
ctx.refreshTray = refreshTray;

/* ---------------- boot ---------------- */

function init() {
  loadFonts();

  const drop = $("#dropzone");
  const input = $("#file-input");
  drop.addEventListener("click", () => input.click());
  drop.addEventListener("keydown", e => {
    if (e.key === "Enter" || e.key === " ") { e.preventDefault(); input.click(); }
  });
  input.addEventListener("change", () => { addFiles(input.files); input.value = ""; });

  ["dragover", "dragenter"].forEach(t => document.addEventListener(t, e => {
    e.preventDefault();
    drop.classList.add("dragover");
  }));
  ["dragleave", "drop"].forEach(t => document.addEventListener(t, e => {
    e.preventDefault();
    if (t === "dragleave" && e.relatedTarget) return;
    drop.classList.remove("dragover");
  }));
  document.addEventListener("drop", e => {
    if (e.dataTransfer && e.dataTransfer.files.length) addFiles(e.dataTransfer.files);
  });

  $("#btn-samples").addEventListener("click", async () => {
    $("#btn-samples").disabled = true;
    const files = await makeSamplePhotos();
    await addFiles(files);
    $("#btn-samples").disabled = false;
  });

  $("#btn-home").addEventListener("click", () => {
    if (state.photos.length) goto("feed");
    else goto("upload");
  });

  initFeed(ctx);
  initEditor(ctx);
  initExport(ctx);
  refreshTray();

  // test hook
  window.__studio = { state, ctx };
}

document.addEventListener("DOMContentLoaded", init);
