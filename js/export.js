/*
 * Export: per-slide renders at exact 1080x1350 from export-grade masters
 * (rebuilt from the original files, up to 16MP), ZIP via the store-only
 * writer, individual downloads, and the system share sheet on mobile.
 */

import { renderSlide, loadFonts } from "./render.js";
import { buildExportMaster } from "./imaging.js";
import { makeZip } from "./zip.js";

let C = null;
let exporting = false;

const $ = s => document.querySelector(s);
const pad2 = n => (n < 10 ? "0" : "") + n;

export function initExport(ctx) {
  C = ctx;
  $("#btn-export").addEventListener("click", open);
  $("#export-close").addEventListener("click", () => $("#export-sheet").classList.add("hidden"));
  $("#fmt-jpg").addEventListener("click", () => setFmt("jpg"));
  $("#fmt-png").addEventListener("click", () => setFmt("png"));
  $("#quality").addEventListener("input", () => {
    $("#quality-v").textContent = $("#quality").value;
  });
  $("#btn-zip").addEventListener("click", () => run("zip"));
}

let fmt = "jpg";
function setFmt(f) {
  fmt = f;
  $("#fmt-jpg").classList.toggle("active", f === "jpg");
  $("#fmt-png").classList.toggle("active", f === "png");
  $("#quality-row").classList.toggle("hidden", f === "png");
  syncNote();
}

function syncNote() {
  const d = C.state.draft;
  if (!d) return;
  $("#export-note").textContent =
    `slide-01.${fmt} … slide-${pad2(d.N)}.${fmt} · 1080×1350 each · post in file order`;
}

function open() {
  const d = C.state.draft;
  if (!d) return;
  $("#export-sheet").classList.remove("hidden");
  syncNote();
  const list = $("#export-list");
  list.textContent = "";
  const dpr = Math.min(window.devicePixelRatio || 1, 2);
  const k = (92 * dpr) / d.H;
  for (let i = 0; i < d.N; i++) {
    const row = document.createElement("div");
    row.className = "xrow";
    const c = document.createElement("canvas");
    renderSlide(d, i, k, c, C.photoMap());
    c.style.height = "92px";
    c.style.width = Math.round(c.width / dpr) + "px";
    row.appendChild(c);
    const label = document.createElement("span");
    label.textContent = `slide-${pad2(i + 1)}`;
    row.appendChild(label);
    const dl = document.createElement("button");
    dl.className = "btn btn-ghost btn-sm";
    dl.textContent = "Download";
    dl.addEventListener("click", () => run("one", i, dl));
    row.appendChild(dl);
    if (navigator.canShare) {
      const sh = document.createElement("button");
      sh.className = "btn btn-ghost btn-sm";
      sh.textContent = "Share";
      sh.addEventListener("click", () => run("share", i, sh));
      row.appendChild(sh);
    }
    list.appendChild(row);
  }
}

function saveBlob(blob, name) {
  const a = document.createElement("a");
  const url = URL.createObjectURL(blob);
  a.href = url;
  a.download = name;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 15000);
}

const toBlobAsync = (canvas, type, q) =>
  new Promise((res, rej) => canvas.toBlob(b => (b ? res(b) : rej(new Error("encode failed"))), type, q));

async function exportMap(d, onProgress) {
  const ids = [...new Set(d.placements.map(p => p.photoId).filter(Boolean))];
  const map = new Map();
  let done = 0;
  for (const id of ids) {
    const photo = C.photoMap().get(id);
    if (!photo) continue;
    onProgress(`Preparing photo ${++done} / ${ids.length}…`);
    await new Promise(r => setTimeout(r, 0));
    map.set(id, await buildExportMaster(photo));
  }
  return map;
}

async function run(kind, slideIndex = 0, btn = null) {
  if (exporting || !C.state.draft) return;
  exporting = true;
  const d = C.state.draft;
  const zipBtn = $("#btn-zip");
  const setLabel = t => { $("#export-progress").textContent = t; };
  zipBtn.disabled = true;
  if (btn) btn.disabled = true;
  try {
    await loadFonts();
    const mime = fmt === "png" ? "image/png" : "image/jpeg";
    const q = fmt === "png" ? undefined : parseInt($("#quality").value, 10) / 100;
    const ext = fmt === "png" ? "png" : "jpg";
    const masters = await exportMap(d, setLabel);
    const canvas = document.createElement("canvas");

    if (kind === "zip") {
      const files = [];
      for (let i = 0; i < d.N; i++) {
        setLabel(`Rendering slide ${i + 1} / ${d.N}…`);
        await new Promise(r => setTimeout(r, 0));
        renderSlide(d, i, 1, canvas, masters);
        const blob = await toBlobAsync(canvas, mime, q);
        files.push({ name: `slide-${pad2(i + 1)}.${ext}`, data: new Uint8Array(await blob.arrayBuffer()) });
      }
      setLabel("Packing ZIP…");
      const zip = makeZip(files);
      saveBlob(zip, `carousel-${d.templateId}-${d.N}-slides.zip`);
      setLabel(`Done — ${d.N} slides exported. Post them in file order.`);
    } else {
      renderSlide(d, slideIndex, 1, canvas, masters);
      const blob = await toBlobAsync(canvas, mime, q);
      const name = `slide-${pad2(slideIndex + 1)}.${ext}`;
      if (kind === "share") {
        const file = new File([blob], name, { type: mime });
        if (navigator.canShare({ files: [file] })) {
          await navigator.share({ files: [file] }).catch(() => {});
        } else {
          saveBlob(blob, name);
        }
      } else {
        saveBlob(blob, name);
      }
      setLabel("");
    }
  } catch (err) {
    console.error(err);
    setLabel("Export failed: " + err.message);
  } finally {
    exporting = false;
    zipBtn.disabled = false;
    if (btn) btn.disabled = false;
  }
}
