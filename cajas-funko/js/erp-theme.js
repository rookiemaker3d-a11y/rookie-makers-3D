(function () {
  var params = new URLSearchParams(location.search);
  var inErp = params.get("erp") === "1" || window.parent !== window;
  if (!inErp) return;
  var theme = params.get("theme") === "light" ? "light" : "dark";
  document.documentElement.setAttribute("data-erp-theme", theme);
  document.documentElement.classList.add("erp-theme");
  function paintIcon() {
    var icon = document.querySelector("link[rel='icon']");
    if (!icon) return;
    icon.setAttribute(
      "href",
      "data:image/svg+xml,<svg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 32 32'><rect width='32' height='32' rx='6' fill='%233b82f6'/><rect x='8' y='6' width='16' height='20' rx='2' fill='%23dbeafe'/></svg>"
    );
  }
  function integrate() {
    paintIcon();
    var topbar = document.querySelector(".topbar");
    var bar = document.getElementById("planBar");
    var menu = document.getElementById("menuBtn");
    if (!topbar || !bar || !menu) return;
    bar.insertBefore(menu, bar.firstChild);
    topbar.hidden = true;

    var panel = document.querySelector(".workspace > .panel");
    if (panel) {
      var close = document.createElement("button");
      close.type = "button";
      close.className = "btn erp-close-panel";
      close.textContent = "Cerrar panel";
      close.addEventListener("click", function () {
        document.body.classList.remove("panel-open");
      });
      panel.insertBefore(close, panel.firstChild);
    }

    if (window.parent !== window) {
      var open = document.createElement("a");
      open.className = "btn erp-open-editor";
      open.textContent = "Abrir editor";
      open.title = "Abrir editor en otra pestaña";
      open.target = "_blank";
      open.rel = "noreferrer";
      open.href = location.pathname + "?erp=1&theme=" + document.documentElement.getAttribute("data-erp-theme");
      bar.appendChild(open);
    }
  }
  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", integrate);
  else integrate();

  window.addEventListener("message", function (event) {
    if (event.origin !== location.origin || event.source !== window.parent) return;
    var data = event.data;
    if (!data || data.type !== "rookie-erp-theme") return;
    var next = data.theme === "light" ? "light" : "dark";
    document.documentElement.setAttribute("data-erp-theme", next);
    var open = document.querySelector(".erp-open-editor");
    if (open) open.href = location.pathname + "?erp=1&theme=" + next;
    window.dispatchEvent(new Event("resize"));
  });
  window.CajasErpColors = function () {
    var light = document.documentElement.getAttribute("data-erp-theme") === "light";
    return {
      canvas: light ? "#dbeafe" : "#1e3a5f",
      panel: light ? "#eff6ff" : "#bfdbfe",
      select: "#3b82f6",
      paper3d: light ? "#dbeafe" : "#93c5fd",
    };
  };
})();
