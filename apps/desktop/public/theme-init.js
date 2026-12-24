try {
  var t = localStorage.getItem("memcanvas:theme");
  var meta = document.querySelector('meta[name="color-scheme"]');
  if (t === "light" || t === "dark") {
    if (meta) meta.setAttribute("content", t);
    document.documentElement.dataset.theme = t;
  } else {
    if (meta) meta.setAttribute("content", "light dark");
    delete document.documentElement.dataset.theme;
  }
} catch (e) {}
