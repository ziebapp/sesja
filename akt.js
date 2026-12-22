// Pilnuje wersji: przy wejściu przełącza na najnowszą, a w otwartej karcie co minutę sprawdza i pokazuje pasek z odświeżeniem.
(function () {
  var mine = window.__wersja;
  function ask(cb) {
    fetch("wersja.json?t=" + Date.now(), { cache: "no-store" }).then(function (r) { return r.json(); }).then(cb).catch(function () {});
  }
  function go(w) {
    var p = new URLSearchParams(location.search);
    p.set("v", w.v);
    location.replace(location.pathname + "?" + p.toString() + location.hash);
  }
  ask(function (w) {
    var p = new URLSearchParams(location.search);
    if (w.v !== mine && p.get("v") !== w.v) go(w);
  });
  var shown = false;
  setInterval(function () {
    if (shown || document.hidden) return;
    ask(function (w) {
      if (w.v === mine || shown) return;
      shown = true;
      var b = document.createElement("button");
      b.textContent = "Jest nowa wersja " + w.nr + " — dotknij, żeby odświeżyć";
      b.style.cssText = "position:fixed;left:50%;top:10px;transform:translateX(-50%);z-index:99999;font:600 14px system-ui,sans-serif;padding:10px 16px;border:0;border-radius:999px;background:#ffd23f;color:#1a1a1a;box-shadow:0 2px 0 rgba(0,0,0,.35)";
      b.onclick = function () { go(w); };
      (document.body || document.documentElement).appendChild(b);
    });
  }, 60000);
})();
