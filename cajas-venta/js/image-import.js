/* Carga de imágenes: orientación EXIF, recorte visible y contorno blanco. */
(function (global) {
  "use strict";

  const OUTLINE_MM = 1.5;
  const LADO_MAX = 3000;
  let removerPromise = null;

  function loadHtmlImage(src) {
    return new Promise(function (resolve, reject) {
      const img = new Image();
      img.onload = function () {
        resolve(img);
      };
      img.onerror = reject;
      img.src = src;
    });
  }

  function canvasFromBitmap(bitmap) {
    const canvas = document.createElement("canvas");
    canvas.width = bitmap.width;
    canvas.height = bitmap.height;
    const ctx = canvas.getContext("2d");
    ctx.drawImage(bitmap, 0, 0);
    if (bitmap.close) bitmap.close();
    return canvas;
  }

  async function decodeOriented(source) {
    if (typeof createImageBitmap === "function") {
      try {
        const bitmap = await createImageBitmap(source, { imageOrientation: "from-image" });
        return canvasFromBitmap(bitmap);
      } catch (err) {
        /* algunos navegadores no aceptan imageOrientation; se cae al <img>. */
      }
    }
    const url = typeof source === "string" ? source : URL.createObjectURL(source);
    const img = await loadHtmlImage(url);
    const canvas = document.createElement("canvas");
    canvas.width = img.naturalWidth || img.width;
    canvas.height = img.naturalHeight || img.height;
    canvas.getContext("2d").drawImage(img, 0, 0);
    if (typeof source !== "string") URL.revokeObjectURL(url);
    return canvas;
  }

  /* Una cara completa no usa más de unos 2700 píxeles por lado. Con fotos más grandes solo pesaría más el envío. */
  function limitar(canvas) {
    const lado = Math.max(canvas.width, canvas.height);
    if (lado <= LADO_MAX) return canvas;
    const out = document.createElement("canvas");
    out.width = Math.max(1, Math.round((canvas.width * LADO_MAX) / lado));
    out.height = Math.max(1, Math.round((canvas.height * LADO_MAX) / lado));
    const ctx = out.getContext("2d");
    ctx.imageSmoothingQuality = "high";
    ctx.drawImage(canvas, 0, 0, out.width, out.height);
    return out;
  }

  function imageDataOf(canvas) {
    return canvas.getContext("2d").getImageData(0, 0, canvas.width, canvas.height);
  }

  function hasTransparency(canvas) {
    return backgroundAlreadyRemoved(canvas);
  }

  function backgroundAlreadyRemoved(canvas) {
    const data = imageDataOf(canvas).data;
    const w = canvas.width;
    const h = canvas.height;
    const band = Math.max(2, Math.round(Math.min(w, h) * 0.02));
    let border = 0;
    let clearBorder = 0;
    let opaqueBorder = 0;
    function sample(x, y) {
      const a = data[(y * w + x) * 4 + 3];
      border += 1;
      if (a < 16) clearBorder += 1;
      if (a > 240) opaqueBorder += 1;
    }
    const step = Math.max(1, Math.round(Math.min(w, h) / 180));
    for (let x = 0; x < w; x += step) {
      for (let y = 0; y < band; y += step) sample(x, y);
      for (let y = Math.max(0, h - band); y < h; y += step) sample(x, y);
    }
    for (let y = 0; y < h; y += step) {
      for (let x = 0; x < band; x += step) sample(x, y);
      for (let x = Math.max(0, w - band); x < w; x += step) sample(x, y);
    }
    if (!border) return false;
    return clearBorder / border >= 0.82 && opaqueBorder / border <= 0.08;
  }

  function canvasToBlob(canvas, type) {
    return new Promise(function (resolve, reject) {
      canvas.toBlob(function (blob) {
        if (blob) resolve(blob);
        else reject(new Error("No se pudo convertir la imagen."));
      }, type || "image/png");
    });
  }

  async function getRemover() {
    if (!removerPromise) {
      removerPromise = import("../vendor/background-removal.js");
    }
    const mod = await removerPromise;
    return mod.removeBackground;
  }

  async function removeBackground(canvas, onProgress) {
    const removeBackgroundFn = await getRemover();
    const input = await canvasToBlob(canvas, "image/png");
    const publicPath = new URL("vendor/imgly-data/", window.location.href).href;
    const blob = await removeBackgroundFn(input, {
      publicPath: publicPath,
      model: "isnet_quint8",
      device: "cpu",
      output: { format: "image/png", type: "foreground", quality: 1 },
      progress: onProgress,
    });
    return decodeOriented(blob);
  }

  function visibleBounds(canvas, alphaMin) {
    const data = imageDataOf(canvas).data;
    const w = canvas.width;
    const h = canvas.height;
    let minX = w;
    let minY = h;
    let maxX = -1;
    let maxY = -1;
    const minA = alphaMin == null ? 16 : alphaMin;
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        if (data[(y * w + x) * 4 + 3] >= minA) {
          if (x < minX) minX = x;
          if (y < minY) minY = y;
          if (x > maxX) maxX = x;
          if (y > maxY) maxY = y;
        }
      }
    }
    if (maxX < minX) return { x: 0, y: 0, w: w, h: h };
    return { x: minX, y: minY, w: maxX - minX + 1, h: maxY - minY + 1 };
  }

  function cropCanvas(canvas, bounds, pad) {
    const p = pad || 0;
    const x = Math.max(0, bounds.x - p);
    const y = Math.max(0, bounds.y - p);
    const r = Math.min(canvas.width, bounds.x + bounds.w + p);
    const b = Math.min(canvas.height, bounds.y + bounds.h + p);
    const out = document.createElement("canvas");
    out.width = Math.max(1, r - x);
    out.height = Math.max(1, b - y);
    out.getContext("2d").drawImage(canvas, x, y, out.width, out.height, 0, 0, out.width, out.height);
    return out;
  }

  function addWhiteOutline(source, outlinePx) {
    const pad = Math.ceil(outlinePx) + 2;
    const canvas = document.createElement("canvas");
    canvas.width = source.width + pad * 2;
    canvas.height = source.height + pad * 2;
    const ctx = canvas.getContext("2d");
    const steps = Math.max(24, Math.round(outlinePx * 8));
    for (let i = 0; i < steps; i++) {
      const a = (i / steps) * Math.PI * 2;
      ctx.drawImage(source, pad + Math.cos(a) * outlinePx, pad + Math.sin(a) * outlinePx);
    }
    ctx.globalCompositeOperation = "source-in";
    ctx.fillStyle = "#ffffff";
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    ctx.globalCompositeOperation = "source-over";
    ctx.drawImage(source, pad, pad);
    canvas.__outlinePad = pad;
    canvas.__outlinePx = outlinePx;
    return canvas;
  }

  function canvasToImage(canvas) {
    return loadHtmlImage(canvas.toDataURL("image/png")).then(function (img) {
      img.__canvas = canvas;
      return img;
    });
  }

  async function processCharacter(file, hooks) {
    const onStatus = (hooks && hooks.onStatus) || function () {};
    onStatus("Leyendo el personaje…");
    const oriented = limitar(await decodeOriented(file));
    let cut = oriented;
    let skipped = false;
    if (backgroundAlreadyRemoved(oriented)) {
      skipped = true;
      onStatus("El fondo del personaje ya está quitado.");
    } else {
      onStatus("Quitando el fondo del personaje…");
      cut = await removeBackground(oriented, function (key, current, total) {
        if (!total) return;
        const pct = Math.round((current / total) * 100);
        onStatus("Quitando el fondo… " + pct + "%");
      });
    }
    const bounds = visibleBounds(cut, 18);
    const cropped = cropCanvas(cut, bounds, 2);
    const image = await canvasToImage(cropped);
    image.__character = true;
    image.__skippedRemoval = skipped;
    image.__sourceW = cropped.width;
    image.__sourceH = cropped.height;
    return {
      image: image,
      canvas: cropped,
      skippedRemoval: skipped,
      bounds: { x: 0, y: 0, w: cropped.width, h: cropped.height },
    };
  }

  async function processPlainImage(file) {
    const canvas = limitar(await decodeOriented(file));
    const image = await canvasToImage(canvas);
    return { image: image, canvas: canvas };
  }

  global.CajasFunkoImport = {
    OUTLINE_MM: OUTLINE_MM,
    decodeOriented: decodeOriented,
    hasTransparency: hasTransparency,
    backgroundAlreadyRemoved: backgroundAlreadyRemoved,
    processCharacter: processCharacter,
    processPlainImage: processPlainImage,
    addWhiteOutline: addWhiteOutline,
    visibleBounds: visibleBounds,
    canvasToImage: canvasToImage,
    loadHtmlImage: loadHtmlImage,
  };
})(window);
