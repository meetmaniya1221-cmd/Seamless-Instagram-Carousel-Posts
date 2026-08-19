/*
 * Seamless Instagram Carousel Splitter
 *
 * All geometry lives in "strip space": a virtual canvas of N slides side by
 * side at final export resolution (e.g. 4 slides of 1080x1350 -> 4320x1350).
 * The uploaded image is mapped into strip space with a single transform
 * (scale s, offset ox/oy). Slide i is the strip window x in [i*w, (i+1)*w].
 *
 * Seamlessness is guaranteed by construction: every render (preview, thumbs,
 * export) draws the WHOLE image with the same global transform, translated by
 * exactly i*w for slide i. Adjacent slides therefore sample the source at
 * identical coordinates along their shared edge - no gaps, overlaps or halos.
 */
(function () {
  "use strict";

  var PRESETS = {
    p45: { id: "p45", w: 1080, h: 1350, label: "1080×1350" },
    p34: { id: "p34", w: 1080, h: 1440, label: "1080×1440" },
    sq:  { id: "sq",  w: 1080, h: 1080, label: "1080×1080" },
    ls:  { id: "ls",  w: 1080, h: 566,  label: "1080×566" }
  };

  var MIN_SLIDES = 2;
  var MAX_SLIDES = 20;
  var MAX_ZOOM_FACTOR = 8;      // relative to the minimum (cover) scale
  var DISPLAY_MIP_MAX = 2560;   // px cap for the interactive preview source
  var THUMB_CSS_H = 190;        // css height of slide thumbnails
  var MAX_SOURCE_AREA = 28e6;   // master-canvas caps: keeps huge photos from
  var MAX_SOURCE_SIDE = 16384;  // exhausting memory on mobile devices

  var state = {
    img: null,          // master source canvas (image normalized at load)
    iw: 0,
    ih: 0,
    displaySrc: null,   // downscaled source for fast interactive preview
    slides: 3,
    preset: PRESETS.p45,
    s: 1,               // image px -> strip px scale
    ox: 0,
    oy: 0,
    format: "jpeg",
    jpegQuality: 0.92,
    exporting: false
  };

  var els = {};
  var thumbCanvases = [];
  var renderQueued = false;

  // ---------------------------------------------------------------- geometry

  function stripSize() {
    return { W: state.slides * state.preset.w, H: state.preset.h };
  }

  function minScale() {
    var strip = stripSize();
    return Math.max(strip.W / state.iw, strip.H / state.ih);
  }

  function maxScale() {
    return minScale() * MAX_ZOOM_FACTOR;
  }

  function clampTransform() {
    var strip = stripSize();
    state.s = Math.min(Math.max(state.s, minScale()), maxScale());
    var minOx = strip.W - state.s * state.iw;
    var minOy = strip.H - state.s * state.ih;
    state.ox = Math.min(0, Math.max(minOx, state.ox));
    state.oy = Math.min(0, Math.max(minOy, state.oy));
  }

  function fitCover() {
    var strip = stripSize();
    state.s = minScale();
    state.ox = (strip.W - state.s * state.iw) / 2;
    state.oy = (strip.H - state.s * state.ih) / 2;
    clampTransform();
  }

  /* Zoom so that the strip point (cx, cy) stays fixed on screen. */
  function zoomAt(cx, cy, targetScale) {
    var next = Math.min(Math.max(targetScale, minScale()), maxScale());
    var f = next / state.s;
    state.ox = cx - (cx - state.ox) * f;
    state.oy = cy - (cy - state.oy) * f;
    state.s = next;
    clampTransform();
  }

  /* Keep the composition centred when the strip dimensions change. */
  function reflow(oldW, oldH) {
    var strip = stripSize();
    state.ox += (strip.W - oldW) / 2;
    state.oy += (strip.H - oldH) / 2;
    clampTransform();
  }

  // ---------------------------------------------------------------- sources

  /*
   * Progressive-halving mip chain: returns a source whose scale is within
   * [target, 2*target) of the original, so the final bilinear pass never
   * downsamples by more than 2x (avoids aliasing on big downscales).
   * sx/sy convert "source px -> original image px" ratios back out so all
   * callers can keep using the original-image transform.
   */
  function buildMip(img, iw, ih, targetScale) {
    var src = img;
    var w = iw;
    var h = ih;
    while (targetScale < 0.5 * (w / iw) && w > 1 && h > 1) {
      var nw = Math.max(1, Math.ceil(w / 2));
      var nh = Math.max(1, Math.ceil(h / 2));
      var canvas = document.createElement("canvas");
      canvas.width = nw;
      canvas.height = nh;
      var ctx = canvas.getContext("2d");
      ctx.imageSmoothingEnabled = true;
      ctx.imageSmoothingQuality = "high";
      ctx.drawImage(src, 0, 0, w, h, 0, 0, nw, nh);
      src = canvas;
      w = nw;
      h = nh;
    }
    return { source: src, rx: iw / w, ry: ih / h };
  }

  function buildDisplaySource() {
    var longest = Math.max(state.iw, state.ih);
    var target = Math.min(1, DISPLAY_MIP_MAX / longest);
    state.displaySrc = buildMip(state.img, state.iw, state.ih, target);
  }

  /*
   * Normalize the uploaded <img> into a canvas once, and render everything
   * from that. Browsers rasterize lazily-decoded <img> elements with
   * scale-dependent caching that is not perfectly translation-invariant,
   * which would break the pixel-exact seam guarantee; canvas sources are
   * deterministic. Also flattens transparency onto white (exports do too)
   * and caps extreme resolutions so mobile devices don't run out of memory.
   * If a canvas of the target size can't be allocated, retries smaller.
   */
  function makeMasterSource(img) {
    var iw = img.naturalWidth;
    var ih = img.naturalHeight;
    var target = Math.min(
      1,
      Math.sqrt(MAX_SOURCE_AREA / (iw * ih)),
      MAX_SOURCE_SIDE / Math.max(iw, ih)
    );
    for (var attempt = 0; attempt < 4; attempt++) {
      var w = Math.max(1, Math.round(iw * target));
      var h = Math.max(1, Math.round(ih * target));
      var canvas = document.createElement("canvas");
      canvas.width = w;
      canvas.height = h;
      var ctx = canvas.getContext("2d");
      if (ctx) {
        ctx.fillStyle = "#fff";
        ctx.fillRect(0, 0, w, h);
        ctx.imageSmoothingEnabled = true;
        ctx.imageSmoothingQuality = "high";
        if (target === 1) {
          ctx.drawImage(img, 0, 0);
        } else {
          var mip = buildMip(img, iw, ih, target);
          ctx.drawImage(mip.source, 0, 0, mip.source.width, mip.source.height, 0, 0, w, h);
        }
        var probe = null;
        try { probe = ctx.getImageData(0, 0, 1, 1).data; } catch (e) { /* blocked/failed */ }
        if (probe && probe[3] === 255) {
          return canvas;
        }
      }
      target /= 2;
    }
    return null;
  }

  // ---------------------------------------------------------------- rendering

  /*
   * Draw the transformed image onto ctx, where "k" is the number of device
   * pixels per strip pixel and "shiftX" is a horizontal offset in strip px
   * (i*w when rendering slide i). Draws the WHOLE source every time - this
   * is what makes slide edges match exactly.
   */
  function drawImageInStripSpace(ctx, src, k, shiftX) {
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = "high";
    ctx.setTransform(
      k * state.s * src.rx, 0,
      0, k * state.s * src.ry,
      k * (state.ox - shiftX), k * state.oy
    );
    ctx.drawImage(src.source, 0, 0);
    ctx.setTransform(1, 0, 0, 1, 0, 0);
  }

  function requestRender() {
    if (renderQueued) return;
    renderQueued = true;
    requestAnimationFrame(function () {
      renderQueued = false;
      renderStrip();
      renderThumbs();
      updateHud();
    });
  }

  function renderStrip() {
    if (!state.img) return;
    var strip = stripSize();
    var canvas = els.stripCanvas;
    var cssW = els.stripWrap.clientWidth;
    if (cssW < 2) return;
    var cssH = cssW * (strip.H / strip.W);
    var dpr = Math.min(window.devicePixelRatio || 1, 2);
    var pxW = Math.max(1, Math.round(cssW * dpr));
    var pxH = Math.max(1, Math.round(cssH * dpr));
    if (canvas.width !== pxW) canvas.width = pxW;
    if (canvas.height !== pxH) canvas.height = pxH;
    canvas.style.height = cssH + "px";

    var ctx = canvas.getContext("2d");
    var k = pxW / strip.W; // device px per strip px
    ctx.clearRect(0, 0, pxW, pxH);
    drawImageInStripSpace(ctx, state.displaySrc, k, 0);

    // Slide dividers + numbers
    var slideW = state.preset.w * k;
    ctx.save();
    ctx.strokeStyle = "rgba(255,255,255,0.85)";
    ctx.lineWidth = 1;
    ctx.setLineDash([6, 5]);
    for (var i = 1; i < state.slides; i++) {
      var x = Math.round(i * slideW) + 0.5;
      ctx.beginPath();
      ctx.moveTo(x, 0);
      ctx.lineTo(x, pxH);
      ctx.stroke();
    }
    ctx.setLineDash([]);
    var fontPx = Math.max(10, Math.min(13 * dpr, slideW * 0.14));
    ctx.font = "600 " + fontPx + "px system-ui, sans-serif";
    ctx.textBaseline = "middle";
    for (var j = 0; j < state.slides; j++) {
      var label = String(j + 1);
      var tw = ctx.measureText(label).width;
      var padX = fontPx * 0.55;
      var bx = j * slideW + 6 * dpr;
      var by = 6 * dpr;
      var bw = tw + padX * 2;
      var bh = fontPx * 1.55;
      ctx.fillStyle = "rgba(0,0,0,0.55)";
      ctx.beginPath();
      if (ctx.roundRect) ctx.roundRect(bx, by, bw, bh, bh / 2);
      else ctx.rect(bx, by, bw, bh);
      ctx.fill();
      ctx.fillStyle = "#fff";
      ctx.fillText(label, bx + padX, by + bh / 2 + fontPx * 0.05);
    }
    ctx.restore();
  }

  function rebuildThumbs() {
    els.thumbs.textContent = "";
    thumbCanvases = [];
    var dpr = Math.min(window.devicePixelRatio || 1, 2);
    var cssH = THUMB_CSS_H;
    var cssW = cssH * (state.preset.w / state.preset.h);
    for (var i = 0; i < state.slides; i++) {
      var item = document.createElement("div");
      item.className = "thumb";

      var frame = document.createElement("div");
      frame.className = "thumb-frame";
      var canvas = document.createElement("canvas");
      canvas.width = Math.round(cssW * dpr);
      canvas.height = Math.round(cssH * dpr);
      canvas.style.width = cssW + "px";
      canvas.style.height = cssH + "px";
      frame.appendChild(canvas);

      var num = document.createElement("span");
      num.className = "thumb-num";
      num.textContent = (i + 1) + " / " + state.slides;
      frame.appendChild(num);

      var dl = document.createElement("button");
      dl.className = "thumb-dl";
      dl.type = "button";
      dl.textContent = "Download";
      dl.setAttribute("aria-label", "Download slide " + (i + 1));
      dl.addEventListener("click", makeThumbDownloadHandler(i));

      item.appendChild(frame);
      item.appendChild(dl);
      els.thumbs.appendChild(item);
      thumbCanvases.push(canvas);
    }
  }

  function makeThumbDownloadHandler(i) {
    return function () { downloadSlide(i); };
  }

  function renderThumbs() {
    if (!state.img) return;
    for (var i = 0; i < thumbCanvases.length; i++) {
      var canvas = thumbCanvases[i];
      var ctx = canvas.getContext("2d");
      var k = canvas.width / state.preset.w;
      ctx.fillStyle = "#fff";
      ctx.fillRect(0, 0, canvas.width, canvas.height);
      drawImageInStripSpace(ctx, state.displaySrc, k, i * state.preset.w);
    }
  }

  function updateHud() {
    var strip = stripSize();
    els.stripSizeLabel.textContent =
      state.slides + " × " + state.preset.label + "  (" + strip.W + "×" + strip.H + " total)";
    els.slideCountLabel.textContent = "(" + state.slides + ")";

    // zoom slider position (log scale between min and max)
    var v = Math.log(state.s / minScale()) / Math.log(MAX_ZOOM_FACTOR) * 100;
    els.zoom.value = Math.min(100, Math.max(0, v));

    // upscale warning
    if (state.s > 1.05) {
      els.qualityHint.textContent =
        "Heads up: the source image is being stretched to " +
        Math.round(state.s * 100) +
        "% of its resolution, so exports may look soft. A larger image, fewer slides or less zoom will sharpen it.";
      els.qualityHint.classList.remove("hidden");
    } else {
      els.qualityHint.classList.add("hidden");
    }

    var ext = state.format === "png" ? "png" : "jpg";
    els.exportNote.textContent =
      "slide-01." + ext + " … slide-" + pad2(state.slides) + "." + ext +
      " at " + state.preset.label + " each";
  }

  function pad2(n) {
    return (n < 10 ? "0" : "") + n;
  }

  // ---------------------------------------------------------------- export

  function renderSlideCanvas(i, src) {
    var canvas = document.createElement("canvas");
    canvas.width = state.preset.w;
    canvas.height = state.preset.h;
    var ctx = canvas.getContext("2d");
    ctx.fillStyle = "#fff";
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    drawImageInStripSpace(ctx, src, 1, i * state.preset.w);
    return canvas;
  }

  function toBlobAsync(canvas, type, quality) {
    return new Promise(function (resolve, reject) {
      canvas.toBlob(function (blob) {
        if (blob) resolve(blob);
        else reject(new Error("Canvas export failed"));
      }, type, quality);
    });
  }

  function nextTick() {
    return new Promise(function (resolve) { setTimeout(resolve, 0); });
  }

  function exportSettings() {
    return state.format === "png"
      ? { mime: "image/png", quality: undefined, ext: "png" }
      : { mime: "image/jpeg", quality: state.jpegQuality, ext: "jpg" };
  }

  function saveBlob(blob, name) {
    var a = document.createElement("a");
    var url = URL.createObjectURL(blob);
    a.href = url;
    a.download = name;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(function () { URL.revokeObjectURL(url); }, 10000);
  }

  function downloadSlide(i) {
    if (!state.img) return;
    var cfg = exportSettings();
    var src = buildMip(state.img, state.iw, state.ih, state.s);
    var canvas = renderSlideCanvas(i, src);
    toBlobAsync(canvas, cfg.mime, cfg.quality).then(function (blob) {
      saveBlob(blob, "slide-" + pad2(i + 1) + "." + cfg.ext);
    });
  }

  function exportAll() {
    if (!state.img || state.exporting) return;
    state.exporting = true;
    els.btnExport.disabled = true;
    var cfg = exportSettings();
    var files = [];
    var src = null;

    var run = Promise.resolve()
      .then(function () {
        els.btnExportLabel.textContent = "Preparing…";
        return nextTick();
      })
      .then(function () {
        src = buildMip(state.img, state.iw, state.ih, state.s);
      });

    var makeStep = function (i) {
      return function () {
        els.btnExportLabel.textContent = "Rendering " + (i + 1) + " / " + state.slides + "…";
        return nextTick()
          .then(function () {
            return toBlobAsync(renderSlideCanvas(i, src), cfg.mime, cfg.quality);
          })
          .then(function (blob) { return blob.arrayBuffer(); })
          .then(function (buf) {
            files.push({
              name: "slide-" + pad2(i + 1) + "." + cfg.ext,
              data: new Uint8Array(buf)
            });
          });
      };
    };

    for (var i = 0; i < state.slides; i++) {
      run = run.then(makeStep(i));
    }

    run
      .then(function () {
        var zip = window.makeZip(files);
        var name = "carousel-" + state.slides + "-slides-" +
          state.preset.w + "x" + state.preset.h + ".zip";
        saveBlob(zip, name);
      })
      .catch(function (err) {
        console.error(err);
        alert("Export failed: " + err.message);
      })
      .then(function () {
        state.exporting = false;
        els.btnExport.disabled = false;
        els.btnExportLabel.textContent = "Download all slides (ZIP)";
      });
  }

  // ---------------------------------------------------------------- image load

  function loadFile(file) {
    if (!file || !/^image\//.test(file.type)) {
      alert("Please choose an image file (JPG, PNG, WebP…).");
      return;
    }
    var img = new Image();
    var url = URL.createObjectURL(file);
    img.onload = function () {
      var master = makeMasterSource(img);
      URL.revokeObjectURL(url);
      if (!master) {
        alert("That image is too large for this device to process. Please try a smaller one.");
        return;
      }
      state.img = master;
      state.iw = master.width;
      state.ih = master.height;
      buildDisplaySource();
      fitCover();
      els.uploadScreen.classList.add("hidden");
      els.editorScreen.classList.remove("hidden");
      els.btnReplace.classList.remove("hidden");
      rebuildThumbs();
      requestRender();
      els.stripCanvas.focus({ preventScroll: true });
    };
    img.onerror = function () {
      URL.revokeObjectURL(url);
      alert("That file could not be read as an image.");
    };
    img.src = url;
  }

  // ---------------------------------------------------------------- input

  var pointers = new Map();
  var lastPinchDist = 0;

  function stripPointFromEvent(e) {
    var rect = els.stripCanvas.getBoundingClientRect();
    var strip = stripSize();
    var k = rect.width / strip.W; // css px per strip px
    return {
      x: (e.clientX - rect.left) / k,
      y: (e.clientY - rect.top) / k,
      k: k
    };
  }

  function onPointerDown(e) {
    if (!state.img) return;
    els.stripCanvas.setPointerCapture(e.pointerId);
    pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (pointers.size === 2) {
      var pts = Array.from(pointers.values());
      lastPinchDist = Math.hypot(pts[0].x - pts[1].x, pts[0].y - pts[1].y);
    }
    els.stripCanvas.classList.add("dragging");
    e.preventDefault();
  }

  function onPointerMove(e) {
    if (!pointers.has(e.pointerId)) return;
    var prev = pointers.get(e.pointerId);
    pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
    var rect = els.stripCanvas.getBoundingClientRect();
    var strip = stripSize();
    var k = rect.width / strip.W;

    if (pointers.size === 1) {
      state.ox += (e.clientX - prev.x) / k;
      state.oy += (e.clientY - prev.y) / k;
      clampTransform();
      requestRender();
    } else if (pointers.size === 2) {
      var pts = Array.from(pointers.values());
      var dist = Math.hypot(pts[0].x - pts[1].x, pts[0].y - pts[1].y);
      var midX = ((pts[0].x + pts[1].x) / 2 - rect.left) / k;
      var midY = ((pts[0].y + pts[1].y) / 2 - rect.top) / k;
      if (lastPinchDist > 0 && dist > 0) {
        zoomAt(midX, midY, state.s * (dist / lastPinchDist));
      }
      lastPinchDist = dist;
      requestRender();
    }
    e.preventDefault();
  }

  function onPointerUp(e) {
    pointers.delete(e.pointerId);
    if (pointers.size < 2) lastPinchDist = 0;
    if (pointers.size === 0) els.stripCanvas.classList.remove("dragging");
  }

  function onWheel(e) {
    if (!state.img) return;
    e.preventDefault();
    var p = stripPointFromEvent(e);
    var factor = Math.exp(-e.deltaY * (e.deltaMode === 1 ? 0.05 : 0.0016));
    zoomAt(p.x, p.y, state.s * factor);
    requestRender();
  }

  function onKeyDown(e) {
    if (!state.img) return;
    var strip = stripSize();
    var step = (e.shiftKey ? 0.05 : 0.01) * strip.H;
    var handled = true;
    switch (e.key) {
      case "ArrowLeft": state.ox += step; break;
      case "ArrowRight": state.ox -= step; break;
      case "ArrowUp": state.oy += step; break;
      case "ArrowDown": state.oy -= step; break;
      case "+":
      case "=": zoomAt(strip.W / 2, strip.H / 2, state.s * 1.08); break;
      case "-":
      case "_": zoomAt(strip.W / 2, strip.H / 2, state.s / 1.08); break;
      default: handled = false;
    }
    if (handled) {
      clampTransform();
      requestRender();
      e.preventDefault();
    }
  }

  // ---------------------------------------------------------------- controls

  function setSlides(n) {
    n = Math.min(MAX_SLIDES, Math.max(MIN_SLIDES, Math.round(n) || MIN_SLIDES));
    if (n === state.slides) {
      els.slideCount.value = n;
      return;
    }
    var old = stripSize();
    state.slides = n;
    els.slideCount.value = n;
    if (state.img) {
      reflow(old.W, old.H);
      rebuildThumbs();
      requestRender();
    }
  }

  function setPreset(id) {
    if (!PRESETS[id] || PRESETS[id] === state.preset) return;
    var old = stripSize();
    state.preset = PRESETS[id];
    if (state.img) {
      reflow(old.W, old.H);
      rebuildThumbs();
      requestRender();
    }
  }

  function setFormat(fmt) {
    state.format = fmt;
    els.fmtJpeg.classList.toggle("active", fmt === "jpeg");
    els.fmtJpeg.setAttribute("aria-checked", fmt === "jpeg");
    els.fmtPng.classList.toggle("active", fmt === "png");
    els.fmtPng.setAttribute("aria-checked", fmt === "png");
    els.jpegQualityRow.classList.toggle("hidden", fmt === "png");
    updateHud();
  }

  // ---------------------------------------------------------------- init

  function init() {
    els = {
      uploadScreen: document.getElementById("upload-screen"),
      editorScreen: document.getElementById("editor-screen"),
      dropzone: document.getElementById("dropzone"),
      fileInput: document.getElementById("file-input"),
      btnReplace: document.getElementById("btn-replace"),
      stripWrap: document.getElementById("strip-wrap"),
      stripCanvas: document.getElementById("strip-canvas"),
      stripSizeLabel: document.getElementById("strip-size-label"),
      slideCountLabel: document.getElementById("slide-count-label"),
      thumbs: document.getElementById("thumbs"),
      slideCount: document.getElementById("slide-count"),
      slidesMinus: document.getElementById("slides-minus"),
      slidesPlus: document.getElementById("slides-plus"),
      preset: document.getElementById("preset"),
      zoom: document.getElementById("zoom"),
      btnFit: document.getElementById("btn-fit"),
      qualityHint: document.getElementById("quality-hint"),
      fmtJpeg: document.getElementById("fmt-jpeg"),
      fmtPng: document.getElementById("fmt-png"),
      jpegQualityRow: document.getElementById("jpeg-quality-row"),
      jpegQuality: document.getElementById("jpeg-quality"),
      jpegQualityLabel: document.getElementById("jpeg-quality-label"),
      btnExport: document.getElementById("btn-export"),
      btnExportLabel: document.getElementById("btn-export-label"),
      exportNote: document.getElementById("export-note")
    };

    // Upload
    els.dropzone.addEventListener("click", function () { els.fileInput.click(); });
    els.dropzone.addEventListener("keydown", function (e) {
      if (e.key === "Enter" || e.key === " ") {
        e.preventDefault();
        els.fileInput.click();
      }
    });
    els.fileInput.addEventListener("change", function () {
      if (els.fileInput.files[0]) loadFile(els.fileInput.files[0]);
      els.fileInput.value = "";
    });
    els.btnReplace.addEventListener("click", function () { els.fileInput.click(); });

    ["dragover", "dragenter"].forEach(function (type) {
      document.addEventListener(type, function (e) {
        e.preventDefault();
        els.dropzone.classList.add("dragover");
      });
    });
    ["dragleave", "drop"].forEach(function (type) {
      document.addEventListener(type, function (e) {
        e.preventDefault();
        if (type === "dragleave" && e.relatedTarget) return;
        els.dropzone.classList.remove("dragover");
      });
    });
    document.addEventListener("drop", function (e) {
      var file = e.dataTransfer && e.dataTransfer.files && e.dataTransfer.files[0];
      if (file) loadFile(file);
    });

    // Canvas interaction
    els.stripCanvas.addEventListener("pointerdown", onPointerDown);
    els.stripCanvas.addEventListener("pointermove", onPointerMove);
    els.stripCanvas.addEventListener("pointerup", onPointerUp);
    els.stripCanvas.addEventListener("pointercancel", onPointerUp);
    els.stripCanvas.addEventListener("wheel", onWheel, { passive: false });
    els.stripCanvas.addEventListener("keydown", onKeyDown);

    // Layout controls
    els.slidesMinus.addEventListener("click", function () { setSlides(state.slides - 1); });
    els.slidesPlus.addEventListener("click", function () { setSlides(state.slides + 1); });
    els.slideCount.addEventListener("change", function () { setSlides(parseInt(els.slideCount.value, 10)); });
    els.preset.addEventListener("change", function () { setPreset(els.preset.value); });

    els.zoom.addEventListener("input", function () {
      if (!state.img) return;
      var strip = stripSize();
      var target = minScale() * Math.pow(MAX_ZOOM_FACTOR, els.zoom.value / 100);
      zoomAt(strip.W / 2, strip.H / 2, target);
      requestRender();
    });
    els.btnFit.addEventListener("click", function () {
      if (!state.img) return;
      fitCover();
      requestRender();
    });

    // Export controls
    els.fmtJpeg.addEventListener("click", function () { setFormat("jpeg"); });
    els.fmtPng.addEventListener("click", function () { setFormat("png"); });
    els.jpegQuality.addEventListener("input", function () {
      state.jpegQuality = parseInt(els.jpegQuality.value, 10) / 100;
      els.jpegQualityLabel.textContent = els.jpegQuality.value;
    });
    els.btnExport.addEventListener("click", exportAll);

    // Re-render when the layout resizes
    if (window.ResizeObserver) {
      new ResizeObserver(function () { requestRender(); }).observe(els.stripWrap);
    }
    window.addEventListener("resize", requestRender);
  }

  document.addEventListener("DOMContentLoaded", init);

  // Test hook (used by the automated seam test; harmless in production)
  window.__carousel = {
    state: state,
    stripSize: stripSize,
    minScale: minScale,
    fitCover: fitCover,
    clampTransform: clampTransform,
    buildMip: buildMip,
    renderSlideCanvas: renderSlideCanvas,
    setSlides: setSlides,
    setPreset: setPreset,
    loadFile: loadFile,
    requestRender: requestRender
  };
})();
