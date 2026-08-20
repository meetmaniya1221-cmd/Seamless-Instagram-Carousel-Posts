/*
 * Imaging subsystem: decode, master-canvas normalization, mip chains,
 * and per-photo analysis (orientation, focal point, busyness, duplicates).
 *
 * All rendering everywhere draws from canvas sources ("masters"), never from
 * <img> elements: browser lazy <img> rasterization is not translation-
 * invariant (verified in v1 — ~10/255 seam errors), canvases are
 * deterministic. Display masters are capped for mobile memory; full
 * resolution is re-derived from the original Blob only during export.
 */

const DISPLAY_MAX_SIDE = 2600;      // px, longest side of the resident master
const DISPLAY_MAX_AREA = 5.5e6;     // ~5.5MP resident per photo
const EXPORT_MAX_AREA = 16e6;       // iOS-safe export-grade cap (by policy)

let nextUpload = 0;

/* Progressive halving so the final resample never exceeds 2x. */
export function buildMip(source, sw, sh, targetScale) {
  let src = source, w = sw, h = sh;
  while (targetScale < 0.5 * (w / sw) && w > 2 && h > 2) {
    const nw = Math.max(1, Math.ceil(w / 2));
    const nh = Math.max(1, Math.ceil(h / 2));
    const c = document.createElement("canvas");
    c.width = nw; c.height = nh;
    const ctx = c.getContext("2d");
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = "high";
    ctx.drawImage(src, 0, 0, w, h, 0, 0, nw, nh);
    src = c; w = nw; h = nh;
  }
  return { source: src, w, h, rx: sw / w, ry: sh / h };
}

/* Chain of halving levels of a master, largest first. */
function buildMipChain(master) {
  const levels = [{ source: master, w: master.width, h: master.height }];
  let cur = master;
  while (Math.max(cur.width, cur.height) > 320) {
    const nw = Math.max(1, Math.ceil(cur.width / 2));
    const nh = Math.max(1, Math.ceil(cur.height / 2));
    const c = document.createElement("canvas");
    c.width = nw; c.height = nh;
    const ctx = c.getContext("2d");
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = "high";
    ctx.drawImage(cur, 0, 0, nw, nh);
    levels.push({ source: c, w: nw, h: nh });
    cur = c;
  }
  return levels;
}

/* Pick the smallest mip level that still downsamples by < 2x at draw scale.
 * `scale` = destination px per master px. */
export function pickMip(photo, scale) {
  const levels = photo.mips;
  let best = levels[0];
  for (const lv of levels) {
    if ((lv.w / photo.w) >= Math.min(1, scale) * 0.999) best = lv;
    else break;
  }
  return best;
}

function decodeBlob(blob) {
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(blob);
    const img = new Image();
    img.onload = () => { resolve({ img, url }); };
    img.onerror = () => { URL.revokeObjectURL(url); reject(new Error("decode failed")); };
    img.src = url;
  });
}

function drawCapped(img, iw, ih, maxSide, maxArea) {
  let t = Math.min(1, maxSide / Math.max(iw, ih), Math.sqrt(maxArea / (iw * ih)));
  for (let attempt = 0; attempt < 4; attempt++) {
    const w = Math.max(1, Math.round(iw * t));
    const h = Math.max(1, Math.round(ih * t));
    const c = document.createElement("canvas");
    c.width = w; c.height = h;
    const ctx = c.getContext("2d");
    if (ctx) {
      ctx.fillStyle = "#fff";
      ctx.fillRect(0, 0, w, h);
      ctx.imageSmoothingEnabled = true;
      ctx.imageSmoothingQuality = "high";
      if (t === 1) {
        ctx.drawImage(img, 0, 0);
      } else {
        const mip = buildMip(img, iw, ih, t);
        ctx.drawImage(mip.source, 0, 0, mip.w, mip.h, 0, 0, w, h);
      }
      let probe = null;
      try { probe = ctx.getImageData(0, 0, 1, 1).data; } catch (e) { /* broken canvas */ }
      if (probe && probe[3] === 255) return c;
    }
    t /= 2;
  }
  return null;
}

async function sha256Hex(blob) {
  try {
    const buf = await blob.slice(0, 262144).arrayBuffer();
    const digest = await crypto.subtle.digest("SHA-256", buf);
    return Array.from(new Uint8Array(digest)).map(b => b.toString(16).padStart(2, "0")).join("") + "-" + blob.size;
  } catch (e) {
    return "p" + Math.random().toString(36).slice(2) + "-" + blob.size;
  }
}

/* ---------------- analysis ---------------- */

function analyze(master) {
  const AW = 96;
  const ar = master.width / master.height;
  const aw = ar >= 1 ? AW : Math.max(8, Math.round(AW * ar));
  const ah = ar >= 1 ? Math.max(8, Math.round(AW / ar)) : AW;
  const c = document.createElement("canvas");
  c.width = aw; c.height = ah;
  const ctx = c.getContext("2d", { willReadFrequently: true });
  ctx.imageSmoothingEnabled = true;
  ctx.drawImage(master, 0, 0, aw, ah);
  const data = ctx.getImageData(0, 0, aw, ah).data;

  const L = new Float32Array(aw * ah);
  let rSum = 0, gSum = 0, bSum = 0, lSum = 0;
  for (let i = 0; i < aw * ah; i++) {
    const r = data[i * 4], g = data[i * 4 + 1], b = data[i * 4 + 2];
    L[i] = (0.299 * r + 0.587 * g + 0.114 * b) / 255;
    rSum += r; gSum += g; bSum += b; lSum += L[i];
  }
  const n = aw * ah;
  const avgColor = `rgb(${Math.round(rSum / n)},${Math.round(gSum / n)},${Math.round(bSum / n)})`;
  const lumaMean = lSum / n;

  // Sobel gradient energy with a center prior -> focal centroid
  const sigma = 0.38 * Math.hypot(aw, ah);
  let gx = 0, gy = 0, gTot = 0, eSum = 0;
  for (let y = 1; y < ah - 1; y++) {
    for (let x = 1; x < aw - 1; x++) {
      const i = y * aw + x;
      const sx = (L[i - aw + 1] + 2 * L[i + 1] + L[i + aw + 1]) - (L[i - aw - 1] + 2 * L[i - 1] + L[i + aw - 1]);
      const sy = (L[i + aw - 1] + 2 * L[i + aw] + L[i + aw + 1]) - (L[i - aw - 1] + 2 * L[i - aw] + L[i - aw + 1]);
      const g = Math.hypot(sx, sy);
      eSum += g;
      const dx = x - aw / 2, dy = y - ah / 2;
      const prior = 0.35 + 0.65 * Math.exp(-(dx * dx + dy * dy) / (2 * sigma * sigma));
      const gw = Math.pow(g, 1.5) * prior;
      gx += gw * x; gy += gw * y; gTot += gw;
    }
  }
  const focal = gTot > 0
    ? { x: Math.min(0.92, Math.max(0.08, gx / gTot / aw)), y: Math.min(0.92, Math.max(0.08, gy / gTot / ah)) }
    : { x: 0.5, y: 0.42 };
  const busyness = Math.min(1, eSum / n / 0.35);

  // 8x8 aHash for duplicate detection
  const c8 = document.createElement("canvas");
  c8.width = 8; c8.height = 8;
  const ctx8 = c8.getContext("2d", { willReadFrequently: true });
  ctx8.drawImage(master, 0, 0, 8, 8);
  const d8 = ctx8.getImageData(0, 0, 8, 8).data;
  const lum8 = [];
  let m8 = 0;
  for (let i = 0; i < 64; i++) {
    const v = 0.299 * d8[i * 4] + 0.587 * d8[i * 4 + 1] + 0.114 * d8[i * 4 + 2];
    lum8.push(v); m8 += v / 64;
  }
  const ahash = lum8.map(v => (v > m8 ? 1 : 0));

  return { focal, busyness, lumaMean, avgColor, ahash };
}

function hamming(a, b) {
  let d = 0;
  for (let i = 0; i < 64; i++) if (a[i] !== b[i]) d++;
  return d;
}

export function orientationOf(ar) {
  const a = Math.log(ar);
  if (a < -0.55) return "tall";
  if (a < -0.10) return "portrait";
  if (a <= 0.10) return "square";
  if (a <= 0.55) return "landscape";
  return "pano";
}

/* ---------------- ingest ---------------- */

export async function ingestFiles(fileList, existing, onEach) {
  const photos = [];
  for (const file of fileList) {
    if (!/^image\//.test(file.type) && !/\.(heic|heif)$/i.test(file.name)) {
      onEach && onEach(null, { name: file.name, error: "Not an image file" });
      continue;
    }
    try {
      const id = await sha256Hex(file);
      if (existing.some(p => p.id === id) || photos.some(p => p.id === id)) {
        onEach && onEach(null, { name: file.name, error: "duplicate", dup: true });
        continue;
      }
      const { img, url } = await decodeBlob(file);
      const iw = img.naturalWidth, ih = img.naturalHeight;
      const master = drawCapped(img, iw, ih, DISPLAY_MAX_SIDE, DISPLAY_MAX_AREA);
      URL.revokeObjectURL(url);
      if (!master) {
        onEach && onEach(null, { name: file.name, error: "Image too large for this device" });
        continue;
      }
      const a = analyze(master);
      const photo = {
        id, name: file.name, blob: file,
        w: master.width, h: master.height,
        ow: iw, oh: ih,
        ar: master.width / master.height,
        orientation: orientationOf(master.width / master.height),
        mips: buildMipChain(master),
        focal: a.focal, busyness: a.busyness, lumaMean: a.lumaMean,
        avgColor: a.avgColor, ahash: a.ahash,
        uploadIndex: nextUpload++,
        lowRes: iw * ih < 0.7e6,
        dupOf: null, resRank: 0,
      };
      photos.push(photo);
      onEach && onEach(photo, null);
    } catch (e) {
      const msg = /\.(heic|heif)$/i.test(file.name)
        ? "HEIC isn't supported in this browser — export it as JPG first"
        : "Couldn't read this file";
      onEach && onEach(null, { name: file.name, error: msg });
    }
  }
  return photos;
}

/* Batch-relative ranks + near-duplicate grouping (call after adding photos). */
export function refreshBatchStats(photos) {
  const sorted = [...photos].sort((a, b) => a.ow * a.oh - b.ow * b.oh);
  sorted.forEach((p, i) => { p.resRank = photos.length > 1 ? i / (photos.length - 1) : 1; });
  for (const p of photos) p.dupOf = null;
  for (let i = 0; i < photos.length; i++) {
    for (let j = 0; j < i; j++) {
      if (!photos[j].dupOf && hamming(photos[i].ahash, photos[j].ahash) <= 4) {
        photos[i].dupOf = photos[j].id;
        break;
      }
    }
  }
}

/* Export-grade master, derived from the original Blob at up to 16MP. */
export async function buildExportMaster(photo) {
  try {
    const { img, url } = await decodeBlob(photo.blob);
    const c = drawCapped(img, img.naturalWidth, img.naturalHeight, 8192, EXPORT_MAX_AREA);
    URL.revokeObjectURL(url);
    if (c) {
      return { source: c, w: c.width, h: c.height, mips: buildMipChain(c) };
    }
  } catch (e) { /* fall through to display master */ }
  return { source: photo.mips[0].source, w: photo.w, h: photo.h, mips: photo.mips };
}

/* Bundled sample photos so the product is demoable before any upload. */
export function makeSamplePhotos() {
  const specs = [
    { w: 1200, h: 1600, hue: [204, 36], kind: "sea" },
    { w: 1600, h: 1100, hue: [36, 26], kind: "sand" },
    { w: 1100, h: 1500, hue: [16, 200], kind: "sun" },
    { w: 1700, h: 1050, hue: [190, 210], kind: "sea" },
    { w: 1250, h: 1250, hue: [28, 350], kind: "sun" },
    { w: 1050, h: 1600, hue: [210, 30], kind: "sand" },
    { w: 1650, h: 1150, hue: [340, 210], kind: "sun" },
    { w: 1150, h: 1550, hue: [180, 40], kind: "sea" },
  ];
  const files = [];
  specs.forEach((s, i) => {
    const c = document.createElement("canvas");
    c.width = s.w; c.height = s.h;
    const ctx = c.getContext("2d");
    const rng = mulberry32(1000 + i * 7919);
    // distinct gradient direction per sample so no two read as duplicates
    const angle = (i * 137) % 360 * Math.PI / 180;
    const gx = Math.cos(angle) * s.w, gy = Math.sin(angle) * s.h;
    const g = ctx.createLinearGradient(s.w / 2 - gx / 2, s.h / 2 - gy / 2, s.w / 2 + gx / 2, s.h / 2 + gy / 2);
    g.addColorStop(0, `hsl(${s.hue[0]},44%,${62 + (i % 3) * 8}%)`);
    g.addColorStop(1, `hsl(${s.hue[1]},40%,${34 + (i % 4) * 6}%)`);
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, s.w, s.h);
    if (s.kind === "sun") {
      ctx.fillStyle = "rgba(255,248,230,0.85)";
      ctx.beginPath();
      ctx.arc(s.w * (0.2 + rng() * 0.6), s.h * (0.18 + rng() * 0.3), Math.min(s.w, s.h) * (0.12 + rng() * 0.1), 0, Math.PI * 2);
      ctx.fill();
    }
    // strong per-index motif: i+2 diagonal bands in a unique direction
    ctx.save();
    ctx.translate(s.w / 2, s.h / 2);
    ctx.rotate(((i * 47) % 180) * Math.PI / 180);
    ctx.fillStyle = `rgba(${i % 2 ? "252,250,244" : "30,32,44"},0.3)`;
    for (let k = 0; k < 2 + (i % 4); k++) {
      ctx.fillRect(-s.w, -s.h * 0.45 + k * s.h * 0.24, s.w * 2, s.h * 0.07);
    }
    ctx.restore();
    ctx.fillStyle = "rgba(25,26,34,0.35)";
    const bw = s.w * (0.12 + rng() * 0.16);
    ctx.fillRect(s.w * (0.08 + rng() * 0.7), s.h * (0.42 + rng() * 0.38), bw, s.h * 0.6);
    ctx.fillStyle = "rgba(250,247,240,0.5)";
    ctx.beginPath();
    ctx.arc(s.w * (0.15 + ((i * 0.31) % 0.7)), s.h * (0.7 - (i % 3) * 0.2), Math.min(s.w, s.h) * 0.05, 0, Math.PI * 2);
    ctx.fill();
    files.push(new Promise(res => c.toBlob(b => res(new File([b], `sample-${i + 1}.png`, { type: "image/png" })), "image/png")));
  });
  return Promise.all(files);
}

export function mulberry32(seed) {
  let a = seed >>> 0;
  return function () {
    a |= 0; a = (a + 0x6D2B79F5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
