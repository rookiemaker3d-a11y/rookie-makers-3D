/* PDF carta a tamaño real: 3 hojas, pestañas copiadas del troquel de referencia. */
(function (global) {
  "use strict";

  const PAGES = {
    a4: { nombre: "A4", w: 210, h: 297 },
    carta: { nombre: "Carta", w: 215.9, h: 279.4 },
    a3: { nombre: "A3", w: 297, h: 420 },
    a2: { nombre: "A2", w: 420, h: 594 },
    a1: { nombre: "A1", w: 594, h: 841 },
    a0: { nombre: "A0", w: 841, h: 1189 },
  };
  const MARGIN = 1.2;
  const DPI = 300;
  const PAD = 0.4;

  function pageSize(page, orientation) {
    if (orientation === "landscape") return { w: page.h, h: page.w };
    return { w: page.w, h: page.h };
  }

  function drawPoly(ctx, poly, px) {
    ctx.beginPath();
    ctx.moveTo(poly[0][0] * px, poly[0][1] * px);
    for (let i = 1; i < poly.length; i++) ctx.lineTo(poly[i][0] * px, poly[i][1] * px);
    ctx.closePath();
  }

  function drawFace(ctx, img, x, y, w, h, px) {
    if (!img) return;
    ctx.save();
    ctx.beginPath();
    ctx.rect(x * px, y * px, w * px, h * px);
    ctx.clip();
    ctx.drawImage(img, x * px, y * px, w * px, h * px);
    ctx.restore();
  }

  function strokePoly(ctx, poly, px) {
    drawPoly(ctx, poly, px);
    ctx.stroke();
  }

  function cubic(p0, p1, p2, p3, steps) {
    const pts = [];
    const n = steps || 14;
    for (let i = 1; i <= n; i++) {
      const t = i / n;
      const u = 1 - t;
      pts.push([
        u * u * u * p0[0] + 3 * u * u * t * p1[0] + 3 * u * t * t * p2[0] + t * t * t * p3[0],
        u * u * u * p0[1] + 3 * u * u * t * p1[1] + 3 * u * t * t * p2[1] + t * t * t * p3[1],
      ]);
    }
    return pts;
  }

  function place(poly, ox, oy) {
    return poly.map(function (p) {
      return [p[0] - ox + PAD, p[1] - oy + PAD];
    });
  }

  function facesOverlap(a, b) {
    return a.x < b.x + b.w - 0.05 && a.x + a.w > b.x + 0.05 && a.y < b.y + b.h - 0.05 && a.y + a.h > b.y + 0.05;
  }

  function buildReferenceSheets(layout) {
    const W = layout.params.width;
    const H = layout.params.height;
    const D = layout.params.depth;

    // Hoja 1: atrás arriba, base debajo. Pestañas de pegado a los lados del atrás y cierre redondeado bajo la base.
    const s1ox = 39.349;
    const s1oy = 6.928;
    const backX = 51.43 - s1ox + PAD;
    const backY = PAD;
    const baseY = backY + H;
    const sheetBack = {
      id: "atras-base",
      orientation: "portrait",
      width: 163.875 - s1ox + PAD * 2,
      height: Math.max(268.977 - s1oy, baseY + D + 12.3) + PAD * 2,
      faces: [
        { key: "back", x: backX, y: backY, w: W, h: H },
        { key: "bottom", x: backX, y: baseY, w: W, h: D },
      ],
      tabs: [
        {
          poly: place(
            [
              [51.43, 7.039],
              [39.348, 14.745],
              [39.349, 149.062],
              [51.428, 156.654],
            ],
            s1ox,
            s1oy
          ),
        },
        {
          poly: place(
            [
              [151.329, 6.928],
              [163.745, 15.089],
              [163.875, 15.346],
              [163.875, 149.56],
              [163.614, 149.303],
              [151.329, 156.786],
            ],
            s1ox,
            s1oy
          ),
        },
        {
          poly: (function () {
            const y0 = baseY + D;
            const left = backX + 0.07;
            const right = backX + W - 0.13;
            const bottom = y0 + 12.21;
            return [[left, y0]]
              .concat(cubic([left, y0], [left + 0.45, y0 + 7.81], [left + 4.58, y0 + 11.84], [left + 12.4, bottom], 14))
              .concat([[right - 12.58, bottom]])
              .concat(cubic([right - 12.58, bottom], [right - 4.71, bottom - 0.28], [right - 0.52, bottom - 4.35], [right, y0], 14));
          })(),
        },
      ],
      folds: [[backX, baseY, backX + W, baseY]],
    };

    // Hoja 2: tapa arriba, frente debajo, lado derecho al lado del frente. Sin solape.
    const s2ox = 7.435;
    const s2oy = 1.502;
    const lidX = PAD;
    const lidY = 13.638 - s2oy + PAD;
    const frontY = lidY + D;
    const rightX = lidX + W;
    const sheetFront = {
      id: "tapa-frente-lado-ventana",
      orientation: "portrait",
      width: 207.257 - s2ox + PAD * 2,
      height: 277.281 - s2oy + PAD * 2,
      faces: [
        { key: "top", x: lidX, y: lidY, w: W, h: D },
        { key: "front", x: lidX, y: frontY, w: W, h: H },
        { key: "right", x: rightX, y: frontY, w: D, h: H },
      ],
      tabs: [
        {
          poly: place(
            [[7.58, 13.758]]
              .concat(cubic([7.58, 13.758], [7.707, 5.828], [11.942, 1.742], [20.287, 1.501], 14))
              .concat([[97.74, 1.502]])
              .concat(cubic([97.739, 1.502], [104.849, 2.757], [108.091, 6.803], [107.465, 13.639], 14)),
            s2ox,
            s2oy
          ),
        },
        {
          poly: place(
            [
              [107.331, 113.683],
              [115.916, 105.939],
              [116.009, 105.94],
              [118.612, 94.925],
              [199.717, 94.923],
              [205.578, 106.334],
              [205.578, 113.705],
            ],
            s2ox,
            s2oy
          ),
        },
        {
          poly: place(
            [
              [107.332, 263.548],
              [118.614, 270.155],
              [121.389, 277.171],
              [199.685, 277.281],
              [205.399, 268.055],
              [205.4, 263.472],
            ],
            s2ox,
            s2oy
          ),
        },
      ],
      folds: [
        [lidX, frontY, lidX + W, frontY],
        [rightX, frontY, rightX, frontY + H],
      ],
    };

    // Hoja 3: lado izquierdo. Pestañas arriba, abajo y a la derecha, con el perfil del troquel.
    const s3ox = 16.871;
    const s3oy = 17.501;
    const sideX = PAD;
    const sideY = 34.087 - s3oy + PAD;
    const sheetSide = {
      id: "otro-lado",
      orientation: "landscape",
      width: 127.706 - s3ox + PAD * 2,
      height: 203.521 - s3oy + PAD * 2,
      faces: [{ key: "left", x: sideX, y: sideY, w: D, h: H }],
      tabs: [
        {
          poly: place(
            [
              [18.395, 34.193],
              [18.395, 28.656],
              [24.511, 17.633],
              [24.13, 17.501],
              [102.695, 17.633],
              [105.481, 26.116],
              [116.8, 34.102],
            ],
            s3ox,
            s3oy
          ),
        },
        {
          poly: place(
            [
              [17.736, 184.969],
              [17.736, 191.404],
              [24.153, 203.204],
              [24.156, 203.521],
              [105.126, 203.206],
              [107.799, 191.884],
              [116.058, 185.089],
            ],
            s3ox,
            s3oy
          ),
        },
        {
          poly: place(
            [
              [116.919, 34.216],
              [127.659, 37.58],
              [127.658, 181.385],
              [127.706, 181.383],
              [116.966, 183.93],
            ],
            s3ox,
            s3oy
          ),
        },
      ],
      folds: [],
    };

    [sheetBack, sheetFront, sheetSide].forEach(function (sheet) {
      for (let i = 0; i < sheet.faces.length; i++) {
        for (let j = i + 1; j < sheet.faces.length; j++) {
          if (facesOverlap(sheet.faces[i], sheet.faces[j])) {
            throw new Error("Las caras se pisan en " + sheet.id);
          }
        }
      }
    });

    return [sheetBack, sheetFront, sheetSide];
  }

  // Mapea los tramos del troquel estándar a las nuevas medidas.
  // Las pestañas conservan su profundidad y siguen unidas a su cara.
  function axisMap(segments) {
    return function (v) {
      let offset = 0;
      for (let i = 0; i < segments.length; i++) {
        const s = segments[i];
        if (v <= s[0]) return v + offset;
        if (v <= s[0] + s[1]) return s[0] + offset + (v - s[0]) * s[2] / s[1];
        offset += s[2] - s[1];
      }
      return v + offset;
    };
  }

  function isStandard(p) {
    return p.width === 100 && p.height === 150 && p.depth === 100;
  }

  function buildSheets(layout) {
    const W = layout.params.width;
    const H = layout.params.height;
    const D = layout.params.depth;
    if (isStandard(layout.params)) return buildReferenceSheets(layout);

    const sheets = buildReferenceSheets({ params: { width: 100, height: 150, depth: 100 } });
    const back = sheets[0].faces[0];
    const lid = sheets[1].faces[0];
    const side = sheets[2].faces[0];
    const maps = [
      [
        axisMap([[back.x, 100, W]]),
        axisMap([[back.y, 150, H], [back.y + 150, 100, D]]),
      ],
      [
        axisMap([[lid.x, 100, W], [lid.x + 100, 100, D]]),
        axisMap([[lid.y, 100, D], [lid.y + 100, 150, H]]),
      ],
      [
        axisMap([[side.x, 100, D]]),
        axisMap([[side.y, 150, H]]),
      ],
    ];

    sheets.forEach(function (sheet, index) {
      const mx = maps[index][0];
      const my = maps[index][1];
      sheet.faces = sheet.faces.map(function (f) {
        const x = mx(f.x);
        const y = my(f.y);
        return { key: f.key, x: x, y: y, w: mx(f.x + f.w) - x, h: my(f.y + f.h) - y };
      });
      sheet.tabs = sheet.tabs.map(function (tab) {
        return { poly: tab.poly.map(function (pt) { return [mx(pt[0]), my(pt[1])]; }) };
      });
      sheet.folds = sheet.folds.map(function (ln) {
        return [mx(ln[0]), my(ln[1]), mx(ln[2]), my(ln[3])];
      });
      let maxX = 0;
      let maxY = 0;
      sheet.faces.forEach(function (f) {
        maxX = Math.max(maxX, f.x + f.w);
        maxY = Math.max(maxY, f.y + f.h);
      });
      sheet.tabs.forEach(function (tab) {
        tab.poly.forEach(function (pt) {
          maxX = Math.max(maxX, pt[0]);
          maxY = Math.max(maxY, pt[1]);
        });
      });
      sheet.width = maxX + PAD;
      sheet.height = maxY + PAD;
    });
    return sheets;
  }

  function sheetPage(sheet, layout, pageKey) {
    if (isStandard(layout.params)) {
      const size = pageSize(PAGES.carta, sheet.orientation);
      return { nombre: PAGES.carta.nombre, w: size.w, h: size.h, orientation: sheet.orientation, format: "letter" };
    }
    const preferred = PAGES[pageKey] ? pageKey : "carta";
    const keys = [preferred];
    ["carta", "a3", "a2", "a1", "a0"].forEach(function (key) {
      if (keys.indexOf(key) < 0) keys.push(key);
    });
    const formats = { carta: "letter", a4: "a4", a3: "a3", a2: "a2", a1: "a1", a0: "a0" };
    const other = sheet.orientation === "landscape" ? "portrait" : "landscape";
    for (let i = 0; i < keys.length; i++) {
      const key = keys[i];
      const orientations = [sheet.orientation, other];
      for (let j = 0; j < orientations.length; j++) {
        const orientation = orientations[j];
        const size = pageSize(PAGES[key], orientation);
        if (sheet.width + MARGIN * 2 <= size.w + 0.01 && sheet.height + MARGIN * 2 <= size.h + 0.01) {
          return { nombre: PAGES[key].nombre, w: size.w, h: size.h, orientation: orientation, format: formats[key] };
        }
      }
    }
    const w = Math.ceil(sheet.width + 10);
    const h = Math.ceil(sheet.height + 10);
    return {
      nombre: "Tamaño personalizado",
      w: w,
      h: h,
      orientation: w > h ? "landscape" : "portrait",
      format: [Math.min(w, h), Math.max(w, h)],
    };
  }

  function fits(sheet, page) {
    const size = pageSize(page, sheet.orientation);
    return sheet.width + MARGIN * 2 <= size.w + 0.01 && sheet.height + MARGIN * 2 <= size.h + 0.01;
  }

  function renderSheet(sheet, layout, images, maxPixels) {
    let px = DPI / 25.4;
    if (!isStandard(layout.params)) {
      const limit = maxPixels || 16000000;
      px = Math.min(px, Math.sqrt(limit / (sheet.width * sheet.height)), 16000 / sheet.width, 16000 / sheet.height);
    }
    const canvas = document.createElement("canvas");
    canvas.width = Math.ceil(sheet.width * px);
    canvas.height = Math.ceil(sheet.height * px);
    const ctx = canvas.getContext("2d");
    ctx.fillStyle = "#ffffff";
    ctx.fillRect(0, 0, canvas.width, canvas.height);

    sheet.tabs.forEach(function (tab) {
      ctx.fillStyle = "#ffffff";
      drawPoly(ctx, tab.poly, px);
      ctx.fill();
    });

    sheet.faces.forEach(function (face) {
      const img = images[face.key] || images[face.key === "top" ? "lid" : face.key];
      ctx.fillStyle = "#ffffff";
      ctx.fillRect(face.x * px, face.y * px, face.w * px, face.h * px);
      drawFace(ctx, img, face.x, face.y, face.w, face.h, px);
      if (img && img.__windowEdge) {
        ctx.save();
        ctx.beginPath();
        ctx.rect(face.x * px, face.y * px, face.w * px, face.h * px);
        ctx.clip();
        ctx.drawImage(img.__windowEdge, face.x * px, face.y * px, face.w * px, face.h * px);
        ctx.restore();
      }
    });

    ctx.strokeStyle = "#222";
    ctx.lineWidth = Math.max(isStandard(layout.params) ? 1 : 2, 0.25 * px);
    ctx.lineJoin = "round";
    ctx.lineCap = "round";
    sheet.tabs.forEach(function (tab) {
      strokePoly(ctx, tab.poly, px);
    });
    sheet.faces.forEach(function (face) {
      ctx.strokeRect(face.x * px, face.y * px, face.w * px, face.h * px);
    });
    ctx.strokeStyle = "#1f6feb";
    ctx.setLineDash([3 * px * 0.3, 2 * px * 0.3]);
    (sheet.folds || []).forEach(function (ln) {
      ctx.beginPath();
      ctx.moveTo(ln[0] * px, ln[1] * px);
      ctx.lineTo(ln[2] * px, ln[3] * px);
      ctx.stroke();
    });
    ctx.setLineDash([]);
    canvas.__sheet = sheet;
    canvas.__px = px;
    return canvas;
  }

  async function exportPdf(opts) {
    const jsPDF = global.jspdf && global.jspdf.jsPDF;
    if (!jsPDF) throw new Error("No se cargó el generador de PDF.");
    const layout = opts.layout;
    const images = opts.images || {};
    const page = PAGES.carta;
    const sheets = buildSheets(layout);
    const standard = isStandard(layout.params);
    const blocked = standard ? sheets.filter(function (sheet) {
      return !fits(sheet, page);
    }) : [];
    if (blocked.length) {
      const names = blocked
        .map(function (sheet) {
          const size = pageSize(page, sheet.orientation);
          return sheet.id + " (" + sheet.width.toFixed(1) + " × " + sheet.height.toFixed(1) + " mm en hoja " + size.w + " × " + size.h + " mm)";
        })
        .join("; ");
      const err = new Error("La pieza no cabe en carta con margen de 1.2 mm. No se escaló: " + names);
      err.code = "NO_FIT";
      throw err;
    }

    const pages = sheets.map(function (sheet) { return sheetPage(sheet, layout, opts.pageKey); });
    const doc = new jsPDF({
      unit: "mm",
      format: pages[0].format,
      orientation: standard ? "portrait" : pages[0].orientation === "landscape" ? "l" : "p",
      compress: true,
    });
    sheets.forEach(function (sheet, index) {
      const size = pages[index];
      if (index > 0) doc.addPage(size.format, size.orientation === "landscape" ? "l" : "p");
      const canvas = renderSheet(sheet, layout, images);
      const x = (size.w - sheet.width) / 2;
      const y = (size.h - sheet.height) / 2;
      doc.addImage(canvas.toDataURL("image/png"), "PNG", x, y, sheet.width, sheet.height);
      if (!standard) {
        canvas.width = 0;
        canvas.height = 0;
      }
    });

    const filename =
      "caja-funko-" +
      Math.round(layout.params.width) +
      "x" +
      Math.round(layout.params.height) +
      "x" +
      Math.round(layout.params.depth) +
      ".pdf";
    if (opts.download !== false) doc.save(filename);
    return {
      filename: filename,
      pages: sheets.length,
      orientation: "mixed",
      page: Array.from(new Set(pages.map(function (pg) { return pg.nombre; }))).join(", "),
      widthMm: pages[0].w,
      heightMm: pages[0].h,
      sheets: sheets.map(function (s, i) {
        return { id: s.id, w: s.width, h: s.height, orientation: pages[i].orientation, page: pages[i].nombre, pageW: pages[i].w, pageH: pages[i].h };
      }),
      blob: doc.output("blob"),
    };
  }

  global.CajasFunkoPdf = { PAGES, exportPdf, buildSheets, fits, renderSheet, sheetPage };
})(window);
