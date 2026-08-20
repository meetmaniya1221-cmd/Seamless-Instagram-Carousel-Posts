/*
 * Editor: direct manipulation on the strip canvas (select / crop modes),
 * contextual inspector, filmstrip with atomic spread handling, undo/redo.
 */

import {
  effFrame, setFrameFromEff, resolveCrop, autoCrop, clampCrop,
  reorderSlides, removeSlideBlock, addSlide, slideBlockOf, applyTheme,
} from "./engine.js";
import { renderWindow, renderSlide, textBounds } from "./render.js";
import { THEMES } from "./templates.js";

const WIN = 1.34; // visible window width, in slide-widths (neighbor ghosts)
let C = null;
const ed = {
  active: 0, selId: null, mode: "select",
  history: [], future: [],
  pointers: new Map(), gesture: null, lastTap: 0, lastTapId: null,
  wheelPre: null, wheelTimer: null, sliderPre: null,
};

const $ = s => document.querySelector(s);
const doc = () => C.state.draft;
const clone = d => structuredClone(d);

function findEl(id) {
  if (!id) return null;
  return doc().placements.find(p => p.id === id) || doc().texts.find(t => t.id === id) || null;
}
const selEl = () => findEl(ed.selId);

/* ---------------- history ---------------- */

function pushHistory(pre) {
  ed.history.push(pre);
  if (ed.history.length > 100) ed.history.shift();
  ed.future = [];
  syncUndoButtons();
}
function undo() {
  if (!ed.history.length) return;
  ed.future.push(clone(doc()));
  C.state.draft = ed.history.pop();
  afterDocSwap();
}
function redo() {
  if (!ed.future.length) return;
  ed.history.push(clone(doc()));
  C.state.draft = ed.future.pop();
  afterDocSwap();
}
function afterDocSwap() {
  ed.active = Math.min(ed.active, doc().N - 1);
  if (!findEl(ed.selId)) { ed.selId = null; ed.mode = "select"; }
  syncUndoButtons();
  redrawAll();
  C.refreshTray();
}
function syncUndoButtons() {
  $("#btn-undo").disabled = !ed.history.length;
  $("#btn-redo").disabled = !ed.future.length;
}
const changed = pre => JSON.stringify(pre) !== JSON.stringify(doc());

/* ---------------- open ---------------- */

export function openEditor(ctx, docToEdit) {
  C = ctx;
  ctx.state.draft = docToEdit;
  ed.active = 0; ed.selId = null; ed.mode = "select";
  ed.history = []; ed.future = [];
  ctx.goto("editor");
  syncUndoButtons();
  redrawAll();
  ctx.refreshTray();
}

/* ---------------- geometry ---------------- */

function view() {
  const canvas = $("#ed-canvas");
  const cssW = canvas.clientWidth || canvas.parentElement.clientWidth;
  const d = doc();
  const kCss = cssW / (WIN * d.W);
  const dpr = Math.min(window.devicePixelRatio || 1, 2);
  const xStart = (ed.active - (WIN - 1) / 2) * d.W;
  return { canvas, cssW, kCss, kDev: kCss * dpr, dpr, xStart, d };
}

function toDoc(e) {
  const { canvas, kCss, xStart } = view();
  const r = canvas.getBoundingClientRect();
  return { x: (e.clientX - r.left) / kCss + xStart, y: (e.clientY - r.top) / kCss };
}

function rotatePoint(p, cx, cy, deg) {
  const a = (-deg * Math.PI) / 180;
  const dx = p.x - cx, dy = p.y - cy;
  return { x: cx + dx * Math.cos(a) - dy * Math.sin(a), y: cy + dx * Math.sin(a) + dy * Math.cos(a) };
}

function hitTest(p) {
  const d = doc();
  const { kCss } = view();
  const tol = 12 / kCss;
  const sel = selEl();
  if (sel && sel.kind === "photo" && ed.mode === "select") {
    const f = effFrame(d, sel);
    const corners = [
      ["nw", f.x, f.y], ["ne", f.x + f.w, f.y],
      ["sw", f.x, f.y + f.h], ["se", f.x + f.w, f.y + f.h],
    ];
    for (const [name, cx, cy] of corners) {
      let pt = { x: cx, y: cy };
      if (sel.rot) pt = rotatePoint(pt, f.x + f.w / 2, f.y + f.h / 2, -sel.rot);
      if (Math.hypot(p.x - pt.x, p.y - pt.y) < tol) return { type: "handle", corner: name, el: sel };
    }
  }
  const texts = [...d.texts].sort((a, b) => (b.z || 0) - (a.z || 0));
  for (const t of texts) {
    if (t.hidden) continue;
    const b = textBounds(t, d);
    if (p.x >= b.x && p.x <= b.x + b.w && p.y >= b.y && p.y <= b.y + b.h) return { type: "text", el: t };
  }
  const pls = [...d.placements].sort((a, b) => (b.z || 0) - (a.z || 0));
  for (const pl of pls) {
    const f = effFrame(d, pl);
    const q = pl.rot ? rotatePoint(p, f.x + f.w / 2, f.y + f.h / 2, pl.rot) : p;
    if (q.x >= f.x && q.x <= f.x + f.w && q.y >= f.y && q.y <= f.y + f.h) return { type: "photo", el: pl };
  }
  return null;
}

/* snapping for move/resize */
function guides(d) {
  const x0 = ed.active * d.W, x1 = (ed.active + 1) * d.W, m = 0.07;
  return {
    xs: [x0, x1, x0 + m * d.W, x1 - m * d.W, (x0 + x1) / 2],
    ys: [0, d.H, m * d.H, d.H - m * d.H, d.H / 2],
  };
}
function snapVal(v, lines, th) {
  let best = null, bd = th;
  for (const g of lines) {
    const dd = Math.abs(v - g);
    if (dd < bd) { bd = dd; best = g; }
  }
  return best;
}

/* ---------------- drawing ---------------- */

function redrawCanvas() {
  const { canvas, cssW, kDev, kCss, xStart, d } = view();
  if (!d) return;
  renderWindow(d, xStart, WIN * d.W, kDev, canvas, C.photoMap(), { editor: true });
  canvas.style.width = cssW + "px";
  canvas.style.height = Math.round((d.H * kDev) / (kDev / kCss)) / (cssW / (WIN * d.W)) / 1 + "px";
  canvas.style.height = Math.round(d.H * kCss) + "px";

  const g = canvas.getContext("2d");
  g.setTransform(kDev, 0, 0, kDev, -kDev * xStart, 0);
  const x0 = ed.active * d.W, x1 = (ed.active + 1) * d.W;

  // dim the neighbor ghosts
  g.fillStyle = "rgba(13,14,18,0.55)";
  g.fillRect(xStart - 2, -2, x0 - xStart + 2, d.H + 4);
  g.fillRect(x1, -2, xStart + WIN * d.W - x1 + 2, d.H + 4);
  g.strokeStyle = "rgba(255,255,255,0.35)";
  g.lineWidth = 1 / kCss;
  g.strokeRect(x0, 0.5 / kCss, x1 - x0, d.H - 1 / kCss);

  // selection chrome
  const sel = selEl();
  if (sel) {
    g.save();
    if (sel.kind === "photo") {
      const f = effFrame(d, sel);
      if (sel.rot) {
        g.translate(f.x + f.w / 2, f.y + f.h / 2);
        g.rotate((sel.rot * Math.PI) / 180);
        g.translate(-(f.x + f.w / 2), -(f.y + f.h / 2));
      }
      g.strokeStyle = "#FF4D8D";
      g.lineWidth = 2 / kCss;
      g.strokeRect(f.x, f.y, f.w, f.h);
      if (ed.mode === "crop") {
        g.strokeStyle = "rgba(255,255,255,0.6)";
        g.lineWidth = 1 / kCss;
        for (let i = 1; i < 3; i++) {
          g.beginPath(); g.moveTo(f.x + (f.w * i) / 3, f.y); g.lineTo(f.x + (f.w * i) / 3, f.y + f.h); g.stroke();
          g.beginPath(); g.moveTo(f.x, f.y + (f.h * i) / 3); g.lineTo(f.x + f.w, f.y + (f.h * i) / 3); g.stroke();
        }
      } else {
        const hs = 9 / kCss;
        g.fillStyle = "#fff";
        g.strokeStyle = "#FF4D8D";
        g.lineWidth = 1.5 / kCss;
        for (const [cx, cy] of [[f.x, f.y], [f.x + f.w, f.y], [f.x, f.y + f.h], [f.x + f.w, f.y + f.h]]) {
          g.fillRect(cx - hs / 2, cy - hs / 2, hs, hs);
          g.strokeRect(cx - hs / 2, cy - hs / 2, hs, hs);
        }
      }
    } else {
      const b = textBounds(sel, d);
      g.strokeStyle = "#FF4D8D";
      g.setLineDash([5 / kCss, 4 / kCss]);
      g.lineWidth = 1.5 / kCss;
      g.strokeRect(b.x, b.y, b.w, b.h);
      g.setLineDash([]);
    }
    g.restore();
  }
  g.setTransform(1, 0, 0, 1, 0, 0);
  $("#slide-indicator").textContent = `Slide ${ed.active + 1} / ${d.N}`;
}

function redrawFilmstrip() {
  const d = doc();
  const holder = $("#filmstrip");
  holder.textContent = "";
  const dpr = Math.min(window.devicePixelRatio || 1, 2);
  const k = (76 * dpr) / d.H;
  for (let i = 0; i < d.N; i++) {
    const cell = document.createElement("button");
    cell.className = "fcell" + (i === ed.active ? " active" : "");
    const block = slideBlockOf(d, i);
    if (block.length > 1) {
      cell.classList.add(i === block[0] ? "span-start" : i === block[block.length - 1] ? "span-end" : "span-mid");
    }
    const c = document.createElement("canvas");
    renderSlide(d, i, k, c, C.photoMap());
    c.style.width = Math.round(c.width / dpr) + "px";
    c.style.height = "76px";
    cell.appendChild(c);
    const n = document.createElement("span");
    n.className = "fnum";
    n.textContent = i + 1;
    cell.appendChild(n);
    cell.addEventListener("click", () => { ed.active = i; ed.selId = null; ed.mode = "select"; redrawAll(); });
    holder.appendChild(cell);
  }
}

function redrawAll() {
  if (!doc()) return;
  redrawCanvas();
  redrawFilmstrip();
  renderInspector();
}

/* ---------------- inspector ---------------- */

function commitControl(mutate) {
  const pre = clone(doc());
  mutate();
  if (changed(pre)) pushHistory(pre);
  redrawAll();
  C.refreshTray();
}

function renderInspector() {
  const d = doc();
  const box = $("#inspector");
  const sel = selEl();
  box.textContent = "";
  const add = html => { const div = document.createElement("div"); div.innerHTML = html; box.appendChild(div); return div; };

  if (!sel) {
    const themes = add(`<label class="ilabel">Theme</label><div class="swatches"></div>`);
    const sw = themes.querySelector(".swatches");
    for (const [id, t] of Object.entries(THEMES)) {
      const b = document.createElement("button");
      b.className = "swatch" + (d.themeId === id ? " active" : "");
      b.style.background = t.bg;
      b.title = t.name;
      b.addEventListener("click", () => commitControl(() => applyTheme(d, id)));
      sw.appendChild(b);
    }
    const bg = add(`<label class="ilabel">Background</label><input type="color" id="i-bg" value="${toHex(d.bgColor)}">`);
    bg.querySelector("#i-bg").addEventListener("input", e => { d.bgColor = e.target.value; redrawCanvas(); });
    bg.querySelector("#i-bg").addEventListener("change", e => commitControl(() => { d.bgColor = e.target.value; }));

    const sp = add(`<label class="ilabel">Spacing <span id="i-sp-v">${d.spacing.toFixed(2)}</span></label>
      <input type="range" id="i-sp" min="0.85" max="1.15" step="0.01" value="${d.spacing}">`);
    const spIn = sp.querySelector("#i-sp");
    spIn.addEventListener("input", e => {
      if (!ed.sliderPre) ed.sliderPre = clone(d);
      d.spacing = parseFloat(e.target.value);
      sp.querySelector("#i-sp-v").textContent = d.spacing.toFixed(2);
      redrawCanvas();
    });
    spIn.addEventListener("change", () => {
      if (ed.sliderPre && changed(ed.sliderPre)) pushHistory(ed.sliderPre);
      ed.sliderPre = null;
      redrawAll();
    });

    const brand = add(`<label class="ilabel">Brand text</label>
      <input type="text" id="i-handle" value="${escapeAttr(d.handle)}" placeholder="@yourname">
      <input type="text" id="i-site" value="${escapeAttr(d.website)}" placeholder="www.yoursite.com">`);
    brand.querySelector("#i-handle").addEventListener("change", e => commitControl(() => {
      d.handle = e.target.value || "@YOURNAME";
      d.texts.forEach(t => { if (t.role === "handle") t.content = d.handle; });
    }));
    brand.querySelector("#i-site").addEventListener("change", e => commitControl(() => {
      d.website = e.target.value || "WWW.YOURSITE.COM";
      d.texts.forEach(t => { if (t.role === "website") t.content = d.website; });
    }));

    const adders = add(`<div class="btnrow">
      <button class="btn btn-ghost btn-sm" id="i-addframe">+ Image frame</button>
      <button class="btn btn-ghost btn-sm" id="i-addtext">+ Caption</button></div>
      <p class="ihint">Tip: tap a frame to select it, tap again to crop. Drag on the canvas to reposition.</p>`);
    adders.querySelector("#i-addframe").addEventListener("click", () => commitControl(() => {
      const id = "e" + (d.nextId++);
      const maxZ = Math.max(9, ...d.placements.filter(p => p.slide === ed.active).map(p => p.z));
      d.placements.push({
        id, kind: "photo", slide: ed.active, span: 1,
        frame: { x: Math.round((ed.active + 0.28) * d.W), y: Math.round(0.30 * d.H), w: Math.round(0.44 * d.W), h: Math.round(0.40 * d.H) },
        z: Math.min(98, maxZ + 1), rot: 0, role: "detail", o: "a", photoId: null, crop: { zoom: 1, cx: 0.5, cy: 0.5 },
      });
      d.placements.sort((a, b) => a.z - b.z);
      ed.selId = id;
    }));
    adders.querySelector("#i-addtext").addEventListener("click", () => commitControl(() => {
      const id = "e" + (d.nextId++);
      d.texts.push({
        id, kind: "text", slide: ed.active, role: "label",
        anchor: { x: (ed.active + 0.5) * d.W, y: 0.5 * d.H }, al: "c",
        sizePx: 0.0108 * d.H, track: 0.18, weight: 500, font: "caption", color: "ink",
        content: "YOUR CAPTION", hidden: false, z: 120,
      });
      ed.selId = id;
    }));
    return;
  }

  if (sel.kind === "photo") {
    const photo = sel.photoId ? C.photoMap().get(sel.photoId) : null;
    const modeBtn = add(`<button class="btn btn-primary btn-sm btn-block" id="i-crop" ${photo ? "" : "disabled"}>
      ${ed.mode === "crop" ? "Done cropping" : "Crop / reposition photo"}</button>`);
    modeBtn.querySelector("#i-crop").addEventListener("click", () => {
      ed.mode = ed.mode === "crop" ? "select" : "crop";
      redrawAll();
    });
    if (photo) {
      const z = add(`<label class="ilabel">Photo zoom <span id="i-z-v">${sel.crop.zoom.toFixed(2)}×</span></label>
        <input type="range" id="i-zoom" min="1" max="4" step="0.01" value="${sel.crop.zoom}">`);
      const zi = z.querySelector("#i-zoom");
      zi.addEventListener("input", e => {
        if (!ed.sliderPre) ed.sliderPre = clone(d);
        sel.crop.zoom = parseFloat(e.target.value);
        clampCrop(photo.w, photo.h, effFrame(d, sel), sel.crop);
        z.querySelector("#i-z-v").textContent = sel.crop.zoom.toFixed(2) + "×";
        redrawCanvas();
      });
      zi.addEventListener("change", () => {
        if (ed.sliderPre && changed(ed.sliderPre)) pushHistory(ed.sliderPre);
        ed.sliderPre = null;
        redrawAll();
      });
      add(`<div class="btnrow">
        <button class="btn btn-ghost btn-sm" id="i-fit">Reset crop</button>
        <button class="btn btn-ghost btn-sm" id="i-unbind">Remove photo</button></div>`);
      box.querySelector("#i-fit").addEventListener("click", () => commitControl(() => {
        sel.crop = autoCrop(photo, effFrame(d, sel));
      }));
      box.querySelector("#i-unbind").addEventListener("click", () => commitControl(() => { sel.photoId = null; }));
    } else {
      add(`<p class="ihint">Empty frame — tap a photo in the tray to place it here.</p>`);
    }
    add(`<div class="btnrow">
      <button class="btn btn-ghost btn-sm" id="i-back">▼ Layer</button>
      <button class="btn btn-ghost btn-sm" id="i-fwd">▲ Layer</button>
      <button class="btn btn-ghost btn-sm danger" id="i-del">Delete frame</button></div>`);
    box.querySelector("#i-fwd").addEventListener("click", () => commitControl(() => shiftZ(sel, +1)));
    box.querySelector("#i-back").addEventListener("click", () => commitControl(() => shiftZ(sel, -1)));
    box.querySelector("#i-del").addEventListener("click", () => commitControl(() => {
      d.placements = d.placements.filter(p => p.id !== sel.id);
      ed.selId = null; ed.mode = "select";
    }));
    return;
  }

  // text selected
  const ta = add(`<label class="ilabel">Text</label><textarea id="i-text" rows="2">${escapeHtml(sel.content)}</textarea>`);
  ta.querySelector("#i-text").addEventListener("input", e => { sel.content = e.target.value; redrawCanvas(); });
  ta.querySelector("#i-text").addEventListener("change", e => commitControl(() => { sel.content = e.target.value; }));
  add(`<div class="btnrow">
    <button class="btn btn-ghost btn-sm" id="i-sm">A−</button>
    <button class="btn btn-ghost btn-sm" id="i-lg">A+</button>
    <button class="btn btn-ghost btn-sm" id="i-col">Colour</button>
    <button class="btn btn-ghost btn-sm danger" id="i-tdel">Delete</button></div>`);
  box.querySelector("#i-sm").addEventListener("click", () => commitControl(() => { sel.sizePx = Math.max(8, sel.sizePx * 0.9); }));
  box.querySelector("#i-lg").addEventListener("click", () => commitControl(() => { sel.sizePx = Math.min(doc().H * 0.15, sel.sizePx * 1.11); }));
  box.querySelector("#i-col").addEventListener("click", () => commitControl(() => {
    sel.color = sel.color === "soft" ? "ink" : sel.color === "ink" ? "over" : "soft";
  }));
  box.querySelector("#i-tdel").addEventListener("click", () => commitControl(() => {
    doc().texts = doc().texts.filter(t => t.id !== sel.id);
    ed.selId = null;
  }));
}

function shiftZ(pl, dir) {
  const d = doc();
  const peers = d.placements.filter(p => p.slide === pl.slide).sort((a, b) => a.z - b.z);
  const i = peers.indexOf(pl);
  const j = i + dir;
  if (j < 0 || j >= peers.length) return;
  const tmp = peers[i].z; peers[i].z = peers[j].z; peers[j].z = tmp;
  d.placements.sort((a, b) => a.z - b.z);
}

function toHex(c) {
  if (c.startsWith("#")) return c;
  const m = c.match(/\d+/g);
  if (!m) return "#f3f0e9";
  return "#" + m.slice(0, 3).map(v => (+v).toString(16).padStart(2, "0")).join("");
}
const escapeHtml = s => s.replace(/[&<>]/g, ch => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;" }[ch]));
const escapeAttr = s => s.replace(/"/g, "&quot;");

/* ---------------- pointer interactions ---------------- */

function onPointerDown(e) {
  const canvas = $("#ed-canvas");
  canvas.setPointerCapture(e.pointerId);
  ed.pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
  if (ed.pointers.size === 2) {
    const pts = [...ed.pointers.values()];
    const sel = selEl();
    ed.gesture = {
      type: "pinch",
      dist0: Math.hypot(pts[0].x - pts[1].x, pts[0].y - pts[1].y),
      zoom0: sel && sel.kind === "photo" && sel.photoId ? sel.crop.zoom : null,
      pre: clone(doc()),
    };
    return;
  }
  const p = toDoc(e);
  const hit = hitTest(p);
  const now = performance.now();
  const doubleTap = hit && now - ed.lastTap < 350 && ed.lastTapId === (hit.el && hit.el.id);
  ed.lastTap = now;
  ed.lastTapId = hit && hit.el ? hit.el.id : null;

  const pre = clone(doc());
  if (!hit) {
    ed.selId = null; ed.mode = "select";
    ed.gesture = { type: "swipe", startX: e.clientX, startDocX: p.x, pre, moved: false };
    redrawCanvas(); renderInspector();
    return;
  }
  if (hit.type === "handle") {
    ed.gesture = { type: "resize", corner: hit.corner, el: hit.el, startEff: { ...effFrame(doc(), hit.el) }, start: p, pre, moved: false };
    return;
  }
  const el = hit.el;
  const wasSelected = el.id === ed.selId;
  if (!wasSelected) {
    ed.selId = el.id;
    if (el.kind !== "photo" || ed.mode === "crop") ed.mode = "select";
    renderInspector();
  }
  // crop-mode toggling is decided on pointerUP (only if the pointer didn't
  // move) so a quick select-then-drag still moves the frame
  const pendingCropToggle = doubleTap && wasSelected && el.kind === "photo" && !!el.photoId;
  if (el.kind === "photo") {
    if (ed.mode === "crop" && el.photoId) {
      const photo = C.photoMap().get(el.photoId);
      ed.gesture = { type: "crop", el, photo, crop0: { ...el.crop }, start: p, pre, moved: false, pendingCropToggle };
    } else {
      ed.gesture = { type: "move", el, startEff: { ...effFrame(doc(), el) }, start: p, pre, moved: false, pendingCropToggle };
    }
  } else {
    ed.gesture = { type: "textmove", el, start: p, a0: { ...el.anchor }, pre, moved: false };
  }
  redrawCanvas();
}

function onPointerMove(e) {
  if (!ed.gesture) return;
  ed.pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
  const g = ed.gesture;
  const d = doc();
  if (g.type === "pinch") {
    if (ed.pointers.size < 2) return;
    const pts = [...ed.pointers.values()];
    const dist = Math.hypot(pts[0].x - pts[1].x, pts[0].y - pts[1].y);
    const sel = selEl();
    if (g.zoom0 && sel && sel.kind === "photo" && sel.photoId) {
      const photo = C.photoMap().get(sel.photoId);
      sel.crop.zoom = g.zoom0 * (dist / g.dist0);
      clampCrop(photo.w, photo.h, effFrame(d, sel), sel.crop);
      g.moved = true;
      redrawCanvas();
    }
    return;
  }
  const p = toDoc(e);
  const dx = p.x - g.start.x, dy = p.y - g.start.y;
  if (Math.hypot(dx, dy) > 3) g.moved = true;
  const { kCss } = view();
  const th = 7 / kCss;
  const G = guides(d);

  if (g.type === "move") {
    let nx = g.startEff.x + dx, ny = g.startEff.y + dy;
    const sx = snapVal(nx, G.xs, th) ?? (snapVal(nx + g.startEff.w, G.xs, th) !== null ? snapVal(nx + g.startEff.w, G.xs, th) - g.startEff.w : null)
      ?? (snapVal(nx + g.startEff.w / 2, G.xs, th) !== null ? snapVal(nx + g.startEff.w / 2, G.xs, th) - g.startEff.w / 2 : null);
    const sy = snapVal(ny, G.ys, th) ?? (snapVal(ny + g.startEff.h, G.ys, th) !== null ? snapVal(ny + g.startEff.h, G.ys, th) - g.startEff.h : null)
      ?? (snapVal(ny + g.startEff.h / 2, G.ys, th) !== null ? snapVal(ny + g.startEff.h / 2, G.ys, th) - g.startEff.h / 2 : null);
    setFrameFromEff(d, g.el, { x: Math.round(sx ?? nx), y: Math.round(sy ?? ny), w: g.startEff.w, h: g.startEff.h });
    reclamp(g.el);
    redrawCanvas();
  } else if (g.type === "resize") {
    const f = { ...g.startEff };
    const min = 60;
    if (g.corner.includes("w")) { const nx = Math.min(f.x + f.w - min, f.x + dx); f.w = f.x + f.w - nx; f.x = nx; }
    if (g.corner.includes("e")) { f.w = Math.max(min, g.startEff.w + dx); }
    if (g.corner.includes("n")) { const ny = Math.min(f.y + f.h - min, f.y + dy); f.h = f.y + f.h - ny; f.y = ny; }
    if (g.corner.includes("s")) { f.h = Math.max(min, g.startEff.h + dy); }
    const sx1 = snapVal(f.x, G.xs, th); if (sx1 !== null && g.corner.includes("w")) { f.w += f.x - sx1; f.x = sx1; }
    const sx2 = snapVal(f.x + f.w, G.xs, th); if (sx2 !== null && g.corner.includes("e")) f.w = sx2 - f.x;
    const sy1 = snapVal(f.y, G.ys, th); if (sy1 !== null && g.corner.includes("n")) { f.h += f.y - sy1; f.y = sy1; }
    const sy2 = snapVal(f.y + f.h, G.ys, th); if (sy2 !== null && g.corner.includes("s")) f.h = sy2 - f.y;
    f.x = Math.round(f.x); f.y = Math.round(f.y); f.w = Math.round(f.w); f.h = Math.round(f.h);
    setFrameFromEff(d, g.el, f);
    reclamp(g.el);
    redrawCanvas();
  } else if (g.type === "crop") {
    const f = effFrame(d, g.el);
    const { s } = resolveCrop(g.photo.w, g.photo.h, f, g.el.crop);
    g.el.crop.cx = g.crop0.cx - dx / (g.photo.w * s);
    g.el.crop.cy = g.crop0.cy - dy / (g.photo.h * s);
    clampCrop(g.photo.w, g.photo.h, f, g.el.crop);
    redrawCanvas();
  } else if (g.type === "textmove") {
    g.el.anchor = { x: g.a0.x + dx, y: g.a0.y + dy };
    redrawCanvas();
  }
}

function reclamp(pl) {
  if (!pl.photoId) return;
  const photo = C.photoMap().get(pl.photoId);
  if (photo) clampCrop(photo.w, photo.h, effFrame(doc(), pl), pl.crop);
}

function onPointerUp(e) {
  ed.pointers.delete(e.pointerId);
  const g = ed.gesture;
  if (!g) return;
  if (g.type === "pinch") {
    if (ed.pointers.size === 0) {
      if (g.moved && changed(g.pre)) pushHistory(g.pre);
      ed.gesture = null;
      redrawAll();
    }
    return;
  }
  ed.gesture = null;
  const d = doc();
  if (g.type === "swipe") {
    const dxCss = e.clientX - g.startX;
    if (Math.abs(dxCss) > 60) {
      ed.active = Math.max(0, Math.min(d.N - 1, ed.active + (dxCss < 0 ? 1 : -1)));
      redrawAll();
      return;
    }
    // tap on a ghost neighbor navigates to it
    const p = toDoc(e);
    if (!g.moved) {
      if (p.x < ed.active * d.W && ed.active > 0) { ed.active--; redrawAll(); return; }
      if (p.x > (ed.active + 1) * d.W && ed.active < d.N - 1) { ed.active++; redrawAll(); return; }
    }
    redrawCanvas();
    return;
  }
  if (!g.moved && g.pendingCropToggle) {
    ed.mode = ed.mode === "crop" ? "select" : "crop";
    ed.lastTap = 0; // consume the double-tap so a third tap doesn't re-toggle
    redrawAll();
    return;
  }
  if (g.moved && changed(g.pre)) {
    pushHistory(g.pre);
    redrawFilmstrip();
  }
  redrawCanvas();
}

function onWheel(e) {
  const sel = selEl();
  if (!sel || sel.kind !== "photo" || !sel.photoId) return;
  e.preventDefault();
  const photo = C.photoMap().get(sel.photoId);
  if (!ed.wheelPre) ed.wheelPre = clone(doc());
  sel.crop.zoom *= Math.exp(-e.deltaY * 0.0015);
  clampCrop(photo.w, photo.h, effFrame(doc(), sel), sel.crop);
  redrawCanvas();
  clearTimeout(ed.wheelTimer);
  ed.wheelTimer = setTimeout(() => {
    if (ed.wheelPre && changed(ed.wheelPre)) pushHistory(ed.wheelPre);
    ed.wheelPre = null;
    redrawAll();
  }, 650);
}

/* ---------------- slide operations ---------------- */

function moveActive(dir) {
  const d = doc();
  const block = slideBlockOf(d, ed.active);
  const target = dir < 0 ? block[0] - 1 : block[block.length - 1] + 1;
  if (target < 0 || target >= d.N) return;
  const pre = clone(d);
  if (reorderSlides(d, ed.active, target)) {
    pushHistory(pre);
    const w = block.length;
    ed.active = dir < 0
      ? slideBlockOf(d, Math.max(0, block[0] - 1))[0]
      : block[0] + (slideBlockOf(d, block[0]).length);
    ed.active = Math.max(0, Math.min(d.N - 1, ed.active));
    redrawAll();
  }
}

function deleteActive() {
  const d = doc();
  if (d.N <= 1) return;
  const block = slideBlockOf(d, ed.active);
  const msg = block.length > 1
    ? `Slides ${block[0] + 1}–${block[block.length - 1] + 1} are a continuous spread and will be removed together. Continue?`
    : `Remove slide ${ed.active + 1}?`;
  if (!confirm(msg)) return;
  const pre = clone(d);
  if (removeSlideBlock(d, ed.active) !== null) {
    pushHistory(pre);
    ed.active = Math.min(ed.active, d.N - 1);
    ed.selId = null;
    redrawAll();
    C.refreshTray();
  }
}

function addAfterActive() {
  const d = doc();
  if (d.N >= 10) { C.toast("Instagram carousels max out at 10 slides."); return; }
  const pre = clone(d);
  const block = slideBlockOf(d, ed.active);
  if (addSlide(d, block[block.length - 1] + 1)) {
    pushHistory(pre);
    ed.active = block[block.length - 1] + 1;
    ed.selId = null;
    redrawAll();
  }
}

/* ---------------- init ---------------- */

export function initEditor(ctx) {
  C = ctx;
  window.__studioEd = ed; // test hook
  const canvas = $("#ed-canvas");
  canvas.addEventListener("pointerdown", onPointerDown);
  canvas.addEventListener("pointermove", onPointerMove);
  canvas.addEventListener("pointerup", onPointerUp);
  canvas.addEventListener("pointercancel", onPointerUp);
  canvas.addEventListener("wheel", onWheel, { passive: false });

  $("#btn-back").addEventListener("click", () => ctx.goto("feed"));
  $("#btn-undo").addEventListener("click", undo);
  $("#btn-redo").addEventListener("click", redo);
  $("#btn-slide-left").addEventListener("click", () => moveActive(-1));
  $("#btn-slide-right").addEventListener("click", () => moveActive(1));
  $("#btn-slide-del").addEventListener("click", deleteActive);
  $("#btn-slide-add").addEventListener("click", addAfterActive);
  $("#btn-preview").addEventListener("click", openPreview);
  $("#preview-close").addEventListener("click", () => $("#preview").classList.add("hidden"));

  window.addEventListener("resize", () => { if (C.state.screen === "editor") redrawAll(); });
  document.addEventListener("editor:redraw", () => { if (C.state.screen === "editor" && doc()) redrawAll(); });

  document.addEventListener("tray:pick", e => {
    if (C.state.screen !== "editor" || !doc()) return;
    const { photoId } = e.detail;
    const sel = selEl();
    if (!sel || sel.kind !== "photo") { C.toast("Select a frame first, then tap a photo to place it."); return; }
    const photo = C.photoMap().get(photoId);
    if (!photo) return;
    commitControl(() => {
      const other = doc().placements.find(p => p.photoId === photoId && p.id !== sel.id);
      if (other) {
        other.photoId = sel.photoId;
        if (other.photoId) {
          const op = C.photoMap().get(other.photoId);
          if (op) other.crop = autoCrop(op, effFrame(doc(), other));
        }
      }
      sel.photoId = photoId;
      sel.crop = autoCrop(photo, effFrame(doc(), sel));
    });
  });

  window.addEventListener("keydown", e => {
    if (C.state.screen !== "editor" || !doc()) return;
    const tag = (e.target.tagName || "").toLowerCase();
    if (tag === "input" || tag === "textarea") return;
    const mod = e.metaKey || e.ctrlKey;
    if (mod && e.key.toLowerCase() === "z") { e.preventDefault(); e.shiftKey ? redo() : undo(); return; }
    const sel = selEl();
    if (e.key === "Escape") {
      if (ed.mode === "crop") ed.mode = "select";
      else ed.selId = null;
      redrawAll(); return;
    }
    if ((e.key === "Delete" || e.key === "Backspace") && sel) {
      e.preventDefault();
      commitControl(() => {
        if (sel.kind === "photo") {
          if (sel.photoId) sel.photoId = null;
          else doc().placements = doc().placements.filter(p => p.id !== sel.id);
        } else {
          doc().texts = doc().texts.filter(t => t.id !== sel.id);
        }
        if (!findEl(ed.selId)) ed.selId = null;
      });
      return;
    }
    if (sel && e.key.startsWith("Arrow")) {
      e.preventDefault();
      const step = (e.shiftKey ? 20 : 4);
      const dx = e.key === "ArrowLeft" ? -step : e.key === "ArrowRight" ? step : 0;
      const dy = e.key === "ArrowUp" ? -step : e.key === "ArrowDown" ? step : 0;
      const pre = clone(doc());
      if (sel.kind === "photo") {
        if (ed.mode === "crop" && sel.photoId) {
          const photo = C.photoMap().get(sel.photoId);
          const f = effFrame(doc(), sel);
          const { s } = resolveCrop(photo.w, photo.h, f, sel.crop);
          sel.crop.cx -= dx / (photo.w * s);
          sel.crop.cy -= dy / (photo.h * s);
          clampCrop(photo.w, photo.h, f, sel.crop);
        } else {
          const f = effFrame(doc(), sel);
          setFrameFromEff(doc(), sel, { ...f, x: f.x + dx, y: f.y + dy });
          reclamp(sel);
        }
      } else {
        sel.anchor = { x: sel.anchor.x + dx, y: sel.anchor.y + dy };
      }
      pushHistory(pre);
      redrawCanvas();
    }
  });
}

/* ---------------- Instagram-style preview ---------------- */

function openPreview() {
  const d = doc();
  const wrap = $("#preview-slides");
  wrap.textContent = "";
  const dpr = Math.min(window.devicePixelRatio || 1, 2);
  const targetH = Math.min(window.innerHeight * 0.66, 620);
  const k = (targetH * dpr) / d.H;
  for (let i = 0; i < d.N; i++) {
    const cell = document.createElement("div");
    cell.className = "pv-slide";
    const c = document.createElement("canvas");
    renderSlide(d, i, k, c, C.photoMap());
    c.style.width = Math.round(c.width / dpr) + "px";
    c.style.height = Math.round(c.height / dpr) + "px";
    cell.appendChild(c);
    wrap.appendChild(cell);
  }
  const dots = $("#preview-dots");
  dots.textContent = "";
  for (let i = 0; i < d.N; i++) {
    const s = document.createElement("span");
    s.className = "dot" + (i === 0 ? " on" : "");
    dots.appendChild(s);
  }
  wrap.onscroll = () => {
    const idx = Math.round(wrap.scrollLeft / wrap.clientWidth);
    dots.querySelectorAll(".dot").forEach((el, i) => el.classList.toggle("on", i === idx));
  };
  $("#preview-handle").textContent = d.handle.toUpperCase();
  $("#preview").classList.remove("hidden");
  wrap.scrollLeft = 0;
}
