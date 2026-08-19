# Carousel Studio — Implementation Plan (v2)

**Product:** upload multiple photos → instantly get many art-directed Instagram
carousel proposals → pick one → customize in a real editor → export
pixel-perfect slides. A carousel *design engine*, not a collage maker.

This plan was produced by five parallel subsystem design deep-dives (template
engine, generation, editor, discovery UX, rendering/stack) followed by two
adversarial reviews (coverage audit + feasibility audit). Every contradiction
the reviews found is resolved here with an explicit decision. This document is
the single source of truth; the earlier v1 splitter plan lives in `PLAN.md`.

---

## 1. Reference design language (from the 4 provided references)

All 4:5 portrait, warm off-white paper background, flat layering (no shadows or
borders), muted editorial palette. Recurring grammar:

- **Hierarchy**: one hero photo per slide, plus 0–2 supporting photos and
  sometimes a small "detail" inset overlapping both (z-front).
- **Bleeds**: photos running off the left/right canvas edge; reference slide 4
  bleeds off *both* edges — cross-slide continuation, which our v1 seam engine
  already renders pixel-perfectly.
- **Asymmetry**: 6–10% side margins, larger top/bottom whitespace bands,
  overlaps of ~15–30%, staggered top edges, offset insets.
- **Typography**: tiny uppercase letter-spaced captions (≈1% of canvas height,
  ~0.18em tracking) in margin bands: website left, @handle right, occasional
  label ("PORTRAIT SESSIONS AVAILABLE").
- **Mixed orientations** per slide: tall portrait beside landscape beside
  square detail crop.

These references define the *launch* design language; the template system below
is style-agnostic data, so other languages (grid, luxury serif, mono-index) are
new packs, not new code.

## 2. Product architecture

Client-side only, static hosting (GitHub Pages, already live), photos never
leave the device. Six required subsystems, with one canonical data flow:

```
(1) imaging      decode → EXIF → master canvas → mip chain → PhotoFeatures
(2) engine       template schema, resolve(), photo→slot assignment, validators
(3) templates    DATA ONLY: archetypes, templates, themes, catalog (JSON)
(4) editor       DesignDoc, command/undo system, gestures, inspector
(5) render       RenderDoc renderer (one pure function), text, export, ZIP
(6) feed         discovery UI: proposal cards, filters, preview cache
```

**Canonical object chain** (the coverage audit's top finding — now one owner
per object, one converter per arrow):

```
CatalogEntry ──engine.resolve(photos, seed, slideCount)──▶ DesignDoc
DesignDoc ──editor.compile()──▶ RenderDoc ──render.renderSlide(i, scale)──▶ pixels
```

- `CatalogEntry` (~200 bytes): template id + params + seed + tags + capability
  index. Owned by (3).
- `DesignDoc`: the **fully denormalized, self-contained user document** —
  resolved geometry in export pixels, photo bindings, crops, text, decor,
  background. Owned by (4). Templates are never referenced live after
  instantiation (pack updates can never corrupt saved work).
- `RenderDoc`: flat, z-sorted display list in strip space. Owned by (5).
  The renderer knows nothing about templates or editing.

**Shared contracts** (single definitions, in `engine/types.ts`):
- `PhotoId` = SHA-256 of original file bytes (dedupe, IDB keys, relinking).
- `PhotoFeatures` = one interface (see §6.1), produced only by (1).
- Canvas presets: `ig-4x5` (1080×1350, launch), `ig-1x1`, `ig-3x4` (reserved).

## 3. User flow

```
S0 Landing ──upload──▶ S1 Ingest (tray morphs in) ──auto──▶ S2 Design Feed
                                                              │  ▲
                                                      select  ▼  │ back (draft kept)
                                                            S3 Editor ──▶ S4 Export sheet
```

1. **Upload**: drag & drop / OS picker, `multiple`; "Try with sample photos"
   link for first-visit comprehension. Returning visit → "Continue where you
   left off" card (IndexedDB session).
2. **Ingest**: photo tray with per-photo progress (skeleton → blurry mip →
   thumbnail + badges: orientation glyph, LOW-RES, DUPLICATE-collapsed).
   Per-file failures never fail the batch (corrupt file, HEIC-on-Chrome each
   get a specific message). The tray persists across all screens — it is the
   user's palette.
3. **Feed**: generated proposals as **strip cards** (entire carousel visible —
   a spec requirement), filters, pin/peek funnel (§10).
4. **Editor**: full manual control (§9).
5. **Export**: sheet, not a page — format/quality → ZIP or per-slide (§11).

## 4. Template system

### 4.1 Coordinate model — unit-normalized strip space

Templates are authored in **composition units** spanning 1–3 consecutive
slides. Local x is measured in slide-widths (`x ∈ [0, slideSpan]`), y in
slide-heights. `x = 1.0` *is* the seam. Overflow is legal and meaningful:
`x < 0` bleeds off the canvas left edge; a rect crossing `x = 1.0` **is** a
cross-slide spanning photo — no flags, no special cases. Resolution maps units
→ strip pixels (`(i + localX) · 1080`), feeding v1's proven seam-perfect
renderer with zero adaptation. Geometry is unit-space (portable across canvas
presets); every aspect field is pixel aspect (photos live in pixels).

### 4.2 Template schema (condensed)

```ts
interface Template {
  schemaVersion: number;
  id: string;                              // '<packId>/<templateId>'
  tags: { structure: string[]; aesthetic: string[]; subject: string[] };
  photoCount: { min: number; max: number };      // derived at build time
  slideCount: { min: number; max: number };      // 2..10
  canvas: { supported: PresetId[]; default: PresetId };
  theme: string;                           // colors + font tokens + spacing tokens
  background: Background;                  // solid | paper grain; template-level ONLY
  pattern: SlidePattern;                   // opener / body pool / closer + rules
  units: CompositionUnit[];
}

interface PhotoSlot {
  id: string; role: 'hero'|'support'|'detail'|'fullBleed';
  frame: UnitRect;                         // may overflow (bleed / cross-slide span)
  z: number;                               // bands: photos 0–99, text 100–149, deco 150–199
  rotationDeg?: number;                    // default 0; validator: rotated slots may not span slides
  priority: number;                        // drop order when photos are scarce
  whenAbsent: 'omit' | { expand: slotId; toward: dir } | 'collapseUnit';
  prefer: { orientation?: weights; aspect?: { ideal; tolerance };
            content?: ('closeup'|'wide'|'busy'|'calm')[]; minSharpness?: number };
  fit: { mode: 'cover'; gravity?; userZoom: { min; max } };   // cover is the ONLY mode
  frameFlex?: { axis; range; anchor };     // frame adapts to photo, never letterbox
}

interface TextSlot {
  id: string; role: 'handle'|'website'|'label'|'pageNumber'|'swipeCue'|'title'|'custom';
  content?: string;                        // literals or "{page} / {total}"
  anchor: {x; y}; align; maxWidth?;        // wraps (greedy word-wrap, ≤2 lines) or ellipsizes
  style: { font: FontToken; sizeH: Frac; tracking: em; textCase; weight; color: ColorToken };
}

type Deco = rule | frameTick | badge | arrow | pageDots | asterisk;  // closed enum, pure path fns
```

Every field from the required list is expressed: Canvas (presets), Slides
(pattern + units), Photo slots, Position/Width/Height (frame), Crop (fit +
crop state), Scale (zoom), **Rotation** (`rotationDeg`, renderer-supported;
template-authored only in v2 — the editor deliberately does not expose a
rotation control at launch, and rotated elements may not cross seams),
Z-index (z bands), Text, Spacing (theme tokens + margins), Background,
Decorative elements.

The four reference slides have been encoded as concrete template JSON during
design (e.g. the layered trio: portrait bleeding left `x:-0.08 w:0.42`,
seascape right `x:0.40 w:0.57` with a higher top edge, floating detail
`z:30` overlapping both; the spread: `bridgePhoto x:0.72 w:0.63` crossing the
seam so slide *i* shows 44% and slide *i+1* 56%, seam-perfect). These become
launch templates and permanent pixel-test goldens.

### 4.3 Resolution pipeline

```
resolve(template, { photos, slideCount, seed, preset, profile }) → DesignDoc
  1 guard        counts/preset within template ranges
  2 sequence     pattern → concrete unit sequence summing to slideCount
                 (spreads insert atomically; rhythm rules alternate dense/airy)
  3 adaptSlots   drop optional slots (priority order, whenAbsent rules) to fit photo count
  4 instantiate  evaluate params, map unit rects → export pixels, integer-snap frames
  5 assign       photos → slots (§6.3)
  6 flex & crop  frameFlex vs assigned aspects; initial cover-crops on focal points
  7 bindText     handle/website/pageNumber from profile
  8 validate     photo-aware constraint check; hard failure = never proposed
  9 emit         DesignDoc (with spanGroups for reorder-atomic spreads)
```

Runtime validation matters: build-time checks can't know the user's photos
(e.g. hero slot resolution demands). A failing template is silently filtered,
never shown broken.

## 5. Scaling to hundreds/thousands of designs

**Architecture decision (resolves the biggest cross-doc conflict):
build-time-generated, curated catalog. Runtime never rolls layout dice.**
Runtime randomness re-seeds only *assignment* and *unit sequencing* — both
safe, both deterministic per seed.

- **Archetypes** are templates whose numeric leaves may be expressions over
  declared, **quantized** params (`heroW: {min:.50, max:.66, step:.04}`), in a
  ~60-line arithmetic mini-language (no eval, no code in packs).
- **Variation axes** (engine-implemented, archetype-opted-in): mirrorX (text
  reflows, never mirrors), marginScale, size-ratio presets, quantized offset
  jitter, theme pool, typography style, caption layout, deco set.
- **Build pipeline** (Node script importing the same engine module):
  enumerate → hard-validate (whitespace 18–65%, overlap ≤45% of smaller,
  occlusion ≥55% visible, text safe areas incl. Instagram bottom-UI zone,
  bleed ≥4%, spread ≥8% into each slide, role size minimums) → **dedupe by
  geometry fingerprint with mirror-normalization** → stratified quotas →
  human review grid + blocklist → emit catalog shards → pixel-regression
  sample.
- **Honest counting** (per the feasibility audit): a *composition* (geometry)
  and a *finish* (theme/typography/caption set) are different dimensions. The
  catalog counts compositions; the feed offers finishes as an inline variation
  on a card, not as six near-identical cards. Launch target: **12–20
  hand-authored templates ≈ 100–150 curated entries**; the archetype compiler
  then scales the same schema to hundreds→thousands of *distinct compositions*
  by authoring archetypes — the real scalable axis. The client's goal is
  served by architecture, not by shipping an inflated counter.
- **Library coverage rule**: build fails unless every slide count 2–10 and
  every advertised filter tag has ≥N catalog entries — no legal filter
  combination may open an empty feed at launch.
- Packs: `/packs/<id>/{pack.json, themes, archetypes/, templates/, catalog/}`,
  JSON-Schema-validated in CI. v2 bundles packs with the app (lazy chunks);
  the schema carries namespace rules so third-party pack *loading* can arrive
  later without engine changes.

## 6. Design generation & photo-slot intelligence

### 6.1 Photo analysis (subsystem 1 — one authoritative contract)

Per photo, in a worker, on a ≤512px analysis mip (all heuristic, no ML, no
cloud): aspect + 5-class orientation (tall/portrait/square/landscape/pano,
log-scale bands); luma stats + exposure flags; 8×8 entropy grid (busy/calm);
saliency focal point + salient box (Sobel gradient energy × center prior);
edge density; top-3 dominant colors (OKLab); 64-bit aHash → duplicate groups;
sharpness (Laplacian, idle-time); batch-relative resolution rank. Total math
<5 ms/photo — the pipeline is decode-bound (~200–400 ms/photo), so analysis is
free. `FaceDetector` is used *only* if present (effectively nobody today) —
no quality expectation depends on it.

### 6.2 Photo↔slot scoring

`cost(p,s) = 0.40·aspect + 0.25·role + 0.15·resolution + 0.10·narrative + 0.10·color`
— aspect uses cover-crop *lost-area* (`1 − e^(−|ln r|)`), veto above 55% loss;
role affinities per hero/support/detail from resolution rank, subject
concentration, edge density (details *prefer* small photos — low-res shots get
a home instead of a veto); resolution penalizes upscaling (veto >3×);
narrative preserves upload order softly; color scores palette clash vs
background. Duplicates collapse pre-assignment (best of group; twins stay in
the tray).

### 6.3 Assignment

**One algorithm, owned by the engine, used inside `resolve()`** (resolves the
three-way ownership conflict): rectangular Hungarian (Jonker–Volgenant),
O(m²n), microseconds at our sizes — optimal, no greedy hero-first cascade
failures. Seeded ±0.03 cost jitter explores near-optimal assignments across
seeds; variants are counted *after* assignment-dedup. More photos than slots →
JV selects the best subset (with a "best photo must not be benched" penalty);
fewer → slot collapsing before assignment; photo echo-reuse only where a
template opts in.

### 6.4 Proposal generation & ranking

Deterministic seed schedule: `sessionSeed = hash(sorted photo hashes)`;
proposals are reproducible across sessions. Pipeline: filter catalog by
capabilities + active filters → resolve candidates with the user's photos →
score whole designs (fit 0.35, hierarchy 0.30 → does the best photo hold the
biggest hero, variety 0.15, narrative 0.15, style 0.15 —
normalized) → dedupe (`0.6·layout-fingerprint + 0.4·assignment-Jaccard`,
one metric shared with the build pipeline) → **MMR diversity ranking** so the
first screenful spans visibly different design languages. "Generate more" =
page deeper + new assignment seeds; "Shuffle" on a card = re-assign photos
within the same design. Generation cost after analysis: tens of ms; honest
budget ~250–500 ms for a full 240-candidate pass on a mid-range phone.

### 6.5 Smart crop

`autoCrop(photo, slot)` is a pure function — cover-fit anchored on the
saliency focal point, clamped (v1 invariant: photo always covers frame), with
a salient-box coverage retry. Nothing stored until the user touches a crop;
manual crops store `{cx, cy, zoom}` normalized to image space, so they survive
photo swaps and moderate frame changes; auto-crops adapt to any layout change.

## 7. Rendering system

One pure function, four consumers (export scale 1.0, editor ~0.3–0.8, feed
~0.2, thumbnails ~0.18): `renderSlide(renderDoc, i, scale, assets)`.
WYSIWYG by construction — there is no second code path to drift.

- **Strip space** (v1's proven model, generalized): all geometry at export
  resolution in `[0, slideCount·1080)`; slide *i* renders every layer whole
  under a transform translated by exactly `i·1080` (integer → identical
  subpixel phase → seams exact). Internally `renderWindow(x, w, scale)`; the
  test harness uses double-wide windows for seam verification.
- **Layer pipeline**: background fill → paper grain → merged z-sorted layers
  (photos/text/deco interleave freely via z bands). Grain: procedural 256px
  tile from a fixed seed, drawn under the strip CTM (phase continues across
  seams; document-space so previews show the same grain smaller).
- **Photos**: master-canvas sources only (v1's translation-invariance bug is a
  written contract now), shared progressive-halving mips (final resample
  always <2×), cover-crop via `{zoom, cx, cy}`, clip + whole-image draw.
  Frames integer-snapped once at resolve/commit time, never per slide.
- **Text**: canvas `fillText` with **manual tracking** (grapheme clusters via
  `Intl.Segmenter`, per-cluster advance, no trailing tracking, `alphabetic`
  baseline + own ascent math) — one exported function in `render/text.ts`
  consumed by everything (editor included). Layout metrics computed in doc
  space, glyphs rasterized under the scaled CTM (the WYSIWYG-critical
  decision). Fonts: bundled OFL woff2, app tokens → Inter (captions/UI) +
  Fraunces (editorial display); `fontsReady` is a hard render precondition.
  Greedy word-wrap ≤2 lines where `maxWidth` set; validator forbids text
  crossing seams. Non-Latin/emoji input: rendered via single-run fallback
  (no manual tracking within the run) with an inspector note — determinism
  guarantees are scoped to the bundled repertoire.
- **Decor**: small closed vocabulary of pure canvas path functions.
- **Determinism contract** (from v1, now written): master sources only; mips
  for all downscales; integer-translation-only differences across slides;
  identical smoothing settings; no DPR in export; no filters/shadows;
  renderer never mutates its input.
- **Rotation**: supported by the renderer (transform around frame center);
  validator forbids rotated elements crossing seams.

## 8. Editor architecture

### 8.1 DesignDoc (the one document model — the audit's second blocker, resolved)

Fully denormalized, self-contained; slide-local export-pixel frames (slide
reorder = splice, no rebasing) + `spanGroups` marking spread slides as
reorder-atomic; explicit z per element (band-structured); decor carried in the
doc (rendered always; editable at launch as show/hide + text-bearing decor
content); anchor tags (`margin|bleed|free`) per slot edge so doc-level
margin/spacing edits re-derive only margin-bound edges. ~12 KB per 10-slide
doc. The feed's "Draft" is a thin wrapper around a DesignDoc — no separate
override model, no role-remapping reflow.

### 8.2 Commands & undo/redo

Command pattern with **captured inverses** (computed inverses break under
clamping), 100 levels, `normalize(doc)` repair pass after every command whose
fixups fold into the undo entry. Fixes from the feasibility audit adopted:
checkpoints keyed to a **monotonic dispatch counter** (the length-capped-stack
bug), coalesced typing composes fixup-inverses, recovery semantics defined
(restore checkpoint, replay to pre-failure, clear redo, toast). Gestures write
to an ephemeral draft overlay; one command per gesture on pointer-up; Esc
cancels without touching the doc.

Command taxonomy covers every required edit: ReplacePhoto,
MovePhotoBetweenSlots (swap when occupied; photo-chip drag gesture),
SetCrop (pan/zoom in frame), TransformSlot (move/resize with snapping — 
**constrained nudge editing, no free-form rotation/skew**: the product's
promise is art-directed output), ReorderZ, Add/RemoveSlot, ReorderSlides
(spans move as blocks; orphaning operations are intercepted, not silently
clipped), Add/RemoveSlide (new slides materialize from family-compatible
modules snapshotted into the doc at instantiation; blank-slide fallback),
Add/RemovePhotos, SetText (coalesced), SetTextStyle, SetBackground
(**document-level only** — per-slide backgrounds are forbidden; they break
cross-slide continuity), SetMargins.

Changing slide count after editing: **append/delete semantics** — never
silently re-flow edited slides; the escape hatch is a feed link "browse
N-slide designs with these photos" (draft preserved).

### 8.3 Interaction

Two explicit modes per selected slot — select (geometry) vs crop (content) —
resolving drag ambiguity by mode, never heuristics. Pointer Events + capture,
pinch zoom about midpoint, snapping (margins, edges, centers, ghosted
neighbors) with integer-snap results, full keyboard map, 44px touch targets.
Main canvas shows the active slide with ±1 neighbors ghosted (bleeds and
spans legible and manipulable). Text editing: **inspector/bottom-sheet form
field with live canvas re-render** (the on-canvas IME/caret plan was rejected
as high-risk; canvas remains the sole text renderer, so WYSIWYG is intact).

### 8.4 Editor UI

Desktop: photo tray left (used/unused badges, drag to slots) · canvas center ·
contextual inspector right · filmstrip bottom (drag to reorder, + picks a
module). Mobile: full-width canvas, filmstrip above, contextual bottom sheet,
direct-manipulation gestures primary. Instagram-accurate preview: full-screen
generic phone frame, scroll-snap swipe, page dots, profile-grid crop guide and
IG-UI safe-area overlays — rendered by the same renderer at DPR scale.

### 8.5 Persistence

One IndexedDB schema: `photos` (original blobs keyed by SHA-256 — masters and
mips are derived, never persisted), `docs` (autosaved DesignDocs + thumbs),
`session` (open doc, feed pool, pins). Autosave debounced 500 ms +
`visibilitychange` flush. Missing photos re-link strictly by content hash.
iOS reality (feasibility audit): Safari evicts storage after 7 days of
non-visit — the UX says so, promotes `.carousel.zip` project export
(doc + originals via our ZIP writer) as the first-class "save your project"
action on iOS, and nudges PWA install (which lifts the eviction policy).

## 9. Template discovery UI

- **Strip cards**: the entire carousel as a horizontal filmstrip per card —
  the only form that satisfies "preview the ENTIRE carousel" at browse speed
  and makes cross-slide continuation (the signature move) visible while
  browsing. Meta row: top tags + `slides · photos`. Density: comfortable at
  launch (compact/dense later).
- **Peek**: tap → Instagram-shaped preview (swipe slides) with Use / Pin /
  Shuffle-photos. **Pin** unlimited; pins survive filters, shuffles, restore.
  (Compare mode: post-launch.)
- **Filters**: photos-used, slide count 2–10, and the 13-tag style taxonomy
  stored faceted (structure: Grid/Collage/Asymmetrical; aesthetic:
  Minimal≡Minimalist [aliased], Editorial, Magazine, Luxury, Modern; subject:
  Fashion, Travel, Portfolio, Photography) — OR within facet, AND across.
  Filter-first generation (catalog is capability-indexed) + instant local
  re-filtering of the generated pool. Over-tight filters explain themselves
  and offer one-tap loosening.
- **Preview pipeline**: per-slide renders at card scale in a worker
  (OffscreenCanvas where available; time-sliced main thread otherwise),
  encoded to JPEG blobs shown as `<img>` (compressed, browser-evictable —
  the right behavior on phones; ~30–40 MB LRU). Virtualized grid,
  IntersectionObserver-driven, priority queue (visible → overscan →
  speculative), placeholder cells tinted with each photo's dominant color.
  Cache key = proposal hash → immutable, no stale previews.
- **Feed↔editor bridge**: "Use this design" forks a DesignDoc; back returns
  to an intact feed with the draft as an always-first "Your draft" card.
  Multiple drafts allowed; browsing never destroys editing work.

## 10. Export system

- Per-slide render at scale 1.0 (doc space *is* export space), sequential,
  pooled canvas, yield per slide: JPEG (default q92, slider 60–100) or PNG.
- Files `slide-01..NN` zero-padded; ZIP via the proven v1 store-only writer;
  per-slide downloads; **Web Share** ("Save to Photos") per slide and batch on
  iOS — the actual posting workflow.
- Export-grade masters are transient tier-2: per photo, exactly the needed
  resolution (`max placement area × zoom²`), built from the original blob one
  photo at a time, LRU-bounded, freed after; **iOS hard cap 16 MP by policy**
  (not by allocation failure) with a softness note. No 2× preset at launch.
- Acceptance: exact dimensions; double-wide bridge render equals adjacent
  exports within ±1/255; same doc exports byte-identical twice; preview and
  export agree structurally at any scale.

## 11. Responsive behavior

Three breakpoints (<640 / 640–1023 / ≥1024). Feed 1→4 columns; filter bar
becomes sticky chip row; tray collapses to a chip; editor collapses to canvas
+ bottom sheet. All hover affordances gated on `(hover:hover)` with touch
equivalents. Gesture map avoids browser-reserved edges. PWA-lite at launch:
manifest (installable, portrait) + precache-static-shell service worker
(the app is client-side; it then works fully offline) — everything beyond
that deferred.

## 12. Performance engineering

Reference device: 4 GB mid-range Android.

- **Two-tier photo memory** (single scheme, budgeted): display masters
  area-adaptive `budget / (count × 4B × 4/3)` — 15 photos → 3.2 MP each,
  budget 192 MB (mobile) / 384 MB (desktop); clamp [1.5, 8] MP; mip chains
  counted in the budget. Export tier transient (§10). Editor renders from
  mips only, never full masters. Ingest decodes serially on low-memory
  devices. Originals stay as undecoded Blobs.
- **Dirty-set rAF scheduler**: whole-slide granularity (2–5 ms redraws;
  sub-slide dirty rects rejected as error-prone); gestures re-render the
  active slide (+neighbor when the element crosses a seam — span-aware dirty
  scope); thumbnails debounced.
- **Workers**: one boot capability probe (OffscreenCanvas 2D + worker
  FontFace) selects worker or main-thread path wholesale; both run the same
  render core; interactive editor stays main-thread for latency. CI runs the
  worker path; the fallback (older iOS) accepts placeholder-first scrolling.
- Budgets (CI-enforced): app JS ≤ 120 KB gzip (excl. fonts ≤ 250 KB); first
  proposals ≤ 4–5 s after upload of 10 photos (decode-bound); feed scroll
  ≤ 4 ms main-thread per frame.

## 13. Tech stack, repo, testing, deployment

- **Vite + TypeScript + Preact** (~4.5 KB) for chrome; the engine, renderer,
  imaging, and document/command core are framework-free TS modules (the
  pointer→engine→rAF hot path never touches the framework). TypeScript is
  non-negotiable: the template corpus is typed data authored for years.
  Runtime deps: `preact` only. Schema validation (JSON Schema) runs in CI.
- **Repo layout** honors the 6-way separation with lint-enforced dependency
  direction (`templates → engine → render/imaging`; `feed/editor →
  engine/render`; nothing imports upward):

```
public/fonts/  public/classic/   ← v1 splitter verbatim, stays live
src/imaging/  src/engine/  src/templates/  src/editor/  src/render/  src/feed/
src/ui/  src/platform/
tests/unit/ (vitest)   tests/pixel/ (Playwright)
```

- **Testing**: vitest for all pure logic (resolve, assignment, crop math,
  command inverses — apply→invert→deep-equal, zip bytes, tracking
  arithmetic, schema validation of every template file); Playwright pixel
  truth — generalized seam-bridge on every spanning golden, WYSIWYG
  scale-consistency, text determinism, export integrity (unzip + decode),
  **v1-parity** (a one-photo full-bleed doc must reproduce v1's exports
  byte-for-byte), undo property tests. Chromium per PR; webkit/firefox
  nightly; one real-device checklist per release (CI cannot see iOS memory
  or eviction behavior).
- **Deploy**: same Pages workflow + build gate (`npm ci → lint → unit →
  pixel(chromium) → vite build → deploy`); red tests block deployment. v1
  remains at `/classic/` until the "Seamless Panorama" archetype (v1 as a
  degenerate template — a permanent seam-engine canary) reaches parity.

## 14. Delivery phases (each ends deployable and pixel-tested)

| Phase | Delivers | Exit criterion |
|---|---|---|
| 0 Scaffold | Vite/TS/Preact shell, CI gate, `/classic/` | Pages serves shell + v1 byte-identical |
| 1 Render core | imaging port + photo layers | v1-parity byte-for-byte; seam-bridge green |
| 2 Full pipeline | text, grain, decor, fonts | 4 reference slides reproduced as goldens |
| 3 Export | ZIP, per-slide, Web Share, sheet | export-integrity green; mobile share verified |
| 4 Performance | budgeted masters, IDB, workers | 15-photo project within budget on real device |
| 5 Engine + data | schema, resolve, assignment, 12–20 templates | catalog validates; coverage rule passes |
| 6 Editor | DesignDoc, commands, gestures, inspector | undo property tests; editor E2E green |
| 7 Feed + launch | strip cards, filters, pins, bridge | jank budget met; full flow E2E green |
| v1.x | archetype compiler + curation tooling → hundreds+; compare mode, density tiers, HEIC WASM decode, more presets, third-party packs | — |

## 15. Deliberate scope decisions (launch)

Cut, with the architecture ready for each: archetype expression compiler
(hand-authored templates first), on-canvas text caret/IME, slide-count
re-flow with role remapping, span split/insert commands (spans are
crop/replace-only; reorder is atomic), compare mode + density tiers + live
filter counts, third-party pack loader, presets beyond 4:5, 2× export,
per-slide backgrounds, echo-reuse slots, pre-upload catalog browsing, PWA
beyond shell-cache, HEIC decode fallback (fast-follow), face detection.

Kept despite temptation: the full Playwright pixel harness from Phase 1
(cheapest insurance in the plan), Web Share on iOS, the photo tray +
empty-slot placeholder semantics (what keeps documents valid under every
edit), cross-slide spreads (the flagship — proven by v1's engine).

## 16. Key resolved decisions (one line each)

1. Build-time curated catalog; runtime re-seeds assignment/sequencing only.
2. One document model: denormalized DesignDoc + command/captured-inverse undo.
3. One object chain with owners: CatalogEntry → resolve → DesignDoc → compile → RenderDoc → pixels.
4. PhotoId = SHA-256 of file bytes; one PhotoFeatures interface, owned by imaging.
5. Hungarian assignment inside resolve(); one cost function; one dedupe metric.
6. Strip cards (whole carousel) in the feed; JPEG-blob preview cache.
7. Two-tier budgeted photo memory; iOS export cap 16 MP by policy.
8. Text: one layout function, manual tracking, inspector editing, fonts as tokens (Inter + Fraunces).
9. Backgrounds template/document-level only; procedural grain, fixed seed, strip-space phase.
10. Spans: single rects crossing seams + spanGroups; atomic reorder; no silent clipping.
11. Rotation: in schema + renderer (non-spanning), not in the launch editor UI.
12. Honest scaling story: compositions × finishes; launch 100–150 curated entries; archetypes scale it.
