/*!
 * ValerIA — assistente virtual Vitre Decor (widget do site). v1.1.0 (2026-12-09)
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
  var POSITION = script.getAttribute("data-position") === "left" ? "left" : "right";
  var OFFSET = Math.max(8, Math.min(200, parseInt(script.getAttribute("data-offset-bottom") || "20", 10) || 20));
  var PRIVACY_URL = script.getAttribute("data-privacy-url") || (location.origin + "/policies/privacy-policy");
  var STORE_ORIGIN = location.origin;
  var LS_KEY = "vitre_valeria_session_v1";
  var SS_STATUS = "vitre_valeria_status_v1";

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
    ".launcher{position:fixed;bottom:" + OFFSET + "px;" + POSITION + ":20px;z-index:2147483000;display:flex;align-items:center;gap:8px;padding:11px 16px 11px 12px;border:none;border-radius:999px;background:#134F57;color:#fff;font-size:13.5px;font-weight:600;letter-spacing:.2px;cursor:pointer;box-shadow:0 6px 22px rgba(13,58,64,.28);transition:transform .15s ease,box-shadow .15s ease}",
    ".launcher:hover{transform:translateY(-1px);box-shadow:0 10px 26px rgba(13,58,64,.34)}",
    ".launcher:focus-visible{outline:3px solid #9FD3D8;outline-offset:2px}",
    ".launcher .dot{width:26px;height:26px;border-radius:50%;background:#EAF3F3;color:#134F57;display:flex;align-items:center;justify-content:center;font-size:12px;font-weight:800}",
    ".launcher .badge{min-width:18px;height:18px;border-radius:9px;background:#E8A33D;color:#fff;font-size:11px;display:none;align-items:center;justify-content:center;padding:0 5px}",
    ".panel{position:fixed;bottom:" + (OFFSET + 64) + "px;" + POSITION + ":20px;z-index:2147483001;width:380px;max-width:calc(100vw - 24px);height:min(620px,calc(100vh - " + (OFFSET + 90) + "px));background:#fff;border-radius:18px;box-shadow:0 18px 50px rgba(13,58,64,.25);display:none;flex-direction:column;overflow:hidden;border:1px solid #DCE9EA}",
    ".panel.open{display:flex;animation:vv-in .18s ease-out}",
    "@keyframes vv-in{from{opacity:0;transform:translateY(8px)}to{opacity:1;transform:none}}",
    "@media (max-width:640px){.panel{left:0;right:0;bottom:0;top:0;width:100vw;max-width:100vw;height:100%;border-radius:0}.launcher{" + POSITION + ":14px;padding:9px}.launcher .lbl{display:none}.launcher .dot{width:34px;height:34px;font-size:15px}}",
    ".hdr{background:#134F57;color:#fff;padding:14px 14px 12px;display:flex;align-items:center;gap:10px}",
    ".hdr .av{width:36px;height:36px;border-radius:50%;background:#EAF3F3;color:#134F57;display:flex;align-items:center;justify-content:center;font-weight:800;font-size:13px;flex:none}",
    ".hdr .t1{font-weight:700;font-size:15px}.hdr .t2{font-size:11.5px;opacity:.85}",
    ".hdr .ia{font-size:10px;font-weight:700;background:rgba(255,255,255,.18);border-radius:6px;padding:2px 6px;margin-left:6px;vertical-align:middle}",
    ".hdr .sp{flex:1}.hdr button{background:transparent;border:none;color:#fff;cursor:pointer;font-size:20px;line-height:1;padding:4px 6px;border-radius:8px}",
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
    ".card .n{font-size:12.5px;font-weight:600;line-height:1.3;max-height:3.9em;overflow:hidden}",
    ".card .p{font-size:13.5px;font-weight:700;color:#134F57}.card .de{font-size:11px;color:#7A8E90;text-decoration:line-through;margin-right:4px;font-weight:400}",
    ".card .na{font-size:11px;color:#9A3B3B}",
    ".card a{margin-top:auto;display:block;text-align:center;background:#134F57;color:#fff;text-decoration:none;font-size:12px;font-weight:600;padding:7px 8px;border-radius:8px}",
    ".card a:hover{background:#1E7A86}",
    ".typing{align-self:flex-start;background:#fff;border:1px solid #E1ECED;border-radius:14px;padding:10px 14px;display:none}",
    ".typing.on{display:block}.typing i{display:inline-block;width:6px;height:6px;margin:0 2px;border-radius:50%;background:#1E7A86;opacity:.4;animation:vv-b 1s infinite}",
    ".typing i:nth-child(2){animation-delay:.15s}.typing i:nth-child(3){animation-delay:.3s}",
    "@keyframes vv-b{0%,100%{opacity:.25;transform:translateY(0)}50%{opacity:1;transform:translateY(-2px)}}",
    ".bar{display:flex;gap:6px;padding:6px 12px;background:#fff;border-top:1px solid #EEF3F3;flex-wrap:wrap}",
    ".chip{border:1px solid #CFE2E4;background:#fff;color:#134F57;border-radius:999px;padding:5px 10px;font-size:12px;cursor:pointer}",
    ".chip:hover{background:#EAF3F3}",
    ".comp{display:flex;gap:8px;padding:10px 12px 12px;background:#fff}",
    ".comp textarea{flex:1;resize:none;border:1px solid #CFE2E4;border-radius:12px;padding:9px 11px;font-size:14px;max-height:96px;min-height:40px;outline:none;color:#0D3A40}",
    ".comp textarea:focus{border-color:#1E7A86}",
    ".comp button{border:none;background:#134F57;color:#fff;border-radius:12px;padding:0 14px;font-weight:700;cursor:pointer}",
    ".comp button:disabled{opacity:.5;cursor:default}",
    ".foot{font-size:10.5px;color:#7A8E90;text-align:center;padding:0 12px 8px;background:#fff}",
    ".foot a{color:#1E7A86}",
    ".form{background:#fff;border:1px solid #E1ECED;border-radius:12px;padding:10px;display:flex;flex-direction:column;gap:7px;align-self:stretch}",
    ".form input{border:1px solid #CFE2E4;border-radius:8px;padding:8px 10px;font-size:13px;color:#0D3A40}",
    ".form label{font-size:11.5px;color:#41595C;display:flex;gap:6px;align-items:flex-start}",
    ".form .row{display:flex;gap:6px}.form button{border:none;border-radius:8px;padding:8px 10px;font-weight:700;cursor:pointer;font-size:12.5px}",
    ".form .ok{background:#134F57;color:#fff;flex:1}.form .cx{background:#EEF3F3;color:#134F57}",
    ".form .err{color:#9A3B3B;font-size:11.5px;min-height:14px}",
    ".menu{position:absolute;top:56px;" + (POSITION === "left" ? "left" : "right") + ":10px;background:#fff;border:1px solid #E1ECED;border-radius:10px;box-shadow:0 8px 24px rgba(0,0,0,.12);display:none;flex-direction:column;z-index:2}",
    ".menu.on{display:flex}.menu button{background:#fff;border:none;text-align:left;padding:10px 14px;font-size:13px;color:#0D3A40;cursor:pointer}.menu button:hover{background:#F2F8F8}",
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
    var launcher = el("button", { class: "launcher", type: "button", "aria-label": "Abrir chat com a ValerIA, assistente virtual da Vitre Decor", onclick: toggle }, [
      el("span", { class: "dot", text: "V", "aria-hidden": "true" }), el("span", { class: "lbl", text: "Precisa de ajuda para escolher?" }), badgeEl,
    ]);
    menuEl = el("div", { class: "menu", role: "menu" }, [
      el("button", { type: "button", text: "Falar com a equipe", onclick: function () { menuEl.classList.remove("on"); showHandoffForm(); } }),
      el("button", { type: "button", text: "Apagar esta conversa", onclick: function () { menuEl.classList.remove("on"); forget(); } }),
    ]);
    msgsEl = el("div", { class: "msgs", role: "log", "aria-live": "polite" });
    typingEl = el("div", { class: "typing", "aria-label": "ValerIA está digitando" }, [el("i"), el("i"), el("i")]);
    input = el("textarea", { rows: "1", maxlength: "600", placeholder: "Escreva sua mensagem…", "aria-label": "Mensagem" });
    input.addEventListener("keydown", function (e) { if (e.key === "Enter" && !e.shiftKey) { e.preventDefault(); send(); } });
    sendBtn = el("button", { type: "button", text: "Enviar", onclick: function () { send(); } });
    chipsEl = el("div", { class: "bar" }, [
      chip("Organização de maquiagem"), chip("Mesa posta e cozinha"), chip("Presentes até R$ 300"),
      el("button", { class: "chip", type: "button", text: "Falar com a equipe", onclick: showHandoffForm }),
    ]);
    panel = el("div", { class: "panel", role: "dialog", "aria-label": "Chat Vitre Decor" }, [
      el("div", { class: "hdr" }, [
        el("div", { class: "av", text: "V", "aria-hidden": "true" }),
        el("div", {}, [
          el("div", { class: "t1" }, [document.createTextNode("ValerIA"), el("span", { class: "ia", text: "IA" })]),
          el("div", { class: "t2", text: "Assistente virtual · Vitre Decor" }),
        ]),
        el("div", { class: "sp" }),
        el("button", { type: "button", "aria-label": "Mais opções", text: "⋯", onclick: function () { menuEl.classList.toggle("on"); } }),
        el("button", { type: "button", "aria-label": "Fechar chat", text: "×", onclick: toggle }),
      ]),
      menuEl,
      msgsEl,
      chipsEl,
      el("div", { class: "comp" }, [input, sendBtn]),
      el("div", { class: "foot" }, [
        document.createTextNode("Assistente virtual com IA — confira preços e condições na página do produto. "),
        el("a", { href: PRIVACY_URL, target: "_blank", rel: "noopener noreferrer", text: "Privacidade" }),
      ]),
    ]);
    root.appendChild(launcher); root.appendChild(panel); shadow.appendChild(root);
    msgsEl.appendChild(typingEl);
  }

  function chip(label) {
    return el("button", { class: "chip", type: "button", text: label, onclick: function () { input.value = label; send(); } });
  }

  // ── renderização ────────────────────────────────────────────────────────
  function addSystem(text) {
    msgsEl.insertBefore(el("div", { class: "m system", text: text }), typingEl);
    scroll();
  }
  function renderMessage(m) {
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
    var wa = from === "valeria" && m.action ? safeWhatsappUrl(m.action) : null;
    if (wa) {
      // Só abre com o toque do visitante (nova aba); o widget nunca redireciona sozinho.
      var btn = el("a", { class: "wa", href: wa, target: "_blank", rel: "noopener noreferrer", text: String(m.action.label || "Solicitar orçamento pelo WhatsApp").slice(0, 60) });
      btn.addEventListener("click", function () { trackWhatsapp(); });
      msgsEl.insertBefore(btn, typingEl);
    }
    if ((from === "human" || from === "valeria") && !state.open) { state.unread++; updateBadge(); }
    scroll();
  }
  function renderCard(c) {
    var url = safeProductUrl(c.url); if (!url || typeof c.priceCents !== "number") return null;
    var img = c.image ? safeImageUrl(c.image) : null;
    var price = el("div", { class: "p" });
    if (typeof c.compareAtCents === "number" && c.compareAtCents > c.priceCents) price.appendChild(el("span", { class: "de", text: brl(c.compareAtCents) }));
    price.appendChild(document.createTextNode((c.priceMaxCents > c.priceCents ? "a partir de " : "") + brl(c.priceCents)));
    var link = el("a", { href: url, text: "Ver produto", onclick: function () { trackClick(c.productId); } });
    return el("div", { class: "card" }, [
      img ? el("img", { src: img, alt: String(c.title || "Produto"), width: "172", height: "132", onload: scroll }) : null,
      el("div", { class: "b" }, [el("div", { class: "n", text: String(c.title || "") }), price, c.available === false ? el("div", { class: "na", text: "Indisponível no momento" }) : null, link]),
    ]);
  }
  function scroll() { msgsEl.scrollTop = msgsEl.scrollHeight; }
  function updateBadge() {
    badgeEl.textContent = String(state.unread);
    badgeEl.style.display = state.unread > 0 ? "inline-flex" : "none";
  }
  function setTyping(on) { typingEl.classList.toggle("on", !!on); if (on) { msgsEl.appendChild(typingEl); scroll(); } }
  function setBusy(b) { state.sending = b; sendBtn.disabled = b; }
  function applyState(st) {
    if (!st) return;
    state.modo = st.modo; state.aguardandoHumano = !!st.aguardandoHumano;
  }

  // ── fluxo ───────────────────────────────────────────────────────────────
  function toggle() {
    state.open = !state.open;
    panel.classList.toggle("open", state.open);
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
    api("/session", { method: "POST", body: {} }).then(function (r) {
      setTyping(false);
      if (!r.ok) { addSystem(r.code === "CHANNEL_DISABLED" ? "O chat está indisponível no momento. Você pode falar com a gente pelo WhatsApp da loja." : "Não consegui abrir o chat agora. Tente novamente em instantes."); state.started = false; return; }
      if (r.token) { state.token = r.token; try { localStorage.setItem(LS_KEY, r.token); } catch (e) {} }
      addSystem(r.disclosure || "Sou a ValerIA, assistente virtual da Vitre Decor.");
      (r.messages || []).forEach(renderMessage);
      if ((r.messages || []).length) chipsEl.style.display = "none";
      applyState(r.state);
      startPolling();
    }).catch(function () { setTyping(false); state.started = false; addSystem("Sem conexão no momento. Tente novamente em instantes."); });
  }

  function send() {
    var text = String(input.value || "").trim();
    if (!text || state.sending || !state.token) return;
    if (text.length > 600) text = text.slice(0, 600);
    input.value = "";
    chipsEl.style.display = "none";
    var cid = rid();
    var local = { id: "local_" + cid, from: "visitor", text: text, createdAt: 0 };
    // Achado na homologação real: o poll podia trazer a cópia do servidor (v_<cid>) antes da
    // resposta do POST e a mensagem aparecia duas vezes. O id do servidor é reservado ANTES do envio.
    state.ids["v_" + cid] = true;
    renderMessage(local);
    setBusy(true);
    if (state.modo !== "humano" && !state.aguardandoHumano) setTyping(true);
    api("/message", { method: "POST", body: { text: text, clientMessageId: cid, pagePath: location.pathname, after: state.lastTs } }).then(function (r) {
      setTyping(false); setBusy(false);
      if (!r.ok) {
        if (r.__status === 401) { try { localStorage.removeItem(LS_KEY); } catch (e) {} state.token = null; state.started = false; addSystem("Sua sessão expirou. Feche e abra o chat novamente."); return; }
        if (r.code === "TOO_FAST") { addSystem("Só um instante — aguarde um pouco antes de enviar outra mensagem."); return; }
        if (r.__status === 429) { addSystem("Muitas mensagens em pouco tempo. Tente novamente mais tarde ou fale com a equipe."); return; }
        if (r.code === "CHANNEL_DISABLED") { addSystem("O chat foi pausado. Você pode falar com a gente pelo WhatsApp da loja."); return; }
        addSystem("Não consegui enviar agora. Tente novamente."); return;
      }
      (r.messages || []).forEach(renderMessage);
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
    if (!state.token) return;
    api("/poll?after=" + encodeURIComponent(String(state.lastTs)), {}).then(function (r) {
      if (r.ok) { (r.messages || []).forEach(renderMessage); applyState(r.state); }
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
  function trackWhatsapp() {
    if (!state.token) return;
    try { api("/event", { method: "POST", body: { type: "whatsapp_click" }, keepalive: true }); } catch (e) {}
  }
  function trackClick(productId) {
    if (!state.token || !/^\d{1,20}$/.test(String(productId || ""))) return;
    try { api("/event", { method: "POST", body: { type: "card_click", productId: String(productId) }, keepalive: true }); } catch (e) {}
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

  function forget() {
    if (!state.token) return;
    if (!window.confirm("Apagar esta conversa e os dados informados nela?")) return;
    api("/forget", { method: "POST", body: {} }).then(function () {
      try { localStorage.removeItem(LS_KEY); } catch (e) {}
      state.token = null; state.started = false; state.ids = {}; state.lastTs = 0; stopPolling();
      while (msgsEl.firstChild) msgsEl.removeChild(msgsEl.firstChild);
      msgsEl.appendChild(typingEl);
      addSystem("Conversa apagada.");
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
