(function () {
  const TOKEN_KEY = "cajas-venta-token";
  document.body.classList.add("venta-editor");

  const params = new URLSearchParams(location.search);
  const disenoId = params.get("diseno") || "";
  let diseno = null;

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

  function pagado() {
    return diseno && diseno.estado === "pagado";
  }

  function pintar() {
    if (!diseno) return;
    document.getElementById("ventaPrecio").textContent = String(diseno.precio);
    document.getElementById("ventaPerfilNombre").textContent = diseno.perfil_nombre || "Perfil";
    const estado = document.getElementById("ventaEstado");
    if (diseno.estado === "pagado") estado.textContent = "Pagado";
    else if (diseno.estado === "pendiente_pago") estado.textContent = "Transferencia pedida · sin pagar";
    else estado.textContent = "Sin pagar";
    document.body.classList.toggle("venta-bloqueado", !pagado());
    const msg = document.getElementById("ventaMsg");
    if (diseno.estado === "pendiente_pago") {
      if (diseno.transferencia_pendiente) {
        msg.textContent = "Los datos de transferencia están pendientes.";
      } else {
        msg.textContent = "Haz la transferencia y espera a que el dueño marque el pago.";
      }
    } else if (!pagado()) {
      msg.textContent = "Puedes editar. El PDF se descarga cuando el dueño marca el pago.";
    } else {
      msg.textContent = "Pago recibido. Ya puedes descargar el PDF.";
    }
  }

  function bloquearExportacion() {
    if (!window.CajasFunkoPdf || window.CajasFunkoPdf.__ventaEnvuelto) return;
    const original = window.CajasFunkoPdf.exportPdf;
    window.CajasFunkoPdf.exportPdf = async function (opts) {
      if (!pagado()) {
        const err = new Error("El PDF se descarga cuando el dueño marca la transferencia como recibida.");
        err.code = "PAGO_PENDIENTE";
        throw err;
      }
      return original.call(this, opts);
    };
    window.CajasFunkoPdf.__ventaEnvuelto = true;
  }

  async function cargar() {
    if (!token() || !disenoId) {
      location.href = window.CajasVenta.href("");
      return;
    }
    diseno = await api("/api/disenos/" + encodeURIComponent(disenoId));
    pintar();
    bloquearExportacion();
  }

  document.getElementById("ventaAplicarOferta").addEventListener("click", async function () {
    try {
      diseno = await api("/api/disenos/" + encodeURIComponent(disenoId) + "/oferta", {
        method: "POST",
        body: JSON.stringify({ codigo: document.getElementById("ventaOferta").value }),
      });
      pintar();
    } catch (err) {
      document.getElementById("ventaMsg").textContent = err.message;
    }
  });

  document.getElementById("ventaPedirPago").addEventListener("click", async function () {
    try {
      diseno = await api("/api/disenos/" + encodeURIComponent(disenoId) + "/pago", {
        method: "POST",
        body: "{}",
      });
      pintar();
    } catch (err) {
      document.getElementById("ventaMsg").textContent = err.message;
    }
  });

  const espera = setInterval(function () {
    if (window.CajasFunkoPdf) {
      bloquearExportacion();
      clearInterval(espera);
    }
  }, 50);

  cargar().catch(function () {
    location.href = window.CajasVenta.href("");
  });
})();
