/* Vista previa de cada cara: fondo, figura, bandas, textos y logos, en baja resolución y con marca de agua.
   El PDF final lo dibuja el servidor (cajas-generador) con el código del editor del ERP. */
(function (global) {
  "use strict";

  const PREVIEW_PX = 90 / 25.4;
  const PREVIEW_MAX = 800;
  const PRINT_PX = 300 / 25.4;
  const FONT = '"Liberation Sans", sans-serif';
  const MARCA = "VISTA PREVIA · ROOKIE MAKERS 3D";
  let PX = PREVIEW_PX;
  // Píxeles por milímetro del PDF: el contorno y el ajuste de textos se calculan como allá para que se vean igual.
  let FINAL_PX = PRINT_PX;
  const TOP_BAND = 22;
  const BOTTOM_BAND = 18;
  const LEFT_STRIP = 22;
  const FRAME = 2;
  const WINDOW_LEFT = 27;
  const WINDOW_TOP = 27;

  function loadImage(src) {
    return new Promise(function (resolve, reject) {
      const img = new Image();
      img.onload = function () {
        resolve(img);
      };
      img.onerror = reject;
      img.src = src;
    });
  }

  function mm(n) {
    return n * PX;
  }

  function transformOf(art, key) {
    const faces = (art && art.faceAdjust) || {};
    const all = (art && art.transforms) || {};
    const t = faces[key] || all[key] || {};
    return {
      x: mm(Number(t.x) || 0),
      y: mm(Number(t.y) || 0),
      zoom: Math.max(0.2, Number(t.zoom) || 1),
    };
  }

  function figureOf(art, face) {
    const own = art && art.faceImages && art.faceImages[face];
    return own || (art && art.character) || null;
  }

  function marcoOf(art) {
    return (art && art.marcoColor) || "#1c5fa4";
  }

  function franjaOf(art) {
    if (art && art.franjaColor) return art.franjaColor;
    return principalOf(art);
  }

  function paintFrame(ctx, w, h, color) {
    ctx.fillStyle = "#ffffff";
    ctx.fillRect(0, 0, w, h);
    if (!color) return;
    ctx.fillStyle = color;
    ctx.fillRect(mm(FRAME), mm(FRAME), w - mm(FRAME * 2), h - mm(FRAME * 2));
  }

  function makeCanvas(wMm, hMm) {
    const c = document.createElement("canvas");
    c.width = Math.max(8, Math.round(wMm * PX));
    c.height = Math.max(8, Math.round(hMm * PX));
    c.__pxPerMm = PX;
    return c;
  }

  function cover(ctx, img, x, y, w, h, transform) {
    if (!img) return;
    const t = transform || { x: 0, y: 0, zoom: 1 };
    const ir = img.width / Math.max(1, img.height);
    const r = w / Math.max(1, h);
    let dw, dh;
    if (ir > r) {
      dh = h * t.zoom;
      dw = dh * ir;
    } else {
      dw = w * t.zoom;
      dh = dw / ir;
    }
    const dx = x + (w - dw) / 2 + t.x;
    const dy = y + (h - dh) / 2 + t.y;
    ctx.save();
    ctx.beginPath();
    ctx.rect(x, y, w, h);
    ctx.clip();
    ctx.drawImage(img, dx, dy, dw, dh);
    ctx.restore();
  }

  function outlinedSource(img, outlinePx) {
    if (!img) return null;
    if (img.__outlined && Math.abs((img.__outlinedPx || 0) - outlinePx) < 0.35) return img.__outlined;
    const src = img.__canvas || img;
    const outlined = window.CajasFunkoImport.addWhiteOutline(src, outlinePx);
    img.__outlined = outlined;
    img.__outlinedPx = outlinePx;
    return outlined;
  }

  function drawFigure(ctx, img, box, mode, transform, outlinePx) {
    if (!img) return null;
    const t = transform || { x: 0, y: 0, zoom: 1 };
    const src = outlinedSource(img, outlinePx);
    const pad = src.__outlinePad || 0;
    const coreW = img.__sourceW || img.width;
    const coreH = img.__sourceH || img.height;
    let scale;
    if (mode === "contain") {
      scale = Math.min(box.w / coreW, box.h / coreH) * t.zoom;
    } else if (mode === "front") {
      scale = ((box.h * 1.18) / coreH) * t.zoom;
    } else if (mode === "back") {
      scale = ((box.h * 1.02) / coreH) * t.zoom;
    } else if (mode === "lid") {
      scale = ((box.h * 1.35) / coreH) * t.zoom;
    } else {
      scale = Math.min(box.w / coreW, box.h / coreH) * t.zoom;
    }
    const dw = coreW * scale;
    const dh = coreH * scale;
    let dx;
    let dy;
    if (mode === "front") {
      dx = box.x - dw * 0.18 + t.x;
      dy = box.y + box.h - dh + mm(2) + t.y;
    } else if (mode === "lid") {
      dx = box.x + (box.w - dw) / 2 + t.x;
      dy = box.y + box.h - dh * 0.88 + t.y;
    } else if (mode === "back") {
      dx = box.x - dw * 0.34 + t.x;
      dy = box.y + box.h - dh + mm(1) + t.y;
    } else {
      dx = box.x + (box.w - dw) / 2 + t.x;
      dy = box.y + (box.h - dh) / 2 + t.y;
    }
    const drawn = document.createElement("canvas");
    drawn.width = ctx.canvas.width;
    drawn.height = ctx.canvas.height;
    const dctx = drawn.getContext("2d");
    dctx.save();
    dctx.beginPath();
    dctx.rect(box.x, box.y, box.w, box.h);
    dctx.clip();
    dctx.drawImage(src, dx - pad * scale, dy - pad * scale, src.width * scale, src.height * scale);
    dctx.restore();
    ctx.drawImage(drawn, 0, 0);
    return { canvas: drawn, dx: dx, dy: dy, dw: dw, dh: dh, scale: scale };
  }

  function ptPx(pt) {
    return pt * (25.4 / 72) * PX;
  }

  function parseHex(hex) {
    const raw = String(hex || "#3ec4e0").replace("#", "");
    const full = raw.length === 3 ? raw.split("").map(function (c) { return c + c; }).join("") : raw;
    return {
      r: parseInt(full.slice(0, 2), 16) || 0,
      g: parseInt(full.slice(2, 4), 16) || 0,
      b: parseInt(full.slice(4, 6), 16) || 0,
    };
  }

  function luminance(hex) {
    const c = parseHex(hex);
    function lin(v) {
      v /= 255;
      return v <= 0.03928 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4);
    }
    return 0.2126 * lin(c.r) + 0.7152 * lin(c.g) + 0.0722 * lin(c.b);
  }

  function inkOn(hex) {
    return luminance(hex) > 0.45 ? "#1a1a1a" : "#ffffff";
  }

  function principalOf(art) {
    return (art && (art.principalColor || art.backColor)) || "#3ec4e0";
  }

  function baseOf(art) {
    return (art && art.baseColor) || "#163a6b";
  }

  function fitText(ctx, text, maxW, startPx, weight, minPx) {
    let size = startPx;
    const w = weight || "700";
    const floor = minPx == null ? 7 : minPx;
    ctx.font = w + " " + size + "px " + FONT;
    while (size > floor && ctx.measureText(text).width > maxW) {
      size -= PX / FINAL_PX;
      ctx.font = w + " " + size + "px " + FONT;
    }
    return size;
  }

  function wrapLines(ctx, text, maxW) {
    const words = String(text || "").split(/\s+/).filter(Boolean);
    const lines = [];
    let line = "";
    words.forEach(function (word) {
      const next = line ? line + " " + word : word;
      if (!line || ctx.measureText(next).width <= maxW) line = next;
      else {
        lines.push(line);
        line = word;
      }
    });
    if (line) lines.push(line);
    return lines;
  }

  function drawWrapped(ctx, text, x, y, maxW, startPx, minPx, weight, lineGap) {
    let size = startPx;
    const w = weight || "600";
    ctx.font = w + " " + size + "px " + FONT;
    let lines = wrapLines(ctx, text, maxW);
    while (size > minPx && lines.some(function (line) { return ctx.measureText(line).width > maxW; })) {
      size -= PX / FINAL_PX;
      ctx.font = w + " " + size + "px " + FONT;
      lines = wrapLines(ctx, text, maxW);
    }
    const gap = lineGap || size * 1.15;
    lines.forEach(function (line, i) {
      ctx.fillText(line, x, y + i * gap);
    });
    return { size: size, lines: lines.length, height: lines.length * gap };
  }

  function drawOutlinedText(ctx, text, x, y, fill, stroke) {
    ctx.lineJoin = "round";
    ctx.miterLimit = 2;
    ctx.lineWidth = Math.max(0.6, ptPx(1.1));
    ctx.strokeStyle = stroke;
    ctx.strokeText(text, x, y);
    ctx.fillStyle = fill;
    ctx.fillText(text, x, y);
  }

  function drawLogo(ctx, img, x, y, w, h) {
    if (!img || w <= 0 || h <= 0) return;
    const ir = img.width / Math.max(1, img.height);
    let dw = w;
    let dh = w / ir;
    if (dh > h) {
      dh = h;
      dw = h * ir;
    }
    ctx.drawImage(img, x + (w - dw) / 2, y + (h - dh) / 2, dw, dh);
  }

  function drawQr(ctx, text, x, y, size) {
    if (typeof qrcode !== "function") return;
    const qr = qrcode(0, "M");
    qr.addData(String(text || "caja-funko"));
    qr.make();
    const n = qr.getModuleCount();
    const cell = size / n;
    ctx.fillStyle = "#ffffff";
    ctx.fillRect(x, y, size, size);
    ctx.fillStyle = "#111111";
    for (let r = 0; r < n; r++) {
      for (let c = 0; c < n; c++) {
        if (qr.isDark(r, c)) ctx.fillRect(x + c * cell, y + r * cell, cell + 0.4, cell + 0.4);
      }
    }
  }

  function roundRectPath(ctx, x, y, w, h, r) {
    const rr = Math.min(r, w / 2, h / 2);
    ctx.beginPath();
    ctx.moveTo(x + rr, y);
    ctx.arcTo(x + w, y, x + w, y + h, rr);
    ctx.arcTo(x + w, y + h, x, y + h, rr);
    ctx.arcTo(x, y + h, x, y, rr);
    ctx.arcTo(x, y, x + w, y, rr);
    ctx.closePath();
  }

  function punchWindow(faceCanvas, figureCanvas, win) {
    if (!win) return;
    const ctx = faceCanvas.getContext("2d");
    const mask = document.createElement("canvas");
    mask.width = faceCanvas.width;
    mask.height = faceCanvas.height;
    const m = mask.getContext("2d");
    m.fillStyle = "#000";
    roundRectPath(m, mm(win.x), mm(win.y), mm(win.w), mm(win.h), mm(Math.min(6, win.w / 12, win.h / 12)));
    m.fill();
    if (figureCanvas) {
      m.globalCompositeOperation = "destination-out";
      m.drawImage(figureCanvas, 0, 0);
    }
    ctx.save();
    ctx.globalCompositeOperation = "destination-out";
    ctx.drawImage(mask, 0, 0);
    ctx.restore();
    faceCanvas.__windowMask = mask;
    faceCanvas.__figureMask = figureCanvas || null;
    faceCanvas.__windowEdge = makeWindowEdge(mask, Math.max(0.6, Math.round(0.35 * PX)));
  }

  function makeWindowEdge(mask, radius) {
    const w = mask.width;
    const h = mask.height;
    const src = mask.getContext("2d").getImageData(0, 0, w, h).data;
    const edge = document.createElement("canvas");
    edge.width = w;
    edge.height = h;
    const out = edge.getContext("2d").createImageData(w, h);
    const dst = out.data;
    const r = Math.max(1, radius | 0);
    const edgePx = new Uint8Array(w * h);
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        const i = y * w + x;
        if (src[i * 4 + 3] < 40) continue;
        const left = x === 0 || src[(i - 1) * 4 + 3] < 40;
        const right = x === w - 1 || src[(i + 1) * 4 + 3] < 40;
        const up = y === 0 || src[(i - w) * 4 + 3] < 40;
        const down = y === h - 1 || src[(i + w) * 4 + 3] < 40;
        if (left || right || up || down) edgePx[i] = 1;
      }
    }
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        if (!edgePx[y * w + x]) continue;
        for (let dy = -r; dy <= r; dy++) {
          const yy = y + dy;
          if (yy < 0 || yy >= h) continue;
          for (let dx = -r; dx <= r; dx++) {
            if (dx * dx + dy * dy > r * r) continue;
            const xx = x + dx;
            if (xx < 0 || xx >= w) continue;
            const i = (yy * w + xx) * 4;
            dst[i] = 176;
            dst[i + 1] = 48;
            dst[i + 2] = 42;
            dst[i + 3] = 255;
          }
        }
      }
    }
    edge.getContext("2d").putImageData(out, 0, 0);
    return edge;
  }

  function windowOnFace(kind, layout) {
    const face = layout.faces[kind];
    const win = layout.window;
    if (!face || !win) return null;
    const x1 = Math.max(face.x, win.x);
    const y1 = Math.max(face.y, win.y);
    const x2 = Math.min(face.x + face.w, win.x + win.w);
    const y2 = Math.min(face.y + face.h, win.y + win.h);
    if (x2 - x1 < 0.5 || y2 - y1 < 0.5) return null;
    return { x: x1 - face.x, y: y1 - face.y, w: x2 - x1, h: y2 - y1 };
  }

  function bandFollowsFigure(ctx, figureCanvas, paint) {
    if (!figureCanvas) {
      paint(ctx);
      return;
    }
    const layer = document.createElement("canvas");
    layer.width = ctx.canvas.width;
    layer.height = ctx.canvas.height;
    const lctx = layer.getContext("2d");
    paint.call(null, lctx);
    lctx.globalCompositeOperation = "destination-out";
    lctx.drawImage(figureCanvas, 0, 0);
    ctx.drawImage(layer, 0, 0);
  }

  function composeFront(layout, art) {
    const face = layout.faces.front;
    const canvas = makeCanvas(face.w, face.h);
    const ctx = canvas.getContext("2d");
    const box = { x: 0, y: 0, w: canvas.width, h: canvas.height };
    const marco = marcoOf(art);
    const franja = franjaOf(art);
    const marcoInk = inkOn(marco);
    const franjaInk = inkOn(franja);
    ctx.fillStyle = "#ffffff";
    ctx.fillRect(0, 0, box.w, box.h);

    const frame = mm(FRAME);
    const topH = mm(TOP_BAND);
    const botH = mm(BOTTOM_BAND);
    const stripW = mm(LEFT_STRIP);
    function paintBands(target) {
      target = target || ctx;
      target.fillStyle = marco;
      target.fillRect(frame, frame, box.w - frame * 2, topH);
      target.fillRect(frame, frame + topH, stripW, box.h - frame * 2 - topH - botH);
      target.fillStyle = franja;
      target.fillRect(frame, box.h - frame - botH, box.w - frame * 2, botH);
    }
    paintBands(ctx);

    const outlinePx = 1.5 * FINAL_PX;
    let figure = null;
    const fig = figureOf(art, "front");
    if (fig) {
      const zone = { x: 0, y: 0, w: box.w, h: box.h };
      figure = drawFigure(ctx, fig, zone, "front", transformOf(art, "front"), outlinePx);
    }

    punchWindow(canvas, figure && figure.canvas, windowOnFace("front", layout));
    bandFollowsFigure(ctx, figure && figure.canvas, paintBands);

    const logoX = frame + mm(1);
    const logoW = mm(34);
    drawLogo(ctx, art.logoBox, logoX, frame + mm(1), logoW, topH - mm(2));
    const numberR = mm(8);
    const numberCx = box.w - frame - mm(11);
    const nameLeft = logoX + logoW + mm(3);
    const nameRight = numberCx - numberR - mm(3);
    const title = String(art.name || "").toUpperCase();
    if (title) {
      ctx.fillStyle = marcoInk;
      ctx.textAlign = "left";
      ctx.textBaseline = "middle";
      fitText(ctx, title, Math.max(mm(8), nameRight - nameLeft), mm(7.4), "700", ptPx(6));
      drawOutlinedText(ctx, title, nameLeft, frame + topH / 2, marcoInk, marcoInk === "#ffffff" ? "#12324f" : "#ffffff");
    }
    if (art.number !== "" && art.number != null) {
      const label = String(art.number);
      ctx.beginPath();
      ctx.arc(numberCx, frame + topH / 2, numberR, 0, Math.PI * 2);
      ctx.fillStyle = "#ffffff";
      ctx.fill();
      ctx.lineWidth = Math.max(0.6, mm(0.45));
      ctx.strokeStyle = marco;
      ctx.stroke();
      ctx.fillStyle = marco;
      ctx.textAlign = "center";
      ctx.textBaseline = "middle";
      fitText(ctx, label, numberR * 1.5, numberR * 1.05, "700", ptPx(6));
      ctx.fillText(label, numberCx, frame + topH / 2);
    }

    const bandTop = box.h - frame - botH;
    const textLeft = frame + mm(46);
    const name = String(art.name || "").toUpperCase();
    if (name) {
      ctx.fillStyle = franjaInk;
      ctx.textAlign = "left";
      ctx.textBaseline = "middle";
      fitText(ctx, name, box.w - textLeft - frame - mm(2), mm(6.4), "700", ptPx(6));
      ctx.fillText(name, textLeft, bandTop + mm(5.2));
    }
    const warning = art.warning || "";
    if (warning) {
      ctx.fillStyle = franjaInk;
      ctx.textAlign = "left";
      ctx.textBaseline = "top";
      drawWrapped(ctx, warning, textLeft, bandTop + mm(8.4), box.w - textLeft - frame - mm(2), ptPx(6.4), ptPx(6), "600", ptPx(6.8));
    }
    canvas.__fit = "contain-face";
    return canvas;
  }

  function composeWindowSide(layout, art) {
    const face = layout.faces.right;
    const canvas = makeCanvas(face.w, face.h);
    const ctx = canvas.getContext("2d");
    const marco = marcoOf(art);
    const shift = transformOf(art, "right");
    ctx.fillStyle = "#ffffff";
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    punchWindow(canvas, null, windowOnFace("right", layout));

    const win = windowOnFace("right", layout);
    const gap = mm(2);
    const winRight = win ? mm(win.x + win.w) : 0;
    const zoneLeft = Math.min(canvas.width - mm(10), Math.max(gap, winRight + gap));
    const zoneRight = canvas.width - gap;
    const zoneW = Math.max(mm(8), zoneRight - zoneLeft);
    const cx = (zoneLeft + zoneRight) / 2 + shift.x * 0.15;
    drawLogo(ctx, art.logoBox, mm(8) + shift.x * 0.2, mm(6) + shift.y * 0.2, canvas.width - mm(16), mm(20));

    let numberTop = canvas.height - gap;
    if (art.number !== "" && art.number != null) {
      const label = String(art.number);
      const r = Math.min(mm(8.5), zoneW / 2 - mm(0.4));
      const cy = canvas.height - gap - r - mm(2);
      ctx.beginPath();
      ctx.arc(cx, cy, r, 0, Math.PI * 2);
      ctx.fillStyle = marco;
      ctx.fill();
      ctx.lineWidth = Math.max(0.6, mm(0.4));
      ctx.strokeStyle = "#ffffff";
      ctx.stroke();
      ctx.fillStyle = inkOn(marco);
      ctx.textAlign = "center";
      ctx.textBaseline = "middle";
      fitText(ctx, label, r * 1.5, r, "700", ptPx(6));
      ctx.fillText(label, cx, cy + 0.5);
      numberTop = cy - r;
    }

    const name = String(art.name || "").toUpperCase();
    if (name) {
      const nameTop = mm(30);
      const nameBottom = numberTop - gap;
      const nameMax = Math.max(mm(10), nameBottom - nameTop);
      ctx.save();
      ctx.beginPath();
      ctx.rect(zoneLeft, nameTop, zoneW, nameMax);
      ctx.clip();
      ctx.translate(cx, (nameTop + nameBottom) / 2);
      ctx.rotate(-Math.PI / 2);
      ctx.textAlign = "center";
      ctx.textBaseline = "middle";
      let size = fitText(ctx, name, nameMax, Math.min(mm(12), zoneW * 0.7) * shift.zoom, "700", ptPx(6));
      while (size > ptPx(6) && size * 1.2 > zoneW) {
        size -= PX / FINAL_PX;
        ctx.font = "700 " + size + "px " + FONT;
      }
      ctx.fillStyle = marco;
      ctx.fillText(name, 0, 0);
      ctx.restore();
    }
    canvas.__fit = "contain-face";
    return canvas;
  }

  function composeOtherSide(layout, art) {
    const face = layout.faces.left;
    const canvas = makeCanvas(face.w, face.h);
    const ctx = canvas.getContext("2d");
    const box = { x: 0, y: 0, w: canvas.width, h: canvas.height };
    const frame = mm(FRAME);
    const textH = mm(28);
    ctx.fillStyle = "#ffffff";
    ctx.fillRect(0, 0, box.w, box.h);
    const bg = (art.faceImages && art.faceImages.leftBg) || art.bgLeft;
    if (bg) {
      cover(ctx, bg, frame, frame, box.w - frame * 2, box.h - frame * 2, transformOf(art, "leftBg"));
    }
    const fig = figureOf(art, "left");
    if (fig) {
      const zone = {
        x: frame + mm(6),
        y: frame + mm(6),
        w: box.w - frame * 2 - mm(12),
        h: box.h - frame - textH - mm(8),
      };
      drawFigure(ctx, fig, zone, "contain", transformOf(art, "left"), 1.5 * FINAL_PX);
    }
    const title = String(art.name || "").toUpperCase();
    const ink = "#ffffff";
    const stroke = "#1a1a1a";
    if (title) {
      ctx.textAlign = "center";
      ctx.textBaseline = "middle";
      fitText(ctx, title, box.w - frame * 2 - mm(8), mm(8), "700", ptPx(6));
      drawOutlinedText(ctx, title, box.w / 2, box.h - frame - mm(18), ink, stroke);
    }
    if (art.number !== "" && art.number != null) {
      const label = String(art.number);
      const r = mm(8);
      const cy = box.h - frame - mm(8);
      ctx.beginPath();
      ctx.arc(box.w / 2, cy, r, 0, Math.PI * 2);
      ctx.fillStyle = "rgba(255,255,255,0.92)";
      ctx.fill();
      ctx.lineWidth = Math.max(0.6, mm(0.45));
      ctx.strokeStyle = "#ffffff";
      ctx.stroke();
      ctx.fillStyle = "#1a1a1a";
      ctx.textAlign = "center";
      ctx.textBaseline = "middle";
      fitText(ctx, label, r * 1.5, r, "700", ptPx(6));
      ctx.fillText(label, box.w / 2, cy);
    }
    canvas.__fit = "contain-face";
    return canvas;
  }

  function composeBack(layout, art) {
    const face = layout.faces.back;
    const canvas = makeCanvas(face.w, face.h);
    const ctx = canvas.getContext("2d");
    const box = { x: 0, y: 0, w: canvas.width, h: canvas.height };
    const principal = principalOf(art);
    const ink = inkOn(principal);
    paintFrame(ctx, box.w, box.h, principal);
    const fig = figureOf(art, "back");
    if (fig) {
      const zone = { x: 0, y: mm(18), w: box.w * 0.78, h: box.h - mm(16) };
      ctx.save();
      ctx.beginPath();
      ctx.rect(mm(FRAME), mm(FRAME), box.w - mm(FRAME * 2), box.h - mm(FRAME * 2));
      ctx.clip();
      drawFigure(ctx, fig, zone, "back", transformOf(art, "back"), 1.5 * FINAL_PX);
      ctx.restore();
    }
    const title = String(art.name || "").toUpperCase();
    drawLogo(ctx, art.logoBrand || art.logoBox, box.w - mm(FRAME) - mm(28), mm(FRAME) + mm(3), mm(24), mm(18));
    if (title) {
      ctx.textAlign = "left";
      ctx.textBaseline = "middle";
      fitText(ctx, title, box.w - mm(40), mm(8), "700", ptPx(6));
      drawOutlinedText(ctx, title, mm(FRAME) + mm(4), mm(FRAME) + mm(12), ink, ink === "#ffffff" ? "#1a1a1a" : "#ffffff");
    }
    if (art.number !== "" && art.number != null) {
      const label = String(art.number);
      const r = mm(11);
      const cx = box.w - mm(FRAME) - mm(18);
      const cy = mm(48);
      ctx.beginPath();
      ctx.arc(cx, cy, r, 0, Math.PI * 2);
      ctx.strokeStyle = ink;
      ctx.lineWidth = Math.max(0.6, mm(0.55));
      ctx.stroke();
      ctx.fillStyle = ink;
      ctx.textAlign = "center";
      ctx.textBaseline = "middle";
      fitText(ctx, label, r * 1.5, r * 0.95, "700", ptPx(6));
      ctx.fillText(label, cx, cy);
    }
    const second = art.character2 || fig;
    const secondName = String(art.character2Name || art.backText || "").trim();
    if (second) {
      const zone = { x: box.w - mm(46), y: box.h - mm(62), w: mm(36), h: mm(42) };
      drawFigure(ctx, second, zone, "contain", transformOf(art, "back2"), 1.2 * FINAL_PX);
    }
    if (secondName) {
      ctx.textAlign = "center";
      ctx.textBaseline = "top";
      const label = secondName.toUpperCase();
      fitText(ctx, label, mm(40), mm(3.6), "700", ptPx(6));
      drawOutlinedText(ctx, label, box.w - mm(28), box.h - mm(16), ink, ink === "#ffffff" ? "#1a1a1a" : "#ffffff");
    }
    canvas.__fit = "contain-face";
    return canvas;
  }

  function headImage(img) {
    if (!img) return null;
    const src = img.__canvas || img;
    const head = document.createElement("canvas");
    const headH = Math.max(8, Math.round((src.height || img.height) * 0.27));
    head.width = src.width || img.width;
    head.height = headH;
    head.getContext("2d").drawImage(src, 0, 0, head.width, headH, 0, 0, head.width, headH);
    head.__sourceW = head.width;
    head.__sourceH = head.height;
    return head;
  }

  function composeLid(layout, art) {
    const face = layout.faces.top;
    const bodyH = Math.min(face.h, layout.params.depth);
    const canvas = makeCanvas(face.w, bodyH);
    const ctx = canvas.getContext("2d");
    paintFrame(ctx, canvas.width, canvas.height, principalOf(art));
    drawLogo(ctx, art.logoBox, canvas.width - mm(FRAME) - mm(42), mm(FRAME) + mm(3), mm(38), mm(24));
    const fig = figureOf(art, "top");
    const head = headImage(fig);
    if (head) {
      const zone = { x: mm(8), y: mm(16), w: canvas.width - mm(16), h: canvas.height - mm(8) };
      ctx.save();
      ctx.beginPath();
      ctx.rect(mm(FRAME), mm(FRAME), canvas.width - mm(FRAME * 2), canvas.height - mm(FRAME));
      ctx.clip();
      drawFigure(ctx, head, zone, "lid", transformOf(art, "top"), 1.5 * FINAL_PX);
      ctx.restore();
    }
    canvas.__fit = "contain-face";
    canvas.__bodyOnly = true;
    return canvas;
  }

  function composeBase(layout, art) {
    const face = layout.faces.bottom;
    const bodyH = Math.min(face.h, layout.params.depth);
    const canvas = makeCanvas(face.w, bodyH);
    const ctx = canvas.getContext("2d");
    const base = baseOf(art);
    const baseInk = inkOn(base);
    ctx.save();
    ctx.translate(canvas.width, canvas.height);
    ctx.rotate(Math.PI);
    paintFrame(ctx, canvas.width, canvas.height, base);
    const shift = transformOf(art, "bottom");
    drawQr(ctx, [art.name, art.number, art.backText].filter(Boolean).join(" "), mm(FRAME) + mm(4) + shift.x, mm(FRAME) + mm(6) + shift.y, mm(28) * shift.zoom);
    const warning = art.warning || "";
    if (warning) {
      ctx.fillStyle = baseInk;
      ctx.textAlign = "left";
      ctx.textBaseline = "top";
      drawWrapped(ctx, warning, mm(40), mm(FRAME) + mm(8), canvas.width - mm(46), ptPx(6.5), ptPx(6), "600", ptPx(7));
    }
    if (art.backText) {
      ctx.fillStyle = baseInk;
      ctx.textAlign = "left";
      ctx.textBaseline = "top";
      fitText(ctx, art.backText, canvas.width - mm(46), ptPx(7), "500", ptPx(6));
      ctx.fillText(art.backText, mm(40), mm(42));
    }
    drawLogo(ctx, art.logoBrand, mm(FRAME) + mm(4), canvas.height - mm(FRAME) - mm(24), mm(28), mm(20));
    ctx.restore();
    canvas.__fit = "contain-face";
    canvas.__prerotated = true;
    canvas.__bodyOnly = true;
    canvas.__baseTextRotated = true;
    return canvas;
  }

  function marcar(canvas) {
    if (!canvas) return;
    const ctx = canvas.getContext("2d");
    const w = canvas.width;
    const h = canvas.height;
    const size = Math.max(10, Math.min(w, h) * 0.075);
    ctx.save();
    // Solo sobre lo dibujado: la ventana sigue transparente.
    ctx.globalCompositeOperation = "source-atop";
    ctx.translate(w / 2, h / 2);
    ctx.rotate(-Math.PI / 6);
    ctx.font = "700 " + size + "px " + FONT;
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.lineJoin = "round";
    ctx.lineWidth = size / 7;
    ctx.strokeStyle = "rgba(15, 25, 45, 0.42)";
    ctx.fillStyle = "rgba(255, 255, 255, 0.6)";
    const ancho = ctx.measureText(MARCA).width + size * 1.6;
    const alto = size * 2.7;
    const alcance = Math.hypot(w, h) / 2;
    for (let fila = -Math.ceil(alcance / alto); fila * alto <= alcance; fila++) {
      const corrido = fila % 2 ? ancho / 2 : 0;
      for (let x = -Math.ceil(alcance / ancho) * ancho - corrido; x <= alcance + ancho; x += ancho) {
        ctx.strokeText(MARCA, x, fila * alto);
        ctx.fillText(MARCA, x, fila * alto);
      }
    }
    ctx.restore();
  }

  function composeAll(layout, art) {
    const p = layout.params;
    FINAL_PX = PRINT_PX;
    if (p.width !== 100 || p.height !== 150 || p.depth !== 100) {
      const largest = Math.max(p.width * p.height, p.depth * p.height, p.width * p.depth);
      FINAL_PX = Math.min(PRINT_PX, Math.sqrt(4500000 / largest));
    }
    PX = Math.min(PREVIEW_PX, PREVIEW_MAX / Math.max(p.width, p.height, p.depth));
    const faces = {
      front: composeFront(layout, art),
      right: composeWindowSide(layout, art),
      left: composeOtherSide(layout, art),
      back: composeBack(layout, art),
      top: composeLid(layout, art),
      bottom: composeBase(layout, art),
    };
    faces.lid = faces.top;
    ["front", "right", "left", "back", "top", "bottom"].forEach(function (key) {
      marcar(faces[key]);
      marcar(faces[key].__figureMask);
    });
    return faces;
  }

  function makeSampleCharacter() {
    const c = document.createElement("canvas");
    c.width = 600;
    c.height = 900;
    const ctx = c.getContext("2d");
    ctx.clearRect(0, 0, 600, 900);
    ctx.fillStyle = "#2c4a3e";
    ctx.beginPath();
    ctx.ellipse(300, 790, 90, 28, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = "#c9844a";
    ctx.fillRect(250, 620, 38, 150);
    ctx.fillRect(312, 620, 38, 150);
    ctx.fillStyle = "#1f6f8a";
    ctx.beginPath();
    ctx.moveTo(210, 340);
    ctx.lineTo(390, 340);
    ctx.lineTo(420, 640);
    ctx.lineTo(180, 640);
    ctx.closePath();
    ctx.fill();
    ctx.fillStyle = "#e0b089";
    ctx.beginPath();
    ctx.arc(300, 250, 92, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = "#3d4a32";
    ctx.beginPath();
    ctx.ellipse(300, 168, 128, 28, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.beginPath();
    ctx.ellipse(300, 150, 78, 52, 0, Math.PI, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = "#c45c2a";
    ctx.beginPath();
    ctx.moveTo(368, 150);
    ctx.lineTo(404, 118);
    ctx.lineTo(372, 168);
    ctx.closePath();
    ctx.fill();
    ctx.fillStyle = "#1a1a1a";
    ctx.beginPath();
    ctx.arc(268, 250, 10, 0, Math.PI * 2);
    ctx.arc(332, 250, 10, 0, Math.PI * 2);
    ctx.fill();
    ctx.strokeStyle = "#1a1a1a";
    ctx.lineWidth = 6;
    ctx.beginPath();
    ctx.arc(300, 275, 28, 0.15 * Math.PI, 0.85 * Math.PI);
    ctx.stroke();
    ctx.fillStyle = "#e0b089";
    ctx.fillRect(168, 360, 42, 150);
    ctx.fillRect(390, 360, 42, 150);
    return c;
  }

  function makeSampleBackground(kind) {
    const c = document.createElement("canvas");
    c.width = 800;
    c.height = 1000;
    const ctx = c.getContext("2d");
    const g = ctx.createLinearGradient(0, 0, 0, 1000);
    if (kind === "right") {
      g.addColorStop(0, "#1c2744");
      g.addColorStop(0.55, "#3d4f78");
      g.addColorStop(1, "#1a2438");
    } else if (kind === "back") {
      g.addColorStop(0, "#f0b27a");
      g.addColorStop(0.4, "#f6d7a8");
      g.addColorStop(1, "#4d7c8a");
    } else {
      g.addColorStop(0, "#8ec4d4");
      g.addColorStop(0.5, "#f0c48a");
      g.addColorStop(1, "#2f5d55");
    }
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, 800, 1000);
    ctx.fillStyle = kind === "right" ? "#f4f1c8" : "#f4d27a";
    ctx.beginPath();
    ctx.arc(kind === "back" ? 180 : kind === "right" ? 640 : 620, kind === "right" ? 140 : 170, 64, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = kind === "right" ? "#243656" : kind === "back" ? "#3d6d62" : "#245246";
    ctx.beginPath();
    ctx.moveTo(0, 560);
    ctx.lineTo(160, kind === "right" ? 400 : 340);
    ctx.lineTo(320, 520);
    ctx.lineTo(500, kind === "back" ? 360 : 280);
    ctx.lineTo(800, 540);
    ctx.lineTo(800, 1000);
    ctx.lineTo(0, 1000);
    ctx.fill();
    ctx.fillStyle = kind === "right" ? "#172033" : kind === "back" ? "#2c5560" : "#1c4038";
    ctx.fillRect(0, 760, 800, 240);
    return c;
  }

  function makeSampleBoxLogo() {
    const c = document.createElement("canvas");
    c.width = 640;
    c.height = 360;
    const ctx = c.getContext("2d");
    ctx.clearRect(0, 0, 640, 360);
    ctx.fillStyle = "#ffffff";
    ctx.beginPath();
    ctx.ellipse(320, 170, 290, 140, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.lineWidth = 14;
    ctx.strokeStyle = "#1a1a1a";
    ctx.stroke();
    ctx.fillStyle = "#1a1a1a";
    ctx.font = "700 78px " + FONT;
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.fillText("ROOKIE", 320, 130);
    ctx.fillStyle = "#e0b000";
    ctx.font = "800 92px " + FONT;
    ctx.fillText("POP", 320, 220);
    return c;
  }

  function makeSampleBrandLogo() {
    const c = document.createElement("canvas");
    c.width = 420;
    c.height = 420;
    const ctx = c.getContext("2d");
    ctx.clearRect(0, 0, 420, 420);
    ctx.fillStyle = "#1d3d32";
    ctx.fillRect(70, 70, 280, 280);
    ctx.fillStyle = "#f6efe4";
    ctx.font = "700 42px " + FONT;
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.fillText("ROOKIE", 210, 185);
    ctx.font = "600 28px " + FONT;
    ctx.fillText("MAKERS 3D", 210, 235);
    return c;
  }

  global.CajasFunkoArtwork = {
    composeAll: composeAll,
    makeSampleCharacter: makeSampleCharacter,
    makeSampleBackground: makeSampleBackground,
    makeSampleBoxLogo: makeSampleBoxLogo,
    makeSampleBrandLogo: makeSampleBrandLogo,
    loadImage: loadImage,
  };
})(window);
