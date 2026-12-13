/*!
 * ValerIA — assistente virtual Vitre Decor (widget do site). v1.6.2-fase5 (2026-12-13)
 * 1.6.2: aviso de retomada no site (5.5, desligado no servidor por padrão): a caixa "Que bom ter você de volta" usa o texto/itens do servidor quando houver.
 * 1.6.0: "Iniciar nova conversa" sempre funciona (o pedido de atendimento humano não trava mais o chat); "Falar com a equipe"
 *        leva às duas opções (continuar com a ValerIA ou WhatsApp oficial), sem espera dentro do site.
 *
 * Instalação (tema Shopify, antes de </body>):
 *   <script src="https://<host>/vitre-chat/vitre-chat.js" defer
 *           data-api="https://<região>-<projeto>.cloudfunctions.net/valeriaWebChat"
 *           data-position="right"></script>  (padrão: right)
 *
 * - Sem dependências; Shadow DOM (não herda nem vaza CSS do tema).
 * - Nenhuma credencial aqui: só o token de sessão emitido pelo servidor.
 * - Todo texto é inserido com textContent (nunca innerHTML com dado externo).
 * - Não abre sozinho; não pede cadastro antes da 1ª mensagem.
 */
(function () {
  "use strict";
  if (window.__vitreValeriaLoaded) return;
  window.__vitreValeriaLoaded = true;

  var script = document.currentScript || document.querySelector("script[data-api][src*='vitre-chat']");
  if (!script) return;
  var API = String(script.getAttribute("data-api") || "").replace(/\/+$/, "");
  if (!/^https:\/\//.test(API) && !/^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?\//.test(API + "/")) return;
  var VERSION = "1.6.2-fase5";
  var IS_HOMOLOG = /homolog/i.test(API); // diagnóstico e rótulo de versão SÓ em homologação (nunca em produção)
  var DIAG = false; try { DIAG = IS_HOMOLOG && (/[?&]vdiag=1\b/.test(location.search) || localStorage.getItem("vitre_diag") === "1"); if (IS_HOMOLOG && /[?&]vdiag=1\b/.test(location.search)) localStorage.setItem("vitre_diag", "1"); if (IS_HOMOLOG && /[?&]vdiag=0\b/.test(location.search)) { localStorage.removeItem("vitre_diag"); DIAG = false; } } catch (e) {}
  var POSITION = script.getAttribute("data-position") === "left" ? "left" : "right";
  var OFFSET = Math.max(8, Math.min(200, parseInt(script.getAttribute("data-offset-bottom") || "20", 10) || 20));
  var PRIVACY_URL = script.getAttribute("data-privacy-url") || (location.origin + "/policies/privacy-policy");
  var STORE_ORIGIN = location.origin;
  var LS_KEY = "vitre_valeria_session_v1";
  var SS_STATUS = "vitre_valeria_status_v1";
  var LS_LAST = "vitre_valeria_last_v1";   // última atividade (continuidade entre visitas)
  var SS_VISIT = "vitre_valeria_visit_v1"; // visita atual (aba) já decidiu continuar
  var VISIT_GAP_MS = 30 * 60 * 1000;

  var state = {
    token: null, open: false, sending: false, lastTs: 0, ids: {}, pollTimer: null,
    aguardandoHumano: false, modo: "valeria", started: false, unread: 0,
  };

  // ── utilidades ───────────────────────────────────────────────────────────
  function el(tag, attrs, children) {
    var n = document.createElement(tag);
    if (attrs) Object.keys(attrs).forEach(function (k) {
      if (k === "text") n.textContent = attrs[k];
      else if (k === "class") n.className = attrs[k];
      else if (k.indexOf("on") === 0) n.addEventListener(k.slice(2), attrs[k]);
      else n.setAttribute(k, attrs[k]);
    });
    (children || []).forEach(function (c) { if (c) n.appendChild(c); });
    return n;
  }
  function brl(cents) {
    try { return (cents / 100).toLocaleString("pt-BR", { style: "currency", currency: "BRL" }); } catch (e) { return "R$ " + (cents / 100).toFixed(2).replace(".", ","); }
  }
  function safeProductUrl(u) {
    try { var x = new URL(u); return (x.protocol === "https:" && /\/products\/[a-z0-9-]+$/i.test(x.pathname)) ? x.href : null; } catch (e) { return null; }
  }
  function safeImageUrl(u) {
    try { var x = new URL(u); return (x.protocol === "https:" && (x.hostname === "cdn.shopify.com" || /\/cdn\/shop\//.test(x.pathname))) ? x.href : null; } catch (e) { return null; }
  }
  function rid() {
    var a = new Uint8Array(12); (window.crypto || window.msCrypto).getRandomValues(a);
    return Array.prototype.map.call(a, function (b) { return ("0" + b.toString(16)).slice(-2); }).join("");
  }
  function api(path, opts) {
    opts = opts || {};
    var headers = { "Content-Type": "application/json" };
    if (state.token) headers["X-Valeria-Session"] = state.token;
    return fetch(API + path, { method: opts.method || "GET", headers: headers, body: opts.body ? JSON.stringify(opts.body) : undefined, credentials: "omit", keepalive: !!opts.keepalive })
      .then(function (r) { return r.json().catch(function () { return { ok: false, code: "BAD_JSON" }; }).then(function (j) { j.__status = r.status; return j; }); });
  }

  // ── estilos (isolados no Shadow DOM) ─────────────────────────────────────
  var CSS = [
    ":host{all:initial}",
    "*{box-sizing:border-box;font-family:inherit}",
    ".root{font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,Arial,sans-serif;color:#0D3A40;font-size:14px;line-height:1.45}",
    ".launcher{position:fixed;bottom:calc(" + OFFSET + "px + var(--lift,0px) + env(safe-area-inset-bottom,0px));" + POSITION + ":20px;z-index:2147483000;display:flex;align-items:center;gap:8px;padding:11px 16px 11px 12px;border:none;border-radius:999px;background:#134F57;color:#fff;font-size:13.5px;font-weight:600;letter-spacing:.2px;cursor:pointer;box-shadow:0 6px 22px rgba(13,58,64,.28);transition:transform .15s ease,box-shadow .15s ease}",
    ".launcher{transition:opacity .18s ease,transform .18s ease}.launcher.away{opacity:0;pointer-events:none;transform:translateY(24px)}",
    ".launcher:hover{transform:translateY(-1px);box-shadow:0 10px 26px rgba(13,58,64,.34)}",
    ".launcher:focus-visible{outline:3px solid #9FD3D8;outline-offset:2px}",
    ".launcher .dot{width:26px;height:26px;border-radius:50%;background:#EAF3F3;color:#134F57;display:flex;align-items:center;justify-content:center;font-size:12px;font-weight:800}",
    ".launcher .badge{min-width:18px;height:18px;border-radius:9px;background:#E8A33D;color:#fff;font-size:11px;display:none;align-items:center;justify-content:center;padding:0 5px}",
    ".panel{position:fixed;bottom:calc(" + (OFFSET + 64) + "px + var(--lift,0px));" + POSITION + ":20px;z-index:2147483001;width:380px;max-width:calc(100vw - 24px);height:min(620px,calc(100vh - " + (OFFSET + 90) + "px));background:#fff;border-radius:18px;box-shadow:0 18px 50px rgba(13,58,64,.25);display:none;flex-direction:column;overflow:hidden;border:1px solid #DCE9EA}",
    ".panel.open{display:flex;animation:vv-in .18s ease-out}",
    "@keyframes vv-in{from{opacity:0;transform:translateY(8px)}to{opacity:1;transform:none}}",
    ".lblS{display:none}.grab,.hdr .exp{display:none}",
    // Mobile: botão COM texto (nunca só a letra), painel inferior (bottom sheet) e áreas seguras do iOS
    "@media (max-width:640px){.launcher{" + POSITION + ":14px;padding:10px 14px 10px 10px;max-width:calc(100vw - 28px);min-height:48px}.launcher .lbl{white-space:normal;text-align:left;line-height:1.15;max-width:150px;font-size:13px}.launcher .lblL{display:block}.launcher .lblS{display:none}.launcher .dot{width:30px;height:30px;font-size:14px;flex:none}",
    ".root.is-open .launcher{display:none}",
    ".launcher.away{opacity:0;pointer-events:none;transform:translateY(24px)}",
    ".launcher.compact .lbl{display:none !important}.launcher.compact{padding:9px;gap:0;min-height:0}",
    ".panel{left:0;right:0;top:auto;bottom:0;width:100%;max-width:100%;height:var(--sheet-h,82vh);border-radius:18px 18px 0 0;padding-bottom:env(safe-area-inset-bottom,0px);box-shadow:0 -10px 40px rgba(13,58,64,.28);will-change:transform}",
    ".panel.open.pop{animation:vv-up .22s ease-out}.panel.full{top:0;height:100%;border-radius:0}",
    // Teclado aberto: o painel preenche a área visual (sem padding de área segura, que só vale com o teclado fechado).
    ".panel.kb{top:var(--kb-top,0px) !important;bottom:auto !important;height:var(--kb-h,100%) !important;max-height:var(--kb-h,100%);padding-bottom:0 !important;border-radius:0;animation:none}.panel.kb .grab{display:none}.panel.kb .bar{display:none}.panel.kb{box-shadow:0 160px 0 0 #fff}",
    ".grab{display:block;position:relative;width:100%;height:16px;background:#134F57;border-radius:18px 18px 0 0;flex:none}.grab::after{content:\"\";position:absolute;left:50%;top:7px;width:42px;height:4px;margin-left:-21px;border-radius:2px;background:rgba(255,255,255,.6)}.hdr{padding-top:4px;gap:8px}.hdr .exp{display:inline-block}.hdr .t2{white-space:nowrap;font-size:11px}.hdr button{padding:4px 5px;font-size:18px}",
    ".comp{padding-bottom:12px}.comp textarea{font-size:16px}}",  // 16px evita o zoom automático do Safari ao focar
    "@supports (height:1dvh){@media (max-width:640px){.panel{height:var(--sheet-h,82dvh)}.panel.full{height:100dvh}}}",
    "@media (max-width:359px){.launcher .lblL{display:none}.launcher .lblS{display:block}}",
    "@keyframes vv-up{from{transform:translateY(100%)}to{transform:none}}",
    ".hdr{background:#134F57;color:#fff;padding:14px 14px 12px;display:flex;align-items:center;gap:10px}",
    ".hdr .av{width:36px;height:36px;border-radius:50%;background:#EAF3F3;color:#134F57;display:flex;align-items:center;justify-content:center;font-weight:800;font-size:13px;flex:none}",
    ".hdr .t1{font-weight:700;font-size:15px}.hdr .t2{font-size:11.5px;opacity:.85}",
    ".hdr .sp{flex:0}.hdr .tx{flex:1;min-width:0}.hdr .t2{overflow:hidden;text-overflow:ellipsis}.hdr button{background:transparent;border:none;color:#fff;cursor:pointer;font-size:20px;line-height:1;padding:4px 6px;border-radius:8px}",
    ".hdr button:hover{background:rgba(255,255,255,.12)}",
    ".msgs{flex:1;min-height:0;overflow-y:auto;padding:14px 12px;background:#F6FAFA;display:flex;flex-direction:column;gap:8px}",
    ".msgs>*{flex-shrink:0}",
    ".m{max-width:86%;padding:9px 12px;border-radius:14px;white-space:pre-wrap;word-wrap:break-word;font-size:14px}",
    ".m.visitor{align-self:flex-end;background:#134F57;color:#fff;border-bottom-right-radius:4px}",
    ".m.valeria,.m.human{align-self:flex-start;background:#fff;border:1px solid #E1ECED;border-bottom-left-radius:4px}",
    ".m.human{border-color:#E8A33D}",
    ".m .who{display:block;font-size:10.5px;font-weight:700;color:#1E7A86;margin-bottom:2px}",
    ".m.human .who{color:#B4761C}",
    ".m.system{align-self:center;background:#EAF3F3;color:#134F57;font-size:12px;text-align:center;border-radius:10px;max-width:92%}",
    ".wa{align-self:flex-start;display:inline-flex;align-items:center;gap:8px;margin:2px 0 6px;padding:10px 14px;border-radius:12px;background:#1F8F5F;color:#fff;font-size:13.5px;font-weight:700;text-decoration:none;box-shadow:0 3px 10px rgba(31,143,95,.25)}.wa:hover{background:#18784F}",
    ".cards{display:flex;gap:8px;overflow-x:auto;padding:2px 2px 6px;align-self:stretch;scroll-snap-type:x mandatory}",
    ".card{flex:0 0 172px;scroll-snap-align:start;background:#fff;border:1px solid #E1ECED;border-radius:12px;overflow:hidden;display:flex;flex-direction:column}",
    ".card img{width:100%;height:132px;object-fit:cover;background:#EEF5F5;display:block}",
    ".card .b{padding:8px 10px 10px;display:flex;flex-direction:column;gap:4px;flex:1}",
    ".card .sug{align-self:flex-start;font-size:10.5px;font-weight:700;color:#7A5C3E;background:#F6EFE6;border-radius:999px;padding:2px 8px}",
    ".card .n{font-size:12.5px;font-weight:600;line-height:1.3;max-height:3.9em;overflow:hidden}",
    ".card .p{font-size:13.5px;font-weight:700;color:#134F57}.card .de{font-size:11px;color:#7A8E90;text-decoration:line-through;margin-right:4px;font-weight:400}",
    ".card .na{font-size:11px;color:#9A3B3B}",
    ".card a{margin-top:auto;display:block;text-align:center;background:#134F57;color:#fff;text-decoration:none;font-size:12px;font-weight:600;padding:7px 8px;border-radius:8px}",
    ".card a:hover{background:#1E7A86}",
    ".card .add{margin-top:4px;border:none;background:#1F8F5F;color:#fff;font-weight:700;font-size:12px;padding:8px;border-radius:8px;cursor:pointer}.card .add:hover{background:#18784F}.card .add:disabled{opacity:.6;cursor:default}",
    ".card .ok{font-size:12px;color:#1F8F5F;font-weight:700;text-align:center}.card .err{font-size:11px;color:#9A3B3B}",
    ".card select{width:100%;border:1px solid #CFE2E4;border-radius:8px;padding:5px;font-size:12px;color:#0D3A40;background:#fff}",
    ".card .qty{display:flex;align-items:center;gap:6px;font-size:12px;color:#41595C}.card .qty button{width:24px;height:24px;border:1px solid #CFE2E4;background:#fff;border-radius:6px;cursor:pointer;color:#134F57;font-weight:700}",
    ".card .quiet{margin-top:2px;border:none;background:none;color:#7A8E90;font-size:11px;cursor:pointer;text-decoration:underline}",
    ".card .mini{display:flex;gap:10px;justify-content:center;flex-wrap:wrap}.card .mini a{margin:0;background:none;color:#1E7A86;padding:2px;font-size:11px;text-decoration:underline;white-space:nowrap;display:inline}",
    ".box{align-self:stretch;background:#fff;border:1px solid #E1ECED;border-radius:12px;padding:10px;display:flex;flex-direction:column;gap:8px;font-size:12.5px}",
    ".box h4{margin:0;font-size:13px;color:#134F57}.box .sub{font-size:11px;color:#7A8E90}",
    ".box .ln{display:flex;gap:8px;align-items:center}.box .ln img{width:44px;height:44px;border-radius:8px;object-fit:cover;background:#EEF5F5}.box .ln .t{flex:1;line-height:1.25}.box .ln .v{font-size:11px;color:#7A8E90}",
    ".box .tot{display:flex;justify-content:space-between;font-weight:700;color:#134F57;border-top:1px solid #EEF3F3;padding-top:6px}",
    ".box .acts{display:flex;gap:6px;flex-wrap:wrap}.box .acts button,.box .acts a{border:none;border-radius:8px;padding:8px 10px;font-weight:700;font-size:12.5px;cursor:pointer;text-decoration:none;text-align:center}",
    ".box .go{background:#1F8F5F;color:#fff}.box .go:disabled{opacity:.6}.box .sec{background:#EEF3F3;color:#134F57}.box .msg{font-size:11.5px}.box .msg.e{color:#9A3B3B}.box .msg.k{color:#1F8F5F;font-weight:700}",
    ".typing{align-self:flex-start;background:#fff;border:1px solid #E1ECED;border-radius:14px;padding:10px 14px;display:none}",
    ".typing.on{display:block}.typing i{display:inline-block;width:6px;height:6px;margin:0 2px;border-radius:50%;background:#1E7A86;opacity:.4;animation:vv-b 1s infinite}",
    ".typing .tl{margin-left:6px;font-size:12px;color:#41595C;vertical-align:middle}.typing i:nth-child(2){animation-delay:.15s}.typing i:nth-child(3){animation-delay:.3s}",
    "@keyframes vv-b{0%,100%{opacity:.25;transform:translateY(0)}50%{opacity:1;transform:translateY(-2px)}}",
    ".bar{display:flex;gap:6px;padding:6px 12px;background:#fff;border-top:1px solid #EEF3F3;flex-wrap:wrap}",
    ".chip{border:1px solid #CFE2E4;background:#fff;color:#134F57;border-radius:999px;padding:5px 10px;font-size:12px;cursor:pointer}",
    ".chip:hover{background:#EAF3F3}",
    ".comp{display:flex;gap:8px;padding:10px 12px 12px;background:#fff}",
    ".comp textarea{flex:1;resize:none;border:1px solid #CFE2E4;border-radius:12px;padding:9px 11px;font-size:14px;max-height:96px;min-height:40px;outline:none;color:#0D3A40}",
    ".comp textarea:focus{border-color:#1E7A86}",
    ".comp button{border:none;background:#134F57;color:#fff;border-radius:12px;padding:0 14px;font-weight:700;cursor:pointer}",
    ".comp button:disabled{opacity:.5;cursor:default}",
    // identificação discreta de IA no início da conversa (substitui o antigo rodapé fixo)
    ".ainote{align-self:center;font-size:11px;color:#7A8E90;text-align:center;letter-spacing:.01em;padding:0 8px}",
    ".ainote a{color:#1E7A86;text-decoration:none}.ainote a:hover{text-decoration:underline}",
    ".about{align-self:stretch;background:#fff;border:1px solid #E1ECED;border-radius:12px;padding:12px 14px;font-size:12.5px;line-height:1.5;color:#0D3A40}",
    ".about b{display:block;font-size:13px;margin-bottom:4px;color:#134F57}.about p{margin:0 0 8px}.about a{color:#1E7A86}.about .ver{color:#7A8E90;font-size:11px}",
    ".form{background:#fff;border:1px solid #E1ECED;border-radius:12px;padding:10px;display:flex;flex-direction:column;gap:7px;align-self:stretch}",
    ".form input{border:1px solid #CFE2E4;border-radius:8px;padding:8px 10px;font-size:13px;color:#0D3A40}",
    ".form label{font-size:11.5px;color:#41595C;display:flex;gap:6px;align-items:flex-start}",
    ".form a.ok{display:inline-flex;align-items:center;justify-content:center;text-decoration:none;border-radius:8px;padding:8px 10px;font-weight:700;font-size:12.5px;background:#1F8F5F;color:#fff;cursor:pointer;flex:1;text-align:center}",
    ".form .row{display:flex;gap:6px}.form button{border:none;border-radius:8px;padding:8px 10px;font-weight:700;cursor:pointer;font-size:12.5px}",
    ".form .ok{background:#134F57;color:#fff;flex:1}.form .cx{background:#EEF3F3;color:#134F57}",
    ".form .err{color:#9A3B3B;font-size:11.5px;min-height:14px}",
    ".menu{position:absolute;top:56px;" + (POSITION === "left" ? "left" : "right") + ":10px;background:#fff;border:1px solid #E1ECED;border-radius:10px;box-shadow:0 8px 24px rgba(0,0,0,.12);display:none;flex-direction:column;z-index:2}",
    ".menu.on{display:flex}.menu button{background:#fff;border:none;text-align:left;padding:10px 14px;font-size:13px;color:#0D3A40;cursor:pointer}.menu button:hover{background:#F2F8F8}.menu a{display:block;padding:10px 14px;font-size:13px;color:#0D3A40;text-decoration:none}.menu a:hover{background:#F2F8F8}",
    // ── Safari iOS (achado do teste real, 2026-12-09) ─────────────────────────────────────────────
    // CAUSA: a regra mobile ".comp textarea{font-size:16px}" vinha ANTES da regra base (14px), mesma especificidade, e perdia.
    // O Safari aplica zoom automático ao focar campo com fonte < 16px; com o zoom a viewport visual encolhe e o painel/preços/botões
    // "estouram" a largura. Todo campo editável fica com 16px no celular (sem user-scalable=no: o zoom do usuário é preservado).
    "@media (max-width:640px){.root textarea,.root input,.root select{font-size:16px !important}.root .card select{padding:8px 6px}.root .form input{padding:10px}}",
    // Nada pode ultrapassar a largura: filhos flex encolhem (min-width:0), texto longo quebra, preço/subtotal nunca é cortado.
    ".root,.panel{max-width:100%}.panel{overflow:hidden}.msgs,.msgs>*{min-width:0;max-width:100%}.m,.box,.card,.form,.about,.ainote{overflow-wrap:anywhere}",
    ".box{min-width:0}.box .ln>*{min-width:0}.box .ln .t{flex:1 1 auto}.box .ln>div:last-child{flex:none;white-space:nowrap;font-weight:700}.box .tot span{white-space:nowrap}",
    ".hdr{min-width:0}.hdr button{flex:none}.comp{min-width:0}.comp textarea{min-width:0;width:100%}.comp button{flex:none}.form input,.form textarea{min-width:0;width:100%}.form .row{flex-wrap:wrap}",
    ".cards{max-width:100%;overscroll-behavior-x:contain}.card{min-width:0}",
  ].join("\n");

  // ── montagem ────────────────────────────────────────────────────────────
  var host, shadow, panel, msgsEl, typingEl, input, sendBtn, badgeEl, menuEl, chipsEl;

  function build() {
    // Elemento próprio (não <div>) + display inline com !important: achado da homologação
    // no tema Dawn real — a regra global "div:empty { display: none }" escondia o host,
    // que só tem conteúdo no Shadow DOM.
    host = document.createElement("vitre-valeria-chat");
    host.id = "vitre-valeria-widget";
    host.style.setProperty("display", "block", "important");
    host.style.setProperty("position", "static", "important");
    document.body.appendChild(host);
    shadow = host.attachShadow ? host.attachShadow({ mode: "closed" }) : host;
    var style = el("style"); style.textContent = CSS; shadow.appendChild(style);
    var root = el("div", { class: "root" });
    badgeEl = el("span", { class: "badge", "aria-hidden": "true" });
    var launcher = el("button", { class: "launcher", type: "button", "aria-label": "Abrir chat com a ValerIA, consultora virtual da Vitre Decor", onclick: toggle }, [
      el("span", { class: "dot", text: "V", "aria-hidden": "true" }), el("span", { class: "lbl lblL", text: "Precisa de ajuda para escolher?" }), el("span", { class: "lbl lblS", text: "Ajuda para escolher?" }), badgeEl,
    ]);
    menuEl = el("div", { class: "menu", role: "menu" }, [
      el("button", { type: "button", text: "Falar com a equipe", onclick: function () { menuEl.classList.remove("on"); askTeam(); } }),
      el("button", { type: "button", text: "Meu carrinho", "data-cartview": "1", onclick: function () { menuEl.classList.remove("on"); showCart(); } }),
      el("button", { type: "button", text: "Receber ajuda ou continuar depois", "data-contato": "1", style: "display:none", onclick: function () { menuEl.classList.remove("on"); showContatoForm(); } }),
      el("button", { type: "button", text: "Iniciar nova conversa", "data-newconv": "1", onclick: function () { menuEl.classList.remove("on"); newConversation(); } }),
      el("button", { type: "button", text: "Apagar esta conversa", onclick: function () { menuEl.classList.remove("on"); forget(); } }),
      el("button", { type: "button", text: "Sobre a ValerIA", onclick: function () { menuEl.classList.remove("on"); showAbout(); } }),
      el("a", { href: PRIVACY_URL, target: "_blank", rel: "noopener noreferrer", role: "menuitem", text: "Política de privacidade", onclick: function () { menuEl.classList.remove("on"); } }),
    ]);
    msgsEl = el("div", { class: "msgs", role: "log", "aria-live": "polite" });
    typingEl = el("div", { class: "typing", role: "status", "aria-live": "polite", "aria-label": "ValerIA está preparando a resposta" }, [el("i"), el("i"), el("i"), el("span", { class: "tl", text: "" })]);
    input = el("textarea", { rows: "1", maxlength: "600", placeholder: "Escreva sua mensagem…", "aria-label": "Mensagem" });
    input.addEventListener("keydown", function (e) { if (e.key === "Enter" && !e.shiftKey) { e.preventDefault(); send(); } });
    wireKeyboard();
    sendBtn = el("button", { type: "button", text: "Enviar", onclick: function () { send(); } });
    chipsEl = el("div", { class: "bar" }, chipsForPage().map(chip));    panel = el("div", { class: "panel", role: "dialog", "aria-label": "Chat Vitre Decor" }, [
      el("div", { class: "grab", "aria-hidden": "true" }),
      el("div", { class: "hdr" }, [
        el("div", { class: "av", text: "V", "aria-hidden": "true" }),
        el("div", { class: "tx" }, [
          el("div", { class: "t1", text: "ValerIA" }),
          el("div", { class: "t2", text: "Consultora virtual · Vitre Decor" }),
        ]),
        el("div", { class: "sp" }),
        el("button", { type: "button", "aria-label": "Mais opções", text: "⋯", onclick: function () { menuEl.classList.toggle("on"); } }),
        el("button", { type: "button", class: "exp", "aria-label": "Expandir ou reduzir o chat", text: "⤢", onclick: function () { panel.classList.toggle("full"); layoutPanel(); } }),
        el("button", { type: "button", "aria-label": "Minimizar o chat (a conversa continua)", text: "–", onclick: toggle }),
        el("button", { type: "button", "aria-label": "Fechar chat", text: "×", onclick: toggle }),
      ]),
      menuEl,
      msgsEl,
      chipsEl,
      el("div", { class: "comp" }, [input, sendBtn]),
    ]);
    try { host.setAttribute("data-version", VERSION); } catch (e) {}
    rootEl = root; launcherEl = launcher; root.appendChild(launcher); root.appendChild(panel); shadow.appendChild(root);
    setupMobile();
    msgsEl.appendChild(typingEl);
  }

  var rootEl = null;
  function isMobile() { return window.innerWidth <= 640; }
  function chipsForPage() {
    var p = location.pathname || "";
    if (/\/products\//.test(p)) return ["Quais são as medidas?", "O que combina com essa peça?", "Como posso utilizar este produto?", "Tem opções semelhantes?"];
    if (/\/collections\//.test(p)) return ["Qual é o mais barato?", "O que é mais vendido?", "Presentes até R$ 300"];
    if (/^\/cart/.test(p)) return ["O que combina com meu carrinho?", "Presentes até R$ 300"];
    return ["Organização de maquiagem", "Mesa posta e cozinha", "Presentes até R$ 300", "Organização da casa"];
  }
  // Painel inferior: altura ~82% da área visível; com o teclado aberto prioriza o campo de mensagem (visualViewport).
  // ── diagnóstico de viewport (SÓ homologação, ?vdiag=1): grava números de layout, nunca conteúdo de mensagens nem dados pessoais ──
  var diagQ = [], diagT = null, diagN = 0;
  function ancestorFlags() {
    var out = [], n = host ? host.parentElement : null, i = 0;
    try { while (n && i++ < 8) { var cs = getComputedStyle(n), f = []; ["transform", "filter", "perspective", "contain", "will-change", "overflow"].forEach(function (k) { var v = cs.getPropertyValue(k); if (v && v !== "none" && v !== "auto" && v !== "visible" && v !== "normal") f.push(k); }); if (cs.position !== "static") f.push("pos:" + cs.position); if (f.length) out.push(n.tagName.toLowerCase() + ":" + f.join("+")); n = n.parentElement; } } catch (e) {}
    return out.join(",").slice(0, 160);
  }
  function safeBottom() { try { var d = document.createElement("div"); d.style.cssText = "position:fixed;left:0;bottom:0;height:env(safe-area-inset-bottom,0px);width:1px;visibility:hidden"; document.body.appendChild(d); var h = d.getBoundingClientRect().height; d.remove(); return Math.round(h); } catch (e) { return -1; } }
  function diag(ev) {
    if (!DIAG || !panel) return;
    var vv = window.visualViewport || {}, pr = panel.getBoundingClientRect(), cs = getComputedStyle(panel), r = Math.round;
    var typing = false; try { typing = !!shadow && shadow.activeElement === input; } catch (e) {}
    diagQ.push({ ev: String(ev).slice(0, 14), t: r(performance.now()), ih: window.innerHeight, iw: window.innerWidth, ch: document.documentElement.clientHeight, vvh: r(vv.height || 0), vvw: r(vv.width || 0), vvt: r(vv.offsetTop || 0), vvl: r(vv.offsetLeft || 0), vvs: +(vv.scale || 1).toFixed(2), vvp: r(vv.pageTop || 0), sy: r(window.scrollY), pt: r(pr.top), pb: r(pr.bottom), ph: r(pr.height), kb: panel.classList.contains("kb") ? 1 : 0, ae: typing ? 1 : 0, pos: cs.position, ptop: cs.top, pbot: cs.bottom, phei: cs.height, ppb: cs.paddingBottom, safe: safeBottom(), anc: ancestorFlags(), ver: VERSION });
    if (diagQ.length > 60) diagQ.shift();
    if (!diagT) diagT = setTimeout(function () { diagT = null; var b = diagQ.splice(0, 40); if (!b.length) return; diagN += b.length; api("/diag", { method: "POST", body: { rows: b } }).catch(function () {}); }, 1500);
  }
  var settleUntil = 0;
  function layoutPanel(why) {
    if (!panel) return;
    if (!isMobile()) { panel.classList.remove("kb"); panel.style.bottom = ""; panel.style.removeProperty("--sheet-h"); return; }
    var vv = window.visualViewport;
    if (!vv) { panel.classList.remove("kb"); panel.style.removeProperty("--sheet-h"); return; }
    // Zoom manual do visitante: as medidas do viewport visual não valem para o layout — volta ao padrão (o zoom nunca é travado).
    if (vv.scale && vv.scale > 1.02) { panel.classList.remove("kb"); panel.style.bottom = ""; panel.style.removeProperty("--sheet-h"); return; }
    var typing = false; try { typing = !!shadow && shadow.activeElement === input; } catch (e) {}
    var kb = Math.round(window.innerHeight - vv.height - vv.offsetTop);
    var kbOpen = kb > 80 || (typing && vv.height < window.innerHeight * 0.85);
    if (kbOpen) {
      // Painel = exatamente o viewport VISUAL. Laço FECHADO: mede onde o painel realmente ficou e corrige a diferença (cobre qualquer
      // deslocamento do iOS entre layout viewport e viewport visual, sem depender de uma suposição sobre a causa).
      // FONTE ÚNICA de posicionamento: position:fixed é relativo ao layout viewport, e a área visível é [offsetTop, offsetTop+height] nele.
      // Medido no iPhone real (iOS 18.7): getBoundingClientRect() vem no referencial do viewport VISUAL (rect.top = top - offsetTop), por isso
      // o laço fechado da 1.5.x comparava referenciais diferentes e somava offsetTop duas vezes (top=778 com offsetTop=389), jogando o painel
      // para baixo da tela. Sem correção por medição: top=offsetTop, altura=height, e só.
      panel.classList.add("kb"); panel.style.bottom = "";
      panel.style.setProperty("--kb-top", Math.round(Math.max(0, vv.offsetTop)) + "px"); panel.style.setProperty("--kb-h", Math.round(vv.height) + "px");
      setTimeout(scroll, 50);
    } else {
      panel.classList.remove("kb");
      panel.style.bottom = "";
      panel.style.setProperty("--sheet-h", panel.classList.contains("full") ? "100%" : Math.round(vv.height * 0.82) + "px");
    }
    diag(why || "layout");
  }
  // O iOS anima o teclado: reavalia em instantes (os eventos do visualViewport às vezes chegam antes do fim da animação) e restaura a rolagem da loja.
  var scrollBeforeKb = null;
  // O iOS anima o teclado e às vezes NÃO dispara o evento final: durante ~1,6 s após focar/desfocar reavalia a cada quadro (barato; só mobile).
  function settleLayout(tag) {
    settleUntil = Date.now() + 1600;
    if (settleLayout.run) return; settleLayout.run = true;
    var last = 0;
    (function tick(t) { if (t - last > 60) { last = t; layoutPanel(tag || "settle"); } if (Date.now() < settleUntil) requestAnimationFrame(tick); else settleLayout.run = false; })(0);
  }
  function wireKeyboard() {
    input.addEventListener("focus", function () { if (isMobile()) { scrollBeforeKb = window.scrollY; diag("focus"); settleLayout("settle-f"); } });
    input.addEventListener("blur", function () { diag("blur"); settleLayout("settle-b"); if (scrollBeforeKb !== null) { var y = scrollBeforeKb; scrollBeforeKb = null; setTimeout(function () { try { window.scrollTo(0, y); } catch (e) {} }, 350); } });
  }
  // O botão sobe sozinho quando há barra fixa de compra (ex.: "Adicionar ao carrinho") no rodapé da loja.
  function liftAboveStoreBars() {
    if (!rootEl) return;
    var lift = 0;
    try {
      var xs = [window.innerWidth * 0.2, window.innerWidth * 0.5, window.innerWidth * 0.85];
      xs.forEach(function (x) {
        document.elementsFromPoint(x, window.innerHeight - 3).forEach(function (n) {
          if (n === host || (host && host.contains(n))) return;
          var c = n, depth = 0;
          while (c && c !== document.body && depth++ < 8) {
            var cs = getComputedStyle(c);
            if ((cs.position === "fixed" || cs.position === "sticky") && c.getBoundingClientRect().height < 220) {
              var r = c.getBoundingClientRect();
              if (r.width > window.innerWidth * 0.4 && r.bottom >= window.innerHeight - 2) lift = Math.max(lift, Math.round(window.innerHeight - r.top));
              break;
            }
            c = c.parentElement;
          }
        });
      });
    } catch (e) {}
    rootEl.style.setProperty("--lift", Math.min(lift, 180) + "px");
    avoidBuyControls();
  }
  // Nunca cobre controles de compra: se o botão da ValerIA sobrepuser "Adicionar ao carrinho", "Comprar agora",
  // seletor de variante ou "Finalizar compra" da loja, ele se recolhe até a rolagem liberar o espaço.
  var BUY_SEL = 'button[name="add"],form[action*="/cart/add"] [type="submit"],.product-form__submit,[data-add-to-cart],.shopify-payment-button button,variant-selects,variant-radios,fieldset.product-form__input,a[href*="/checkout"],button[name="checkout"]';
  // Preço, preço promocional, desconto no Pix, parcelamento, quantidade e variantes também são protegidos (a leitura deles ajuda a vender).
  var INFO_SEL = '.price,.price__container,.product__pix,.product__installments,[class*="price-item"],[class*="pix"],[class*="installment"],[class*="parcel"],quantity-input,.quantity,.product-form__quantity';
  // Retângulo "justo" do conteúdo (texto) — o bloco inteiro costuma ocupar a largura toda e geraria falso positivo.
  function tightRect(n) {
    try { var rg = document.createRange(); rg.selectNodeContents(n); var r = rg.getBoundingClientRect(); if (r.width > 4 && r.height > 4) return r; } catch (e) {}
    return n.getBoundingClientRect();
  }
  function overlaps(r, lr) { return r.width >= 8 && r.height >= 8 && r.bottom >= 0 && r.top <= window.innerHeight && r.left < lr.right + 6 && r.right > lr.left - 6 && r.top < lr.bottom + 6 && r.bottom > lr.top - 6; }
  var lmode = "normal", pendMode = "normal", pendAt = 0;
  // Modo do botão: normal (com texto) → compacto (só o ícone, mesmo canto) → recolhido. Troca só depois de ~450 ms estável (sem pular durante a rolagem).
  function avoidBuyControls() {
    if (!launcherEl || state.open) return;
    function hitAt(compact) {
      launcherEl.classList.toggle("compact", compact); launcherEl.classList.remove("away");
      var lr = launcherEl.getBoundingClientRect(), hit = false;
      try {
        document.querySelectorAll(BUY_SEL).forEach(function (n) { if (hit || (host && host.contains(n))) return; var rr = n.matches && n.matches('variant-selects,variant-radios,fieldset') ? tightRect(n) : n.getBoundingClientRect(); if (overlaps(rr, lr)) hit = true; });
        if (!hit) document.querySelectorAll(INFO_SEL).forEach(function (n) { if (hit || (host && host.contains(n))) return; if (overlaps(tightRect(n), lr)) hit = true; });
      } catch (e) {}
      return hit;
    }
    var want = "normal";
    if (hitAt(false)) want = hitAt(true) ? "away" : "compact";
    // devolve ao modo vigente enquanto aguarda a estabilidade
    var apply = function (m) { launcherEl.classList.toggle("compact", m === "compact"); launcherEl.classList.toggle("away", m === "away"); lmode = m; };
    if (want === lmode) { apply(lmode); pendMode = want; return; }
    apply(lmode);
    var now = Date.now();
    if (pendMode !== want) { pendMode = want; pendAt = now; return; }
    if (now - pendAt >= 450) apply(want);
  }
  var launcherEl = null;
  function setupMobile() {
    var t = null; var later = function () { if (t) return; t = setTimeout(function () { t = null; liftAboveStoreBars(); setTimeout(avoidBuyControls, 500); }, 200); };
    window.addEventListener("scroll", later, { passive: true }); window.addEventListener("resize", function () { later(); layoutPanel("win-resize"); });
    if (window.visualViewport) { window.visualViewport.addEventListener("resize", function () { layoutPanel("vv-resize"); }); window.visualViewport.addEventListener("scroll", function () { layoutPanel("vv-scroll"); }); }
    setInterval(liftAboveStoreBars, 2500); setTimeout(liftAboveStoreBars, 400);
    // Deslizar para baixo no cabeçalho/alça minimiza (só no mobile; a conversa continua).
    var y0 = null, dy = 0;
    var start = function (e) { if (!isMobile() || !e.touches || e.touches.length !== 1) return; y0 = e.touches[0].clientY; dy = 0; };
    var move = function (e) { if (y0 === null) return; dy = Math.max(0, e.touches[0].clientY - y0); panel.style.transform = "translateY(" + dy + "px)"; };
    var end = function () { if (y0 === null) return; var d = dy; y0 = null; dy = 0; if (d > 90) { panel.style.transform = ""; if (state.open) toggle(); } else { panel.style.transform = ""; } };
    Array.prototype.forEach.call(panel.querySelectorAll(".hdr,.grab"), function (n) { n.addEventListener("touchstart", start, { passive: true }); n.addEventListener("touchmove", move, { passive: true }); n.addEventListener("touchend", end); n.addEventListener("touchcancel", end); });
  }

  function chip(label) {
    return el("button", { class: "chip", type: "button", text: label, onclick: function () { input.value = label; send(); } });
  }

  // ── renderização ────────────────────────────────────────────────────────
  function addSystem(text) {
    msgsEl.insertBefore(el("div", { class: "m system", text: text }), typingEl);
    scroll();
  }
  // ── Fase 2: carrinho real da Shopify (Ajax Cart API oficial, mesma origem; nenhuma credencial) ───────
  function F() { return state.features || {}; }
  function jfetch(path, init) {
    init = init || {}; init.credentials = "same-origin"; init.headers = Object.assign({ Accept: "application/json" }, init.headers || {});
    return fetch(path, init).then(function (r) { return r.json().catch(function () { return {}; }).then(function (j) { return { ok: r.ok, status: r.status, json: j }; }); });
  }
  function cartJson() { return jfetch("/cart.js").then(function (r) { return r.ok ? r.json : null; }); }
  function cartPost(path, body) { return jfetch(path, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) }); }
  function cartLinesForServer() {
    if (!(F().cartView || F().cartAdd)) return Promise.resolve([]);
    var t = new Promise(function (res) { setTimeout(function () { res(null); }, 1500); });
    return Promise.race([cartJson(), t]).then(function (c) {
      return c && Array.isArray(c.items) ? c.items.slice(0, 30).map(function (i) { return { variantId: String(i.variant_id), quantity: i.quantity }; }) : [];
    }).catch(function () { return []; });
  }
  function syncTheme(cart) {
    try {
      var n = (cart && cart.item_count) | 0;
      document.querySelectorAll(".cart-btn").forEach(function (b) {
        b.classList.toggle("is-empty", n === 0); b.setAttribute("data-valeria-count", String(n));
        var c = b.querySelector(".cart-count,.cart-count-bubble,[data-cart-count]"); if (c) c.textContent = String(n);
      });
      document.dispatchEvent(new CustomEvent("cart:updated", { detail: { cart: cart } }));
    } catch (e) {}
  }
  function productHandle(url) { var m = String(url || "").match(/\/products\/([A-Za-z0-9_.-]+)/); return m ? m[1] : null; }
  // Preço/estoque ao vivo na loja ANTES de adicionar: se mudou, o visitante confirma de novo (nunca preço desatualizado).
  function liveCheck(url, variantId, expectedCents) {
    var h = productHandle(url); if (!h) return Promise.resolve({ ok: true });
    return jfetch("/products/" + h + ".js").then(function (r) {
      if (!r.ok || !r.json || !Array.isArray(r.json.variants)) return { ok: true };
      var v = r.json.variants.filter(function (x) { return String(x.id) === String(variantId); })[0];
      if (!v) return { ok: false, msg: "Esta opção não está mais disponível na loja." };
      if (v.available === false) return { ok: false, msg: "Este produto acabou de ficar indisponível." };
      if (typeof expectedCents === "number" && v.price !== expectedCents) return { ok: false, changed: v.price, msg: "O preço mudou para " + brl(v.price) + ". Toque de novo para confirmar." };
      return { ok: true };
    }).catch(function () { return { ok: true }; });
  }
  function eventId() { return rid(); }
  function trackCommerce(type, extra) {
    if (!state.token) return;
    var body = Object.assign({ type: type, clientEventId: eventId() }, extra || {});
    try { api("/event", { method: "POST", body: body, keepalive: true }); } catch (e) {}
  }
  // Adiciona itens ao carrinho da PRÓPRIA sessão do visitante. Só roda por clique dele.
  function addItems(items, origin, tag) {
    var checks = items.map(function (i) { return liveCheck(i.url, i.variantId, i.expectedCents); });
    return Promise.all(checks).then(function (rs) {
      var bad = rs.filter(function (r) { return !r.ok; })[0];
      if (bad) return { ok: false, msg: bad.msg, changed: bad.changed };
      /* marca oculta _valeria SÓ com a atribuição ligada (padrão: desligada) */ var lines = items.map(function (i) { var o = { id: Number(i.variantId), quantity: i.quantity }; if (tag && F().attribution) o.properties = { _valeria: tag }; return o; });
      return cartPost("/cart/add.js", { items: lines }).then(function (r) {
        if (!r.ok) return { ok: false, msg: (r.json && (r.json.description || r.json.message)) || "A loja não conseguiu adicionar agora." };
        return cartJson().then(function (cart) {
          syncTheme(cart);
          items.forEach(function (i) { trackCommerce("cart_add", { productId: i.productId, variantId: i.variantId, quantity: i.quantity, origin: origin }); });
          return { ok: true, cart: cart };
        });
      });
    }).catch(function () { return { ok: false, msg: "Não consegui falar com a loja agora." }; });
  }
  function removeOrChange(kind, items) {
    return cartJson().then(function (cart) {
      var ops = [];
      items.forEach(function (i) {
        var lines = (cart.items || []).filter(function (l) { return String(l.variant_id) === String(i.variantId); });
        lines.forEach(function (l, idx) { ops.push({ id: l.key, quantity: kind === "remove" ? 0 : (idx === 0 ? i.quantity : 0) }); });
      });
      if (!ops.length) return { ok: false, msg: "Esse item não está mais no carrinho." };
      return ops.reduce(function (p, op) { return p.then(function (acc) { return acc && acc.ok === false ? acc : cartPost("/cart/change.js", op); }); }, Promise.resolve({ ok: true })).then(function (r) {
        if (!r.ok) return { ok: false, msg: "A loja não conseguiu atualizar o carrinho." };
        return cartJson().then(function (c2) { syncTheme(c2); items.forEach(function (i) { trackCommerce(kind === "remove" ? "cart_remove" : "cart_change", { productId: i.productId, variantId: i.variantId, quantity: kind === "remove" ? 0 : i.quantity, origin: "proposal" }); }); return { ok: true, cart: c2 }; });
      });
    }).catch(function () { return { ok: false, msg: "Não consegui falar com a loja agora." }; });
  }
  // Checkout OFICIAL da Vitre = Yever. O script da Yever (snippet yever-checkout) só religa links do documento
  // (a[href="/checkout"] → endShopping); os links do chat ficam no Shadow DOM fechado e NÃO seriam religados — iriam ao
  // checkout nativo da Shopify, contornando a Yever. Por isso o chat chama o próprio endShopping() da Yever; sem ele,
  // vai para /cart (o snippet da Yever redireciona o carrinho para o checkout dela). Nunca usa /checkout.
  function goCheckout(e) {
    trackCommerce("checkout_click");
    try { if (typeof window.endShopping === "function") { if (e && e.preventDefault) e.preventDefault(); window.endShopping(e || null); return false; } } catch (err) {}
    return true;
  }
  function cartActions(extraClass) {
    var row = el("div", { class: "acts" });
    row.appendChild(el("button", { type: "button", class: "sec", text: "Continuar comprando", onclick: function () { row.parentNode && row.parentNode.removeChild(row); } }));
    // Hotfix 2026-12-10: abre o carrinho OFICIAL da loja (/cart, mesma sessão Shopify → mesmos produtos/variantes/quantidades).
    // Antes chamava showCart(), que desenhava OUTRO cartão no chat a cada clique (duplicação, sem navegar).
    if (F().cartView) row.appendChild(el("a", { class: "sec", href: "/cart", text: "Ver meu carrinho" }));
    row.appendChild(el("a", { class: "go", href: "/cart", text: "Finalizar minha compra", onclick: goCheckout }));
    return row;
  }
  var cartBoxEl = null, cartBusy = false;
  function showCart() {
    if (cartBusy) return; // um clique = uma leitura (ignora repetição enquanto a anterior não terminou)
    cartBusy = true;
    cartJson().then(function (cart) {
      cartBusy = false;
      if (!cart) { addSystem("Não consegui ler o carrinho agora."); return; }
      trackCommerce("cart_view");
      // Um único cartão do carrinho por vez: o anterior sai, o novo (atualizado) entra no fim da conversa.
      if (cartBoxEl && cartBoxEl.parentNode) cartBoxEl.parentNode.removeChild(cartBoxEl);
      var box = el("div", { class: "box", "data-cartbox": "1" });
      cartBoxEl = box;
      box.appendChild(el("h4", { text: "Seu carrinho" }));
      if (!cart.items || !cart.items.length) { box.appendChild(el("div", { text: "Seu carrinho está vazio." })); msgsEl.insertBefore(box, typingEl); scroll(); return; }
      cart.items.forEach(function (i) {
        var img = i.image ? safeImageUrl(i.image) : null;
        box.appendChild(el("div", { class: "ln" }, [
          img ? el("img", { src: img, alt: "", width: "44", height: "44" }) : null,
          el("div", { class: "t" }, [document.createTextNode(String(i.product_title || i.title || "")), (i.variant_title && i.variant_title !== "Default Title") ? el("div", { class: "v", text: String(i.variant_title) }) : null, el("div", { class: "v", text: i.quantity + " × " + brl(i.final_price != null ? i.final_price : i.price) })]),
          el("div", { text: brl(i.final_line_price != null ? i.final_line_price : i.line_price) }),
        ]));
      });
      if (cart.total_discount > 0) box.appendChild(el("div", { class: "sub", text: "Descontos aplicados pela loja: " + brl(cart.total_discount) }));
      box.appendChild(el("div", { class: "tot" }, [el("span", { text: "Subtotal" }), el("span", { text: brl(cart.total_price) })]));
      box.appendChild(el("div", { class: "sub", text: "Frete e prazo são calculados no carrinho/checkout da loja." }));
      box.appendChild(cartActions());
      msgsEl.insertBefore(box, typingEl); scroll();
    }, function () { cartBusy = false; });
  }
  var PROPOSAL_TITLE = { add: "Adicionar ao carrinho", combo: "Combinação sugerida pela ValerIA", remove: "Remover do carrinho", change: "Atualizar quantidade" };
  var PROPOSAL_BTN = { add: "Adicionar ao carrinho", combo: "Adicionar combinação", remove: "Remover do carrinho", change: "Atualizar quantidade" };
  function renderProposal(p) {
    if (!p || !Array.isArray(p.items) || !p.items.length) return null;
    if (!(F().cartAdd || F().combos)) return null;
    var box = el("div", { class: "box" });
    box.appendChild(el("h4", { text: p.kind === "combo" && p.label ? p.label : (PROPOSAL_TITLE[p.kind] || "Carrinho") }));
    if (p.kind === "combo") box.appendChild(el("div", { class: "sub", text: "Sugestão da ValerIA com produtos reais da loja — não é um kit oficial e não há desconto de kit." }));
    p.items.forEach(function (i) {
      var img = i.image ? safeImageUrl(i.image) : null;
      box.appendChild(el("div", { class: "ln" }, [
        img ? el("img", { src: img, alt: "", width: "44", height: "44" }) : null,
        el("div", { class: "t" }, [document.createTextNode(String(i.title)), i.variantTitle ? el("div", { class: "v", text: String(i.variantTitle) }) : null, el("div", { class: "v", text: i.quantity + " × " + brl(i.unitCents) })]),
        el("div", { text: brl(i.unitCents * i.quantity) }),
      ]));
    });
    if (p.kind === "add" || p.kind === "combo") {
      box.appendChild(el("div", { class: "tot" }, [el("span", { text: "Total dos itens" }), el("span", { text: brl(p.totalCents) })]));
      box.appendChild(el("div", { class: "sub", text: "Valores da loja; o total final é confirmado no carrinho/checkout." }));
    }
    var msg = el("div", { class: "msg" });
    var btn = el("button", { type: "button", class: "go", text: PROPOSAL_BTN[p.kind] || "Confirmar" });
    btn.addEventListener("click", function () {
      if (btn.getAttribute("data-busy") === "1" || btn.getAttribute("data-done") === "1") return; // duplo clique/retry
      btn.setAttribute("data-busy", "1"); btn.disabled = true; msg.className = "msg"; msg.textContent = "Um instante…";
      var items = p.items.map(function (i) { return { productId: i.productId, variantId: i.variantId, quantity: i.quantity, url: i.url, expectedCents: i.unitCents }; });
      var run = (p.kind === "remove" || p.kind === "change") ? removeOrChange(p.kind, items) : addItems(items, p.kind === "combo" ? "combo" : "proposal", p.tag);
      run.then(function (r) {
        btn.removeAttribute("data-busy");
        if (!r.ok) {
          btn.disabled = false; msg.className = "msg e"; msg.textContent = r.msg || "Não foi possível agora.";
          if (r.changed) {
            // Preço mudou na loja: mostra o valor vigente e exige nova confirmação (nunca adiciona com preço desatualizado).
            p.items.forEach(function (i) { i.unitCents = r.changed; });
            p.totalCents = p.items.reduce(function (t, i) { return t + i.unitCents * i.quantity; }, 0);
            var nb = renderProposal(p);
            if (nb && box.parentNode) { box.parentNode.replaceChild(nb, box); var nm = nb.querySelector(".msg"); if (nm) { nm.className = "msg e"; nm.textContent = r.msg; } }
          }
          return;
        }
        btn.setAttribute("data-done", "1"); msg.className = "msg k"; msg.textContent = p.kind === "remove" ? "✓ Removido do carrinho." : p.kind === "change" ? "✓ Quantidade atualizada." : "✓ Adicionado ao carrinho.";
        box.appendChild(cartActions()); scroll();
      });
    });
    box.appendChild(el("div", { class: "acts" }, [btn]));
    box.appendChild(msg);
    return box;
  }

  function renderMessage(m, replay) {
    if (!m || !m.id || state.ids[m.id]) return;
    state.ids[m.id] = true;
    if (typeof m.createdAt === "number" && m.createdAt > state.lastTs) state.lastTs = m.createdAt;
    var from = m.from === "visitor" || m.from === "valeria" || m.from === "human" || m.from === "system" ? m.from : null;
    if (!from) return;
    if (m.text) {
      var b = el("div", { class: "m " + from });
      if (from === "valeria") b.appendChild(el("span", { class: "who", text: "ValerIA · assistente virtual" }));
      if (from === "human") b.appendChild(el("span", { class: "who", text: (m.authorName || "Equipe") + " · Vitre Decor" }));
      b.appendChild(document.createTextNode(String(m.text)));
      msgsEl.insertBefore(b, typingEl);
    }
    if (Array.isArray(m.cards) && m.cards.length) {
      var row = el("div", { class: "cards" });
      m.cards.slice(0, 4).forEach(function (c) { var card = renderCard(c); if (card) row.appendChild(card); });
      if (row.childNodes.length) msgsEl.insertBefore(row, typingEl);
    }
    if (from === "valeria" && m.cartProposal) { var pb = renderProposal(m.cartProposal); if (pb) msgsEl.insertBefore(pb, typingEl); }
    // Coerência texto×tela: se a ValerIA manda "tocar em Finalizar minha compra no cartão do carrinho" ou descreve o carrinho,
    // o cartão do carrinho (leitura do carrinho oficial da loja) aparece junto — só em mensagens novas, nunca no replay do histórico.
    if (!replay && from === "valeria" && !m.cartProposal && !(m.action && m.action.type === "open_cart") && F().cartView && typeof m.createdAt === "number" && Date.now() - m.createdAt < 90000 &&
        /finalizar minha compra|cart[aã]o do carrinho|no seu carrinho/i.test(String(m.text || ""))) showCart();
    if (from === "valeria" && m.action && m.action.type === "open_cart") {
      var oc = el("div", { class: "box" }, [el("div", { class: "acts" }, [el("a", { class: "go", href: "/cart", text: "Abrir meu carrinho" })])]);
      msgsEl.insertBefore(oc, typingEl);
    }
    var wa = from === "valeria" && m.action ? safeWhatsappUrl(m.action) : null;
    if (wa) {
      // Só abre com o toque do visitante (nova aba); o widget nunca redireciona sozinho.
      var btn = el("button", { class: "wa", type: "button", text: String(m.action.label || "Solicitar orçamento pelo WhatsApp").slice(0, 60) });
      btn.addEventListener("click", function () { openWhatsappForm(m.action, wa, btn); });
      msgsEl.insertBefore(btn, typingEl);
      if (!replay && /Falar com a Vitre no WhatsApp/.test(String(m.action.label || ""))) {
        var keep = el("button", { class: "wa", type: "button", text: "Continuar com a ValerIA" });
        keep.style.cssText = "background:#fff;color:#134F57;border:1px solid #CFE2E4";
        keep.addEventListener("click", function () { keep.remove(); try { input.focus(); } catch (e) {} });
        msgsEl.insertBefore(keep, typingEl);
      }
    }
    if ((from === "human" || from === "valeria") && !state.open) { state.unread++; updateBadge(); }
    scroll();
  }
  function renderCard(c) {
    var url = safeProductUrl(c.url); if (!url || typeof c.priceCents !== "number") return null;
    var img = c.image ? safeImageUrl(c.image) : null;
    var price = el("div", { class: "p" });
    var curCents = c.priceCents;
    function paintPrice(cents, compare, from) {
      price.textContent = "";
      if (typeof compare === "number" && compare > cents) price.appendChild(el("span", { class: "de", text: brl(compare) }));
      price.appendChild(document.createTextNode((from ? "a partir de " : "") + brl(cents)));
    }
    paintPrice(c.priceCents, c.compareAtCents, c.priceMaxCents > c.priceCents);
    var link = el("a", { href: url, text: F().cartAdd ? "Ver detalhes" : "Ver produto", onclick: function () { trackClick(c.productId); } });
    // Sugestão complementar / opção superior: identificada como sugestão (não aparece como item "solto").
    var tag = c.role === "complement" ? "Sugestão complementar" : c.role === "upsell" ? "Opção superior sugerida" : null;
    var body = [tag ? el("div", { class: "sug", text: tag }) : null, el("div", { class: "n", text: String(c.title || "") }), price, c.available === false ? el("div", { class: "na", text: "Indisponível no momento" }) : null];
    var card;
    if (F().cartAdd && c.available !== false) {
      var sel = null, qty = 1, variantId = c.variantId ? String(c.variantId) : null;
      if (!variantId && Array.isArray(c.variants) && c.variants.length > 1) {
        sel = el("select", { "aria-label": "Escolha a opção" }, [el("option", { value: "", text: "Escolha a opção" })]);
        c.variants.forEach(function (v) { if (/^\d{5,20}$/.test(String(v.variantId))) { var o = el("option", { value: String(v.variantId), text: String(v.title) + " — " + brl(v.priceCents) + (v.available ? "" : " (indisponível)") }); if (!v.available) o.disabled = true; sel.appendChild(o); } });
        sel.addEventListener("change", function () { variantId = sel.value || null; var v = c.variants.filter(function (x) { return String(x.variantId) === sel.value; })[0]; if (v) { curCents = v.priceCents; paintPrice(v.priceCents, v.compareAtCents, false); } });
      }
      var qn = el("span", { text: "1" });
      var qrow = el("div", { class: "qty" }, [el("span", { text: "Qtd" }),
        el("button", { type: "button", "aria-label": "Menos", text: "−", onclick: function () { qty = Math.max(1, qty - 1); qn.textContent = String(qty); } }), qn,
        el("button", { type: "button", "aria-label": "Mais", text: "+", onclick: function () { qty = Math.min(20, qty + 1); qn.textContent = String(qty); } })]);
      var note = el("div", { class: "err" });
      var add = el("button", { type: "button", class: "add", text: "Adicionar ao carrinho" });
      add.addEventListener("click", function () {
        if (add.getAttribute("data-busy") === "1") return; // duplo clique
        if (!variantId) { note.textContent = "Escolha a opção antes de adicionar."; return; }
        note.textContent = ""; add.setAttribute("data-busy", "1"); add.disabled = true; add.textContent = "Adicionando…";
        var origin = c.role === "complement" ? "complement" : c.role === "upsell" ? "upsell" : "card";
        addItems([{ productId: c.productId, variantId: variantId, quantity: qty, url: url, expectedCents: curCents }], origin, state.tag || "").then(function (r) {
          add.removeAttribute("data-busy");
          if (!r.ok) { add.disabled = false; add.textContent = "Adicionar ao carrinho"; note.textContent = r.msg || "Não foi possível agora."; if (r.changed) { curCents = r.changed; paintPrice(r.changed, null, false); } return; }
          add.textContent = "✓ Adicionado"; add.disabled = true;
          var mini = el("div", { class: "mini" }, []);
          if (F().cartView) mini.appendChild(el("a", { href: "/cart", text: "Ver meu carrinho" })); // carrinho oficial (hotfix 2026-12-10)
          mini.appendChild(el("a", { href: "/cart", text: "Finalizar", onclick: goCheckout }));
          card.querySelector(".b").appendChild(mini);
        });
      });
      body.push(sel, qrow, add, note);
      if (c.role === "complement" || c.role === "upsell") body.push(el("button", { type: "button", class: "quiet", text: "Agora não", onclick: function () { trackCommerce("dismiss", { productId: String(c.productId) }); if (card.parentNode) card.parentNode.removeChild(card); } }));
    }
    body.push(link);
    card = el("div", { class: "card" }, [img ? el("img", { src: img, alt: String(c.title || "Produto"), width: "172", height: "132", onload: scroll }) : null, el("div", { class: "b" }, body)]);
    return card;
  }
  function scroll() { msgsEl.scrollTop = msgsEl.scrollHeight; }
  function updateBadge() {
    badgeEl.textContent = String(state.unread);
    badgeEl.style.display = state.unread > 0 ? "inline-flex" : "none";
  }
  // Indicador honesto enquanto a resposta é preparada (sem prometer etapas que podem não ocorrer).
  var typingTimers = [];
  // Identificação discreta do uso de IA: uma linha no início do atendimento (não fica fixa no rodapé).
  function addAiNote() {
    if (msgsEl.querySelector(".ainote")) return;
    var n = el("div", { class: "ainote" }, [
      document.createTextNode("Atendimento com inteligência artificial · "),
      el("a", { href: PRIVACY_URL, target: "_blank", rel: "noopener noreferrer", text: "Privacidade" }),
    ]);
    msgsEl.insertBefore(n, msgsEl.firstChild);
  }
  function showAbout() {
    var old = msgsEl.querySelector(".about"); if (old) old.remove();
    var box = el("div", { class: "about", role: "note" }, [
      el("b", { text: "Sobre a ValerIA" }),
      el("p", { text: "A ValerIA é a consultora virtual da Vitre Decor. Ela utiliza inteligência artificial para ajudar você a encontrar e comparar peças — não é uma pessoa." }),
      el("p", { text: "Preços, prazos e condições finais são sempre os apresentados na loja e no checkout." }),
      el("a", { href: PRIVACY_URL, target: "_blank", rel: "noopener noreferrer", text: "Política de privacidade" }),
      IS_HOMOLOG ? el("div", { class: "ver", text: "v" + VERSION + (DIAG ? " · diag" : "") }) : null,
    ]);
    msgsEl.insertBefore(box, typingEl); scroll();
  }
  function setTyping(on) {
    typingTimers.forEach(clearTimeout); typingTimers = [];
    var tl = typingEl.querySelector(".tl");
    typingEl.classList.toggle("on", !!on);
    if (on) {
      if (tl) tl.textContent = "Preparando sua resposta…";
      typingTimers.push(setTimeout(function () { if (tl) tl.textContent = "Só mais um instante…"; }, 6000));
      typingTimers.push(setTimeout(function () { if (tl) tl.textContent = "Ainda preparando — obrigada pela paciência."; }, 14000));
      msgsEl.appendChild(typingEl); scroll();
    } else if (tl) tl.textContent = "";
  }
  function setBusy(b) { state.sending = b; sendBtn.disabled = b; }
  function applyState(st) {
    if (!st) return;
    state.modo = st.modo; state.aguardandoHumano = !!st.aguardandoHumano;
  }

  // ── fluxo ───────────────────────────────────────────────────────────────
  function toggle() {
    state.open = !state.open;
    panel.classList.toggle("open", state.open);
    if (state.open) { panel.classList.add("pop"); setTimeout(function () { panel.classList.remove("pop"); }, 400); } // animação só na abertura (não a cada fechar do teclado)
    if (rootEl) rootEl.classList.toggle("is-open", state.open);
    if (state.open) layoutPanel(); else { panel.style.transform = ""; }
    if (state.open) {
      state.unread = 0; updateBadge();
      if (!state.started) start(); else startPolling();
      setTimeout(function () { try { input.focus(); } catch (e) {} }, 50);
    } else { stopPolling(); }
  }

  function start() {
    state.started = true;
    try { state.token = localStorage.getItem(LS_KEY); } catch (e) { state.token = null; }
    setTyping(true);
    api("/session", { method: "POST", body: { pagePath: location.pathname } }).then(function (r) {
      setTyping(false);
      if (!r.ok) { addSystem(r.code === "CHANNEL_DISABLED" ? "O chat está indisponível no momento. Você pode falar com a gente pelo WhatsApp da loja." : "Não consegui abrir o chat agora. Tente novamente em instantes."); state.started = false; return; }
      if (r.token) { state.token = r.token; try { localStorage.setItem(LS_KEY, r.token); } catch (e) {} }
      state.features = r.features || {};
      // Marca opaca (pseudônimo) da sessão, gravada como propriedade OCULTA _valeria nos itens adicionados pelo chat.
      try { if (window.crypto && crypto.subtle && state.token) crypto.subtle.digest("SHA-256", new TextEncoder().encode(state.token)).then(function (d) { state.tag = "vlr_" + Array.prototype.map.call(new Uint8Array(d), function (b) { return ("0" + b.toString(16)).slice(-2); }).join("").slice(0, 16); }); } catch (e) {}
      Array.prototype.forEach.call(menuEl.querySelectorAll("[data-cartview]"), function (b) { b.style.display = state.features.cartView ? "" : "none"; });
      Array.prototype.forEach.call(menuEl.querySelectorAll("[data-contato]"), function (b) { b.style.display = state.features.contactCapture ? "" : "none"; });
      addAiNote();
      addSystem(r.disclosure || "Sou a ValerIA, assistente virtual da Vitre Decor.");
      (r.messages || []).forEach(function (m) { renderMessage(m, true); }); // histórico = replay (sem efeitos)
      if ((r.messages || []).length) chipsEl.style.display = "none";
      applyState(r.state);
      startPolling();
      maybeAskContinue(r);
      touchVisit();
    }).catch(function () { setTyping(false); state.started = false; addSystem("Sem conexão no momento. Tente novamente em instantes."); });
  }

  function send() {
    var text = String(input.value || "").trim();
    if (!text || state.sending || !state.token) return;
    if (text.length > 600) text = text.slice(0, 600);
    input.value = "";
    chipsEl.style.display = "none";
    touchVisit();
    var cid = rid();
    var local = { id: "local_" + cid, from: "visitor", text: text, createdAt: 0 };
    // Achado na homologação real: o poll podia trazer a cópia do servidor (v_<cid>) antes da
    // resposta do POST e a mensagem aparecia duas vezes. O id do servidor é reservado ANTES do envio.
    state.ids["v_" + cid] = true;
    renderMessage(local);
    setBusy(true);
    if (state.modo !== "humano" && !state.aguardandoHumano) setTyping(true);
    cartLinesForServer().then(function (cartLines) {
      var body = { text: text, clientMessageId: cid, pagePath: location.pathname, after: state.lastTs };
      if (cartLines.length || F().cartView) body.cart = cartLines;
      try { var pv = document.querySelector('form[action*="/cart/add"] [name="id"]'); if (pv && /^\d{5,20}$/.test(String(pv.value))) body.pageVariantId = String(pv.value); } catch (e) {}
      return api("/message", { method: "POST", body: body });
    }).then(function (r) {
      setTyping(false); setBusy(false);
      if (!r.ok) {
        if (r.__status === 401) { try { localStorage.removeItem(LS_KEY); } catch (e) {} state.token = null; state.started = false; addSystem("Sua sessão expirou. Feche e abra o chat novamente."); return; }
        if (r.code === "TOO_FAST") { addSystem("Só um instante — aguarde um pouco antes de enviar outra mensagem."); return; }
        if (r.__status === 429) { addSystem("Muitas mensagens em pouco tempo. Tente novamente mais tarde ou fale com a equipe."); return; }
        if (r.code === "CHANNEL_DISABLED") { addSystem("O chat foi pausado. Você pode falar com a gente pelo WhatsApp da loja."); return; }
        addSystem("Não consegui enviar agora. Tente novamente."); return;
      }
      (r.messages || []).forEach(function (m) { renderMessage(m); }) /* nunca passar o índice como "replay" */;
      applyState(r.state);
      if (r.reason === "HUMAN" && !r.aiReplied) addSystemOnce("hum", "Sua mensagem foi entregue à equipe da Vitre Decor.");
      if (r.reason === "AI_UNAVAILABLE") showHandoffForm();
      // Encaminhado pela ValerIA sem contato: oferece (opcional) o mesmo formulário para não perder a conversa.
      if (r.offerContact) showHandoffForm({ continuidade: true });
    }).catch(function () { setTyping(false); setBusy(false); addSystem("Sem conexão. Sua mensagem pode não ter sido enviada."); });
  }

  var shownOnce = {};
  function addSystemOnce(key, text) { if (shownOnce[key]) return; shownOnce[key] = true; addSystem(text); }

  function poll() {
    // Fase 5 (latência): não consulta enquanto uma mensagem está em envio — a resposta já traz as mensagens, e a
    // consulta paralela ocupava a instância do servidor (1 requisição por instância), empurrando o envio para uma fria.
    if (!state.token || state.sending) return;
    api("/poll?after=" + encodeURIComponent(String(state.lastTs)), {}).then(function (r) {
      if (r.ok) { (r.messages || []).forEach(function (m) { renderMessage(m); }) /* nunca passar o índice como "replay" */; applyState(r.state); }
      else if (r.__status === 401) { stopPolling(); }
    }).catch(function () {});
  }
  function startPolling() {
    stopPolling();
    state.pollTimer = setInterval(function () { if (document.visibilityState === "visible") poll(); }, state.aguardandoHumano || state.modo === "humano" ? 3000 : 5000);
  }
  function stopPolling() { if (state.pollTimer) clearInterval(state.pollTimer); state.pollTimer = null; }

  function safeWhatsappUrl(a) {
    if (!a || a.type !== "whatsapp" || typeof a.url !== "string") return null;
    return /^https:\/\/wa\.me\/55\d{10,11}\?text=[^\s"'<>]{1,2000}$/.test(a.url) ? a.url : null;
  }
  // Formulário compacto antes do WhatsApp: nome (já preenchido se informado), WhatsApp opcional, resumo EDITÁVEL.
  // Sem e-mail. O WhatsApp só abre por clique; a mensagem é enviada pelo cliente no aplicativo.
  function openWhatsappForm(action, url, anchorBtn) {
    if (anchorBtn && anchorBtn.getAttribute("data-open") === "1") return;
    if (anchorBtn) anchorBtn.setAttribute("data-open", "1");
    var q = url.indexOf("?text="); var base = url.slice(0, q);
    var text = ""; try { text = decodeURIComponent(url.slice(q + 6)); } catch (e) { text = ""; }
    var nome = el("input", { type: "text", maxlength: "40", placeholder: "Seu nome", value: action.nome ? String(action.nome) : "", "aria-label": "Seu nome" });
    var resumo = el("textarea", { rows: "6", maxlength: "1200", "aria-label": "Resumo da solicitação (você pode editar)" }); resumo.value = text;
    resumo.style.cssText = "border:1px solid #CFE2E4;border-radius:8px;padding:8px 10px;font-size:13px;color:#0D3A40;font-family:inherit;resize:vertical;min-width:0;width:100%;box-sizing:border-box";
    var tel = el("input", { type: "tel", inputmode: "tel", maxlength: "20", placeholder: "Seu WhatsApp (opcional)", "aria-label": "Seu WhatsApp (opcional)" });
    var cons = el("input", { type: "checkbox" });
    var consRow = el("label", { style: "display:none" }, [cons, document.createTextNode("Autorizo a Vitre Decor a me contatar sobre este atendimento (opcional).")]);
    tel.addEventListener("input", function () { consRow.style.display = tel.value.replace(/\D/g, "").length >= 10 ? "flex" : "none"; });
    var form = el("div", { class: "form" });
    // Link nativo (<a target=_blank>) em vez de window.open: nunca é barrado como pop-up no Safari do iPhone e abre o app do WhatsApp.
    // O href é recalculado a cada digitação e de novo no clique; nada é enviado automaticamente.
    var go = el("a", { class: "ok", role: "button", href: base, target: "_blank", rel: "noopener noreferrer", text: "Continuar pelo WhatsApp" });
    var buildMsg = function () {
      var m = String(resumo.value || "").trim(); var n = String(nome.value || "").trim();
      if (m && n && m.toLowerCase().indexOf(n.toLowerCase()) < 0) m = "Olá! Sou " + n + ". " + m.replace(/^Olá!\s*/, "");
      return m;
    };
    var syncHref = function () { var m = buildMsg(); go.setAttribute("href", base + "?text=" + encodeURIComponent(m.slice(0, 1500))); };
    resumo.addEventListener("input", syncHref); nome.addEventListener("input", syncHref); syncHref();
    go.addEventListener("click", function (ev) {
      var msg = buildMsg(); var nm = String(nome.value || "").trim();
      if (!msg) { ev.preventDefault(); resumo.focus(); return; }
      syncHref();
      try { api("/whatsapp-intent", { method: "POST", body: { nome: nm, resumo: msg, whatsapp: tel.value, consent: !!cons.checked }, keepalive: true }); } catch (e) {}
      form.remove(); if (anchorBtn) anchorBtn.removeAttribute("data-open");
      addSystem("Abrimos o WhatsApp com a sua mensagem. Revise e envie por lá. Se preferir, é só continuar por aqui.");
    });
    var back = el("button", { class: "cx", type: "button", text: "Voltar", onclick: function () { form.remove(); if (anchorBtn) anchorBtn.removeAttribute("data-open"); } });
    [el("div", { class: "t", style: "font-weight:700;color:#134F57", text: "Continuar pelo WhatsApp da Vitre" }), el("label", {}, [document.createTextNode("Seu nome")]), nome, el("label", {}, [document.createTextNode("Resumo da sua solicitação (pode editar)")]), resumo, tel, consRow,
     el("div", { class: "sub", style: "font-size:11px;color:#7A8E90", text: "O WhatsApp vai abrir com esta mensagem; você confere e envia por lá. Não enviamos nada por você." }),
     el("div", { class: "row" }, [back, go])].forEach(function (n) { form.appendChild(n); });
    msgsEl.insertBefore(form, typingEl); scroll();
  }
  function trackWhatsapp() {
    if (!state.token) return;
    try { api("/event", { method: "POST", body: { type: "whatsapp_click" }, keepalive: true }); } catch (e) {}
  }
  function trackClick(productId) {
    if (!state.token || !/^\d{1,20}$/.test(String(productId || ""))) return;
    try { api("/event", { method: "POST", body: { type: "card_click", productId: String(productId) }, keepalive: true }); } catch (e) {}
  }

  // Fase 5 (P3): contato VOLUNTÁRIO — só aparece com features.contactCapture. Nunca obrigatório: o chat segue igual
  // sem preencher. Finalidade escolhida ANTES; WhatsApp primeiro, e-mail como alternativa; campanhas é uma caixa
  // SEPARADA e desmarcada (pedir ajuda não inscreve em campanhas).
  function showContatoForm() {
    if (!F().contactCapture) return;
    if (!state.open) toggle();
    if (shadow.querySelector && shadow.querySelector(".form")) return;
    var OPC = [["retorno_equipe", "Receber ajuda da equipe (retorno deste atendimento)"], ["link_continuar_compra", "Receber o link para continuar a compra depois"], ["selecao_whatsapp", "Receber esta seleção de produtos pelo WhatsApp"]];
    var escolhido = "retorno_equipe";
    var radios = OPC.map(function (o, i) {
      var r = el("input", { type: "radio", name: "vlr_contato_opcao", value: o[0], style: "width:auto;flex:0 0 auto;margin:2px 0 0" }); if (i === 0) r.checked = true;
      r.addEventListener("change", function () { if (r.checked) { escolhido = o[0]; err.textContent = ""; } });
      return el("label", { style: "display:flex;align-items:flex-start;justify-content:flex-start;gap:8px;text-align:left;font-size:12px" }, [r, document.createTextNode(o[1])]);
    });
    var zap = el("input", { type: "tel", inputmode: "tel", maxlength: "20", placeholder: "Seu WhatsApp (com DDD)", autocomplete: "tel", "aria-label": "Seu WhatsApp com DDD" });
    var mail = el("input", { type: "email", maxlength: "120", placeholder: "ou seu e-mail", autocomplete: "email", "aria-label": "Seu e-mail (alternativa ao WhatsApp)" });
    var camp = el("input", { type: "checkbox", style: "width:auto;flex:0 0 auto;margin:2px 0 0" }); // desmarcada por padrão
    var err = el("div", { class: "err", role: "alert" });
    var form = el("div", { class: "form" });
    var ok = el("button", { class: "ok", type: "button", text: "Enviar contato" });
    var cancel = el("button", { class: "cx", type: "button", text: "Agora não", onclick: function () { form.remove(); } });
    ok.addEventListener("click", function () {
      var w = String(zap.value || "").trim(); var e = String(mail.value || "").trim();
      if (!w && !e) { err.textContent = "Informe um WhatsApp ou um e-mail — ou toque em \"Agora não\" para seguir só pelo chat."; return; }
      if (escolhido === "selecao_whatsapp" && !w) { err.textContent = "Para receber a seleção pelo WhatsApp, informe o seu WhatsApp."; return; }
      ok.disabled = true;
      api("/contato", { method: "POST", body: { opcao: escolhido, whatsapp: w || undefined, email: e || undefined, aceitaCampanhas: !!camp.checked } }).then(function (r) {
        ok.disabled = false;
        if (r && r.ok) { form.remove(); poll(); return; }
        var c = r && r.code;
        err.textContent = c === "WHATSAPP_INVALIDO" ? "Confira o WhatsApp: DDD + número de celular." : c === "EMAIL_INVALIDO" ? "Confira o e-mail." : c === "RATE_LIMIT" ? "Recebemos vários pedidos seguidos. Tente de novo mais tarde." : "Não foi possível registrar agora. Você pode seguir pelo chat normalmente.";
      }).catch(function () { ok.disabled = false; err.textContent = "Não foi possível registrar agora. Você pode seguir pelo chat normalmente."; });
    });
    [el("div", { class: "t", style: "font-weight:700;color:#134F57", text: "Quer que a equipe da Vitre fale com você?" }),
     el("div", { style: "font-size:12px", text: "É opcional: você pode continuar comprando e conversando aqui sem informar contato. Escolha para que vamos usar:" })]
      .concat(radios).concat([zap, mail,
     el("label", { style: "display:flex;align-items:flex-start;justify-content:flex-start;gap:8px;text-align:left;font-size:12px" }, [camp, document.createTextNode("Também quero receber novidades e ofertas da Vitre (opcional; dá para cancelar quando quiser).")]),
     el("div", { class: "sub", style: "font-size:11px;color:#7A8E90", text: "Usamos o contato só para o que você escolheu acima. Nada é enviado agora; a equipe responde no horário de atendimento." }),
     err, el("div", { class: "row" }, [cancel, ok])]).forEach(function (n) { form.appendChild(n); });
    msgsEl.insertBefore(form, typingEl); scroll();
  }

  function askTeam() {
    var go = function () { input.value = "Quero falar com uma pessoa da equipe"; send(); };
    if (!state.open) toggle();
    if (state.token && state.started) { go(); return; }
    var tries = 0; var wait = setInterval(function () { tries++; if (state.token && state.started) { clearInterval(wait); go(); } else if (tries > 40) clearInterval(wait); }, 150);
  }
  function showHandoffForm(opts) {
    opts = opts && opts.continuidade ? opts : {};
    if (!state.started) { if (!state.open) toggle(); }
    if (shadow.querySelector && shadow.querySelector(".form")) return;
    var nome = el("input", { type: "text", maxlength: "80", placeholder: "Seu nome (opcional)", autocomplete: "name" });
    var contato = el("input", { type: "text", maxlength: "120", placeholder: "E-mail ou WhatsApp (opcional)", autocomplete: "email" });
    var consent = el("input", { type: "checkbox" });
    var err = el("div", { class: "err" });
    var form = el("div", { class: "form" }, [
      el("div", { text: opts.continuidade
        ? "Caso precise sair do site enquanto aguarda, deixe seu nome e WhatsApp ou e-mail para continuarmos depois. É opcional."
        : "Uma pessoa da equipe Vitre Decor continua o atendimento por aqui. Se quiser retorno fora do site, deixe um contato (opcional)." }),
      nome, contato,
      el("label", {}, [consent, document.createTextNode("Autorizo a Vitre Decor a me contatar sobre este atendimento.")]),
      err,
      el("div", { class: "row" }, [
        el("button", { class: "cx", type: "button", text: opts.continuidade ? "Agora não" : "Cancelar", onclick: function () { form.remove(); } }),
        el("button", { class: "ok", type: "button", text: opts.continuidade ? "Enviar contato" : "Chamar a equipe", onclick: function () {
          var c = String(contato.value || "").trim();
          var body = { nome: String(nome.value || "").trim(), pagePath: location.pathname };
          if (opts.continuidade && !c) { err.textContent = "Informe um WhatsApp ou e-mail — ou toque em Agora não."; return; }
          if (c) {
            if (/@/.test(c)) body.email = c; else body.whatsapp = c;
            if (!consent.checked) { err.textContent = "Para registrar seu contato, marque a autorização."; return; }
            body.consent = true;
          }
          var go = function () {
            api("/handoff", { method: "POST", body: body }).then(function (r) {
              if (!r.ok) { err.textContent = r.code === "INVALID_EMAIL" ? "E-mail inválido." : r.code === "INVALID_PHONE" ? "WhatsApp inválido (use DDD + número)." : "Não foi possível enviar agora."; return; }
              form.remove(); applyState(r.state); poll(); startPolling();
            });
          };
          if (!state.token) { start(); setTimeout(go, 1200); } else go();
        } }),
      ]),
    ]);
    msgsEl.insertBefore(form, typingEl);
    scroll();
  }


  // ── continuidade: continuar de onde parou OU iniciar nova conversa (diferente de APAGAR os dados) ─────────────────
  function touchVisit() { try { localStorage.setItem(LS_LAST, String(Date.now())); } catch (e) {} }
  function maybeAskContinue(r) {
    // Só quando HÁ conversa anterior e é uma NOVA visita (aba nova ou ausência > 30 min); nunca ao navegar, minimizar ou reabrir na mesma jornada.
    var had = (r.messages || []).some(function (m) { return m && m.from === "visitor"; });
    var last = 0; try { last = Number(localStorage.getItem(LS_LAST) || 0); } catch (e) {}
    var seen = false; try { seen = !!sessionStorage.getItem(SS_VISIT); } catch (e) {}
    var fresh = !seen || (last && Date.now() - last > VISIT_GAP_MS);
    try { sessionStorage.setItem(SS_VISIT, "1"); } catch (e) {}
    if (!r.resumed || !had || !fresh) return;
    var nome = r.visitorName && /^[A-Za-zÀ-ÿ' -]{2,30}$/.test(r.visitorName) ? ", " + r.visitorName : "";
    var human = state.modo === "humano";
    // Fase 5 (5.5, 1º degrau): aviso de retomada vindo do servidor (só com recuperacao.siteResume ligado). Texto simples, sem desconto/urgência.
    var ret = r.retomada && typeof r.retomada === "object" ? r.retomada : null;
    var retomadaTexto = ret && typeof ret.texto === "string" ? ret.texto.slice(0, 300) : "";
    var retomadaItens = ret && Array.isArray(ret.itens) ? ret.itens.filter(function (t) { return typeof t === "string"; }).slice(0, 3).map(function (t) { return t.slice(0, 80); }).join(", ") : "";
    var acts = [el("button", { type: "button", class: "go", text: "Continuar atendimento", onclick: function () { box.remove(); scroll(); } })];
    acts.push(el("button", { type: "button", class: "sec", text: "Iniciar nova conversa", onclick: function () { box.remove(); newConversation(true); } }));
    var box = el("div", { class: "box" }, [
      el("div", { text: retomadaTexto ? retomadaTexto : "Que bom ter você de volta" + nome + "! 🤍 Quer continuar de onde paramos ou posso te ajudar a encontrar algo novo?" }),
      retomadaItens ? el("div", { class: "sub", text: "Opções que separei: " + retomadaItens }) : null,
      human ? el("div", { class: "sub", text: "Uma pessoa da equipe está conversando com você nesta conversa." }) : null,
      el("div", { class: "acts" }, acts),
    ]);
    msgsEl.insertBefore(box, typingEl); scroll();
  }
  var lastRestart = 0;
  function newConversation(silent) {
    // 1.6.0: nunca bloqueia. Se uma pessoa da equipe estiver de fato conversando (modo humano), confirma antes; a conversa
    // anterior continua guardada para a equipe.
    if (state.modo === "humano" && !silent && !window.confirm("Uma pessoa da equipe está conversando com você. Iniciar uma nova conversa com a ValerIA? A conversa atual continua guardada.")) return;
    if (Date.now() - lastRestart < 8000) return;
    lastRestart = Date.now();
    // Nova SESSÃO: não apaga nada (a conversa anterior fica guardada), não mexe no carrinho da loja e não mistura os contextos.
    try { localStorage.removeItem(LS_KEY); } catch (e) {}
    stopPolling();
    state.token = null; state.started = false; state.ids = {}; state.lastTs = 0; state.tag = null;
    while (msgsEl.firstChild) msgsEl.removeChild(msgsEl.firstChild);
    msgsEl.appendChild(typingEl);
    chipsEl.style.display = "";
    start();
  }

  function forget() {
    if (!state.token) return;
    if (!window.confirm("Apagar esta conversa e os dados informados nela?")) return;
    api("/forget", { method: "POST", body: {} }).then(function () {
      try { localStorage.removeItem(LS_KEY); } catch (e) {}
      state.token = null; state.started = false; state.ids = {}; state.lastTs = 0; stopPolling();
      while (msgsEl.firstChild) msgsEl.removeChild(msgsEl.firstChild);
      msgsEl.appendChild(typingEl);
      addSystem("Conversa apagada. Se quiser, é só escrever para começarmos outra.");
      start(); // nova sessão limpa: o campo de mensagem volta a funcionar
    });
  }

  // ── inicialização preguiçosa ────────────────────────────────────────────
  function init() {
    var cached = null;
    try { cached = JSON.parse(sessionStorage.getItem(SS_STATUS) || "null"); } catch (e) {}
    var useStatus = function (st) { if (st && st.enabled) build(); };
    if (cached && Date.now() - cached.at < 5 * 60 * 1000) { useStatus(cached); return; }
    api("/status", {}).then(function (r) {
      var st = { enabled: !!(r && r.ok && r.enabled), at: Date.now() };
      try { sessionStorage.setItem(SS_STATUS, JSON.stringify(st)); } catch (e) {}
      useStatus(st);
    }).catch(function () {});
  }
  var idle = window.requestIdleCallback || function (cb) { return setTimeout(cb, 1200); };
  if (document.readyState === "complete") idle(init); else window.addEventListener("load", function () { idle(init); });
  void STORE_ORIGIN;
})();
