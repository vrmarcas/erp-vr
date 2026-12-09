/* Vitre Decor — regra oficial de parcelamento (checkout Yever): até 6x sem juros, parcela mínima R$ 70,00.
   FONTE ÚNICA no navegador; os parâmetros vêm de window.VitreParcelas (definidos uma vez no snippet vitre-parcelas-config).
   Mesmo cálculo do backend da ValerIA (functions-valeria/src/web_channel/installments.ts), validado pelos mesmos casos. */
(function (root) {
  var R = root.VitreParcelas = root.VitreParcelas || {};
  if (!R.max) R.max = 6; if (!R.min) R.min = 7000;
  R.parcelas = function (cents) { cents = Math.round(Number(cents) || 0); if (cents <= 0) return 1; return Math.max(1, Math.min(R.max, Math.floor(cents / R.min))); };
  R.plano = function (cents) { cents = Math.round(Number(cents) || 0); var n = R.parcelas(cents); return { parcelas: n, parcelaCents: Math.round(cents / n), parcelavel: n >= 2 }; };
  R.brl = function (cents) { return "R$ " + (Math.round(cents) / 100).toFixed(2).replace(".", ",").replace(/\B(?=(\d{3})+(?!\d))/g, "."); };
  /* Atualiza todos os [data-vitre-parcelas] dentro de "scope" para o preço (centavos) informado. Oculta a linha quando não parcela. */
  R.render = function (scope, cents) {
    var els = (scope || document).querySelectorAll("[data-vitre-parcelas]");
    for (var i = 0; i < els.length; i++) {
      var el = els[i], c = cents != null ? cents : Number(el.getAttribute("data-price-cents")), p = R.plano(c);
      el.setAttribute("data-price-cents", String(Math.round(c)));
      var n = el.querySelector("[data-vp-n]"), v = el.querySelector("[data-vp-v]");
      if (n) n.textContent = p.parcelas + "x"; if (v) v.textContent = R.brl(p.parcelaCents);
      el.hidden = !p.parcelavel; el.style.display = p.parcelavel ? "" : "none";
    }
  };
  if (typeof module !== "undefined" && module.exports) module.exports = R;
})(typeof window !== "undefined" ? window : globalThis);
