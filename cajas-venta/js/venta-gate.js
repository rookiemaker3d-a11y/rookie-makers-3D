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

  /* Manda el diseño. Devuelve el PDF, o la pregunta del servidor si va a gastar un uso. */
  async function pedirPdf(contenido, acepta) {
    const res = await fetch(window.CajasVenta.api("/api/disenos/" + encodeURIComponent(disenoId) + "/exportar"), {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: "Bearer " + token() },
      body: JSON.stringify({ diseno: contenido, acepta_uso: acepta }),
    }).catch(function () {
      throw new Error("Se cortó la conexión. Vuelve a descargarlo: si ya se contó el uso, no se cuenta otra vez.");
    });
    if (res.ok && (res.headers.get("Content-Type") || "").indexOf("application/pdf") === 0) {
      const datos = JSON.parse(res.headers.get("X-Cajas-Resultado") || "{}");
      const nombre = /filename="([^"]+)"/.exec(res.headers.get("Content-Disposition") || "");
      return Object.assign(datos, { blob: await res.blob(), nombre: nombre ? nombre[1] : "caja-funko.pdf" });
    }
    const datos = await res.json().catch(function () { return {}; });
    if (datos.usos) pintarUsos(datos.usos);
    if (!res.ok) {
      throw new Error(datos.error || (res.status === 413
        ? "El diseño pesa demasiado. Usa imágenes más ligeras. No se gastó ningún uso."
        : "No se pudo preparar el PDF. Inténtalo de nuevo; si ya se contó el uso, no se cuenta otra vez."));
    }
    return datos;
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

  function pregunta(usos, incluido) {
    if (incluido) {
      return "Este diseño ya estaba pagado. Descargarlo así no gasta usos, pero si después lo cambias, cada versión nueva gastará 1 uso.";
    }
    const quedan = usos.restantes;
    return "Se gastará 1 uso. Te " + (quedan === 1 ? "queda 1 y después te quedarán 0" : "quedan " + quedan + " y después te quedarán " + (quedan - 1)) +
      ". Podrás volver a descargar este mismo diseño sin gastar otro; si lo cambias, gastará uno nuevo.";
  }

  async function aceptar(usos, incluido) {
    if (!(await confirmar(pregunta(usos, incluido)))) throw new Error("Descarga cancelada. No se gastó ningún uso.");
  }

  window.CajasVentaPdf = {
    descargar: async function (contenido, avisar) {
      if (!diseno) throw new Error("Todavía se está abriendo el diseño. Inténtalo de nuevo.");
      // Un diseño que nunca se ha descargado siempre gasta: se pregunta antes de enviarlo para no mandarlo dos veces.
      let acepta = false;
      if (!diseno.descargado) {
        // Rookie Makers pudo darle usos con la página ya abierta.
        diseno = await api("/api/disenos/" + encodeURIComponent(disenoId));
        pintar();
      }
      if (!diseno.descargado) {
        if (!diseno.incluido && diseno.usos.restantes < 1) throw new Error(SIN_USOS);
        await aceptar(diseno.usos, diseno.incluido);
        acepta = true;
      }
      avisar("Preparando el PDF. Puede tardar hasta un minuto…");
      let r = await pedirPdf(contenido, acepta);
      if (!r.blob && r.requiere_confirmacion) {
        await aceptar(r.usos, r.incluido);
        avisar("Preparando el PDF. Puede tardar hasta un minuto…");
        r = await pedirPdf(contenido, true);
      }
      if (!r.blob) throw new Error("No se pudo preparar el PDF. Inténtalo de nuevo.");
      diseno.descargado = true;
      diseno.incluido = false;
      pintarUsos(r.usos);
      guardarArchivo(r.blob, r.nombre);
      return r.nombre;
    },
  };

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

  cargar().catch(function () {
    location.href = window.CajasVenta.href("");
  });
})();
