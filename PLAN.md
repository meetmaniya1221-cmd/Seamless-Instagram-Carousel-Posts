# Implementation Plan — Seamless Instagram Carousel Splitter

A web app that takes **one large image** and splits it into **N Instagram carousel
slides** that line up perfectly when swiped, with live preview, repositioning,
zooming, and pixel-perfect export.

---

## 1. Goals & non-goals

**Goals**

- Upload a single image (drag & drop or file picker).
- Choose slide count (2–20) and an Instagram-native slide format.
- Live seamless preview of the whole strip with slide dividers.
- Per-slide previews so every slide can be inspected.
- Pan / zoom / crop the image inside the strip before export.
- Change slide count or format at any time; layout recalculates instantly.
- Export every slide at exact Instagram resolution, in order, with
  **zero** visible seams, gaps, overlaps or misalignment.
- Download slides individually or all at once as a ZIP.
- Works smoothly on desktop (mouse + wheel) and mobile (touch + pinch).

**Non-goals**

- No AI generation/editing, no server, no accounts, no upload to Instagram
  (Instagram has no public posting API for personal accounts) — the app
  produces ready-to-upload files.

---

## 2. User flow

```
┌────────────┐     ┌────────────────────────────────────────────┐     ┌──────────────┐
│ 1. Upload  │ ──▶ │ 2. Edit                                    │ ──▶ │ 3. Export    │
│ drag&drop /│     │  • pick slide count (2–20)                 │     │  • PNG/JPEG  │
│ tap to pick│     │  • pick format (4:5, 3:4, 1:1, 1.91:1)     │     │  • one slide │
└────────────┘     │  • pan / pinch / wheel / slider to zoom    │     │  • ZIP (all) │
                   │  • watch seamless strip + per-slide preview│     └──────────────┘
                   └────────────────────────────────────────────┘
```

Everything is one screen; the app switches from an empty-state dropzone to the
editor when an image loads. "Replace image" returns to step 1 without losing
settings.

## 3. UI / screens

Single-page layout, responsive:

- **Header** — app name + short tagline.
- **Empty state** — large dropzone (drag & drop, click/tap to browse),
  short explanation of what the app does.
- **Editor** (after upload):
  - **Seamless preview** — one canvas showing the entire strip scaled to fit,
    with dashed divider lines and slide-number badges. This is also the
    interactive surface: drag to reposition, wheel / pinch to zoom.
  - **Slide previews** — horizontally scrollable row of per-slide canvases,
    numbered in posting order, each with its own download button.
  - **Controls sidebar** (right on desktop, below preview on mobile):
    - Slide count stepper (2–20).
    - Format select: Portrait 4:5 · 1080×1350 (recommended, default),
      Portrait 3:4 · 1080×1440, Square 1:1 · 1080×1080,
      Landscape 1.91:1 · 1080×566.
    - Zoom slider + Fit (reset) button.
    - Quality hint (warns when the source image is being upscaled).
    - Export format (JPEG quality slider / PNG) + **Download all (ZIP)**.

Design language: clean dark UI, one Instagram-gradient accent for the primary
action, system font stack, generous spacing, no clutter.

## 4. Core model & seamless-split math

All geometry lives in **strip space**: a virtual canvas at final export
resolution.

```
slide  = { w, h }               e.g. 1080 × 1350
N      = slide count
strip  = { W = N·w, H = h }     e.g. 4 slides → 4320 × 1350
```

The uploaded image (intrinsic size `iw × ih`) is placed into strip space with a
single transform:

```
scale s, offset (ox, oy)        image pixel (px,py) → strip (ox + s·px, oy + s·py)
```

**Cover constraint** (no empty areas on any slide):

```
minScale = max(W / iw, H / ih)
s ≥ minScale
ox ∈ [W − s·iw, 0]     oy ∈ [H − s·ih, 0]
```

Zoom is clamped to `[minScale, 8·minScale]` and always zooms around the
cursor / pinch midpoint: `ox′ = cx − (cx − ox)·(s′/s)` (same for y).

**Slide i** is simply the strip window `x ∈ [i·w, (i+1)·w]`. Continuity is
guaranteed by construction: slide boundaries are exact integer multiples of the
slide width inside one continuous coordinate system — there is nothing to
misalign.

When N or the format changes, the strip is recomputed and the old transform is
re-anchored to the new strip centre (`ox += (W′−W)/2`, `oy += (H′−H)/2`) and
re-clamped, so the composition is preserved as much as possible.

## 5. Pixel-perfect export

Naïve approaches cause seam artifacts:

- Slicing with `drawImage(img, srcX, …)` sub-rects resamples each slide's edge
  independently → 1-px halos at seams.
- Rendering one giant strip canvas and slicing it is exact, but
  20 × 1080 = 21 600 px exceeds canvas limits on several browsers
  (≈16 384 px max dimension; Safari also caps total area).

**Chosen technique:** render each slide on its own `w × h` canvas by drawing
the **whole image** with the global transform, translated by an exact integer:

```js
ctx.setTransform(s, 0, 0, s, ox − i·w, oy);
ctx.drawImage(image, 0, 0);
```

Every destination pixel of slide *i* samples the source at exactly the same
location as pixel `(x + i·w, y)` of a single full-strip render — same scale,
same filter, integer-only translation difference — so edges match to the pixel
and no oversized canvas is ever allocated.

**Downscale quality (mip chain):** when `s < 0.5` a single bilinear pass
aliases. Before export, the image is progressively halved into a mip whose
scale `m` satisfies `s ≤ m < 2s`, and slides are drawn from the mip with
`s′ = s/m`, `drawImage(mip, …)`. All slides share the *same* mip and the same
`s′`, so seams stay exact while quality matches high-quality resampling.
A capped display mip (≤ 2560 px) keeps interactive preview fast on mobile.

## 6. Export system

- Formats: **JPEG** (quality slider 60–100, default 92 — good for photos,
  small files) or **PNG** (lossless — best for graphics/text).
- Background filled white first (JPEG has no alpha).
- Files named `slide-01.jpg … slide-NN.jpg` so ordering is unambiguous.
- **Download all** packs the slides into a ZIP (tiny self-contained
  store-only ZIP writer with CRC-32 — PNG/JPEG don't recompress, so "store"
  is the right method; no external libraries).
- Each slide preview also has a single-file download button (handy on mobile,
  where saving straight to the camera roll one by one is common).
- Export runs async slide-by-slide (`canvas.toBlob`) with progress feedback.

## 7. Technical architecture

Dependency-free static site — no build step, works from `file://` or any
static host:

```
index.html    markup, script tags (no modules → works from file://)
styles.css    responsive layout, dark theme, CSS variables
zip.js        minimal store-only ZIP writer (CRC-32 + local/central headers)
app.js        state, geometry, rendering, input, export
```

`app.js` structure:

- `state` — image, bitmap sizes, slide count, preset, `s/ox/oy`, export prefs.
- Geometry helpers — `stripSize`, `fitCover`, `clampTransform`, `zoomAt`.
- Rendering — one rAF-batched `render()` drawing the strip preview
  (device-pixel-ratio aware) + per-slide thumbnails; dividers/badges drawn as
  overlay.
- Input — Pointer Events on the preview canvas: 1 pointer = pan,
  2 pointers = pinch (zoom around midpoint), wheel = zoom around cursor,
  arrow keys = pan, `+`/`−` = zoom; `touch-action: none` for mobile.
- Export — `renderSlide(i, source, scale)` shared by thumbnails, single
  downloads and ZIP export.
- A `window.__carousel` test hook exposing pure geometry/render functions.

Other details:

- EXIF orientation: images load via `<img>`, which modern browsers
  auto-orient (`image-orientation: from-image` default).
- Local processing only — the image never leaves the browser.
- Resize handling via `ResizeObserver`; canvases re-render at DPR resolution.

## 8. Verification

Automated Playwright check (Chromium, headless):

1. Serve the folder, generate a gradient + line test image, upload it.
2. For several slide counts/formats: render all slides via the export path,
   reassemble them side-by-side, and compare pixel-for-pixel against a
   single-canvas reference render of the full strip (must match within
   ±1/255 per channel, zero tolerance on geometry).
3. Exercise pan/zoom clamping (no gaps possible).
4. Screenshot desktop + mobile viewports for a visual sanity check.
