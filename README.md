# Carousel Studio — Instagram Carousel Design Engine

Upload **multiple photos** and instantly get many **art-directed Instagram
carousel designs** — editorial layouts with hero images, overlapping insets,
edge bleeds, cross-slide continuations, whitespace and micro-typography.
Pick one, customize everything in a visual editor, and export pixel-perfect
slides ready to post.

Runs entirely in the browser: no server, no build step, no dependencies, and
your photos never leave your device.

**Live app:** https://meetmaniya1221-cmd.github.io/Seamless-Instagram-Carousel-Posts/
· The original single-image seamless splitter lives on at
[`/classic/`](https://meetmaniya1221-cmd.github.io/Seamless-Instagram-Carousel-Posts/classic/).

## What it does

1. **Upload photos** (3, 5, 8, 10+ — or try the built-in samples). Each photo
   is analyzed in-browser: orientation, focal point, busyness, resolution
   rank, near-duplicate detection.
2. **Browse generated designs** — a feed of complete carousel proposals
   rendered from *your* photos, each shown as a full strip (every slide
   visible, including photos that continue seamlessly across slides). Filter
   by slide count (2–10) and 13 style tags (Minimal, Editorial, Fashion,
   Travel, Luxury, Portfolio, Photography, Magazine, Modern, Minimalist,
   Grid, Collage, Asymmetrical). Shuffle re-assigns photos; "Generate more"
   explores new variations deterministically.
3. **Customize** in the editor: tap to select a frame, tap again to crop —
   drag to reposition photos inside frames, pinch/scroll to zoom, drag to
   move frames, corner handles to resize (with margin/center snapping),
   swap photos via the tray, reorder slides (spreads move as one block),
   add/remove slides and frames, edit captions, switch themes and
   backgrounds, adjust spacing — with 100 levels of undo/redo, ghosted
   neighbor slides so bleeds stay legible, and an Instagram-style phone
   preview.
4. **Export** every slide at exactly 1080×1350 as JPG (quality slider) or
   PNG — individually, via the system share sheet on phones, or all at once
   as an ordered ZIP (`slide-01 … slide-NN`).

## How it works

- **Template engine, not hardcoded layouts.** Designs are pure data:
  composition units authored in a normalized strip-space coordinate system
  where a frame crossing a slide boundary *is* a cross-slide continuation.
  A resolver sequences units to the requested slide count, adapts slots to
  the photo count, and validates the result. New templates are new data
  files — the engine never changes.
- **Intelligent photo placement.** Photos are matched to slots with a
  scored rectangular Hungarian assignment (aspect fit as cover-crop lost
  area, hero/support/detail role affinities, upscaling penalties, upload
  order) so portraits land in portrait slots and your best shot takes the
  hero frame. Crops auto-center on each photo's detected focal point.
- **Pixel-perfect seams.** All geometry lives in one strip coordinate
  system at export resolution; each slide renders every layer whole under a
  transform translated by an exact integer — so photos and paper grain
  continue across slides with zero error (verified to ±1/255 by an
  automated pixel harness).
- **One renderer for everything.** Feed cards, the editor, thumbnails, the
  phone preview and the exporter all call the same pure render function —
  what you see is literally what exports.
- **Mobile-safe memory.** Display rendering uses capped master canvases and
  progressive-halving mip chains; full resolution (up to 16MP per photo) is
  rebuilt from the original file only during export.

## Project layout

```
index.html, styles.css      app shell (dark studio chrome)
js/imaging.js       (1) decode, master canvases, mips, photo analysis
js/engine.js        (2) resolve pipeline, Hungarian assignment, doc ops
js/templates.js     (3) template DATA: 14 layout families, themes, tags
js/editor.js        (4) document editing, gestures, undo/redo, inspector
js/render.js        (5) the one renderer: photos, tracked text, grain, deco
js/export.js        (5) export pipeline + ZIP + share
js/feed.js          (6) discovery feed, filters, strip cards
js/zip.js           store-only ZIP writer (no dependencies)
fonts/              bundled OFL fonts (Inter, Fraunces)
classic/            the original v1 seamless splitter, unchanged
PLAN.md, PLAN-V2.md design documents
```

## Verification

Automated checks (Node + headless Chromium):

- Hungarian assignment vs. brute force; every template resolves across its
  slide range; deterministic proposal generation; crop clamping can never
  leave gaps; spread-atomic slide reorder/removal stays valid.
- Seam-bridge pixel test: a double-wide continuous render must equal the two
  adjacent exported slides within ±1/255 for every cross-slide design.
- Full E2E: upload → feed → editor (select, drag, crop, swap, undo,
  add/remove slides) → Instagram preview → real ZIP export, unzipped and
  validated — on desktop and mobile viewports.
