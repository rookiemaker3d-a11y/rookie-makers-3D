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
  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", paintIcon);
  else paintIcon();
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
