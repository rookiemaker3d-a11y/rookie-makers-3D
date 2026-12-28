/* Geometría del plano desplegado de una caja tipo Funko (tuck-end con ventana). */
(function (global) {
  "use strict";

  const PRESETS = {
    estandar: {
      id: "estandar",
      nombre: "Estándar PDF 100 × 150 × 100",
      width: 100,
      height: 150,
      depth: 100,
      windowW: 153.7,
      windowH: 98.5,
      windowLeft: 27,
      windowTop: 27,
      flap: 100,
      tuck: 12.2,
      glue: 10.8,
      dustTop: 16.6,
      dustBottom: 19.2,
      dustSide: 12.1,
    },
    alargada: {
      id: "alargada",
      nombre: "Alargada",
      shape: "alargada",
      width: 100,
      height: 200,
      depth: 150,
      windowW: 194.05,
      windowH: 131.333,
      windowLeft: 27,
      windowTop: 36,
      flap: 150,
      tuck: 12.2,
      glue: 10.8,
      dustTop: 16.6,
      dustBottom: 19.2,
      dustSide: 12.1,
    },
    cuadrada: {
      id: "cuadrada",
      nombre: "Cuadrada grande",
      shape: "cuadrada",
      width: 150,
      height: 225,
      depth: 150,
      windowW: 230.55,
      windowH: 147.75,
      windowLeft: 40.5,
      windowTop: 40.5,
      flap: 150,
      tuck: 12.2,
      glue: 10.8,
      dustTop: 16.6,
      dustBottom: 19.2,
      dustSide: 12.1,
    },
    six: {
      id: "six",
      nombre: "Funko 6\"",
      width: 165,
      height: 230,
      depth: 140,
      windowW: 233.43,
      windowH: 151.033,
      windowLeft: 44.55,
      windowTop: 41.4,
      flap: 140,
      tuck: 12.2,
      glue: 10.8,
      dustTop: 16.6,
      dustBottom: 19.2,
      dustSide: 12.1,
    },
    ten: {
      id: "ten",
      nombre: "Funko 10\"",
      shape: "cuadrada",
      width: 212,
      height: 330,
      depth: 212,
      windowW: 325.844,
      windowH: 216.7,
      windowLeft: 57.24,
      windowTop: 59.4,
      flap: 212,
      tuck: 12.2,
      glue: 10.8,
      dustTop: 16.6,
      dustBottom: 19.2,
      dustSide: 12.1,
    },
    custom: {
      id: "custom",
      nombre: "Personalizado",
      width: 100,
      height: 150,
      depth: 100,
      windowW: 153.7,
      windowH: 98.5,
      windowLeft: 27,
      windowTop: 27,
      flap: 100,
      tuck: 12.2,
      glue: 10.8,
      dustTop: 16.6,
      dustBottom: 19.2,
      dustSide: 12.1,
    },
  };

  function clamp(n, min, max) {
    return Math.min(max, Math.max(min, n));
  }

  function num(v, fallback) {
    const n = Number(v);
    return Number.isFinite(n) ? n : fallback;
  }

  function normalizeParams(raw) {
    const base = PRESETS.estandar;
    const width = clamp(num(raw.width, base.width), 30, 600);
    const height = clamp(num(raw.height, base.height), 30, 800);
    const depth = clamp(num(raw.depth, base.depth), 20, 500);
    const flap = clamp(num(raw.flap, base.flap), 8, Math.max(160, depth + 40));
    const tuck = clamp(num(raw.tuck, base.tuck * (depth / base.depth)), 4, 40);
    const glue = clamp(num(raw.glue, base.glue), 8, 40);
    const maxWinW = Math.max(10, width + depth - 8);
    const maxWinH = Math.max(10, height - 8);
    const windowW = clamp(num(raw.windowW, base.windowW), 10, maxWinW);
    const windowH = clamp(num(raw.windowH, base.windowH), 10, maxWinH);
    const windowLeft = clamp(num(raw.windowLeft, base.windowLeft * (width / base.width)), 2, Math.max(2, width - 8));
    const windowTop = clamp(num(raw.windowTop, base.windowTop * (height / base.height)), 2, Math.max(2, height - windowH - 2));
    const dustTop = clamp(num(raw.dustTop, base.dustTop * (depth / base.depth)), 6, depth);
    const dustBottom = clamp(num(raw.dustBottom, base.dustBottom * (depth / base.depth)), 6, depth);
    const dustSide = clamp(num(raw.dustSide, base.dustSide * (width / base.width)), 6, width);
    const result = {
      width,
      height,
      depth,
      flap,
      tuck,
      glue,
      windowW,
      windowH,
      windowLeft,
      windowTop,
      dustTop,
      dustBottom,
      dustSide,
      dust: dustTop,
    };
    if (raw.shape === "alargada" || raw.shape === "cuadrada" || raw.shape === "libre") {
      result.shape = raw.shape;
    }
    return result;
  }

  function roundMm(n) {
    return Math.round(n * 1000) / 1000;
  }

  // Cambia las medidas y adapta la ventana que pasa del frente al lado derecho.
  function resizeParams(raw, changes) {
    const previous = buildLayout(raw);
    const p = previous.params;
    const width = roundMm(clamp(num(changes.width, p.width), 30, 600));
    const height = roundMm(clamp(num(changes.height, p.height), 30, 800));
    const depth = roundMm(clamp(num(changes.depth, p.depth), 20, 500));
    function mapX(x) {
      if (x <= p.width) return x * width / p.width;
      return width + (x - p.width) * depth / p.depth;
    }
    const start = previous.window.x - previous.faces.front.x;
    const end = start + previous.window.w;
    const next = Object.assign({}, p, {
      width: width,
      height: height,
      depth: depth,
      windowLeft: roundMm(mapX(start)),
      windowW: roundMm(mapX(end) - mapX(start)),
      windowTop: roundMm(p.windowTop * height / p.height),
      windowH: roundMm(p.windowH * height / p.height),
    });
    if (depth !== p.depth) next.flap = depth;
    return normalizeParams(next);
  }

  function rectPoly(x, y, w, h) {
    return [
      [x, y],
      [x + w, y],
      [x + w, y + h],
      [x, y + h],
    ];
  }

  function buildLayout(raw) {
    const p = normalizeParams(raw);
    const { width: W, height: H, depth: D, flap, tuck, glue, windowW, windowH, windowLeft, windowTop, dustTop, dustBottom, dustSide } = p;

    const glueX = 0;
    const leftX = glue;
    const frontX = glue + D;
    const rightX = glue + D + W;
    const backX = glue + D + W + D;
    const lid = flap + tuck;
    const bodyY = lid;
    const totalW = glue + D + W + D + W;
    const totalH = lid + H + lid;

    let winX = frontX + windowLeft;
    if (winX + windowW > rightX + D - 3) winX = Math.max(frontX + 2, rightX + D - 3 - windowW);
    const winY = bodyY + windowTop;

    const inset = Math.min(6, D * 0.12);
    const glueInset = Math.min(5, H * 0.04);

    const panels = [
      {
        id: "glue",
        face: null,
        label: "Pegamento",
        poly: [
          [glueX, bodyY + glueInset],
          [glueX + glue, bodyY],
          [glueX + glue, bodyY + H],
          [glueX, bodyY + H - glueInset],
        ],
      },
      { id: "left", face: "left", label: "Izquierda", poly: rectPoly(leftX, bodyY, D, H), x: leftX, y: bodyY, w: D, h: H },
      { id: "front", face: "front", label: "Frente", poly: rectPoly(frontX, bodyY, W, H), x: frontX, y: bodyY, w: W, h: H },
      { id: "right", face: "right", label: "Derecha", poly: rectPoly(rightX, bodyY, D, H), x: rightX, y: bodyY, w: D, h: H },
      { id: "back", face: "back", label: "Atrás", poly: rectPoly(backX, bodyY, W, H), x: backX, y: bodyY, w: W, h: H },
      {
        id: "dustTL",
        face: null,
        label: "",
        poly: [
          [leftX, bodyY],
          [leftX + D, bodyY],
          [leftX + D - inset, bodyY - dustTop],
          [leftX + inset, bodyY - dustTop],
        ],
      },
      {
        id: "dustTR",
        face: null,
        label: "",
        poly: [
          [rightX, bodyY],
          [rightX + D, bodyY],
          [rightX + D - inset, bodyY - dustTop],
          [rightX + inset, bodyY - dustTop],
        ],
      },
      {
        id: "dustBL",
        face: null,
        label: "",
        poly: [
          [leftX, bodyY + H],
          [leftX + D, bodyY + H],
          [leftX + D - inset, bodyY + H + dustBottom],
          [leftX + inset, bodyY + H + dustBottom],
        ],
      },
      {
        id: "dustBR",
        face: null,
        label: "",
        poly: [
          [rightX, bodyY + H],
          [rightX + D, bodyY + H],
          [rightX + D - inset, bodyY + H + dustBottom],
          [rightX + inset, bodyY + H + dustBottom],
        ],
      },
      {
        id: "top",
        face: "top",
        label: "Tapa",
        poly: [
          [frontX + 8, bodyY - lid],
          [frontX + W - 8, bodyY - lid],
          [frontX + W, bodyY - lid + tuck],
          [frontX + W, bodyY],
          [frontX, bodyY],
          [frontX, bodyY - lid + tuck],
        ],
        x: frontX,
        y: bodyY - lid,
        w: W,
        h: lid,
      },
      {
        id: "bottom",
        face: "bottom",
        label: "Base",
        poly: [
          [frontX, bodyY + H],
          [frontX + W, bodyY + H],
          [frontX + W, bodyY + H + flap],
          [frontX + W - 8, bodyY + H + lid],
          [frontX + 8, bodyY + H + lid],
          [frontX, bodyY + H + flap],
        ],
        x: frontX,
        y: bodyY + H,
        w: W,
        h: lid,
      },
    ];

    const foldLines = [
      [leftX, bodyY, leftX, bodyY + H],
      [frontX, bodyY, frontX, bodyY + H],
      [rightX, bodyY, rightX, bodyY + H],
      [backX, bodyY, backX, bodyY + H],
      [leftX, bodyY, leftX + D, bodyY],
      [rightX, bodyY, rightX + D, bodyY],
      [leftX, bodyY + H, leftX + D, bodyY + H],
      [rightX, bodyY + H, rightX + D, bodyY + H],
      [frontX, bodyY, frontX + W, bodyY],
      [frontX, bodyY + H, frontX + W, bodyY + H],
      [backX, bodyY, backX + W, bodyY],
    ];

    return {
      params: p,
      totalW,
      totalH,
      panels,
      foldLines,
      window: { x: winX, y: winY, w: windowW, h: windowH, r: Math.min(8, windowW / 10, windowH / 10) },
      faces: {
        front: { x: frontX, y: bodyY, w: W, h: H },
        back: { x: backX, y: bodyY, w: W, h: H },
        left: { x: leftX, y: bodyY, w: D, h: H },
        right: { x: rightX, y: bodyY, w: D, h: H },
        top: { x: frontX, y: bodyY - lid, w: W, h: lid },
        bottom: { x: frontX, y: bodyY + H, w: W, h: lid },
      },
    };
  }

  function drawPoly(ctx, poly) {
    ctx.beginPath();
    ctx.moveTo(poly[0][0], poly[0][1]);
    for (let i = 1; i < poly.length; i++) ctx.lineTo(poly[i][0], poly[i][1]);
    ctx.closePath();
  }

  function drawCoverImage(ctx, img, x, y, w, h) {
    if (!img) return;
    const ir = img.width / img.height;
    const r = w / h;
    let dw, dh, dx, dy;
    if (ir > r) {
      dh = h;
      dw = h * ir;
      dx = x - (dw - w) / 2;
      dy = y;
    } else {
      dw = w;
      dh = w / ir;
      dx = x;
      dy = y - (dh - h) / 2;
    }
    ctx.save();
    ctx.beginPath();
    ctx.rect(x, y, w, h);
    ctx.clip();
    ctx.drawImage(img, dx, dy, dw, dh);
    ctx.restore();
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

  function drawWindowCut(ctx, layout, images) {
    let drew = false;
    ["front", "right"].forEach(function (faceName) {
      const img = images && images[faceName];
      const edge = img && img.__windowEdge;
      const face = layout.faces[faceName];
      if (!edge || !face) return;
      ctx.drawImage(edge, face.x, face.y, face.w, face.h);
      drew = true;
    });
    if (!drew && layout.window) {
      const w = layout.window;
      roundRectPath(ctx, w.x, w.y, w.w, w.h, w.r);
      ctx.stroke();
    }
  }

  function drawDieline(ctx, layout, images, opts) {
    const options = opts || {};
    const scale = options.scale || 1;
    const ox = options.ox || 0;
    const oy = options.oy || 0;
    ctx.save();
    ctx.translate(ox, oy);
    ctx.scale(scale, scale);

    const erpColors = global.CajasErpColors ? global.CajasErpColors() : null;
    ctx.fillStyle = erpColors ? erpColors.panel : "#f4efe4";
    layout.panels.forEach((panel) => {
      drawPoly(ctx, panel.poly);
      ctx.fill();
    });

    Object.keys(layout.faces).forEach((face) => {
      const box = layout.faces[face];
      const img = images && images[face];
      if (!img) return;
      ctx.save();
      ctx.beginPath();
      ctx.rect(box.x, box.y, box.w, box.h);
      ctx.clip();
      if (img.__fit === "contain-face") {
        let dx = box.x;
        let dy = box.y;
        let dw = box.w;
        let dh = box.h;
        if (img.__bodyOnly && face === "top") {
          dh = Math.min(box.h, layout.params.depth);
          dy = box.y + box.h - dh;
        } else if (img.__bodyOnly && face === "bottom") {
          dh = Math.min(box.h, layout.params.depth);
        }
        if (face === "bottom" && !img.__prerotated) {
          ctx.translate(dx + dw, dy + dh);
          ctx.rotate(Math.PI);
          ctx.drawImage(img, 0, 0, dw, dh);
        } else {
          ctx.drawImage(img, dx, dy, dw, dh);
        }
      } else {
        drawCoverImage(ctx, img, box.x, box.y, box.w, box.h);
      }
      ctx.restore();
    });

    if (layout.window) {
      const w = layout.window;
      ctx.save();
      roundRectPath(ctx, w.x, w.y, w.w, w.h, w.r);
      ctx.clip();
      ctx.fillStyle = options.windowFill || "rgba(186, 220, 235, 0.28)";
      ctx.fillRect(w.x, w.y, w.w, w.h);
      ["front", "right"].forEach(function (face) {
        const img = images && images[face];
        const box = layout.faces[face];
        if (!img || !img.__figureMask || !box) return;
        ctx.drawImage(img.__figureMask, box.x, box.y, box.w, box.h);
      });
      ctx.restore();
    }

    ctx.lineJoin = "round";
    ctx.lineCap = "round";
    ctx.strokeStyle = options.cutColor || "#c0392b";
    ctx.lineWidth = options.cutWidth || 0.45;
    layout.panels.forEach((panel) => {
      drawPoly(ctx, panel.poly);
      ctx.stroke();
    });
    if (layout.window) {
      ctx.save();
      ctx.setLineDash([]);
      drawWindowCut(ctx, layout, images);
      ctx.restore();
    }

    ctx.strokeStyle = options.foldColor || "#1f6feb";
    ctx.lineWidth = options.foldWidth || 0.7;
    ctx.setLineDash([3.2, 2.2]);
    layout.foldLines.forEach((ln) => {
      ctx.beginPath();
      ctx.moveTo(ln[0], ln[1]);
      ctx.lineTo(ln[2], ln[3]);
      ctx.stroke();
    });
    ctx.setLineDash([]);

    if (options.labels) {
      ctx.fillStyle = "rgba(40,40,40,0.55)";
      ctx.font = "3.2px sans-serif";
      ctx.textAlign = "center";
      ctx.textBaseline = "middle";
      layout.panels.forEach((panel) => {
        if (!panel.label || !panel.w) return;
        ctx.fillText(panel.label, panel.x + panel.w / 2, panel.y + 5);
      });
    }

    ctx.restore();
  }

  global.CajasFunkoDieline = {
    PRESETS,
    normalizeParams,
    resizeParams,
    buildLayout,
    drawDieline,
    drawCoverImage,
  };
})(window);
