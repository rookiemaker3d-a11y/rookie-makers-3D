(function () {
  const TOKEN_KEY = "cajas-venta-token";

  function token() {
    return localStorage.getItem(TOKEN_KEY) || "";
  }

  async function api(path, opts) {
    const headers = Object.assign({ "Content-Type": "application/json" }, (opts && opts.headers) || {});
    if (token()) headers.Authorization = "Bearer " + token();
    const res = await fetch(window.CajasVenta.api(path), Object.assign({}, opts, { headers: headers }));
    const data = await res.json().catch(function () { return {}; });
    if (!res.ok) throw new Error(data.error || "No se pudo completar.");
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
    document.getElementById("precioLista").textContent = String(yo.precio_lista);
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
      info.textContent = d.titulo + " · precio " + d.precio + " · " + estadoTexto(d);
      const abrir = document.createElement("a");
      abrir.className = "btn";
      abrir.href = window.CajasVenta.href("editor.html?diseno=" + encodeURIComponent(d.id));
      abrir.textContent = "Abrir diseño";
      li.appendChild(info);
      li.appendChild(abrir);
      lista.appendChild(li);
    });
    show("seccionAlta", false);
    show("seccionEntrar", false);
    show("seccionPerfil", true);
  }

  async function boot() {
    if (window.CajasVenta.staffSession() && !token()) {
      const aviso = document.getElementById("avisoStaff");
      if (aviso) aviso.hidden = false;
    }
    if (token()) {
      try {
        await pintarPerfil();
        return;
      } catch (e) {
        localStorage.removeItem(TOKEN_KEY);
      }
    }
    show("seccionAlta", true);
    show("seccionEntrar", true);
    show("seccionPerfil", false);
  }

  document.getElementById("formAlta").addEventListener("submit", async function (ev) {
    ev.preventDefault();
    setError("altaError", "");
    try {
      const data = await api("/api/perfil/crear", {
        method: "POST",
        body: JSON.stringify({
          nombre: document.getElementById("altaNombre").value,
          correo: document.getElementById("altaCorreo").value,
          clave: document.getElementById("altaClave").value,
        }),
      });
      localStorage.setItem(TOKEN_KEY, data.token);
      await pintarPerfil();
    } catch (err) {
      setError("altaError", err.message);
    }
  });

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
      localStorage.setItem(TOKEN_KEY, data.token);
      await pintarPerfil();
    } catch (err) {
      setError("entrarError", err.message);
    }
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
