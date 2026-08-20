/*
 * Renderer: one pure drawing routine for every consumer (feed cards, editor
 * canvas, filmstrip thumbnails, export). WYSIWYG holds by construction —
 * there is no second code path to drift from export.
 *
 * renderWindow draws the strip window [xStart, xStart+wDoc) at `k` device px
 * per doc px. Every layer is drawn whole; windows for adjacent slides differ
 * by an exact integer translation, so cross-slide layers are seamless.
 */

import { effFrame, resolveCrop } from "./engine.js";
import { pickMip } from "./imaging.js";
import { OVER } from "./templates.js";
import { mulberry32 } from "./imaging.js";

/* ---------------- fonts ---------------- */

let fontsReady = false;
export async function loadFonts() {
  if (fontsReady) return;
  try {
    const inter = new FontFace("CS-Inter", "url(fonts/inter.woff2)", { weight: "100 900" });
    const fraunces = new FontFace("CS-Fraunces", "url(fonts/fraunces-600.woff2)", { weight: "600" });
    const loaded = await Promise.all([inter.load(), fraunces.load()]);
    loaded.forEach(f => document.fonts.add(f));
  } catch (e) { /* system fallbacks below still work */ }
  fontsReady = true;
}

const FAMILY = {
  caption: `"CS-Inter", -apple-system, "Helvetica Neue", Arial, sans-serif`,
  display: `"CS-Fraunces", Georgia, "Times New Roman", serif`,
};

/* ---------------- grain tile (fixed seed -> deterministic everywhere) ----- */

let grainTile = null;
function getGrain() {
  if (grainTile) return grainTile;
  const c = document.createElement("canvas");
  c.width = 256; c.height = 256;
  const ctx = c.getContext("2d");
  const img = ctx.createImageData(256, 256);
  const rng = mulberry32(41);
  for (let i = 0; i < 256 * 256; i++) {
    const v = rng();
    const shade = v < 0.5 ? 0 : 255;
    const a = Math.max(0, (Math.abs(v - 0.5) - 0.34) * 3.1) * 255;
    img.data[i * 4] = shade; img.data[i * 4 + 1] = shade; img.data[i * 4 + 2] = shade;
    img.data[i * 4 + 3] = a;
  }
  ctx.putImageData(img, 0, 0);
  grainTile = c;
  return c;
}

/* ---------------- text layout (manual tracking) ---------------- */

const measureCtx = (() => {
  const c = document.createElement("canvas");
  c.width = c.height = 8;
  return c.getContext("2d");
})();
const advCache = new Map();

export function layoutText(t, doc) {
  const content = substituteContent(t, doc).toUpperCase();
  const font = `${t.weight} ${t.sizePx}px ${FAMILY[t.font] || FAMILY.caption}`;
  let cache = advCache.get(font);
  if (!cache) { cache = new Map(); advCache.set(font, cache); }
  measureCtx.font = font;
  const clusters = Array.from(content);
  const advances = [];
  let total = 0;
  for (const ch of clusters) {
    let w = cache.get(ch);
    if (w === undefined) { w = measureCtx.measureText(ch).width; cache.set(ch, w); }
    const adv = w + t.track * t.sizePx;
    advances.push(adv);
    total += adv;
  }
  if (clusters.length) total -= t.track * t.sizePx;
  const startX = t.al === "c" ? t.anchor.x - total / 2 : t.al === "r" ? t.anchor.x - total : t.anchor.x;
  return { content, clusters, advances, total, startX, baseY: t.anchor.y, font };
}

export function textBounds(t, doc) {
  const L = layoutText(t, doc);
  return { x: L.startX - 4, y: L.baseY - t.sizePx * 0.95 - 4, w: L.total + 8, h: t.sizePx * 1.35 + 8 };
}

function substituteContent(t, doc) {
  let s = t.content || "";
  s = s.replace(/\{page\}/g, String(t.slide + 1)).replace(/\{total\}/g, String(doc.N));
  return s;
}

function tokenColor(doc, token) {
  if (token === "ink") return doc.theme.ink;
  if (token === "soft") return doc.theme.soft;
  if (token === "over") return OVER;
  return token;
}

function mix(hexA, hexB, t) {
  const pa = parseInt(hexA.slice(1), 16), pb = parseInt(hexB.slice(1), 16);
  const r = Math.round(((pa >> 16) & 255) * (1 - t) + ((pb >> 16) & 255) * t);
  const g = Math.round(((pa >> 8) & 255) * (1 - t) + ((pb >> 8) & 255) * t);
  const b = Math.round((pa & 255) * (1 - t) + (pb & 255) * t);
  return `rgb(${r},${g},${b})`;
}

/* ---------------- the renderer ---------------- */

export function renderWindow(doc, xStart, wDoc, k, canvas, photoMap, opts = {}) {
  const pxW = Math.max(1, Math.round(wDoc * k));
  const pxH = Math.max(1, Math.round(doc.H * k));
  if (canvas.width !== pxW) canvas.width = pxW;
  if (canvas.height !== pxH) canvas.height = pxH;
  const ctx = canvas.getContext("2d");
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.clearRect(0, 0, pxW, pxH);
  ctx.setTransform(k, 0, 0, k, -k * xStart, 0);
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = "high";

  // background + paper grain (grain drawn under the CTM -> phase is
  // doc-space-continuous across every seam)
  ctx.fillStyle = doc.bgColor;
  ctx.fillRect(xStart - 2, -2, wDoc + 4, doc.H + 4);
  if (doc.grain > 0) {
    ctx.globalAlpha = doc.grain;
    ctx.fillStyle = ctx.createPattern(getGrain(), "repeat");
    ctx.fillRect(xStart - 2, -2, wDoc + 4, doc.H + 4);
    ctx.globalAlpha = 1;
  }

  const els = [...doc.placements, ...doc.texts, ...doc.decos].sort((a, b) => (a.z || 0) - (b.z || 0));
  for (const el of els) {
    if (el.kind === "photo") drawPlacement(ctx, doc, el, xStart, wDoc, k, photoMap, opts);
    else if (el.kind === "text") drawText(ctx, doc, el, xStart, wDoc);
    else drawDeco(ctx, doc, el, xStart, wDoc);
  }
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  return ctx;
}

function drawPlacement(ctx, doc, pl, xStart, wDoc, k, photoMap, opts) {
  const f = effFrame(doc, pl);
  const slack = pl.rot ? Math.max(f.w, f.h) * 0.1 : 0;
  if (f.x - slack > xStart + wDoc || f.x + f.w + slack < xStart) return;

  ctx.save();
  if (pl.rot) {
    const cx = f.x + f.w / 2, cy = f.y + f.h / 2;
    ctx.translate(cx, cy);
    ctx.rotate((pl.rot * Math.PI) / 180);
    ctx.translate(-cx, -cy);
  }
  ctx.beginPath();
  ctx.rect(f.x, f.y, f.w, f.h);
  ctx.clip();

  const photo = pl.photoId ? photoMap.get(pl.photoId) : null;
  if (photo) {
    const crop = resolveCrop(photo.w, photo.h, f, pl.crop);
    const mip = pickMip(photo, crop.s * k);
    ctx.translate(f.x + crop.ox, f.y + crop.oy);
    ctx.scale(crop.s * photo.w / mip.w, crop.s * photo.h / mip.h);
    ctx.drawImage(mip.source, 0, 0);
  } else {
    ctx.fillStyle = mix(doc.bgColor, doc.theme.ink, 0.07);
    ctx.fillRect(f.x, f.y, f.w, f.h);
    if (opts.editor) {
      const s = Math.min(f.w, f.h) * 0.12;
      const cx = f.x + f.w / 2, cy = f.y + f.h / 2;
      ctx.strokeStyle = mix(doc.bgColor, doc.theme.ink, 0.35);
      ctx.lineWidth = Math.max(2, s * 0.12);
      ctx.beginPath();
      ctx.moveTo(cx - s, cy); ctx.lineTo(cx + s, cy);
      ctx.moveTo(cx, cy - s); ctx.lineTo(cx, cy + s);
      ctx.stroke();
    }
  }
  ctx.restore();
}

function drawText(ctx, doc, t, xStart, wDoc) {
  if (t.hidden) return;
  const L = layoutText(t, doc);
  if (L.startX > xStart + wDoc || L.startX + L.total < xStart) return;
  ctx.font = L.font;
  ctx.textBaseline = "alphabetic";
  ctx.fillStyle = tokenColor(doc, t.color);
  let x = L.startX;
  for (let i = 0; i < L.clusters.length; i++) {
    ctx.fillText(L.clusters[i], x, L.baseY);
    x += L.advances[i];
  }
}

function drawDeco(ctx, doc, d, xStart, wDoc) {
  ctx.strokeStyle = tokenColor(doc, "soft");
  if (d.kind === "rule") {
    if (Math.max(d.x1, d.x2) < xStart || Math.min(d.x1, d.x2) > xStart + wDoc) return;
    ctx.lineWidth = Math.max(1, d.w);
    ctx.beginPath();
    ctx.moveTo(d.x1, d.y1);
    ctx.lineTo(d.x2, d.y2);
    ctx.stroke();
  } else if (d.kind === "frame") {
    if (d.x > xStart + wDoc || d.x + d.w < xStart) return;
    ctx.lineWidth = Math.max(1, d.sw);
    ctx.strokeRect(d.x, d.y, d.w, d.h);
  }
}

export function renderSlide(doc, i, k, canvas, photoMap, opts) {
  return renderWindow(doc, i * doc.W, doc.W, k, canvas, photoMap, opts);
}

/* Full-strip preview (feed cards): renders all N slides side by side with a
 * hairline gap so slide cuts are visible while continuity still reads. */
export function renderStripCard(doc, heightCss, dpr, photoMap) {
  const k = (heightCss * dpr) / doc.H;
  const gap = Math.max(1, Math.round(dpr));
  const slideW = Math.round(doc.W * k);
  const canvas = document.createElement("canvas");
  canvas.width = slideW * doc.N + gap * (doc.N - 1);
  canvas.height = Math.round(doc.H * k);
  const ctx = canvas.getContext("2d");
  const tmp = document.createElement("canvas");
  for (let i = 0; i < doc.N; i++) {
    renderSlide(doc, i, k, tmp, photoMap);
    ctx.drawImage(tmp, i * (slideW + gap), 0);
  }
  return canvas;
}
