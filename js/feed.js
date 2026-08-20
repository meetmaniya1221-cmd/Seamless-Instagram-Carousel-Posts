/*
 * Discovery feed: generated proposals as strip cards (the entire carousel
 * visible per card), filters, shuffle, and the bridge into the editor.
 */

import { generateProposals, resolve } from "./engine.js";
import { renderStripCard } from "./render.js";
import { STYLE_TAGS } from "./templates.js";
import { mulberry32 } from "./imaging.js";

let observer = null;
let proposals = [];

export function initFeed(ctx) {
  const slideBar = document.getElementById("filter-slides");
  const tagBar = document.getElementById("filter-tags");

  const mkChip = (label, on) => {
    const b = document.createElement("button");
    b.className = "chip";
    b.textContent = label;
    b.addEventListener("click", () => on(b));
    return b;
  };

  slideBar.appendChild(mkChip("Any", () => { ctx.state.filters.slides = 0; syncChips(ctx); refreshFeed(ctx); }));
  for (let n = 2; n <= 10; n++) {
    slideBar.appendChild(mkChip(String(n), () => {
      ctx.state.filters.slides = ctx.state.filters.slides === n ? 0 : n;
      syncChips(ctx); refreshFeed(ctx);
    }));
  }
  for (const tag of STYLE_TAGS) {
    tagBar.appendChild(mkChip(tag, () => {
      const t = ctx.state.filters.tags;
      t.has(tag) ? t.delete(tag) : t.add(tag);
      syncChips(ctx); refreshFeed(ctx);
    }));
  }
  document.getElementById("btn-more").addEventListener("click", () => {
    ctx.state.batch++;
    refreshFeed(ctx);
  });
  syncChips(ctx);
}

function syncChips(ctx) {
  const slideChips = document.querySelectorAll("#filter-slides .chip");
  slideChips.forEach((c, i) => {
    const val = i === 0 ? 0 : i + 1;
    c.classList.toggle("active", ctx.state.filters.slides === val);
  });
  document.querySelectorAll("#filter-tags .chip").forEach(c => {
    c.classList.toggle("active", ctx.state.filters.tags.has(c.textContent));
  });
}

export function refreshFeed(ctx) {
  const grid = document.getElementById("feed-grid");
  const empty = document.getElementById("feed-empty");
  if (observer) observer.disconnect();
  observer = new IntersectionObserver(onIntersect, { rootMargin: "600px" });
  grid.textContent = "";

  proposals = generateProposals({
    photos: ctx.state.photos,
    slideCount: ctx.state.filters.slides,
    tags: [...ctx.state.filters.tags],
    batch: ctx.state.batch,
  });

  document.getElementById("feed-count").textContent =
    proposals.length ? `${proposals.length} designs for your ${ctx.state.photos.filter(p => !p.dupOf).length} photos` : "";

  // the user's draft always surfaces first
  if (ctx.state.draft) {
    grid.appendChild(makeCard(ctx, { doc: ctx.state.draft, isDraft: true }));
  }

  if (!proposals.length) {
    empty.classList.remove("hidden");
    empty.textContent = ctx.state.photos.length
      ? "No designs match these filters — try fewer style tags or a different slide count."
      : "Add photos to see designs.";
  } else {
    empty.classList.add("hidden");
  }
  for (const p of proposals) grid.appendChild(makeCard(ctx, p));
}

function makeCard(ctx, p) {
  const doc = p.doc;
  const card = document.createElement("article");
  card.className = "card" + (p.isDraft ? " draft" : "");
  card.__proposal = p;
  card.__ctx = ctx;

  const scroll = document.createElement("div");
  scroll.className = "card-strip";
  const ph = document.createElement("div");
  ph.className = "card-ph";
  ph.style.height = "170px";
  ph.style.width = Math.round(170 * (doc.W / doc.H) * doc.N * 0.999) + "px";
  ph.style.background = doc.bgColor;
  scroll.appendChild(ph);
  card.appendChild(scroll);

  const meta = document.createElement("div");
  meta.className = "card-meta";
  const pool = ctx.state.photos.filter(x => !x.dupOf).length;
  const left = document.createElement("div");
  left.innerHTML = p.isDraft
    ? `<strong>Your draft</strong><span>${doc.templateName} · ${doc.N} slides</span>`
    : `<strong>${doc.templateName}</strong><span>${doc.N} slides · uses ${doc.usedCount} of ${pool}</span>`;
  meta.appendChild(left);

  const actions = document.createElement("div");
  actions.className = "card-actions";
  if (!p.isDraft) {
    const shuffle = document.createElement("button");
    shuffle.className = "btn btn-ghost btn-sm";
    shuffle.textContent = "Shuffle";
    shuffle.title = "Re-assign your photos within this design";
    shuffle.addEventListener("click", e => {
      e.stopPropagation();
      const rng = mulberry32((doc.seed = (doc.seed + 1) >>> 0));
      const fresh = resolve(doc.templateId, {
        photos: ctx.state.photos, slideCount: doc.N, themeId: doc.themeId,
        mirror: doc.mirror, seed: doc.seed + Math.floor(rng() * 1e6),
      });
      if (fresh) { p.doc = fresh; card.__rendered = false; renderCard(card); }
    });
    actions.appendChild(shuffle);
  }
  const use = document.createElement("button");
  use.className = "btn btn-primary btn-sm";
  use.textContent = p.isDraft ? "Resume" : "Use this design";
  use.addEventListener("click", e => {
    e.stopPropagation();
    if (p.isDraft) { ctx.openEditor(ctx.state.draft); return; }
    if (ctx.state.draft && !confirm("Replace your current draft with this design? Your edits will be lost.")) return;
    ctx.openEditor(structuredClone(p.doc));
  });
  actions.appendChild(use);
  meta.appendChild(actions);
  card.appendChild(meta);

  card.addEventListener("click", () => use.click());
  observer.observe(card);
  return card;
}

function onIntersect(entries) {
  for (const en of entries) {
    if (en.isIntersecting && !en.target.__rendered) renderCard(en.target);
  }
}

function renderCard(card) {
  const p = card.__proposal;
  const ctx = card.__ctx;
  const doc = p.isDraft ? ctx.state.draft : p.doc;
  const dpr = Math.min(window.devicePixelRatio || 1, 2);
  const canvas = renderStripCard(doc, 170, dpr, ctx.photoMap());
  canvas.style.height = "170px";
  canvas.style.width = Math.round(canvas.width / dpr) + "px";
  const scroll = card.querySelector(".card-strip");
  scroll.textContent = "";
  scroll.appendChild(canvas);
  card.__rendered = true;
}
