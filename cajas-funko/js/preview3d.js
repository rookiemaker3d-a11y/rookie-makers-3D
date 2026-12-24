/* Vista 3D de la caja armada, con arte y STL opcional. */
(function (global) {
  "use strict";

  function Preview3D(canvas) {
    this.canvas = canvas;
    this.renderer = new THREE.WebGLRenderer({ canvas: canvas, antialias: true, alpha: true });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    this.scene = new THREE.Scene();
    this.camera = new THREE.PerspectiveCamera(38, 1, 0.1, 4000);
    this.group = new THREE.Group();
    this.scene.add(this.group);
    this.stlMesh = null;
    this.stlPlace = "inside";
    this.boxSize = { w: 100, h: 150, d: 100 };

    const erpLight = global.CajasErpColors ? global.CajasErpColors() : null;
    const hemi = new THREE.HemisphereLight(0xffffff, erpLight ? 0x1e3a5f : 0x6a5a48, 1.15);
    const dir = new THREE.DirectionalLight(0xffffff, 0.85);
    dir.position.set(80, 140, 90);
    this.scene.add(hemi, dir);

    this.theta = 0.7;
    this.phi = 1.15;
    this.radius = 320;
    this.autoRotate = true;
    this.target = new THREE.Vector3(0, 0, 0);
    this._drag = null;
    this._bind();
    this.resize();
    this._tick = this._tick.bind(this);
    requestAnimationFrame(this._tick);
  }

  Preview3D.prototype._bind = function () {
    const el = this.canvas;
    const self = this;
    el.addEventListener("pointerdown", function (e) {
      el.setPointerCapture(e.pointerId);
      self.autoRotate = false;
      self._drag = { x: e.clientX, y: e.clientY, pinch: null };
    });
    el.addEventListener("pointermove", function (e) {
      if (!self._drag) return;
      const dx = e.clientX - self._drag.x;
      const dy = e.clientY - self._drag.y;
      self._drag.x = e.clientX;
      self._drag.y = e.clientY;
      self.theta -= dx * 0.008;
      self.phi = Math.min(2.6, Math.max(0.35, self.phi + dy * 0.008));
    });
    function end() {
      self._drag = null;
    }
    el.addEventListener("pointerup", end);
    el.addEventListener("pointercancel", end);
    el.addEventListener(
      "wheel",
      function (e) {
        e.preventDefault();
        self.radius = Math.min(1200, Math.max(80, self.radius + e.deltaY * 0.35));
      },
      { passive: false }
    );
  };

  Preview3D.prototype.resize = function () {
    const w = this.canvas.clientWidth || 640;
    const h = this.canvas.clientHeight || 480;
    this.renderer.setSize(w, h, false);
    this.camera.aspect = w / Math.max(1, h);
    this.camera.updateProjectionMatrix();
  };

  Preview3D.prototype._tick = function () {
    const r = this.radius;
    this.camera.position.set(
      this.target.x + r * Math.sin(this.phi) * Math.sin(this.theta),
      this.target.y + r * Math.cos(this.phi),
      this.target.z + r * Math.sin(this.phi) * Math.cos(this.theta)
    );
    this.camera.lookAt(this.target);
    if (this.autoRotate && !this._drag) this.theta += 0.004;
    this.renderer.render(this.scene, this.camera);
    requestAnimationFrame(this._tick);
  };

  function faceTexture(img, fallback, punchWindow, win, mirror) {
    const c = document.createElement("canvas");
    const composed = img && img.__fit === "contain-face";
    c.width = composed ? img.width : 512;
    c.height = composed ? img.height : 512;
    const ctx = c.getContext("2d");
    let transparent = !!punchWindow || !!(img && img.__windowMask);
    if (!transparent) {
      ctx.fillStyle = fallback;
      ctx.fillRect(0, 0, c.width, c.height);
    }
    if (img) {
      if (composed) {
        ctx.drawImage(img, 0, 0, c.width, c.height);
      } else {
        const ir = img.width / img.height;
        let dw, dh, dx, dy;
        if (ir > 1) {
          dh = 512;
          dw = 512 * ir;
          dx = (512 - dw) / 2;
          dy = 0;
        } else {
          dw = 512;
          dh = 512 / ir;
          dx = 0;
          dy = (512 - dh) / 2;
        }
        ctx.drawImage(img, dx, dy, dw, dh);
      }
    }
    if (punchWindow && win && !(img && img.__windowMask)) {
      ctx.save();
      ctx.globalCompositeOperation = "destination-out";
      const x = (win.x / win.faceW) * c.width;
      const y = (win.y / win.faceH) * c.height;
      const w = (win.w / win.faceW) * c.width;
      const h = (win.h / win.faceH) * c.height;
      const r = Math.min(28, w / 8, h / 8);
      ctx.beginPath();
      ctx.moveTo(x + r, y);
      ctx.arcTo(x + w, y, x + w, y + h, r);
      ctx.arcTo(x + w, y + h, x, y + h, r);
      ctx.arcTo(x, y + h, x, y, r);
      ctx.arcTo(x, y, x + w, y, r);
      ctx.closePath();
      ctx.fill();
      ctx.restore();
    } else if (img && img.__windowMask) {
      transparent = true;
    }
    let out = c;
    if (mirror) {
      out = document.createElement("canvas");
      out.width = c.width;
      out.height = c.height;
      const mctx = out.getContext("2d");
      mctx.translate(out.width, 0);
      mctx.scale(-1, 1);
      mctx.drawImage(c, 0, 0);
    }
    const tex = new THREE.CanvasTexture(out);
    tex.anisotropy = 4;
    tex.needsUpdate = true;
    tex.__transparent = transparent;
    return tex;
  }

  function faceMaterial(tex, transparent, side) {
    return new THREE.MeshStandardMaterial({
      map: tex,
      roughness: 0.72,
      metalness: 0.02,
      transparent: !!transparent,
      side: side == null ? THREE.FrontSide : side,
      alphaTest: transparent ? 0.15 : 0,
    });
  }

  function makeFace(w, h, tex, transparent) {
    return new THREE.Mesh(new THREE.PlaneGeometry(w, h), faceMaterial(tex, transparent));
  }

  function makeOrientedFace(corners, tex, transparent, side, flipU) {
    const geo = new THREE.BufferGeometry();
    const pos = [];
    const uv = [];
    const idx = [0, 2, 1, 0, 3, 2];
    const uvs = flipU
      ? [
          [1, 0],
          [0, 0],
          [0, 1],
          [1, 1],
        ]
      : [
          [0, 0],
          [1, 0],
          [1, 1],
          [0, 1],
        ];
    corners.forEach(function (p, i) {
      pos.push(p[0], p[1], p[2]);
      uv.push(uvs[i][0], uvs[i][1]);
    });
    geo.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3));
    geo.setAttribute("uv", new THREE.Float32BufferAttribute(uv, 2));
    geo.setIndex(idx);
    geo.computeVertexNormals();
    return new THREE.Mesh(geo, faceMaterial(tex, transparent, side));
  }

  Preview3D.prototype.clearGroup = function () {
    while (this.group.children.length) {
      const obj = this.group.children.pop();
      obj.traverse(function (n) {
        if (n.geometry) n.geometry.dispose();
        if (n.material) {
          if (n.material.map) n.material.map.dispose();
          n.material.dispose();
        }
      });
    }
    this.stlMesh = null;
  };

  Preview3D.prototype.setBox = function (params, images, layout) {
    this.clearGroup();
    const W = params.width;
    const H = params.height;
    const D = params.depth;
    this.boxSize = { w: W, h: H, d: D };
    const erpColors = global.CajasErpColors ? global.CajasErpColors() : null;
    const paper = erpColors ? erpColors.paper3d : "#f3ead8";
    const imgs = images || {};

    const frontWin = layout
      ? {
          x: layout.window.x - layout.faces.front.x,
          y: layout.window.y - layout.faces.front.y,
          w: Math.min(layout.window.w, W - (layout.window.x - layout.faces.front.x)),
          h: layout.window.h,
          faceW: W,
          faceH: H,
        }
      : {
          x: (W - params.windowW) / 2,
          y: (H - params.windowH) / 2 + 2,
          w: params.windowW,
          h: params.windowH,
          faceW: W,
          faceH: H,
        };

    const hw = W / 2;
    const hh = H / 2;
    const hd = D / 2;
    const frontTex = faceTexture(imgs.front, paper, true, frontWin, false);
    const front = makeOrientedFace(
      [
        [-hw, -hh, hd],
        [hw, -hh, hd],
        [hw, hh, hd],
        [-hw, hh, hd],
      ],
      frontTex,
      true,
      THREE.BackSide,
      false
    );
    const back = makeFace(W, H, faceTexture(imgs.back, paper, false), false);
    back.position.z = -D / 2;
    back.rotation.y = Math.PI;
    const left = makeFace(D, H, faceTexture(imgs.left, erpColors ? erpColors.paper3d : "#efe4cf", false), false);
    left.position.x = -W / 2;
    left.rotation.y = -Math.PI / 2;
    const rightWin =
      layout && layout.window.x + layout.window.w > layout.faces.right.x
        ? {
            x: Math.max(0, layout.window.x - layout.faces.right.x),
            y: layout.window.y - layout.faces.right.y,
            w: Math.min(D, layout.window.x + layout.window.w - layout.faces.right.x),
            h: layout.window.h,
            faceW: D,
            faceH: H,
          }
        : null;
    const rightTex = faceTexture(imgs.right, "#ffffff", !!rightWin, rightWin);
    const right = makeFace(D, H, rightTex, !!rightWin || !!rightTex.__transparent);
    right.position.x = W / 2;
    right.rotation.y = Math.PI / 2;
    const lidSrc = imgs.lid || imgs.top;
    let lidImg = lidSrc;
    if (lidSrc) {
      const lidCanvas = document.createElement("canvas");
      lidCanvas.width = lidSrc.height;
      lidCanvas.height = lidSrc.width;
      const lidCtx = lidCanvas.getContext("2d");
      lidCtx.translate(0, lidCanvas.height);
      lidCtx.rotate(-Math.PI / 2);
      lidCtx.drawImage(lidSrc, 0, 0);
      lidCanvas.__fit = "contain-face";
      lidImg = lidCanvas;
    }
    const top = makeOrientedFace(
      [
        [hw, hh, hd],
        [-hw, hh, hd],
        [-hw, hh, -hd],
        [hw, hh, -hd],
      ],
      faceTexture(lidImg, erpColors ? erpColors.paper3d : "#eadfcb", false),
      false,
      null,
      false
    );
    const bottom = makeFace(W, D, faceTexture(imgs.bottom, erpColors ? erpColors.paper3d : "#eadfcb", false), false);
    bottom.position.y = -H / 2;
    bottom.rotation.x = Math.PI / 2;

    const glass = new THREE.Mesh(
      new THREE.PlaneGeometry(frontWin.w, frontWin.h),
      new THREE.MeshPhysicalMaterial({
        color: 0xb9e0f2,
        transparent: true,
        opacity: 0.28,
        roughness: 0.08,
        metalness: 0,
        side: THREE.DoubleSide,
      })
    );
    glass.position.set(
      frontWin.x + frontWin.w / 2 - W / 2,
      H / 2 - (frontWin.y + frontWin.h / 2),
      D / 2 + 0.2
    );

    this.group.add(front, back, left, right, top, bottom, glass);
    if (rightWin) {
      const glassRight = glass.clone();
      glassRight.material = glass.material;
      glassRight.geometry = new THREE.PlaneGeometry(rightWin.w, rightWin.h);
      glassRight.position.set(W / 2 + 0.2, H / 2 - (rightWin.y + rightWin.h / 2), D / 2 - (rightWin.x + rightWin.w / 2));
      glassRight.rotation.y = Math.PI / 2;
      this.group.add(glassRight);
    }

    const edges = new THREE.LineSegments(
      new THREE.EdgesGeometry(new THREE.BoxGeometry(W, H, D)),
      new THREE.LineBasicMaterial({ color: erpColors ? 0x1d4ed8 : 0x5a4632 })
    );
    this.group.add(edges);

    this.radius = Math.max(W, H, D) * 2.4;
    this.target.set(0, 0, 0);
    if (this._pendingStl) this.setStl(this._pendingStl, this.stlPlace);
  };

  Preview3D.prototype.setStl = function (stlData, place) {
    this.stlPlace = place || this.stlPlace || "inside";
    this._pendingStl = stlData;
    if (this.stlMesh) {
      this.group.remove(this.stlMesh);
      this.stlMesh.traverse(function (node) {
        if (node.geometry) node.geometry.dispose();
        if (node.material) node.material.dispose();
      });
      this.stlMesh = null;
    }
    if (!stlData) return;

    const geo = new THREE.BufferGeometry();
    geo.setAttribute("position", new THREE.BufferAttribute(stlData.positions, 3));
    geo.setAttribute("normal", new THREE.BufferAttribute(stlData.normals, 3));
    geo.computeBoundingBox();
    const mat = new THREE.MeshStandardMaterial({
      color: 0xf0a23a,
      roughness: 0.45,
      metalness: 0.08,
    });
    const mesh = new THREE.Mesh(geo, mat);
    const b = stlData.bounds;
    const sx = b.size[0] || 1;
    const sy = b.size[1] || 1;
    const sz = b.size[2] || 1;
    const box = this.boxSize;
    let scale;
    if (this.stlPlace === "inside") {
      scale = Math.min((box.w * 0.72) / sx, (box.h * 0.72) / sy, (box.d * 0.72) / sz);
    } else {
      scale = Math.min((box.w * 0.9) / sx, (box.h * 0.9) / sy, (box.d * 0.9) / sz);
    }
    mesh.scale.setScalar(scale);
    mesh.position.set(-b.center[0] * scale, -b.center[1] * scale, -b.center[2] * scale);
    const wrap = new THREE.Group();
    wrap.add(mesh);
    if (this.stlPlace === "beside") {
      wrap.position.x = box.w / 2 + (sx * scale) / 2 + 18;
    }
    this.group.add(wrap);
    this.stlMesh = wrap;
  };

  Preview3D.prototype.setStlPlace = function (place) {
    this.stlPlace = place;
    if (this._pendingStl) this.setStl(this._pendingStl, place);
  };

  global.CajasFunkoPreview3D = Preview3D;
})(window);
