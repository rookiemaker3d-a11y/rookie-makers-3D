(function () {
  var KEY = "cajas-venta-tema";

  function tema() {
    try {
      return localStorage.getItem(KEY) === "claro" ? "claro" : "oscuro";
    } catch (e) {
      return "oscuro";
    }
  }

  function aplicar(next) {
    var value = next === "claro" ? "claro" : "oscuro";
    document.documentElement.setAttribute("data-venta-theme", value);
    if (document.body) {
      document.body.classList.toggle("venta-claro", value === "claro");
      document.body.classList.toggle("venta-oscuro", value !== "claro");
    }
    try {
      localStorage.setItem(KEY, value);
    } catch (e) {}
    var btn = document.getElementById("ventaTemaBtn");
    if (btn) btn.textContent = value === "claro" ? "Modo oscuro" : "Modo claro";
  }

  function bind() {
    aplicar(tema());
    var btn = document.getElementById("ventaTemaBtn");
    if (!btn || btn.__ventaTemaBound) return;
    btn.__ventaTemaBound = true;
    btn.addEventListener("click", function () {
      aplicar(tema() === "claro" ? "oscuro" : "claro");
    });
  }

  aplicar(tema());
  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", bind);
  } else {
    bind();
  }
})();
