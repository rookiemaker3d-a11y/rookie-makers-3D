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
    if (!res.ok) {
      const err = new Error(data.error || "No se pudo completar.");
      err.code = data.codigo;
      if (data.usos) pintarUsos(data.usos);
      throw err;
    }
    return data;
  }

  const SIN_USOS = "Ya no te quedan usos. Contacta a Rookie Makers 3D para que te habilite más.";

  function pintarUsos(usos) {
    if (diseno) diseno.usos = usos;
    document.getElementById("ventaUsos").textContent = String(usos.restantes);
    document.getElementById("ventaMsg").textContent = usos.restantes > 0
      ? ""
      : SIN_USOS + " Mientras tanto puedes ver y editar, y volver a descargar un diseño que ya descargaste si no lo cambiaste.";
  }

  function pintar() {
    if (!diseno) return;
    document.getElementById("ventaPerfilNombre").textContent = diseno.perfil_nombre || "Perfil";
    pintarUsos(diseno.usos);
    const conPagos = diseno.precio !== undefined;
    document.getElementById("ventaPagos").hidden = !conPagos;
    if (!conPagos) return;
    document.getElementById("ventaPrecio").textContent = String(diseno.precio);
    const estado = document.getElementById("ventaEstado");
    if (diseno.estado === "pagado") estado.textContent = "Pagado";
    else if (diseno.estado === "pendiente_pago") estado.textContent = "Transferencia pedida · sin pagar";
    else estado.textContent = "Sin pagar";
  }

  async function huellaDe(contenido) {
    if (!window.crypto || !crypto.subtle) {
      throw new Error("Para descargar el PDF abre esta página con https o en esta misma PC.");
    }
    const bytes = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(contenido));
    return Array.from(new Uint8Array(bytes), function (b) {
      return b.toString(16).padStart(2, "0");
    }).join("");
  }

  function confirmar(texto) {
    const dialogo = document.getElementById("ventaDialogo");
    document.getElementById("ventaDialogoTexto").textContent = texto;
    return new Promise(function (resolve) {
      dialogo.returnValue = "no";
      dialogo.addEventListener("close", function () {
        resolve(dialogo.returnValue === "si");
      }, { once: true });
      dialogo.showModal();
    });
  }

  function pedirPermiso(huella, acepta) {
    return api("/api/disenos/" + encodeURIComponent(disenoId) + "/exportar", {
      method: "POST",
      body: JSON.stringify({ huella: huella, acepta_uso: acepta }),
    });
  }

  function guardarArchivo(blob, nombre) {
    const a = document.createElement("a");
    a.href = URL.createObjectURL(blob);
    a.download = nombre;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(function () {
      URL.revokeObjectURL(a.href);
    }, 60000);
  }

  function controlarExportacion() {
    if (!window.CajasFunkoPdf || window.CajasFunkoPdf.__ventaEnvuelto) return;
    const original = window.CajasFunkoPdf.exportPdf;
    window.CajasFunkoPdf.exportPdf = async function (opts) {
      const huella = await huellaDe(opts.contenido);
      let permiso = await pedirPermiso(huella, false);
      pintarUsos(permiso.usos);
      const pendiente = !permiso.autorizado;
      if (pendiente) {
        const quedan = permiso.usos.restantes;
        const acepta = await confirmar(permiso.incluido
          ? "Este diseño ya estaba pagado. Descargarlo así no gasta usos, pero si después lo cambias, cada versión nueva gastará 1 uso."
          : "Se gastará 1 uso. Te " + (quedan === 1 ? "queda 1 y después te quedarán 0" : "quedan " + quedan + " y después te quedarán " + (quedan - 1)) +
            ". Podrás volver a descargar este mismo diseño sin gastar otro; si lo cambias, gastará uno nuevo.");
        if (!acepta) {
          const err = new Error("Descarga cancelada. No se gastó ningún uso.");
          err.code = "CANCELADO";
          throw err;
        }
      }
      // El PDF se arma antes de gastar el uso: si falla, el cliente no pierde nada.
      const result = await original.call(this, Object.assign({}, opts, { download: false }));
      if (pendiente) {
        permiso = await pedirPermiso(huella, true);
        pintarUsos(permiso.usos);
      }
      guardarArchivo(result.blob, result.filename);
      return result;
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

  controlarExportacion();

  cargar().catch(function () {
    location.href = window.CajasVenta.href("");
  });
})();
