(function () {
  var params = new URLSearchParams(location.search);
  var inErp = params.get("erp") === "1" || window.parent !== window;
  if (!inErp) return;
  var theme = params.get("theme") === "light" ? "light" : "dark";
  document.documentElement.setAttribute("data-erp-theme", theme);
  document.documentElement.classList.add("erp-theme");
})();
