/* Vitre Decor — regra oficial de parcelamento (checkout Yever): até 6x sem juros, parcela mínima R$ 70,00.
   No navegador, os parâmetros vêm dos atributos data-vp-max/data-vp-min que o snippet vitre-parcelas.liquid emite
   (fonte única do tema). Mesmo cálculo do backend da ValerIA (installments.ts), validado pelos mesmos casos. */
(function (root) {
  var R = root.VitreParcelas = root.VitreParcelas || {};
  R.max = R.max || 6; R.min = R.min || 7000;
  R.parcelas = function (cents, max, min) {
    max = max || R.max; min = min || R.min; cents = Math.round(Number(cents) || 0);
    if (cents <= 0) return 1;
    return Math.max(1, Math.min(max, Math.floor(cents / min)));
  };
  R.plano = function (cents, max, min) {
    cents = Math.round(Number(cents) || 0);
    var n = R.parcelas(cents, max, min);
    return { parcelas: n, parcelaCents: Math.round(cents / n), parcelavel: n >= 2 };
  };
  R.brl = function (cents) {
    return "R$ " + (Math.round(cents) / 100).toFixed(2).replace(".", ",").replace(/\B(?=(\d{3})+(?!\d))/g, ".");
  };
  /* Atualiza UMA linha [data-vitre-parcelas] para o valor (centavos). Oculta a linha quando não parcela. */
  R.renderEl = function (el, cents) {
    var p = R.plano(cents, Number(el.getAttribute("data-vp-max")), Number(el.getAttribute("data-vp-min")));
    el.setAttribute("data-price-cents", String(Math.round(cents)));
    var n = el.querySelector("[data-vp-n]"), v = el.querySelector("[data-vp-v]");
    if (n) n.textContent = p.parcelas + "x";
    if (v) v.textContent = R.brl(p.parcelaCents);
    if (p.parcelavel) { el.removeAttribute("hidden"); el.style.display = ""; } else { el.setAttribute("hidden", ""); el.style.display = "none"; }
  };
  /* Página de produto: preço unitário da variante (padrão) e, se houver, total da quantidade (data-vp-scope="qty"). */
  R.refreshProduct = function (scope, unitCents) {
    if (!scope || !(unitCents > 0)) return;
    var q = scope.querySelector('input[name="quantity"]'); var qty = q ? parseInt(q.value, 10) : 1; if (!(qty > 0)) qty = 1;
    var els = scope.querySelectorAll("[data-vitre-parcelas]");
    for (var i = 0; i < els.length; i++) {
      els[i].setAttribute("data-unit-cents", String(unitCents));
      R.renderEl(els[i], els[i].getAttribute("data-vp-scope") === "qty" ? unitCents * qty : unitCents);
    }
  };
  if (typeof document !== "undefined") {
    var wire = function () {
      try {
        if (typeof subscribe === "function" && typeof PUB_SUB_EVENTS !== "undefined" && PUB_SUB_EVENTS.variantChange) {
          subscribe(PUB_SUB_EVENTS.variantChange, function (ev) {
            var v = ev && ev.data && ev.data.variant; if (!v) return;
            R.refreshProduct(document.querySelector("product-info") || document, Number(v.price));
          });
        }
      } catch (e) {}
    };
    /* pubsub.js do tema carrega com defer: assina depois do DOMContentLoaded. */
    if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", wire); else wire();
    document.addEventListener("change", function (e) {
      var t = e.target; if (!t || t.name !== "quantity" || !t.closest) return;
      var scope = t.closest("product-info") || document;
      var el = scope.querySelector("[data-vitre-parcelas]"); if (!el) return;
      var unit = Number(el.getAttribute("data-unit-cents") || el.getAttribute("data-price-cents"));
      if (unit > 0) R.refreshProduct(scope, unit);
    });
  }
  if (typeof module !== "undefined" && module.exports) module.exports = R;
})(typeof window !== "undefined" ? window : globalThis);
