/*
 * Template engine: resolve(template, request) -> DesignDoc, photo->slot
 * assignment (rectangular Hungarian), proposal generation + ranking, and the
 * document operations the editor builds on.
 *
 * All resolved geometry lives in strip space at export resolution: the strip
 * is N x 1080 wide, 1350 tall; slide i is the window [i*W, (i+1)*W). A frame
 * crossing i*W IS a cross-slide continuation. Rendering draws whole layers
 * under transforms that differ between slides by exact integers, so seams
 * are pixel-perfect by construction (proven in v1).
 */

import { TEMPLATES, THEMES, getTemplate, templateHasTag } from "./templates.js";
import { mulberry32 } from "./imaging.js";

export const SLIDE_W = 1080;
export const SLIDE_H = 1350;

/* ---------------- crop math ---------------- */

export function resolveCrop(pw, ph, frame, crop) {
  const s0 = Math.max(frame.w / pw, frame.h / ph);
  const s = s0 * crop.zoom;
  let ox = frame.w / 2 - crop.cx * pw * s;
  let oy = frame.h / 2 - crop.cy * ph * s;
  ox = Math.min(0, Math.max(frame.w - pw * s, ox));
  oy = Math.min(0, Math.max(frame.h - ph * s, oy));
  return { s, ox, oy };
}

export function autoCrop(photo, frame) {
  const s0 = Math.max(frame.w / photo.w, frame.h / photo.h);
  const hx = frame.w / (2 * photo.w * s0);
  const hy = frame.h / (2 * photo.h * s0);
  return {
    zoom: 1,
    cx: Math.min(1 - hx, Math.max(hx, photo.focal.x)),
    cy: Math.min(1 - hy, Math.max(hy, photo.focal.y)),
  };
}

/* Clamp a crop's center so the photo always covers the frame. */
export function clampCrop(pw, ph, frame, crop) {
  crop.zoom = Math.min(4, Math.max(1, crop.zoom));
  const s = Math.max(frame.w / pw, frame.h / ph) * crop.zoom;
  const hx = frame.w / (2 * pw * s);
  const hy = frame.h / (2 * ph * s);
  crop.cx = Math.min(1 - hx, Math.max(hx, crop.cx));
  crop.cy = Math.min(1 - hy, Math.max(hy, crop.cy));
  return crop;
}

/* ---------------- Hungarian (Jonker-Volgenant style), rows m <= cols n ---- */

export function hungarian(cost, m, n) {
  const INF = 1e15;
  const u = new Float64Array(m + 1);
  const v = new Float64Array(n + 1);
  const p = new Int32Array(n + 1);
  const way = new Int32Array(n + 1);
  for (let i = 1; i <= m; i++) {
    p[0] = i;
    let j0 = 0;
    const minv = new Float64Array(n + 1).fill(INF);
    const used = new Uint8Array(n + 1);
    do {
      used[j0] = 1;
      const i0 = p[j0];
      let delta = INF, j1 = 0;
      for (let j = 1; j <= n; j++) {
        if (used[j]) continue;
        const cur = cost[(i0 - 1) * n + (j - 1)] - u[i0] - v[j];
        if (cur < minv[j]) { minv[j] = cur; way[j] = j0; }
        if (minv[j] < delta) { delta = minv[j]; j1 = j; }
      }
      for (let j = 0; j <= n; j++) {
        if (used[j]) { u[p[j]] += delta; v[j] -= delta; }
        else minv[j] -= delta;
      }
      j0 = j1;
    } while (p[j0] !== 0);
    do { const j1 = way[j0]; p[j0] = p[j1]; j0 = j1; } while (j0);
  }
  const ans = new Int32Array(m).fill(-1);
  for (let j = 1; j <= n; j++) if (p[j] > 0) ans[p[j] - 1] = j - 1;
  return ans;
}

/* ---------------- photo <-> slot cost ---------------- */

const ORIENT_GROUP = { tall: "p", portrait: "p", square: "s", landscape: "l", pano: "l" };

function slotCost(photo, slot, slotOrder, mSlots, nPhotos) {
  const slotAR = slot.frame.w / slot.frame.h;
  const r = photo.ar / slotAR;
  const lost = 1 - Math.min(r, 1 / r);
  let c = 0.5 * lost;
  if (lost > 0.62) c += 4; // extreme crop veto (finite so the matrix stays feasible)

  const g = ORIENT_GROUP[photo.orientation];
  const want = slot.o;
  if (want && want !== "a") {
    const w = want === "t" ? "p" : want;
    if (g !== w) c += g === "s" || w === "s" ? 0.22 : 0.5;
    if (want === "t" && photo.orientation !== "tall" && photo.orientation !== "portrait") c += 0.15;
  }

  if (slot.role === "hero") c += 0.35 * (1 - (0.6 * photo.resRank + 0.4 * photo.busyness));
  else if (slot.role === "detail") c += 0.18 * photo.resRank; // small slots welcome small photos
  else c += 0.08;

  // upscaling penalty against the ORIGINAL resolution
  const s0 = Math.max(slot.frame.w / photo.ow, slot.frame.h / photo.oh);
  if (s0 > 1.15) c += Math.min(1.4, (s0 - 1.15) * 0.9);
  if (s0 > 3) c += 4;

  if (mSlots > 1 && nPhotos > 1) {
    c += 0.12 * Math.abs(slotOrder / (mSlots - 1) - photo.uploadIndex / (nPhotos - 1));
  }
  return c;
}

/* ---------------- sequencing ---------------- */

function sequenceUnits(tpl, N, rng) {
  const units = tpl.units;
  const allEntry = Object.entries(units).find(([, u]) => u.span === "all");
  if (allEntry) return [{ unitId: allEntry[0], at: 0, span: N }];
  const pick = arr => arr[Math.floor(rng() * arr.length)];
  const spanOf = id => units[id].span;
  const seq = [];
  let used = 0, last = null;

  let closerId = null;
  if (tpl.pattern.closer && tpl.pattern.closer.length) {
    const c = tpl.pattern.closer.filter(id => spanOf(id) < N);
    if (c.length) closerId = pick(c);
  }
  let budget = N - (closerId ? spanOf(closerId) : 0);

  if (tpl.pattern.opener && tpl.pattern.opener.length) {
    const o = tpl.pattern.opener.filter(id => spanOf(id) <= budget);
    if (o.length) {
      const id = pick(o);
      seq.push({ unitId: id, at: used, span: spanOf(id) });
      used += spanOf(id);
      last = id;
    }
  }
  let guard = 0;
  while (used < budget) {
    let cands = tpl.pattern.body.filter(id => spanOf(id) <= budget - used && id !== last);
    if (!cands.length) cands = tpl.pattern.body.filter(id => spanOf(id) <= budget - used);
    if (!cands.length) return null;
    const id = pick(cands);
    seq.push({ unitId: id, at: used, span: spanOf(id) });
    used += spanOf(id);
    last = id;
    if (++guard > 60) return null;
  }
  if (closerId) seq.push({ unitId: closerId, at: used, span: spanOf(closerId) });
  return seq;
}

/* ---------------- resolve ---------------- */

const snap = v => Math.round(v);

function mirrored(f, span) { return [span - f[0] - f[2], f[1], f[2], f[3]]; }

export function resolve(templateId, opts) {
  const tpl = getTemplate(templateId);
  if (!tpl) return null;
  const { photos, slideCount, themeId, mirror, seed, handle, website } = opts;
  const rng = mulberry32(seed);
  const N = slideCount;
  if (N < tpl.slideRange[0] || N > tpl.slideRange[1]) return null;

  const seq = sequenceUnits(tpl, N, rng);
  if (!seq) return null;

  const theme = THEMES[themeId] || THEMES.paper;
  const doc = {
    v: 1, W: SLIDE_W, H: SLIDE_H, N,
    templateId: tpl.id, templateName: tpl.name,
    themeId, theme: { ...theme }, bgColor: theme.bg, grain: theme.grain,
    mirror: !!mirror, seed, spacing: 1,
    handle: handle || "@YOURNAME", website: website || "WWW.YOURSITE.COM",
    placements: [], texts: [], decos: [], spanGroups: [], nextId: 1,
  };
  const nid = () => "e" + (doc.nextId++);

  // 1. instantiate slots/text/deco in strip pixels
  const slots = [];
  for (const step of seq) {
    const unit = tpl.units[step.unitId];
    const span = step.span; // numeric (span:'all' already resolved)
    if (span > 1) doc.spanGroups.push(Array.from({ length: span }, (_, k) => step.at + k));
    const M = f => (doc.mirror ? mirrored(f, span) : f);
    const MX = x => (doc.mirror ? span - x : x);
    const MAL = al => (doc.mirror ? (al === "l" ? "r" : al === "r" ? "l" : al) : al);

    for (const s of unit.slots || []) {
      const f = M(unit.span === "all" ? [0, 0, span, 1] : s.f);
      slots.push({
        id: nid(), slide: step.at, span,
        frame: {
          x: snap((step.at + f[0]) * SLIDE_W), y: snap(f[1] * SLIDE_H),
          w: snap(f[2] * SLIDE_W), h: snap(f[3] * SLIDE_H),
        },
        z: s.z, rot: doc.mirror ? -(s.rot || 0) : (s.rot || 0),
        role: s.role, o: s.o || "a", pr: s.pr || 0,
        order: slots.length,
      });
    }
    for (const t of unit.text || []) {
      const content = t.content
        || (t.role === "handle" ? doc.handle : t.role === "website" ? doc.website : t.role === "title" ? "TITLE" : "");
      doc.texts.push({
        id: nid(), slide: step.at, kind: "text",
        anchor: { x: (step.at + MX(t.a[0])) * SLIDE_W, y: t.a[1] * SLIDE_H },
        al: MAL(t.al), sizePx: t.size * SLIDE_H, track: t.track,
        weight: t.weight || 500, font: t.font || "caption", color: t.color || "soft",
        content, hidden: false, z: 120, role: t.role,
      });
    }
    for (const d of unit.deco || []) {
      if (d.kind === "rule") {
        const a = doc.mirror ? [MX(d.from[0]), d.from[1]] : d.from;
        const b = doc.mirror ? [MX(d.to[0]), d.to[1]] : d.to;
        doc.decos.push({
          id: nid(), slide: step.at, kind: "rule", z: 150,
          x1: (step.at + a[0]) * SLIDE_W, y1: a[1] * SLIDE_H,
          x2: (step.at + b[0]) * SLIDE_W, y2: b[1] * SLIDE_H,
          w: d.w * SLIDE_W,
        });
      } else if (d.kind === "frame") {
        const f = M(d.f);
        doc.decos.push({
          id: nid(), slide: step.at, kind: "frame", z: 150,
          x: (step.at + f[0]) * SLIDE_W, y: f[1] * SLIDE_H,
          w: f[2] * SLIDE_W, h: f[3] * SLIDE_H, sw: d.w * SLIDE_W,
        });
      }
    }
  }

  // 2. adapt to photo count: drop optional slots (highest pr first)
  const pool = photos.filter(p => !p.dupOf);
  if (pool.length < tpl.photoMin) return null;
  let active = [...slots];
  const droppable = active.filter(s => s.pr > 0).sort((a, b) => b.pr - a.pr || rng() - 0.5);
  let di = 0;
  while (active.length > pool.length && di < droppable.length) {
    const drop = droppable[di++];
    active = active.filter(s => s !== drop);
  }
  if (active.length > pool.length) return null;
  if (active.length === 0) return null;

  // 3. assign photos (Hungarian on cost + seeded jitter)
  const m = active.length, n = pool.length;
  const cost = new Float64Array(m * n);
  for (let i = 0; i < m; i++) {
    for (let j = 0; j < n; j++) {
      cost[i * n + j] = slotCost(pool[j], active[i], active[i].order, slots.length, n) + 0.02 * rng();
    }
  }
  const match = hungarian(cost, m, n);

  let totalCost = 0;
  for (let i = 0; i < m; i++) {
    const photo = pool[match[i]];
    const slot = active[i];
    totalCost += cost[i * n + match[i]];
    doc.placements.push({
      id: slot.id, kind: "photo", slide: slot.slide, span: slot.span,
      frame: slot.frame, z: slot.z, rot: slot.rot, role: slot.role, o: slot.o,
      photoId: photo.id, crop: autoCrop(photo, slot.frame),
    });
  }
  doc.placements.sort((a, b) => a.z - b.z);

  // 4. whole-design score
  const meanCost = totalCost / m;
  let score = 1 - Math.min(1, meanCost);
  const heroes = doc.placements.filter(p => p.role === "hero");
  if (heroes.length) {
    const big = heroes.reduce((a, b) => (a.frame.w * a.frame.h > b.frame.w * b.frame.h ? a : b));
    const ph = photos.find(p => p.id === big.photoId);
    if (ph && ph.resRank >= 0.55) score += 0.08;
  }
  const orients = new Set(doc.placements.map(p => {
    const ph = photos.find(x => x.id === p.photoId);
    return ph ? ORIENT_GROUP[ph.orientation] : "";
  }));
  if (orients.size >= 2) score += 0.05;
  score += 0.10 * (m / Math.max(m, pool.length));
  doc.score = score;
  doc.usedCount = m;
  return doc;
}

/* ---------------- proposal generation ---------------- */

function hash32(str) {
  let h = 2166136261;
  for (let i = 0; i < str.length; i++) { h ^= str.charCodeAt(i); h = Math.imul(h, 16777619); }
  return h >>> 0;
}

export function generateProposals({ photos, slideCount = 0, tags = [], batch = 0, profile = {} }) {
  const pool = photos.filter(p => !p.dupOf);
  if (!pool.length) return [];
  const out = [];
  const sessionSeed = hash32(pool.map(p => p.id).join("|")) ^ (batch * 2654435761);

  for (const tpl of TEMPLATES) {
    if (tags.length && !tags.some(t => templateHasTag(tpl, t))) continue;
    if (pool.length < tpl.photoMin) continue;
    if (tpl.photoMax && pool.length >= 2 && tpl.photoMax === 1 && pool.length > 6) continue;

    const rng = mulberry32(sessionSeed ^ hash32(tpl.id));
    let counts;
    if (slideCount) {
      counts = [slideCount];
    } else {
      const lo = tpl.slideRange[0], hi = Math.min(10, tpl.slideRange[1]);
      // aim near the photo count so most photos get used
      const ideal = Math.min(hi, Math.max(lo, Math.round(pool.length / Math.max(1, avgSlotsPerSlide(tpl)))));
      counts = [...new Set([ideal, Math.min(hi, ideal + 1 + Math.floor(rng() * 2))])];
    }
    for (const count of counts) {
      if (count < tpl.slideRange[0] || count > tpl.slideRange[1]) continue;
      const themes = [...tpl.themes].sort(() => rng() - 0.5).slice(0, 2);
      const mirrors = tpl.mirror ? [false, true] : [false];
      for (const themeId of themes) {
        for (const mir of mirrors) {
          const seed = (sessionSeed ^ hash32(`${tpl.id}:${count}:${themeId}:${mir}`)) >>> 0;
          const doc = resolve(tpl.id, {
            photos, slideCount: count, themeId, mirror: mir, seed,
            handle: profile.handle, website: profile.website,
          });
          if (!doc) continue;
          const sig = doc.templateId + ":" + doc.N + ":" + doc.mirror + ":" +
            doc.placements.map(p => p.photoId).join(",");
          if (out.some(o => o.sig === sig && o.doc.themeId === themeId)) continue;
          out.push({ sig, doc, score: doc.score });
        }
      }
    }
  }

  // rank by score, then interleave so one template can't flood the feed
  out.sort((a, b) => b.score - a.score);
  const byTpl = new Map();
  const ranked = [];
  const queue = [...out];
  while (queue.length) {
    let taken = false;
    for (let i = 0; i < queue.length; i++) {
      const t = queue[i].doc.templateId;
      const cnt = byTpl.get(t) || 0;
      const lastTpl = ranked.length ? ranked[ranked.length - 1].doc.templateId : null;
      if (cnt < 4 && t !== lastTpl) {
        byTpl.set(t, cnt + 1);
        ranked.push(queue.splice(i, 1)[0]);
        taken = true;
        break;
      }
    }
    if (!taken) ranked.push(queue.shift());
  }
  return ranked.slice(0, 48);
}

function avgSlotsPerSlide(tpl) {
  let slots = 0, spans = 0, units = 0;
  for (const u of Object.values(tpl.units)) {
    if (u.span === "all") return 0.34;
    slots += (u.slots || []).length;
    spans += u.span;
    units++;
  }
  return units ? Math.max(0.5, slots / Math.max(1, spans)) : 1;
}

/* ---------------- document operations (used by the editor) ---------------- */

/* Effective frame after the document-level spacing adjustment. Bleeding and
 * spanning frames are left untouched so seams/bleeds stay exact. */
export function effFrame(doc, pl) {
  const f = pl.frame;
  if (doc.spacing === 1 || pl.span > 1) return f;
  const x0 = pl.slide * doc.W, x1 = (pl.slide + 1) * doc.W;
  if (f.x < x0 - 0.5 || f.x + f.w > x1 + 0.5 || f.y < -0.5 || f.y + f.h > doc.H + 0.5) return f;
  const cx = (x0 + x1) / 2, cy = doc.H / 2, s = doc.spacing;
  return {
    x: cx + (f.x - cx) * s, y: cy + (f.y - cy) * s,
    w: f.w * s, h: f.h * s,
  };
}

export function setFrameFromEff(doc, pl, eff) {
  const base = effFrame(doc, pl);
  if (base === pl.frame) { pl.frame = { ...eff }; return; }
  const x0 = pl.slide * doc.W, x1 = (pl.slide + 1) * doc.W;
  const cx = (x0 + x1) / 2, cy = doc.H / 2, s = doc.spacing;
  pl.frame = {
    x: cx + (eff.x - cx) / s, y: cy + (eff.y - cy) / s,
    w: eff.w / s, h: eff.h / s,
  };
}

function blocksOf(doc) {
  const inGroup = new Map();
  doc.spanGroups.forEach(g => g.forEach(i => inGroup.set(i, g)));
  const blocks = [];
  for (let i = 0; i < doc.N;) {
    const g = inGroup.get(i);
    if (g) { blocks.push({ start: i, len: g.length }); i += g.length; }
    else { blocks.push({ start: i, len: 1 }); i++; }
  }
  return blocks;
}

function shiftElements(doc, oldStart, len, delta) {
  const move = el => {
    if (el.slide >= oldStart && el.slide < oldStart + len) {
      el.slide += delta;
      if (el.frame) el.frame = { ...el.frame, x: el.frame.x + delta * doc.W };
      if (el.anchor) el.anchor = { ...el.anchor, x: el.anchor.x + delta * doc.W };
      if (el.x1 !== undefined) { el.x1 += delta * doc.W; el.x2 += delta * doc.W; }
      if (el.kind === "frame") el.x += delta * doc.W;
      return true;
    }
    return false;
  };
  doc.placements.forEach(move);
  doc.texts.forEach(move);
  doc.decos.forEach(move);
}

/* Move the block containing slide `from` so it lands where slide `to` is. */
export function reorderSlides(doc, from, to) {
  const blocks = blocksOf(doc);
  const bi = blocks.findIndex(b => from >= b.start && from < b.start + b.len);
  const ti = blocks.findIndex(b => to >= b.start && to < b.start + b.len);
  if (bi < 0 || ti < 0 || bi === ti) return false;
  const order = [...blocks];
  const [b] = order.splice(bi, 1);
  order.splice(ti > bi ? ti : ti, 0, b);
  // compute new starts and apply shifts via a temp offset to avoid collisions
  let cursor = 0;
  const moves = [];
  for (const blk of order) {
    if (blk.start !== cursor) moves.push({ oldStart: blk.start, len: blk.len, delta: cursor - blk.start });
    cursor += blk.len;
  }
  const BIG = 1000; // park moved blocks far away first so ranges can't collide
  moves.forEach(mv => shiftElements(doc, mv.oldStart, mv.len, mv.delta + BIG));
  moves.forEach(mv => shiftElements(doc, mv.oldStart + mv.delta + BIG, mv.len, -BIG));
  rebuildSpanGroups(doc, order);
  return true;
}

function rebuildSpanGroups(doc, orderedBlocks) {
  const groups = [];
  let cursor = 0;
  for (const b of orderedBlocks) {
    if (b.len > 1) groups.push(Array.from({ length: b.len }, (_, k) => cursor + k));
    cursor += b.len;
  }
  doc.spanGroups = groups;
}

/* Remove the whole block containing slide idx. Returns removed photoIds. */
export function removeSlideBlock(doc, idx) {
  const blocks = blocksOf(doc);
  const b = blocks.find(x => idx >= x.start && idx < x.start + x.len);
  if (!b || doc.N - b.len < 1) return null;
  const inBlock = el => el.slide >= b.start && el.slide < b.start + b.len;
  const freed = doc.placements.filter(inBlock).map(p => p.photoId).filter(Boolean);
  doc.placements = doc.placements.filter(el => !inBlock(el));
  doc.texts = doc.texts.filter(el => !inBlock(el));
  doc.decos = doc.decos.filter(el => !inBlock(el));
  shiftElements(doc, b.start + b.len, doc.N - b.start - b.len, -b.len);
  doc.N -= b.len;
  const remaining = blocks.filter(x => x !== b).map(x => ({
    start: x.start > b.start ? x.start - b.len : x.start, len: x.len,
  })).sort((p, q) => p.start - q.start);
  rebuildSpanGroups(doc, remaining);
  return freed;
}

/* Insert a new slide at index using one of the template's single-slide units. */
export function addSlide(doc, at) {
  if (doc.N >= 10) return false;
  shiftElements(doc, at, doc.N - at, +1);
  doc.spanGroups = doc.spanGroups.map(g => g.map(i => (i >= at ? i + 1 : i)));
  doc.N += 1;
  const tpl = getTemplate(doc.templateId);
  const nid = () => "e" + (doc.nextId++);
  let unit = null;
  if (tpl) {
    const bodyIds = (tpl.pattern.body || []).filter(id => tpl.units[id].span === 1);
    if (bodyIds.length) unit = tpl.units[bodyIds[Math.floor(Math.random() * bodyIds.length)]];
  }
  if (unit) {
    for (const s of unit.slots || []) {
      doc.placements.push({
        id: nid(), kind: "photo", slide: at, span: 1,
        frame: {
          x: Math.round((at + s.f[0]) * doc.W), y: Math.round(s.f[1] * doc.H),
          w: Math.round(s.f[2] * doc.W), h: Math.round(s.f[3] * doc.H),
        },
        z: s.z, rot: s.rot || 0, role: s.role, o: s.o || "a",
        photoId: null, crop: { zoom: 1, cx: 0.5, cy: 0.5 },
      });
    }
    for (const t of unit.text || []) {
      const content = t.content || (t.role === "handle" ? doc.handle : t.role === "website" ? doc.website : "");
      doc.texts.push({
        id: nid(), slide: at, kind: "text",
        anchor: { x: (at + t.a[0]) * doc.W, y: t.a[1] * doc.H },
        al: t.al, sizePx: t.size * doc.H, track: t.track,
        weight: t.weight || 500, font: t.font || "caption", color: t.color || "soft",
        content, hidden: false, z: 120, role: t.role,
      });
    }
  } else {
    doc.placements.push({
      id: nid(), kind: "photo", slide: at, span: 1,
      frame: { x: Math.round((at + 0.14) * doc.W), y: Math.round(0.14 * doc.H), w: Math.round(0.72 * doc.W), h: Math.round(0.62 * doc.H) },
      z: 10, rot: 0, role: "hero", o: "a", photoId: null, crop: { zoom: 1, cx: 0.5, cy: 0.5 },
    });
  }
  doc.placements.sort((a, b) => a.z - b.z);
  return true;
}

export function slideBlockOf(doc, idx) {
  const g = doc.spanGroups.find(g => g.includes(idx));
  return g || [idx];
}

export function applyTheme(doc, themeId) {
  const t = THEMES[themeId];
  if (!t) return;
  doc.themeId = themeId;
  doc.theme = { ...t };
  doc.bgColor = t.bg;
  doc.grain = t.grain;
}
