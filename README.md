# Seamless Carousel — Instagram Swipe Post Splitter

Split **one large image** into perfectly aligned **Instagram carousel slides**.
When viewers swipe through the post, the picture continues seamlessly from one
slide to the next — no jumps, gaps, overlaps or misalignment.

Runs entirely in the browser: no server, no build step, no dependencies, and
your image never leaves your device.

## Features

- **Upload one image** — drag & drop or tap to browse (JPG, PNG, WebP…).
- **Choose the slide count** — 2 to 20 slides; the layout recalculates instantly.
- **Instagram-native formats** — Portrait 4:5 (1080×1350, recommended),
  Portrait 3:4 (1080×1440), Square 1:1 (1080×1080), Landscape 1.91:1 (1080×566).
- **Live seamless preview** — the whole strip with dashed slide dividers and
  slide numbers.
- **Per-slide previews** — inspect every slide, numbered in posting order.
- **Reposition & zoom** — drag to pan, scroll or pinch to zoom, arrow keys to
  nudge; the image is always clamped so no slide can end up with an empty gap.
- **Pixel-perfect export** — every slide is rendered from one continuous
  coordinate system, so edges match exactly (verified by an automated test to
  within ±1/255, i.e. 8-bit rounding).
- **Download** — each slide individually, or everything at once as a ZIP
  (`slide-01 … slide-NN`, ready to upload in order), as JPG (quality slider)
  or lossless PNG.
- **Works on desktop and mobile** — responsive layout, touch + pinch support.

## Usage

Open `index.html` in any modern browser — that's it. To host it, serve the
folder from any static host (GitHub Pages, Netlify, nginx…).

1. Upload a wide image (panoramas work best).
2. Pick the number of slides and the format.
3. Drag / zoom until the composition looks right.
4. Download all slides and post them to Instagram **in file order**.

## How the seamless split works

The app models a virtual "strip" canvas at final export resolution
(`N × 1080` wide). The uploaded image is mapped into it with a single
transform (scale + offset), and slide *i* is the strip window
`x ∈ [i·1080, (i+1)·1080]`.

Every slide is rendered by drawing the **whole image** with that one global
transform, translated by exactly `i × slideWidth`. Each slide therefore
samples the source at precisely the same coordinates as a single continuous
render — which makes seams pixel-perfect by construction, while never
allocating an oversized canvas (20 slides would need a 21 600 px strip,
beyond many browsers' limits).

Two extra details keep exports exact and sharp:

- The uploaded image is normalized into a canvas once at load. Browsers
  rasterize lazily-decoded `<img>` elements with scale-dependent caching that
  is not perfectly translation-invariant; canvas sources are deterministic.
- Large downscales go through a progressive-halving mip chain (shared by all
  slides) so the final resampling pass never reduces by more than 2×,
  avoiding aliasing without affecting seam alignment.

See [PLAN.md](PLAN.md) for the full implementation plan.

## Project layout

```
index.html   markup
styles.css   responsive dark UI
app.js       state, geometry, rendering, input, export
zip.js       minimal store-only ZIP writer (no dependencies)
```

## Verification

An automated Playwright test uploads a generated gradient/line image and, for
several slide counts, formats, zoom and pan positions:

- renders every slide through the export path and compares it against a
  continuous double-wide render spanning each seam (must match within ±1/255);
- confirms rendering is deterministic and slides are exactly 1080×1350 (etc.);
- confirms pan/zoom clamping can never create gaps;
- downloads the real ZIP export, unzips it and validates the files.
