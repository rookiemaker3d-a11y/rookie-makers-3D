(function () {
  const TOKEN_KEY = "cajas-venta-dueno";

  function token() {
    return sessionStorage.getItem(TOKEN_KEY) || "";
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
    document.getElementById(id).hidden = !on;
  }

  function setMsg(id, msg, isError) {
    const el = document.getElementById(id);
    el.hidden = !msg;
    el.textContent = msg || "";
    if (isError) el.className = "error";
  }

  async function pintarPanel() {
    const data = await api("/api/dueno/panel");
    const clientes = document.getElementById("listaClientes");
    clientes.innerHTML = "";
    (data.perfiles || []).forEach(function (p) {
      const li = document.createElement("li");
      li.textContent = p.nombre + " · " + p.correo;
      clientes.appendChild(li);
    });
    show("seccionesPagos", !!data.pagos_en_app);
    ["banco", "titular", "cuenta", "clabe", "telefono", "instrucciones"].forEach(function (k) {
      document.getElementById(k).value = data.transferencia[k] || "";
    });
    const aviso = document.getElementById("transferenciaAviso");
    if (data.transferencia_pendiente) {
      aviso.hidden = false;
      aviso.textContent = "Los datos de transferencia están pendientes. El dueño los llena después.";
    } else {
      aviso.hidden = true;
    }
    const ofertas = document.getElementById("listaOfertas");
    ofertas.innerHTML = "";
    (data.ofertas || []).forEach(function (o) {
      const li = document.createElement("li");
      li.textContent = o.codigo + " · precio " + o.precio + (o.activa ? "" : " · apagada");
      ofertas.appendChild(li);
    });
    const pagos = document.getElementById("listaPagos");
    pagos.innerHTML = "";
    if (!(data.pagos || []).length) {
      const li = document.createElement("li");
      li.textContent = "No hay pedidos de pago.";
      pagos.appendChild(li);
    }
    (data.pagos || []).forEach(function (p) {
      const li = document.createElement("li");
      const info = document.createElement("span");
      info.textContent = p.nombre + " · " + p.titulo + " · precio " + p.precio + " · " + (p.estado === "pagado" ? "Pagado" : "Esperando transferencia");
      li.appendChild(info);
      if (p.estado !== "pagado") {
        const btn = document.createElement("button");
        btn.className = "btn btn-accent";
        btn.type = "button";
        btn.textContent = "Marcar transferencia recibida";
        btn.addEventListener("click", async function () {
          await api("/api/dueno/pagos/" + encodeURIComponent(p.id) + "/recibido", { method: "POST", body: "{}" });
          await pintarPanel();
        });
        li.appendChild(btn);
      }
      pagos.appendChild(li);
    });
    show("seccionPinNuevo", false);
    show("seccionPin", false);
    show("panelDueno", true);
  }

  async function boot() {
    const estado = await api("/api/dueno/estado");
    if (token()) {
      try {
        await pintarPanel();
        return;
      } catch (e) {
        sessionStorage.removeItem(TOKEN_KEY);
      }
    }
    show("panelDueno", false);
    show("seccionPinNuevo", !estado.pin_listo);
    show("seccionPin", !!estado.pin_listo);
  }

  document.getElementById("formPinNuevo").addEventListener("submit", async function (ev) {
    ev.preventDefault();
    setMsg("pinNuevoError", "");
    try {
      const data = await api("/api/dueno/pin-inicial", {
        method: "POST",
        body: JSON.stringify({ pin: document.getElementById("pinNuevo").value }),
      });
      sessionStorage.setItem(TOKEN_KEY, data.token);
      await pintarPanel();
    } catch (err) {
      setMsg("pinNuevoError", err.message, true);
    }
  });

  document.getElementById("formPin").addEventListener("submit", async function (ev) {
    ev.preventDefault();
    setMsg("pinError", "");
    try {
      const data = await api("/api/dueno/entrar", {
        method: "POST",
        body: JSON.stringify({ pin: document.getElementById("pinEntrar").value }),
      });
      sessionStorage.setItem(TOKEN_KEY, data.token);
      await pintarPanel();
    } catch (err) {
      setMsg("pinError", err.message, true);
    }
  });

  document.getElementById("formPinCambiar").addEventListener("submit", async function (ev) {
    ev.preventDefault();
    setMsg("pinCambiarError", "");
    setMsg("pinCambiarOk", "");
    try {
      const data = await api("/api/dueno/pin-cambiar", {
        method: "POST",
        body: JSON.stringify({
          pin_actual: document.getElementById("pinActual").value,
          pin_nuevo: document.getElementById("pinNuevoCambio").value,
        }),
      });
      sessionStorage.setItem(TOKEN_KEY, data.token);
      document.getElementById("pinActual").value = "";
      document.getElementById("pinNuevoCambio").value = "";
      setMsg("pinCambiarOk", "PIN actualizado.");
    } catch (err) {
      setMsg("pinCambiarError", err.message, true);
    }
  });

  document.getElementById("formTransferencia").addEventListener("submit", async function (ev) {
    ev.preventDefault();
    const body = {};
    ["banco", "titular", "cuenta", "clabe", "telefono", "instrucciones"].forEach(function (k) {
      body[k] = document.getElementById(k).value;
    });
    await api("/api/dueno/transferencia", { method: "PUT", body: JSON.stringify(body) });
    document.getElementById("transferenciaOk").hidden = false;
    document.getElementById("transferenciaOk").textContent = "Datos guardados.";
    await pintarPanel();
  });

  document.getElementById("formCliente").addEventListener("submit", async function (ev) {
    ev.preventDefault();
    setMsg("clienteError", "");
    setMsg("clienteOk", "");
    const form = ev.target;
    const button = form.querySelector('button[type="submit"]');
    button.disabled = true;
    try {
      await api("/api/dueno/perfiles", {
        method: "POST",
        body: JSON.stringify({
          nombre: document.getElementById("clienteNombre").value,
          correo: document.getElementById("clienteCorreo").value,
          clave: document.getElementById("clienteClave").value,
        }),
      });
      form.reset();
      setMsg("clienteOk", "Cuenta de cliente creada.");
      await pintarPanel();
    } catch (err) {
      setMsg("clienteError", err.message, true);
    } finally {
      button.disabled = false;
    }
  });

  document.getElementById("formOferta").addEventListener("submit", async function (ev) {
    ev.preventDefault();
    setMsg("ofertaError", "");
    try {
      await api("/api/dueno/ofertas", {
        method: "POST",
        body: JSON.stringify({
          codigo: document.getElementById("ofertaCodigo").value,
          precio: Number(document.getElementById("ofertaPrecio").value),
        }),
      });
      document.getElementById("ofertaCodigo").value = "";
      await pintarPanel();
    } catch (err) {
      setMsg("ofertaError", err.message, true);
    }
  });

  boot();
})();
