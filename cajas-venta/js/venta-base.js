(function () {
  var onErp = location.pathname.indexOf("/cajas-venta") === 0;
  window.CajasVenta = {
    onErp: onErp,
    root: onErp ? "/cajas-venta/" : "/",
    api: function (path) {
      var rest = String(path || "");
      if (rest.indexOf("/api/") === 0) rest = rest.slice(4);
      if (rest.charAt(0) !== "/") rest = "/" + rest;
      return (onErp ? "/cajas-venta-api" : "/api") + rest;
    },
    href: function (rel) {
      return this.root + String(rel || "").replace(/^\//, "");
    },
    staffSession: function () {
      try {
        return Boolean(localStorage.getItem("token") && localStorage.getItem("user"));
      } catch (e) {
        return false;
      }
    },
  };
})();
