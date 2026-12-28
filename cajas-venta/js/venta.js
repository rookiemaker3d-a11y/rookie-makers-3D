(function () {
  const TOKEN_KEY = "cajas-venta-token";
  const PRIMER_KEY = "cajas-venta-primer-acceso";

  function token() {
    return localStorage.getItem(TOKEN_KEY) || "";
  }

  function tokenPrimerAcceso() {
    return sessionStorage.getItem(PRIMER_KEY) || "";
  }

  async function api(path, opts) {
    const headers = Object.assign({ "Content-Type": "application/json" }, (opts && opts.headers) || {});
    const clave = path === "/api/perfil/primer-acceso" ? tokenPrimerAcceso() : token();
    if (clave) headers.Authorization = "Bearer " + clave;
    const res = await fetch(window.CajasVenta.api(path), Object.assign({}, opts, { headers: headers }));
    const data = await res.json().catch(function () { return {}; });
    if (!res.ok) {
      const err = new Error(data.error || "No se pudo completar.");
      err.status = res.status;
      throw err;
    }
    return data;
  }

  function show(id, on) {
    const el = document.getElementById(id);
    if (el) el.hidden = !on;
  }

  function setError(id, msg) {
    const el = document.getElementById(id);
    if (!el) return;
    el.hidden = !msg;
    el.textContent = msg || "";
  }

  function estadoTexto(d) {
    if (d.estado === "pagado") return "Pagado";
    if (d.estado === "pendiente_pago") return "Transferencia pedida";
    return "Sin pagar";
  }

  async function pintarPerfil() {
    const yo = await api("/api/yo");
    document.getElementById("perfilResumen").textContent = yo.nombre + " · " + yo.correo;
    document.getElementById("usosResumen").textContent = "Usos disponibles: " + yo.usos.restantes + " de " + yo.usos.dados +
      ". Cada diseño nuevo o cambiado que descargas en PDF gasta 1 uso.";
    show("usosAviso", yo.usos.restantes < 1);
    const conPagos = yo.precio_lista !== undefined;
    show("filaPrecio", conPagos);
    if (conPagos) document.getElementById("precioLista").textContent = String(yo.precio_lista);
    const lista = document.getElementById("listaDisenos");
    lista.innerHTML = "";
    if (!yo.disenos.length) {
      const li = document.createElement("li");
      li.textContent = "Todavía no hay diseños.";
      lista.appendChild(li);
    }
    yo.disenos.forEach(function (d) {
      const li = document.createElement("li");
      const info = document.createElement("span");
      info.textContent = conPagos
        ? d.titulo + " · precio " + d.precio + " · " + estadoTexto(d)
        : d.titulo + (d.descargado ? " · PDF descargado" : "");
      const abrir = document.createElement("a");
      abrir.className = "btn";
      abrir.href = window.CajasVenta.href("editor.html?diseno=" + encodeURIComponent(d.id));
      abrir.textContent = "Abrir diseño";
      li.appendChild(info);
      li.appendChild(abrir);
      lista.appendChild(li);
    });
    show("seccionEntrar", false);
    show("seccionPrimerAcceso", false);
    show("seccionPerfil", true);
  }

  async function pintarPrimerAcceso() {
    const datos = await api("/api/perfil/primer-acceso");
    const qr = window.qrcode(0, "M");
    qr.addData(datos.otpauth);
    qr.make();
    document.getElementById("primerNombre").textContent = datos.nombre;
    document.getElementById("primerQr").src = qr.createDataURL(6, 24);
    document.getElementById("primerClaveManual").textContent = datos.clave_manual.match(/.{1,4}/g).join(" ");
    document.getElementById("primerEnlace").href = datos.otpauth;
    show("seccionEntrar", false);
    show("seccionPerfil", false);
    show("seccionPrimerAcceso", true);
  }

  function cerrarPrimerAcceso() {
    sessionStorage.removeItem(PRIMER_KEY);
    document.getElementById("formPrimerAcceso").reset();
    document.getElementById("primerQr").removeAttribute("src");
    document.getElementById("primerClaveManual").textContent = "";
    document.getElementById("primerEnlace").href = "#";
    show("seccionPrimerAcceso", false);
  }

  async function boot() {
    if (window.CajasVenta.staffSession() && !token()) {
      const aviso = document.getElementById("avisoStaff");
      if (aviso) aviso.hidden = false;
    }
    if (tokenPrimerAcceso()) {
      try {
        await pintarPrimerAcceso();
        return;
      } catch (e) {
        if (e.status === 401) cerrarPrimerAcceso();
        setError("entrarError", e.message);
        show("seccionEntrar", true);
        return;
      }
    }
    if (token()) {
      try {
        await pintarPerfil();
        return;
      } catch (e) {
        localStorage.removeItem(TOKEN_KEY);
      }
    }
    show("seccionEntrar", true);
    show("seccionPerfil", false);
  }

  document.getElementById("formEntrar").addEventListener("submit", async function (ev) {
    ev.preventDefault();
    setError("entrarError", "");
    try {
      const data = await api("/api/perfil/entrar", {
        method: "POST",
        body: JSON.stringify({
          correo: document.getElementById("entrarCorreo").value,
          clave: document.getElementById("entrarClave").value,
        }),
      });
      document.getElementById("formEntrar").reset();
      if (data.primer_acceso) {
        localStorage.removeItem(TOKEN_KEY);
        sessionStorage.setItem(PRIMER_KEY, data.token);
        await pintarPrimerAcceso();
        return;
      }
      localStorage.setItem(TOKEN_KEY, data.token);
      await pintarPerfil();
    } catch (err) {
      setError("entrarError", err.message);
    }
  });

  document.getElementById("formPrimerAcceso").addEventListener("submit", async function (ev) {
    ev.preventDefault();
    setError("primerError", "");
    const clave = document.getElementById("primerClave").value;
    if (clave !== document.getElementById("primerConfirmar").value) {
      setError("primerError", "Las contraseñas nuevas no coinciden.");
      return;
    }
    const boton = document.getElementById("primerGuardar");
    boton.disabled = true;
    try {
      const data = await api("/api/perfil/primer-acceso", {
        method: "POST",
        body: JSON.stringify({ clave_nueva: clave, codigo: document.getElementById("primerCodigo").value }),
      });
      localStorage.setItem(TOKEN_KEY, data.token);
      cerrarPrimerAcceso();
      await pintarPerfil();
    } catch (err) {
      if (err.status === 401) {
        cerrarPrimerAcceso();
        show("seccionEntrar", true);
        setError("entrarError", err.message);
      } else {
        document.getElementById("primerCodigo").value = "";
        setError("primerError", err.message);
      }
    } finally {
      boton.disabled = false;
    }
  });

  document.getElementById("primerCancelar").addEventListener("click", function () {
    cerrarPrimerAcceso();
    setError("primerError", "");
    show("seccionEntrar", true);
  });

  document.getElementById("nuevoDiseno").addEventListener("click", async function () {
    const data = await api("/api/disenos", {
      method: "POST",
      body: JSON.stringify({ titulo: "Diseño de caja" }),
    });
    location.href = window.CajasVenta.href("editor.html?diseno=" + encodeURIComponent(data.id));
  });

  document.getElementById("salirBtn").addEventListener("click", async function () {
    try {
      await api("/api/salir", { method: "POST", body: "{}" });
    } catch (_) {}
    localStorage.removeItem(TOKEN_KEY);
    location.reload();
  });

  boot();
})();
