(function () {
  "use strict";

  const Dieline = window.CajasFunkoDieline;
  const Artwork = window.CajasFunkoArtwork;

  const state = {
    preset: "estandar",
    params: Object.assign({}, Dieline.PRESETS.estandar),
    imageEls: {},
    art: {
      character: null,
      bounds: null,
      bgLeft: null,
      bgRight: null,
      bgBack: null,
      logoBox: null,
      logoBrand: null,
      name: "",
      number: "",
      backText: "",
      warning: "ADVERTENCIA: peligro de asfixia. Piezas pequeñas. No es para menores de 3 años.",
      character2: null,
      character2Name: "",
      faceImages: {},
      faceNames: {},
      principalColor: "#3ec4e0",
      marcoColor: "#1c5fa4",
      franjaColor: "#3ec4e0",
      franjaLinked: true,
      baseColor: "#163a6b",
      backColor: "#3ec4e0",
      transforms: {
        character: { x: 0, y: 0, zoom: 1 },
        bgLeft: { x: 0, y: 0, zoom: 1 },
      },
      faceAdjust: {
        front: { x: 0, y: 0, zoom: 1 },
        right: { x: 0, y: 0, zoom: 1 },
        left: { x: 0, y: 0, zoom: 1 },
        leftBg: { x: 0, y: 0, zoom: 1 },
        back: { x: 0, y: 0, zoom: 1 },
        back2: { x: 0, y: 0, zoom: 1 },
        top: { x: 0, y: 0, zoom: 1 },
        bottom: { x: 0, y: 0, zoom: 1 },
      },
    },
    adjustTarget: "front",
    faceSelected: false,
    showGuides: true,
    view: "2d",
    sheetIndex: 0,
    stl: null,
    stlName: "",
    stlPlace: "inside",
    pageKey: "carta",
    panX: 0,
    panY: 0,
    zoom: 1,
  };

  let preview3d = null;
  let layout = Dieline.buildLayout(state.params);
  const undoStack = [];
  const redoStack = [];
  let fitZoom = 1;

  const $ = (id) => document.getElementById(id);

  function setStatus(msg) {
    $("statusLine").textContent = msg;
  }

  const DIMENSION_INPUTS = {
    widthMm: "width",
    heightMm: "height",
    depthMm: "depth",
    windowW: "windowW",
    windowH: "windowH",
    flapMm: "flap",
    glueMm: "glue",
  };

  const FACE_AXES = {
    front: ["width", "height"],
    back: ["width", "height"],
    left: ["depth", "height"],
    right: ["depth", "height"],
    top: ["width", "depth"],
    bottom: ["width", "depth"],
  };
  const SIZE_FACE_NAMES = {
    front: "Frente",
    left: "Lado izquierdo",
    right: "Lado derecho",
    back: "Atrás",
    top: "Tapa",
    bottom: "Base",
  };
  const DIMENSION_LIMITS = {
    width: [30, 600],
    height: [30, 800],
    depth: [20, 500],
  };

  function readInputs() {
    const raw = Object.assign({}, state.params);
    Object.keys(DIMENSION_INPUTS).forEach(function (id) {
      const value = $(id).value;
      if (value !== "" && Number.isFinite(Number(value))) raw[DIMENSION_INPUTS[id]] = value;
    });
    state.params = Dieline.normalizeParams(raw);
    layout = Dieline.buildLayout(state.params);
  }

  function writeInputs(keepFocus) {
    const p = Dieline.normalizeParams(state.params);
    Object.keys(DIMENSION_INPUTS).forEach(function (id) {
      if (keepFocus && document.activeElement === $(id)) return;
      $(id).value = p[DIMENSION_INPUTS[id]];
    });
    state.params = p;
  }

  function sizeFace() {
    return FACE_AXES[state.adjustTarget] ? state.adjustTarget : "front";
  }

  function shapeChanges(changes, axis) {
    const next = Object.assign({}, changes);
    if (state.params.shape === "cuadrada" && (axis === "width" || axis === "depth")) {
      const value = Math.min(500, Math.max(30, Number(changes[axis])));
      next.width = value;
      next.depth = value;
    }
    return next;
  }

  function syncSizeControls() {
    if (!$("customFaceSize")) return;
    const p = state.params;
    const custom = state.preset === "custom";
    $("customFaceSize").hidden = !custom;
    const preset = Dieline.PRESETS[state.preset];
    const shape = custom ? p.shape : preset && preset.shape;
    let note = "";
    if (state.preset === "estandar") {
      note = "Caja estándar de 100 × 150 × 100 mm.";
    } else if (shape === "alargada") {
      note = "Caja alargada: el ancho aumenta en los lados izquierdo y derecho. El alto aumenta en frente, atrás y ambos lados. La tapa y la base acompañan a los lados.";
    } else if (shape === "cuadrada") {
      note = "Caja cuadrada: frente, atrás y ambos lados tienen el mismo ancho. Todas las caras aumentan de tamaño.";
    } else if (custom) {
      note = "Selecciona una cara aquí o en el plano para cambiar sus medidas.";
    } else {
      note = "Las caras, la ventana y las pestañas se adaptan al tamaño de esta plantilla.";
    }
    $("presetNote").textContent = note;

    const face = sizeFace();
    const axes = FACE_AXES[face];
    $("sizeFaceSelect").value = face;
    $("customShape").value = p.shape || "libre";
    ["faceWidthMm", "faceHeightMm"].forEach(function (id, i) {
      const input = $(id);
      const limits = DIMENSION_LIMITS[axes[i]];
      input.min = limits[0];
      input.max = limits[1];
      if (document.activeElement !== input) input.value = p[axes[i]];
    });
    const notes = {
      front: "El ancho también cambia el atrás, la tapa y la base. El alto cambia frente, atrás y ambos lados.",
      back: "El ancho también cambia el frente, la tapa y la base. El alto cambia frente, atrás y ambos lados.",
      left: "El ancho también cambia el lado derecho y el fondo de la tapa y la base. El alto cambia frente, atrás y ambos lados.",
      right: "El ancho también cambia el lado izquierdo y el fondo de la tapa y la base. El alto cambia frente, atrás y ambos lados.",
      top: "La tapa mide lo mismo que la base. Su ancho corresponde al frente y su alto al fondo de los lados, sin contar la pestaña.",
      bottom: "La base mide lo mismo que la tapa. Su ancho corresponde al frente y su alto al fondo de los lados, sin contar la pestaña.",
    };
    $("faceSizeNote").textContent =
      SIZE_FACE_NAMES[face] + ": " + p[axes[0]] + " × " + p[axes[1]] + " mm. " +
      (p.shape === "cuadrada"
        ? "En la caja cuadrada, el ancho y el fondo cambian juntos."
        : notes[face]);
  }

  function applyPreset(id) {
    const preset = Dieline.PRESETS[id] || Dieline.PRESETS.estandar;
    state.preset = preset.id;
    if (id !== "custom") {
      state.params = {
        width: preset.width,
        height: preset.height,
        depth: preset.depth,
        windowW: preset.windowW,
        windowH: preset.windowH,
        windowLeft: preset.windowLeft,
        windowTop: preset.windowTop,
        flap: preset.flap,
        tuck: preset.tuck,
        glue: preset.glue,
        dustTop: preset.dustTop,
        dustBottom: preset.dustBottom,
        dustSide: preset.dustSide,
      };
      if (preset.shape) state.params.shape = preset.shape;
    }
    $("presetSelect").value = state.preset;
    writeInputs();
    refresh();
    if (id === "custom" && $("sizeFaceSelect")) {
      selectFace(sizeFace());
    }
  }

  function fit2d() {
    const canvas = $("view2d");
    const wrap = canvas.parentElement;
    const pad = 28;
    const zx = (wrap.clientWidth - pad * 2) / layout.totalW;
    const zy = (wrap.clientHeight - pad * 2) / layout.totalH;
    var fitted = Math.min(zx, zy);
    state.zoom = document.documentElement.classList.contains("erp-theme")
      ? Math.max(0.01, fitted)
      : Math.max(0.4, fitted);
    fitZoom = state.zoom;
    state.panX = (wrap.clientWidth - layout.totalW * state.zoom) / 2;
    state.panY = (wrap.clientHeight - layout.totalH * state.zoom) / 2;
    updatePlanZoomLabel();
  }

  function updatePlanZoomLabel() {
    if (!$("planZoomLabel")) return;
    const pct = fitZoom ? Math.round((state.zoom / fitZoom) * 100) : 100;
    $("planZoomLabel").textContent = pct + "%";
  }

  function draw2d() {
    const canvas = $("view2d");
    const wrap = canvas.parentElement;
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    canvas.width = Math.max(1, Math.floor(wrap.clientWidth * dpr));
    canvas.height = Math.max(1, Math.floor(wrap.clientHeight * dpr));
    canvas.style.width = wrap.clientWidth + "px";
    canvas.style.height = wrap.clientHeight + "px";
    const ctx = canvas.getContext("2d");
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    const erpColors = window.CajasErpColors ? window.CajasErpColors() : null;
    ctx.fillStyle = erpColors ? erpColors.canvas : "#d9d1c3";
    ctx.fillRect(0, 0, wrap.clientWidth, wrap.clientHeight);
    Dieline.drawDieline(ctx, layout, state.imageEls, {
      scale: state.zoom,
      ox: state.panX,
      oy: state.panY,
      labels: state.showGuides,
    });
    if (state.faceSelected && layout.faces[state.adjustTarget]) {
      const box = layout.faces[state.adjustTarget];
      ctx.save();
      ctx.strokeStyle = erpColors ? erpColors.select : "#e08a2c";
      ctx.lineWidth = 3;
      ctx.strokeRect(state.panX + box.x * state.zoom, state.panY + box.y * state.zoom, box.w * state.zoom, box.h * state.zoom);
      ctx.restore();
    }
    updatePlanZoomLabel();
    $("sheetSize").textContent =
      layout.totalW.toFixed(1) + " × " + layout.totalH.toFixed(1) + " mm";
    $("boxSizeLabel").textContent =
      state.params.width + " × " + state.params.height + " × " + state.params.depth + " mm";
  }

  function readArtFields() {
    state.art.name = ($("boxName").value || "").trim();
    state.art.number = ($("boxNumber").value || "").trim();
    state.art.backText = ($("backText").value || "").trim();
    if ($("warningText")) state.art.warning = ($("warningText").value || "").trim();
    if ($("principalColor")) {
      state.art.principalColor = $("principalColor").value || "#3ec4e0";
      state.art.backColor = state.art.principalColor;
    }
    if ($("marcoColor")) state.art.marcoColor = $("marcoColor").value || "#1c5fa4";
    if ($("franjaColor")) state.art.franjaColor = $("franjaColor").value || state.art.principalColor;
    if ($("baseColor")) state.art.baseColor = $("baseColor").value || "#163a6b";
    if ($("character2Label")) state.art.character2Name = ($("character2Label").value || "").trim();
  }

  function rebuildFaces() {
    readArtFields();
    const faces = Artwork.composeAll(layout, state.art);
    Object.keys(faces).forEach(function (key) {
      faces[key].__fit = "contain-face";
    });
    state.imageEls = faces;
  }

  function refresh() {
    const before = layout;
    readInputs();
    if (
      before &&
      (before.totalW !== layout.totalW || before.totalH !== layout.totalH) &&
      $("view2d").parentElement.clientWidth
    ) {
      fit2d();
    }
    syncSizeControls();
    rebuildFaces();
    if (state.view === "partes") drawPartes();
    else if (state.view === "2d") draw2d();
    if (preview3d) {
      preview3d.setBox(state.params, state.imageEls, layout);
      if (state.stl) preview3d.setStl(state.stl, state.stlPlace);
    }
    persist();
    updateThumbs();
  }

  function persist() {
    try {
      localStorage.setItem(
        "cajas-funko-params-pdf",
        JSON.stringify({
          preset: state.preset,
          params: state.params,
          pageKey: state.pageKey,
          name: state.art.name,
          number: state.art.number,
          backText: state.art.backText,
          warning: state.art.warning,
          character2Name: state.art.character2Name,
          principalColor: state.art.principalColor,
          marcoColor: state.art.marcoColor,
          franjaColor: state.art.franjaColor,
          franjaLinked: state.art.franjaLinked,
          baseColor: state.art.baseColor,
          faceAdjust: state.art.faceAdjust,
        })
      );
      saveArtImages();
    } catch (e) {}
  }

  function restore() {
    try {
      const raw = localStorage.getItem("cajas-funko-params-pdf");
      if (!raw) return;
      const data = JSON.parse(raw);
      if (data.preset) state.preset = data.preset;
      if (data.params) state.params = data.params;
      if (data.pageKey) state.pageKey = data.pageKey;
      if (data.name) state.art.name = data.name;
      if (data.number) state.art.number = data.number;
      if (data.backText) state.art.backText = data.backText;
      if (data.warning) state.art.warning = data.warning;
      if (data.character2Name) state.art.character2Name = data.character2Name;
      if (data.principalColor) state.art.principalColor = data.principalColor;
      if (data.marcoColor) state.art.marcoColor = data.marcoColor;
      if (data.franjaColor) state.art.franjaColor = data.franjaColor;
      if (typeof data.franjaLinked === "boolean") state.art.franjaLinked = data.franjaLinked;
      if (data.baseColor) state.art.baseColor = data.baseColor;
      if (data.faceAdjust) state.art.faceAdjust = isolateFaceAdjust(Object.assign({}, state.art.faceAdjust, data.faceAdjust));
    } catch (e) {}
  }

  function imageSrc(img) {
    if (!img) return "";
    if (img.__canvas) return img.__canvas.toDataURL("image/png");
    return img.src || "";
  }

  function openArtDb() {
    return new Promise(function (resolve, reject) {
      const req = indexedDB.open("cajas-funko-art", 1);
      req.onupgradeneeded = function () {
        req.result.createObjectStore("art");
      };
      req.onsuccess = function () {
        resolve(req.result);
      };
      req.onerror = function () {
        reject(req.error);
      };
    });
  }

  function saveArtImages() {
    openArtDb()
      .then(function (db) {
        const payload = {
          character: imageSrc(state.art.character),
          character2: imageSrc(state.art.character2),
          bgLeft: imageSrc(state.art.bgLeft),
          logoBox: imageSrc(state.art.logoBox),
          logoBrand: imageSrc(state.art.logoBrand),
          characterName: $("characterName") ? $("characterName").textContent : "",
          character2File: $("character2Name") ? $("character2Name").textContent : "",
          bgLeftName: $("bgLeftName") ? $("bgLeftName").textContent : "",
          logoBoxName: $("logoBoxName") ? $("logoBoxName").textContent : "",
          logoBrandName: $("logoBrandName") ? $("logoBrandName").textContent : "",
          faceImages: {},
          faceNames: state.art.faceNames || {},
        };
        Object.keys(state.art.faceImages || {}).forEach(function (key) {
          payload.faceImages[key] = imageSrc(state.art.faceImages[key]);
        });
        const tx = db.transaction("art", "readwrite");
        tx.objectStore("art").put(payload, "session");
      })
      .catch(function () {});
  }

  function loadArtImages() {
    return openArtDb().then(function (db) {
      return new Promise(function (resolve) {
        const tx = db.transaction("art", "readonly");
        const req = tx.objectStore("art").get("session");
        req.onsuccess = function () {
          resolve(req.result || null);
        };
        req.onerror = function () {
          resolve(null);
        };
      });
    });
  }

  async function restoreArtImages() {
    const data = await loadArtImages().catch(function () {
      return null;
    });
    if (!data) return;
    async function take(src) {
      if (!src) return null;
      return Artwork.loadImage(src);
    }
    state.art.character = await take(data.character);
    if (state.art.character) {
      state.art.character.__sourceW = state.art.character.width;
      state.art.character.__sourceH = state.art.character.height;
    }
    state.art.character2 = await take(data.character2);
    state.art.bgLeft = await take(data.bgLeft);
    state.art.logoBox = await take(data.logoBox);
    state.art.logoBrand = await take(data.logoBrand);
    state.art.faceImages = {};
    const faces = data.faceImages || {};
    for (const key of Object.keys(faces)) {
      state.art.faceImages[key] = await take(faces[key]);
    }
    state.art.faceNames = data.faceNames || {};
    if (data.characterName && $("characterName")) $("characterName").textContent = data.characterName;
    if (data.character2File && $("character2Name")) $("character2Name").textContent = data.character2File;
    if (data.bgLeftName && $("bgLeftName")) $("bgLeftName").textContent = data.bgLeftName;
    if (data.logoBoxName && $("logoBoxName")) $("logoBoxName").textContent = data.logoBoxName;
    if (data.logoBrandName && $("logoBrandName")) $("logoBrandName").textContent = data.logoBrandName;
  }

  function setView(view) {
    state.view = view;
    $("view2dWrap").hidden = view !== "2d";
    $("viewPartesWrap").hidden = view !== "partes";
    $("view3dWrap").hidden = view !== "3d";
    $("btnView2d").classList.toggle("is-on", view === "2d");
    $("btnViewPartes").classList.toggle("is-on", view === "partes");
    $("btnView3d").classList.toggle("is-on", view === "3d");
    if (view === "3d") {
      if (!preview3d) preview3d = new window.CajasFunkoPreview3D($("view3d"));
      preview3d.resize();
      preview3d.autoRotate = true;
      preview3d.setBox(state.params, state.imageEls, layout);
      if (state.stl) preview3d.setStl(state.stl, state.stlPlace);
    } else if (view === "partes") {
      drawPartes();
    } else {
      draw2d();
    }
  }

  function currentSheet() {
    const sheets = window.CajasFunkoPdf.buildSheets(layout);
    return sheets[state.sheetIndex] || sheets[0];
  }

  function drawPartes() {
    const canvas = $("viewPartes");
    const wrap = canvas.parentElement;
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    canvas.width = Math.max(1, Math.floor(wrap.clientWidth * dpr));
    canvas.height = Math.max(1, Math.floor(wrap.clientHeight * dpr));
    canvas.style.width = wrap.clientWidth + "px";
    canvas.style.height = wrap.clientHeight + "px";
    const ctx = canvas.getContext("2d");
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    const erpColors = window.CajasErpColors ? window.CajasErpColors() : null;
    ctx.fillStyle = erpColors ? erpColors.canvas : "#d9d1c3";
    ctx.fillRect(0, 0, wrap.clientWidth, wrap.clientHeight);
    const sheet = currentSheet();
    const page = window.CajasFunkoPdf.sheetPage(sheet, layout, state.pageKey);
    const rendered = window.CajasFunkoPdf.renderSheet(sheet, layout, state.imageEls, 4000000);
    if ($("partesHint")) {
      $("partesHint").textContent = "Hoja " + page.nombre + " a tamaño real · pulsa una cara para editarla";
    }
    const pad = 36;
    const scale = Math.min((wrap.clientWidth - pad * 2) / page.w, (wrap.clientHeight - pad * 2) / page.h);
    const ox = (wrap.clientWidth - page.w * scale) / 2;
    const oy = (wrap.clientHeight - page.h * scale) / 2;
    ctx.fillStyle = "#ffffff";
    ctx.fillRect(ox, oy, page.w * scale, page.h * scale);
    const sx = ox + ((page.w - sheet.width) / 2) * scale;
    const sy = oy + ((page.h - sheet.height) / 2) * scale;
    ctx.drawImage(rendered, 0, 0, rendered.width, rendered.height, sx, sy, sheet.width * scale, sheet.height * scale);
    if (state.params.width !== 100 || state.params.height !== 150 || state.params.depth !== 100) {
      // Redibuja los contornos a la resolución de la pantalla para que las pestañas se vean completas.
      ctx.save();
      ctx.strokeStyle = "#222";
      ctx.lineWidth = 1;
      ctx.lineJoin = "round";
      sheet.tabs.forEach(function (tab) {
        ctx.beginPath();
        tab.poly.forEach(function (pt, i) {
          const x = sx + pt[0] * scale;
          const y = sy + pt[1] * scale;
          if (i === 0) ctx.moveTo(x, y);
          else ctx.lineTo(x, y);
        });
        ctx.closePath();
        ctx.stroke();
      });
      ctx.restore();
    }
    if (state.faceSelected) {
      const hit = sheet.faces.find(function (face) {
        return face.key === state.adjustTarget || (state.adjustTarget === "top" && face.key === "top");
      });
      if (hit) {
        ctx.strokeStyle = erpColors ? erpColors.select : "#e08a2c";
        ctx.lineWidth = 3;
        ctx.strokeRect(sx + hit.x * scale, sy + hit.y * scale, hit.w * scale, hit.h * scale);
      }
    }
    canvas.__partes = { sheet: sheet, scale: scale, sx: sx, sy: sy };
    ["sheetBtn1", "sheetBtn2", "sheetBtn3"].forEach(function (id, idx) {
      if ($(id)) $(id).classList.toggle("is-on", state.sheetIndex === idx);
    });
    $("sheetSize").textContent = sheet.width.toFixed(1) + " × " + sheet.height.toFixed(1) + " mm";
  }

  const FACE_LABELS = { front: "Frente", left: "Izq.", right: "Der.", back: "Atrás", top: "Tapa", bottom: "Base" };

  const FACE_ADJUST_KEYS = ["front", "right", "left", "leftBg", "back", "back2", "top", "bottom"];
  let syncingAdjust = false;

  function cloneAdjust(src) {
    const t = src || {};
    return {
      x: Number(t.x) || 0,
      y: Number(t.y) || 0,
      zoom: Math.min(4, Math.max(0.1, Number(t.zoom) || 1)),
    };
  }

  function isolateFaceAdjust(src) {
    const out = {};
    const input = src || {};
    FACE_ADJUST_KEYS.forEach(function (key) {
      out[key] = cloneAdjust(input[key]);
    });
    Object.keys(input).forEach(function (key) {
      if (!out[key]) out[key] = cloneAdjust(input[key]);
    });
    return out;
  }

  function selectFace(face) {
    if (!face) {
      state.faceSelected = false;
      document.querySelectorAll("#faceBtns [data-face]").forEach(function (btn) {
        btn.classList.remove("is-on");
      });
      if ($("faceControls")) $("faceControls").hidden = true;
      if ($("faceEditNote")) $("faceEditNote").textContent = "Ninguna cara seleccionada. Arrastra el plano para moverlo.";
      if ($("planHint")) $("planHint").textContent = "Arrastra para mover · rueda o pellizco para acercar";
      if (state.view === "partes") drawPartes();
      else if (state.view === "2d") draw2d();
      return;
    }
    state.adjustTarget = face;
    state.faceSelected = true;
    document.querySelectorAll("#faceBtns [data-face]").forEach(function (btn) {
      btn.classList.toggle("is-on", btn.getAttribute("data-face") === face);
    });
    if ($("faceControls")) $("faceControls").hidden = false;
    writeAdjustInputs();
    if ($("faceEditNote")) $("faceEditNote").textContent = "Editando: " + (FACE_LABELS[face] || face) + ". Arrastra la foto, la rueda hace zoom y el doble clic centra.";
    if ($("planHint")) $("planHint").textContent = "Cara seleccionada: arrastra la foto · rueda zoom · doble clic centra";
    syncSizeControls();
    if (state.view === "partes") drawPartes();
    else if (state.view === "2d") draw2d();
  }

  function faceAtDieline(mx, my) {
    const names = ["front", "right", "left", "back", "top", "bottom"];
    for (let i = 0; i < names.length; i++) {
      const box = layout.faces[names[i]];
      if (mx >= box.x && mx <= box.x + box.w && my >= box.y && my <= box.y + box.h) return names[i];
    }
    return null;
  }

  function planPoint(canvas, e) {
    const rect = canvas.getBoundingClientRect();
    return {
      mx: (e.clientX - rect.left - state.panX) / state.zoom,
      my: (e.clientY - rect.top - state.panY) / state.zoom,
    };
  }

  function bindPanZoom() {
    const canvas = $("view2d");
    let drag = null;
    canvas.addEventListener("pointerdown", function (e) {
      canvas.setPointerCapture(e.pointerId);
      const pt = planPoint(canvas, e);
      const hit = faceAtDieline(pt.mx, pt.my);
      const movePhoto = state.faceSelected && hit === state.adjustTarget;
      if (movePhoto) pushUndo();
      drag = {
        x: e.clientX,
        y: e.clientY,
        panX: state.panX,
        panY: state.panY,
        movePhoto: movePhoto,
        ax: currentAdjust().x,
        ay: currentAdjust().y,
      };
    });
    canvas.addEventListener("pointermove", function (e) {
      if (!drag) return;
      if (drag.movePhoto) {
        const t = currentAdjust();
        t.x = drag.ax + (e.clientX - drag.x) / state.zoom;
        t.y = drag.ay + (e.clientY - drag.y) / state.zoom;
        writeAdjustInputs();
        refresh();
        return;
      }
      state.panX = drag.panX + (e.clientX - drag.x);
      state.panY = drag.panY + (e.clientY - drag.y);
      draw2d();
    });
    canvas.addEventListener("pointerup", function (e) {
      if (drag && Math.hypot(e.clientX - drag.x, e.clientY - drag.y) < 5) {
        const pt = planPoint(canvas, e);
        const hit = faceAtDieline(pt.mx, pt.my);
        if (hit) selectFace(hit);
        else selectFace(null);
      }
      drag = null;
    });
    canvas.addEventListener("dblclick", function (e) {
      if (!state.faceSelected) return;
      const pt = planPoint(canvas, e);
      if (faceAtDieline(pt.mx, pt.my) !== state.adjustTarget) return;
      pushUndo();
      const t = currentAdjust();
      t.x = 0;
      t.y = 0;
      writeAdjustInputs();
      refresh();
    });
    let pinch = null;
    canvas.addEventListener(
      "touchstart",
      function (e) {
        if (e.touches.length === 2) {
          const a = e.touches[0];
          const b = e.touches[1];
          pinch = {
            dist: Math.hypot(a.clientX - b.clientX, a.clientY - b.clientY),
            zoom: state.zoom,
          };
        }
      },
      { passive: true }
    );
    canvas.addEventListener(
      "touchmove",
      function (e) {
        if (!pinch || e.touches.length !== 2) return;
        e.preventDefault();
        const a = e.touches[0];
        const b = e.touches[1];
        const dist = Math.hypot(a.clientX - b.clientX, a.clientY - b.clientY);
        state.zoom = Math.min(8, Math.max(0.3, pinch.zoom * (dist / pinch.dist)));
        draw2d();
      },
      { passive: false }
    );
    canvas.addEventListener("touchend", function () {
      pinch = null;
    });
    canvas.addEventListener(
      "wheel",
      function (e) {
        e.preventDefault();
        const factor = e.deltaY < 0 ? 1.08 : 0.92;
        const pt = planPoint(canvas, e);
        if (state.faceSelected && faceAtDieline(pt.mx, pt.my) === state.adjustTarget) {
          pushUndo();
          const t = currentAdjust();
          t.zoom = Math.min(4, Math.max(0.1, t.zoom * factor));
          writeAdjustInputs();
          refresh();
          return;
        }
        const rect = canvas.getBoundingClientRect();
        const mx = e.clientX - rect.left;
        const my = e.clientY - rect.top;
        const wx = (mx - state.panX) / state.zoom;
        const wy = (my - state.panY) / state.zoom;
        state.zoom = Math.min(8, Math.max(0.3, state.zoom * factor));
        state.panX = mx - wx * state.zoom;
        state.panY = my - wy * state.zoom;
        draw2d();
      },
      { passive: false }
    );
  }

  async function setArtImage(file, key, labelId) {
    if (!file) return;
    if (key === "character") {
      setStatus("Preparando el personaje…");
      const result = await window.CajasFunkoImport.processCharacter(file, { onStatus: setStatus });
      state.art.character = result.image;
      state.art.characterCanvas = result.canvas;
      state.art.bounds = result.bounds;
      state.art.skippedRemoval = result.skippedRemoval;
      $(labelId).textContent =
        file.name + (result.skippedRemoval ? " · PNG transparente" : " · fondo quitado");
      setStatus(
        result.skippedRemoval
          ? "Personaje listo. El PNG ya tenía transparencia."
          : "Personaje listo. Fondo quitado, recortado y con contorno blanco de 1.5 mm."
      );
    } else {
      const result = await window.CajasFunkoImport.processPlainImage(file);
      state.art[key] = result.image;
      $(labelId).textContent = file.name;
    }
    refresh();
  }

  function currentAdjust() {
    const key = state.adjustTarget;
    state.art.faceAdjust = state.art.faceAdjust || {};
    const current = state.art.faceAdjust[key];
    const owned = current && !FACE_ADJUST_KEYS.some(function (other) {
      return other !== key && state.art.faceAdjust[other] === current;
    });
    if (!owned) state.art.faceAdjust[key] = cloneAdjust(current);
    return state.art.faceAdjust[key];
  }

  function snapshotState() {
    return JSON.stringify({
      params: state.params,
      preset: state.preset,
      faceAdjust: state.art.faceAdjust,
      name: state.art.name,
      number: state.art.number,
      backText: state.art.backText,
      warning: state.art.warning,
      character2Name: state.art.character2Name,
      principalColor: state.art.principalColor,
      marcoColor: state.art.marcoColor,
      franjaColor: state.art.franjaColor,
      baseColor: state.art.baseColor,
    });
  }

  function pushUndo() {
    undoStack.push(snapshotState());
    if (undoStack.length > 40) undoStack.shift();
    redoStack.length = 0;
  }

  function applySnapshot(raw) {
    const data = JSON.parse(raw);
    if (data.params) state.params = data.params;
    if (data.preset) state.preset = data.preset;
    if (data.faceAdjust) state.art.faceAdjust = isolateFaceAdjust(data.faceAdjust);
    state.art.name = data.name || "";
    state.art.number = data.number || "";
    state.art.backText = data.backText || "";
    state.art.warning = data.warning || "";
    state.art.character2Name = data.character2Name || "";
    if (data.principalColor) state.art.principalColor = data.principalColor;
    if (data.marcoColor) state.art.marcoColor = data.marcoColor;
    if (data.franjaColor) state.art.franjaColor = data.franjaColor;
    if (data.baseColor) state.art.baseColor = data.baseColor;
    $("boxName").value = state.art.name;
    $("boxNumber").value = state.art.number;
    $("backText").value = state.art.backText;
    if ($("warningText")) $("warningText").value = state.art.warning;
    if ($("character2Label")) $("character2Label").value = state.art.character2Name;
    if ($("principalColor")) $("principalColor").value = state.art.principalColor;
    if ($("marcoColor")) $("marcoColor").value = state.art.marcoColor;
    if ($("franjaColor")) $("franjaColor").value = state.art.franjaColor;
    if ($("baseColor")) $("baseColor").value = state.art.baseColor;
    if ($("presetSelect")) $("presetSelect").value = state.preset;
    writeInputs();
    writeAdjustInputs();
    refresh();
  }

  function writeAdjustInputs() {
    const key = state.adjustTarget;
    const t = (state.art.faceAdjust && state.art.faceAdjust[key]) || { x: 0, y: 0, zoom: 1 };
    syncingAdjust = true;
    const zoomPct = Math.round((Number(t.zoom) || 1) * 100);
    if ($("adjustX")) $("adjustX").value = t.x;
    if ($("adjustY")) $("adjustY").value = t.y;
    if ($("adjustZoom")) $("adjustZoom").value = zoomPct;
    if ($("adjustXNum")) $("adjustXNum").value = Number(t.x) || 0;
    if ($("adjustYNum")) $("adjustYNum").value = Number(t.y) || 0;
    if ($("adjustZoomNum")) $("adjustZoomNum").value = zoomPct;
    if ($("faceImageName")) {
      $("faceImageName").textContent = (state.art.faceNames && state.art.faceNames[key]) || "Usa la imagen general de esta cara.";
    }
    syncingAdjust = false;
  }

  function readAdjustInputs() {
    if (syncingAdjust || !state.faceSelected) return;
    const key = state.adjustTarget;
    const zoomPct = Number($("adjustZoomNum") && $("adjustZoomNum").value) || Number($("adjustZoom").value) || 100;
    state.art.faceAdjust[key] = {
      x: Number(($("adjustXNum") && $("adjustXNum").value) || $("adjustX").value) || 0,
      y: Number(($("adjustYNum") && $("adjustYNum").value) || $("adjustY").value) || 0,
      zoom: Math.min(4, Math.max(0.1, zoomPct / 100)),
    };
  }

  function canvasToImage(canvas) {
    return new Promise(function (resolve, reject) {
      const img = new Image();
      img.onload = function () {
        resolve(img);
      };
      img.onerror = reject;
      img.src = canvas.toDataURL("image/png");
    });
  }

  async function loadSampleArt() {
    const sampleCanvas = Artwork.makeSampleCharacter();
    const sampleBounds = window.CajasFunkoImport.visibleBounds(sampleCanvas, 18);
    const croppedCanvas = document.createElement("canvas");
    croppedCanvas.width = sampleBounds.w;
    croppedCanvas.height = sampleBounds.h;
    croppedCanvas.getContext("2d").drawImage(
      sampleCanvas,
      sampleBounds.x,
      sampleBounds.y,
      sampleBounds.w,
      sampleBounds.h,
      0,
      0,
      sampleBounds.w,
      sampleBounds.h
    );
    const character = await canvasToImage(croppedCanvas);
    state.art.character = character;
    state.art.characterCanvas = croppedCanvas;
    state.art.character.__canvas = croppedCanvas;
    state.art.character.__sourceW = croppedCanvas.width;
    state.art.character.__sourceH = croppedCanvas.height;
    state.art.bounds = { x: 0, y: 0, w: croppedCanvas.width, h: croppedCanvas.height };
    state.art.bgLeft = await canvasToImage(Artwork.makeSampleBackground("left"));
    state.art.logoBox = await canvasToImage(Artwork.makeSampleBoxLogo());
    state.art.logoBrand = await canvasToImage(Artwork.makeSampleBrandLogo());
    state.art.name = "Bruno Prado";
    state.art.number = "76";
    state.art.backText = "Colección de muestra.";
    $("boxName").value = state.art.name;
    $("boxNumber").value = state.art.number;
    $("backText").value = state.art.backText;
    $("characterName").textContent = "Personaje de muestra";
    $("bgLeftName").textContent = "Fondo de muestra · montañas";
    $("logoBoxName").textContent = "Logo de muestra · Rookie Pop";
    $("logoBrandName").textContent = "Logo de muestra · marca";
    refresh();
    setStatus("Muestra cargada: personaje, logos, fondos, nombre y número.");
  }

  function bindArt() {
    $("characterInput").addEventListener("change", function (e) {
      setArtImage(e.target.files && e.target.files[0], "character", "characterName").catch(function () {
        setStatus("No se pudo leer el personaje.");
      });
    });
    $("bgLeftInput").addEventListener("change", function (e) {
      setArtImage(e.target.files && e.target.files[0], "bgLeft", "bgLeftName").catch(function () {
        setStatus("No se pudo leer el fondo izquierdo.");
      });
    });
    $("logoBoxInput").addEventListener("change", function (e) {
      setArtImage(e.target.files && e.target.files[0], "logoBox", "logoBoxName").catch(function () {
        setStatus("No se pudo leer el logo de la caja.");
      });
    });
    $("logoBrandInput").addEventListener("change", function (e) {
      setArtImage(e.target.files && e.target.files[0], "logoBrand", "logoBrandName").catch(function () {
        setStatus("No se pudo leer el logo de la marca.");
      });
    });
    ["boxName", "boxNumber", "backText", "warningText", "character2Label", "principalColor", "marcoColor", "baseColor"].forEach(function (id) {
      if ($(id)) $(id).addEventListener("input", function () {
        if (id === "principalColor" && state.art.franjaLinked && $("franjaColor")) {
          $("franjaColor").value = $("principalColor").value;
        }
        refresh();
      });
    });
    if ($("franjaColor")) {
      $("franjaColor").addEventListener("input", function () {
        state.art.franjaLinked = false;
        refresh();
      });
    }
    if ($("character2Input")) {
      $("character2Input").addEventListener("change", function (e) {
        const file = e.target.files && e.target.files[0];
        if (!file) return;
        window.CajasFunkoImport.processCharacter(file, { onStatus: setStatus })
          .then(function (result) {
            state.art.character2 = result.image;
            $("character2Name").textContent = file.name;
            refresh();
          })
          .catch(function () {
            setStatus("No se pudo leer el segundo personaje.");
          });
      });
    }
    if ($("faceImageInput")) {
      $("faceImageInput").addEventListener("change", function (e) {
        const file = e.target.files && e.target.files[0];
        const key = state.adjustTarget;
        if (!file || !key) return;
        const plain = key === "leftBg" || key === "right" || key === "bottom";
        const job = plain
          ? window.CajasFunkoImport.processPlainImage(file)
          : window.CajasFunkoImport.processCharacter(file, { onStatus: setStatus });
        job
          .then(function (result) {
            if (!state.art.faceImages) state.art.faceImages = {};
            if (!state.art.faceNames) state.art.faceNames = {};
            if (key === "leftBg") state.art.bgLeft = result.image;
            else state.art.faceImages[key] = result.image;
            state.art.faceNames[key] = file.name;
            if (state.adjustTarget === key) writeAdjustInputs();
            refresh();
          })
          .catch(function () {
            setStatus("No se pudo leer la imagen de la cara.");
          });
      });
    }
    if ($("resetFaceBtn")) {
      $("resetFaceBtn").addEventListener("click", function () {
        if (!state.faceSelected) return;
        pushUndo();
        const key = state.adjustTarget;
        state.art.faceAdjust[key] = { x: 0, y: 0, zoom: 1 };
        if (key === "leftBg") state.art.bgLeft = null;
        else if (state.art.faceImages) delete state.art.faceImages[key];
        if (state.art.faceNames) delete state.art.faceNames[key];
        writeAdjustInputs();
        refresh();
        updateThumbs();
        setStatus("Cara restablecida.");
      });
    }
    ["adjustX", "adjustY", "adjustZoom", "adjustXNum", "adjustYNum", "adjustZoomNum"].forEach(function (id) {
      if (!$(id)) return;
      $(id).addEventListener("input", function () {
        if (syncingAdjust || !state.faceSelected) return;
        if (id === "adjustX") $("adjustXNum").value = $("adjustX").value;
        if (id === "adjustY") $("adjustYNum").value = $("adjustY").value;
        if (id === "adjustZoom") $("adjustZoomNum").value = $("adjustZoom").value;
        if (id === "adjustXNum") $("adjustX").value = $("adjustXNum").value;
        if (id === "adjustYNum") $("adjustY").value = $("adjustYNum").value;
        if (id === "adjustZoomNum") $("adjustZoom").value = $("adjustZoomNum").value;
        readAdjustInputs();
        refresh();
      });
      $(id).addEventListener("change", function () {
        pushUndo();
      });
    });
    $("sampleArtBtn").addEventListener("click", function () {
      loadSampleArt().catch(function () {
        setStatus("No se pudo cargar la muestra.");
      });
    });
  }

  async function onStl(file) {
    if (!file) return;
    const buf = await file.arrayBuffer();
    try {
      state.stl = window.CajasFunkoStl.parseStl(buf);
      state.stlName = file.name;
      $("stlName").textContent = file.name + " · " + state.stl.faces + " triángulos";
      if (preview3d) preview3d.setStl(state.stl, state.stlPlace);
      setStatus("STL cargado. Ábrelo en Vista 3D.");
    } catch (err) {
      setStatus(err.message || "No se pudo leer el STL.");
    }
  }

  async function exportPdf() {
    ["exportPdfBtn", "exportPdfBtnPanel", "exportPdfBtnBar"].forEach(function (id) {
      if ($(id)) $(id).disabled = true;
    });
    setStatus("Generando PDF…");
    try {
      readInputs();
      rebuildFaces();
      const result = await window.CajasFunkoPdf.exportPdf({
        layout: layout,
        images: state.imageEls,
        pageKey: state.pageKey || "carta",
        orientation: "auto",
      });
      setStatus(
        "PDF listo: " +
          result.filename +
          " · " +
          result.pages +
          " hojas (" +
          result.page +
          ") a tamaño real. Imprime al 100%."
      );
      window.__lastPdfExport = result;
    } catch (err) {
      console.error(err);
      setStatus(err && err.message ? err.message : "No se pudo exportar el PDF.");
    }
    ["exportPdfBtn", "exportPdfBtnPanel", "exportPdfBtnBar"].forEach(function (id) {
      if ($(id)) $(id).disabled = false;
    });
  }

  function bind() {
    $("presetSelect").addEventListener("change", function () {
      applyPreset($("presetSelect").value);
      fit2d();
      draw2d();
    });
    function enterCustom() {
      state.preset = "custom";
      $("presetSelect").value = "custom";
    }

    function resizeAxis(axis, value) {
      const changes = {};
      changes[axis] = value;
      state.params = Dieline.resizeParams(state.params, shapeChanges(changes, axis));
      writeInputs(true);
      refresh();
    }

    function bindDimension(id, getAxis) {
      const input = $(id);
      input.addEventListener("input", function () {
        const axis = getAxis();
        const value = Number(input.value);
        const limits = DIMENSION_LIMITS[axis];
        enterCustom();
        if (input.value === "" || !Number.isFinite(value) || value < limits[0] || value > limits[1]) {
          syncSizeControls();
          return;
        }
        resizeAxis(axis, value);
      });
      input.addEventListener("change", function () {
        const axis = getAxis();
        const value = Number(input.value);
        const limits = DIMENSION_LIMITS[axis];
        if (input.value !== "" && Number.isFinite(value)) {
          const clamped = Math.min(limits[1], Math.max(limits[0], value));
          if (clamped !== state.params[axis]) {
            enterCustom();
            resizeAxis(axis, clamped);
          }
        }
        writeInputs();
        input.value = state.params[axis];
        syncSizeControls();
      });
    }

    bindDimension("widthMm", function () { return "width"; });
    bindDimension("heightMm", function () { return "height"; });
    bindDimension("depthMm", function () { return "depth"; });
    bindDimension("faceWidthMm", function () { return FACE_AXES[sizeFace()][0]; });
    bindDimension("faceHeightMm", function () { return FACE_AXES[sizeFace()][1]; });

    ["windowW", "windowH", "flapMm", "glueMm"].forEach(function (id) {
      $(id).addEventListener("input", function () {
        enterCustom();
        refresh();
      });
      $(id).addEventListener("change", function () {
        writeInputs();
        refresh();
      });
    });

    $("sizeFaceSelect").addEventListener("change", function () {
      selectFace($("sizeFaceSelect").value);
    });
    $("customShape").addEventListener("change", function () {
      enterCustom();
      const shape = $("customShape").value;
      state.params = Object.assign({}, state.params, { shape: shape });
      if (shape === "cuadrada") {
        const value = Math.min(500, Math.max(30, state.params.width));
        state.params = Dieline.resizeParams(state.params, { width: value, depth: value });
      }
      writeInputs();
      refresh();
    });
    $("btnView2d").addEventListener("click", function () {
      setView("2d");
    });
    $("btnViewPartes").addEventListener("click", function () {
      setView("partes");
    });
    $("btnView3d").addEventListener("click", function () {
      setView("3d");
    });
    ["sheetBtn1", "sheetBtn2", "sheetBtn3"].forEach(function (id, idx) {
      if (!$(id)) return;
      $(id).addEventListener("click", function () {
        state.sheetIndex = idx;
        drawPartes();
      });
    });
    $("viewPartes").addEventListener("pointerup", function (e) {
      const canvas = $("viewPartes");
      const meta = canvas.__partes;
      if (!meta) return;
      const rect = canvas.getBoundingClientRect();
      const x = (e.clientX - rect.left - meta.sx) / meta.scale;
      const y = (e.clientY - rect.top - meta.sy) / meta.scale;
      const hit = meta.sheet.faces.find(function (face) {
        return x >= face.x && x <= face.x + face.w && y >= face.y && y <= face.y + face.h;
      });
      if (hit) selectFace(hit.key);
    });
    $("fitBtn").addEventListener("click", function () {
      fit2d();
      draw2d();
    });
    $("stlInput").addEventListener("change", function (e) {
      onStl(e.target.files && e.target.files[0]);
    });
    $("sampleStlBtn").addEventListener("click", async function () {
      const res = await fetch("samples/cubo.stl");
      const buf = await res.arrayBuffer();
      state.stl = window.CajasFunkoStl.parseStl(buf);
      $("stlName").textContent = "cubo.stl de muestra · " + state.stl.faces + " triángulos";
      if (!preview3d) setView("3d");
      else preview3d.setStl(state.stl, state.stlPlace);
      setStatus("STL de muestra cargado.");
    });
    $("stlPlace").addEventListener("change", function () {
      state.stlPlace = $("stlPlace").value;
      if (preview3d) preview3d.setStlPlace(state.stlPlace);
    });
    $("exportPdfBtn").addEventListener("click", exportPdf);
    if ($("exportPdfBtnPanel")) $("exportPdfBtnPanel").addEventListener("click", exportPdf);
    if ($("exportPdfBtnBar")) $("exportPdfBtnBar").addEventListener("click", exportPdf);
    $("pageSelect").addEventListener("change", function () {
      state.pageKey = $("pageSelect").value;
      if (state.view === "partes") drawPartes();
      persist();
    });
    $("menuBtn").addEventListener("click", function () {
      document.body.classList.toggle("panel-open");
    });
    var erpResize = document.documentElement.classList.contains("erp-theme");
    var lastViewSize = null;
    function rememberViewSize() {
      var wrap = $("view2dWrap");
      if (wrap.clientWidth && wrap.clientHeight) {
        lastViewSize = { w: wrap.clientWidth, h: wrap.clientHeight };
      }
    }
    function onEditorResize() {
      if (erpResize) {
        var wrap = $("view2dWrap");
        var w = wrap.clientWidth;
        var h = wrap.clientHeight;
        if (w && h) {
          if (lastViewSize && (lastViewSize.w !== w || lastViewSize.h !== h)) {
            var wasFitted = Math.abs(state.zoom - fitZoom) < 0.0001;
            if (wasFitted) {
              fit2d();
            } else {
              state.panX += (w - lastViewSize.w) / 2;
              state.panY += (h - lastViewSize.h) / 2;
            }
          }
          rememberViewSize();
        }
      }
      if (state.view === "2d") draw2d();
      if (state.view === "partes") drawPartes();
      if (preview3d) preview3d.resize();
    }
    window.addEventListener("resize", onEditorResize);
    if (erpResize && window.ResizeObserver) {
      rememberViewSize();
      var observer = new ResizeObserver(onEditorResize);
      ["view2dWrap", "viewPartesWrap", "view3dWrap"].forEach(function (id) {
        observer.observe($(id));
      });
    }
    bindPanZoom();
    bindArt();
    bindUi();
  }

  function setTab(name) {
    const map = { caja: "panelCaja", imagenes: "panelImagenes", textos: "panelTextos", exportar: "panelExportar" };
    Object.keys(map).forEach(function (key) {
      if ($(map[key])) $(map[key]).hidden = key !== name;
    });
    document.querySelectorAll(".panel-tabs .tab").forEach(function (btn) {
      btn.classList.toggle("is-on", btn.getAttribute("data-tab") === name);
    });
  }

  function imagePixels(img) {
    if (!img) return null;
    return { w: img.__sourceW || img.naturalWidth || img.width || 0, h: img.__sourceH || img.naturalHeight || img.height || 0 };
  }

  function dpiOf(img, wMm, hMm) {
    const px = imagePixels(img);
    if (!px || !px.w || !px.h || !wMm || !hMm) return null;
    return Math.min(px.w / (wMm / 25.4), px.h / (hMm / 25.4));
  }

  function setDpiWarn(id, img, wMm, hMm) {
    const el = $(id);
    if (!el) return;
    const dpi = dpiOf(img, wMm, hMm);
    if (dpi != null && dpi < 200) {
      el.hidden = false;
      el.textContent = "Aviso: esta imagen queda por debajo de 200 dpi (" + Math.round(dpi) + " dpi).";
    } else {
      el.hidden = true;
      el.textContent = "";
    }
  }

  function thumbSrc(img) {
    if (!img) return "";
    if (img.__canvas) return img.__canvas.toDataURL("image/png");
    return img.src || "";
  }

  function updateThumbs() {
    const pairs = [
      ["thumbCharacter", state.art.character],
      ["thumbCharacter2", state.art.character2],
      ["thumbLogoBox", state.art.logoBox],
      ["thumbLogoBrand", state.art.logoBrand],
      ["thumbBgLeft", state.art.bgLeft],
    ];
    pairs.forEach(function (pair) {
      const el = $(pair[0]);
      if (!el) return;
      const src = thumbSrc(pair[1]);
      if (src) el.src = src;
      else el.removeAttribute("src");
    });
    const p = state.params;
    setDpiWarn("dpiCharacter", state.art.character, p.width, p.height);
    setDpiWarn("dpiCharacter2", state.art.character2, 36, 42);
    setDpiWarn("dpiLogoBox", state.art.logoBox, 38, 24);
    setDpiWarn("dpiLogoBrand", state.art.logoBrand, 28, 20);
    setDpiWarn("dpiBgLeft", state.art.bgLeft, p.depth, p.height);
  }

  function clearImage(key) {
    pushUndo();
    if (key === "character") {
      state.art.character = null;
      state.art.characterCanvas = null;
      state.art.bounds = null;
      if ($("characterName")) $("characterName").textContent = "Sin personaje.";
    } else if (key === "character2") {
      state.art.character2 = null;
      if ($("character2Name")) $("character2Name").textContent = "Si no hay otro, se usa el personaje principal en pequeño.";
    } else if (key === "logoBox") {
      state.art.logoBox = null;
      if ($("logoBoxName")) $("logoBoxName").textContent = "Sin logo de la caja.";
    } else if (key === "logoBrand") {
      state.art.logoBrand = null;
      if ($("logoBrandName")) $("logoBrandName").textContent = "Sin logo de la marca.";
    } else if (key === "bgLeft") {
      state.art.bgLeft = null;
      if ($("bgLeftName")) $("bgLeftName").textContent = "Sin fondo.";
    }
    refresh();
    updateThumbs();
  }

  function faceImageForFit(key) {
    if (key === "left") return (state.art.faceImages && state.art.faceImages.left) || state.art.character;
    if (key === "front" || key === "back" || key === "top") return (state.art.faceImages && state.art.faceImages[key]) || state.art.character;
    return null;
  }

  function zoomForFace(mode) {
    const key = state.adjustTarget;
    const face = layout.faces[key];
    const img = faceImageForFit(key);
    if (!face || !img) return 1;
    const px = imagePixels(img);
    if (!px.w || !px.h) return 1;
    const contain = Math.min(face.w / px.w, face.h / px.h);
    const cover = Math.max(face.w / px.w, face.h / px.h);
    let base;
    if (key === "front") base = (face.h * 1.18) / px.h;
    else if (key === "back") base = (face.h * 1.02) / px.h;
    else if (key === "top") base = (Math.min(face.h, state.params.depth) * 1.35) / px.h;
    else base = contain;
    const target = mode === "cover" ? cover : contain;
    return Math.min(4, Math.max(0.1, target / Math.max(0.0001, base)));
  }

  function bindUi() {
    document.querySelectorAll(".panel-tabs .tab").forEach(function (btn) {
      btn.addEventListener("click", function () {
        setTab(btn.getAttribute("data-tab"));
      });
    });
    document.querySelectorAll("#faceBtns [data-face]").forEach(function (btn) {
      btn.addEventListener("click", function () {
        selectFace(btn.getAttribute("data-face"));
      });
    });
    document.querySelectorAll("[data-nudge]").forEach(function (btn) {
      btn.addEventListener("click", function () {
        if (!state.faceSelected) return;
        pushUndo();
        const t = currentAdjust();
        const label = (btn.textContent || "").trim();
        const dir = label === "+" ? 1 : label === "-" || label === "−" ? -1 : Number(btn.getAttribute("data-dir")) || 0;
        const kind = btn.getAttribute("data-nudge");
        if (kind === "x") t.x = (Number(t.x) || 0) + dir * 0.5;
        if (kind === "y") t.y = (Number(t.y) || 0) + dir * 0.5;
        if (kind === "zoom") t.zoom = Math.min(4, Math.max(0.1, (Number(t.zoom) || 1) + dir * 0.05));
        writeAdjustInputs();
        refresh();
      });
    });
    if ($("centerFaceBtn")) {
      $("centerFaceBtn").addEventListener("click", function () {
        if (!state.faceSelected) return;
        pushUndo();
        const t = currentAdjust();
        t.x = 0;
        t.y = 0;
        writeAdjustInputs();
        refresh();
      });
    }
    if ($("fitImageBtn")) {
      $("fitImageBtn").addEventListener("click", function () {
        if (!state.faceSelected) return;
        pushUndo();
        const t = currentAdjust();
        t.x = 0;
        t.y = 0;
        t.zoom = zoomForFace("contain");
        writeAdjustInputs();
        refresh();
      });
    }
    if ($("fillFaceBtn")) {
      $("fillFaceBtn").addEventListener("click", function () {
        if (!state.faceSelected) return;
        pushUndo();
        const t = currentAdjust();
        t.zoom = zoomForFace("cover");
        writeAdjustInputs();
        refresh();
      });
    }
    if ($("copyAdjustTo")) {
      $("copyAdjustTo").addEventListener("change", function () {
        const dest = $("copyAdjustTo").value;
        if (!dest || !state.faceSelected) return;
        pushUndo();
        const src = currentAdjust();
        state.art.faceAdjust[dest] = cloneAdjust(src);
        $("copyAdjustTo").value = "";
        refresh();
        setStatus("Ajuste copiado a " + (FACE_LABELS[dest] || dest) + ".");
      });
    }
    if ($("showGuides")) {
      $("showGuides").addEventListener("change", function () {
        state.showGuides = $("showGuides").checked;
        if (state.view === "2d") draw2d();
      });
    }
    [["clearCharacter", "character"], ["clearCharacter2", "character2"], ["clearLogoBox", "logoBox"], ["clearLogoBrand", "logoBrand"], ["clearBgLeft", "bgLeft"]].forEach(function (pair) {
      if ($(pair[0])) $(pair[0]).addEventListener("click", function () { clearImage(pair[1]); });
    });
    document.querySelectorAll(".img-card[data-drop]").forEach(function (card) {
      card.addEventListener("dragover", function (e) {
        e.preventDefault();
        card.classList.add("is-drop");
      });
      card.addEventListener("dragleave", function () {
        card.classList.remove("is-drop");
      });
      card.addEventListener("drop", function (e) {
        e.preventDefault();
        card.classList.remove("is-drop");
        const file = e.dataTransfer && e.dataTransfer.files && e.dataTransfer.files[0];
        const key = card.getAttribute("data-drop");
        if (!file) return;
        if (key === "character2") {
          window.CajasFunkoImport.processCharacter(file, { onStatus: setStatus }).then(function (result) {
            state.art.character2 = result.image;
            $("character2Name").textContent = file.name;
            refresh();
            updateThumbs();
          });
          return;
        }
        const label = key === "character" ? "characterName" : key === "logoBox" ? "logoBoxName" : key === "logoBrand" ? "logoBrandName" : "bgLeftName";
        setArtImage(file, key, label).then(updateThumbs).catch(function () {
          setStatus("No se pudo leer la imagen.");
        });
      });
    });
    if ($("saveProjectBtn")) {
      $("saveProjectBtn").addEventListener("click", function () {
        readArtFields();
        const payload = {
          version: 1,
          preset: state.preset,
          params: state.params,
          pageKey: state.pageKey,
          art: {
            name: state.art.name,
            number: state.art.number,
            backText: state.art.backText,
            warning: state.art.warning,
            character2Name: state.art.character2Name,
            principalColor: state.art.principalColor,
            marcoColor: state.art.marcoColor,
            franjaColor: state.art.franjaColor,
            franjaLinked: state.art.franjaLinked,
            baseColor: state.art.baseColor,
            faceAdjust: state.art.faceAdjust,
            faceNames: state.art.faceNames,
          },
          images: {
            character: imageSrc(state.art.character),
            character2: imageSrc(state.art.character2),
            bgLeft: imageSrc(state.art.bgLeft),
            logoBox: imageSrc(state.art.logoBox),
            logoBrand: imageSrc(state.art.logoBrand),
            faceImages: {},
          },
          names: {
            character: $("characterName") ? $("characterName").textContent : "",
            character2: $("character2Name") ? $("character2Name").textContent : "",
            bgLeft: $("bgLeftName") ? $("bgLeftName").textContent : "",
            logoBox: $("logoBoxName") ? $("logoBoxName").textContent : "",
            logoBrand: $("logoBrandName") ? $("logoBrandName").textContent : "",
          },
        };
        Object.keys(state.art.faceImages || {}).forEach(function (key) {
          payload.images.faceImages[key] = imageSrc(state.art.faceImages[key]);
        });
        const blob = new Blob([JSON.stringify(payload)], { type: "application/json" });
        const a = document.createElement("a");
        a.href = URL.createObjectURL(blob);
        a.download = "caja-funko-proyecto.json";
        a.click();
        setStatus("Proyecto guardado.");
      });
    }
    if ($("openProjectInput")) {
      $("openProjectInput").addEventListener("change", function (e) {
        const file = e.target.files && e.target.files[0];
        if (!file) return;
        file.text().then(function (raw) {
          return JSON.parse(raw);
        }).then(async function (data) {
          if (data.preset) state.preset = data.preset;
          if (data.params) state.params = data.params;
          if (data.pageKey) state.pageKey = data.pageKey;
          const art = data.art || {};
          state.art.name = art.name || "";
          state.art.number = art.number || "";
          state.art.backText = art.backText || "";
          state.art.warning = art.warning || state.art.warning;
          state.art.character2Name = art.character2Name || "";
          if (art.principalColor) state.art.principalColor = art.principalColor;
          if (art.marcoColor) state.art.marcoColor = art.marcoColor;
          if (art.franjaColor) state.art.franjaColor = art.franjaColor;
          if (typeof art.franjaLinked === "boolean") state.art.franjaLinked = art.franjaLinked;
          if (art.baseColor) state.art.baseColor = art.baseColor;
          if (art.faceAdjust) state.art.faceAdjust = isolateFaceAdjust(art.faceAdjust);
          state.art.faceNames = art.faceNames || {};
          const images = data.images || {};
          async function take(src) {
            if (!src) return null;
            return Artwork.loadImage(src);
          }
          state.art.character = await take(images.character);
          state.art.character2 = await take(images.character2);
          state.art.bgLeft = await take(images.bgLeft);
          state.art.logoBox = await take(images.logoBox);
          state.art.logoBrand = await take(images.logoBrand);
          state.art.faceImages = {};
          const faces = images.faceImages || {};
          for (const key of Object.keys(faces)) state.art.faceImages[key] = await take(faces[key]);
          const names = data.names || {};
          if ($("characterName") && names.character) $("characterName").textContent = names.character;
          if ($("character2Name") && names.character2) $("character2Name").textContent = names.character2;
          if ($("bgLeftName") && names.bgLeft) $("bgLeftName").textContent = names.bgLeft;
          if ($("logoBoxName") && names.logoBox) $("logoBoxName").textContent = names.logoBox;
          if ($("logoBrandName") && names.logoBrand) $("logoBrandName").textContent = names.logoBrand;
          $("boxName").value = state.art.name;
          $("boxNumber").value = state.art.number;
          $("backText").value = state.art.backText;
          if ($("warningText")) $("warningText").value = state.art.warning || "";
          if ($("character2Label")) $("character2Label").value = state.art.character2Name;
          if ($("principalColor")) $("principalColor").value = state.art.principalColor;
          if ($("marcoColor")) $("marcoColor").value = state.art.marcoColor;
          if ($("franjaColor")) $("franjaColor").value = state.art.franjaColor;
          if ($("baseColor")) $("baseColor").value = state.art.baseColor;
          if ($("presetSelect")) $("presetSelect").value = state.preset;
          if ($("pageSelect")) $("pageSelect").value = state.pageKey || "carta";
          writeInputs();
          refresh();
          updateThumbs();
          fit2d();
          draw2d();
          setStatus("Proyecto abierto.");
        }).catch(function () {
          setStatus("No se pudo abrir el proyecto.");
        });
      });
    }
    window.addEventListener("keydown", function (e) {
      const tag = (e.target && e.target.tagName) || "";
      if (tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT") return;
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "z") {
        e.preventDefault();
        if (!undoStack.length) return;
        redoStack.push(snapshotState());
        applySnapshot(undoStack.pop());
        return;
      }
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "y") {
        e.preventDefault();
        if (!redoStack.length) return;
        undoStack.push(snapshotState());
        applySnapshot(redoStack.pop());
        return;
      }
      if (!state.faceSelected) return;
      const step = e.shiftKey ? 5 : 0.5;
      let dx = 0;
      let dy = 0;
      if (e.key === "ArrowLeft") dx = -step;
      else if (e.key === "ArrowRight") dx = step;
      else if (e.key === "ArrowUp") dy = -step;
      else if (e.key === "ArrowDown") dy = step;
      else return;
      e.preventDefault();
      pushUndo();
      const t = currentAdjust();
      t.x = (Number(t.x) || 0) + dx;
      t.y = (Number(t.y) || 0) + dy;
      writeAdjustInputs();
      refresh();
    });
  }

  window.addEventListener("load", function () {
    restore();
    $("presetSelect").value = state.preset;
    $("pageSelect").value = state.pageKey || "carta";
    $("boxName").value = state.art.name || "";
    $("boxNumber").value = state.art.number || "";
    $("backText").value = state.art.backText || "";
    if ($("character2Label")) $("character2Label").value = state.art.character2Name || "";
    if ($("warningText")) $("warningText").value = state.art.warning || "";
    if ($("principalColor")) $("principalColor").value = state.art.principalColor || state.art.backColor || "#3ec4e0";
    if ($("marcoColor")) $("marcoColor").value = state.art.marcoColor || "#1c5fa4";
    if ($("franjaColor")) $("franjaColor").value = state.art.franjaColor || state.art.principalColor || "#3ec4e0";
    if ($("baseColor")) $("baseColor").value = state.art.baseColor || "#163a6b";
    writeAdjustInputs();
    writeInputs();
    syncSizeControls();
    bind();
    layout = Dieline.buildLayout(state.params);
    restoreArtImages()
      .catch(function () {})
      .then(function () {
        rebuildFaces();
        updateThumbs();
        fit2d();
        setView("2d");
        selectFace(null);
        setStatus("Listo. Sube un personaje, o carga la muestra, y exporta el PDF al 100%.");
      });
    window.CajasFunkoApp = {
      state: state,
      getLayout: function () {
        return layout;
      },
      applyPreset: applyPreset,
      exportPdf: exportPdf,
      setView: setView,
      drawPartes: drawPartes,
      refresh: refresh,
      loadSampleArt: loadSampleArt,
      setArtImage: setArtImage,
    };
  });
})();
