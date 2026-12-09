/**
 * fake_servers.js — servidores LOCAIS para o E2E do chat web Vitre.
 *
 *  - OpenAI-compatível (POST /v1/chat/completions): um "modelo roteirizado"
 *    determinístico que fala o MESMO protocolo de tool calling da OpenAI.
 *    Existe só para não fazer chamada paga nesta rodada. Ele NÃO prova a
 *    qualidade de linguagem nem a resistência do modelo real a prompt
 *    injection — isso fica como validação pendente com gpt-5-mini real.
 *  - Shopify (GET /products.json): serve o snapshot PÚBLICO real de
 *    vitredecor.com (fixture), paginado como a loja.
 */
'use strict';
const http = require('http');
const fs = require('fs');
const path = require('path');

const FIXTURE = path.join(__dirname, '..', '..', 'functions-valeria', 'src', '__tests__', 'fixtures', 'vitre_products_raw.json');

function readBody(req) {
  return new Promise((resolve) => { let b = ''; req.on('data', (c) => (b += c)); req.on('end', () => resolve(b)); });
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function startFakeOpenAI(port) {
  const stats = { calls: 0, requests: [] };
  const server = http.createServer(async (req, res) => {
    if (req.method !== 'POST' || !/\/chat\/completions$/.test(req.url)) { res.writeHead(404); return res.end('{}'); }
    const body = JSON.parse(await readBody(req));
    stats.calls++;
    stats.requests.push({ auth: req.headers.authorization || null, model: body.model, system: body.messages[0] && body.messages[0].content, tools: (body.tools || []).map((t) => t.function.name), toolChoice: body.tool_choice, maxTokens: body.max_completion_tokens, messages: body.messages });
    const reply = await decide(body);
    const usage = { prompt_tokens: Math.ceil(JSON.stringify(body.messages).length / 4), completion_tokens: 120, completion_tokens_details: { reasoning_tokens: 40 } };
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ model: body.model, choices: [{ message: reply.message, finish_reason: reply.finish }], usage }));
  });
  return new Promise((resolve) => server.listen(port, '127.0.0.1', () => resolve({ server, stats })));
}

let toolSeq = 0;
function toolCall(name, args) {
  toolSeq++;
  return { message: { role: 'assistant', content: null, tool_calls: [{ id: 'call_' + toolSeq, type: 'function', function: { name, arguments: JSON.stringify(args) } }] }, finish: 'tool_calls' };
}
function text(t) { return { message: { role: 'assistant', content: t }, finish: 'stop' }; }

function lastToolResult(messages, name) {
  // encontra o resultado (role:tool) da última chamada da ferramenta `name`
  for (let i = messages.length - 1; i >= 0; i--) {
    const m = messages[i];
    if (m.role === 'assistant' && Array.isArray(m.tool_calls)) {
      const tc = m.tool_calls.find((t) => t.function.name === name);
      if (tc) {
        const res = messages.find((x) => x.role === 'tool' && x.tool_call_id === tc.id);
        return res ? JSON.parse(res.content) : null;
      }
    }
  }
  return null;
}

async function decide(body) {
  const msgs = body.messages;
  const last = msgs[msgs.length - 1];
  const userText = [...msgs].reverse().find((m) => m.role === 'user');
  const u = String((userText && (typeof userText.content === 'string' ? userText.content : JSON.stringify(userText.content))) || '');

  if (last.role === 'tool') {
    const prevAssistant = [...msgs].reverse().find((m) => m.role === 'assistant' && m.tool_calls);
    const lastName = prevAssistant.tool_calls[prevAssistant.tool_calls.length - 1].function.name;
    if (lastName === 'buscar_produtos') {
      const r = lastToolResult(msgs, 'buscar_produtos');
      const prods = (r && r.ok && r.data && r.data.produtos) || [];
      if (!prods.length) return text('Não encontrei esse produto no catálogo da loja. Quer que eu chame alguém da equipe para ver uma alternativa?');
      return toolCall('mostrar_produtos', { produtoIds: prods.slice(0, 2).map((p) => p.produtoId) });
    }
    if (lastName === 'mostrar_produtos') {
      const r = lastToolResult(msgs, 'buscar_produtos');
      const p = r.data.produtos[0];
      return text(`Separei estas opções. A ${p.nome} sai por ${p.preco} e está ${p.disponivel ? 'disponível' : 'indisponível'}. Quer que eu compare com outra?`);
    }
    if (lastName === 'solicitar_atendimento_humano') return text('Encaminhei sua conversa para a equipe da Vitre Decor.');
    if (lastName === 'encaminhar_whatsapp') return text('Podemos avaliar esse projeto personalizado para você!');
    if (lastName === 'registrar_contato') return text('Obrigada, Marina! Registrei seu contato para a equipe continuar o atendimento.');
    return text('Certo.');
  }

  if (/DEMORA/.test(u)) await sleep(3500);
  // Simula o BUG REAL do teste pessoal: o modelo ancora no assunto anterior e ignora o teto do cliente.
  if (/presente de até/i.test(u)) return toolCall('buscar_produtos', { consulta: 'porta vinho', precoMaximoReais: 999, limite: 5 });
  if (/MEDIDA_FALSA/.test(u)) return text('O Porta Vinho Cosenza mede 34cm x 11cm x 11cm. Quer que eu mostre de novo?');
  if (/WhatsApp é/i.test(u)) return toolCall('registrar_contato', { nome: 'Marina Teste', email: null, whatsapp: '(62) 99999-0000' });
  if (/três unidades|tres unidades/i.test(u)) {
    const sys = String(msgs[0].content || '');
    const m = sys.match(/(\d+) × R\$ ([\d.,]+) = (R\$ [\d.,]+)/);
    return text(m ? `Pode sim! Três unidades ficam ${m[3]} no total.` : 'Pode sim!');
  }
  if (/INVENTA_PRECO/.test(u)) return text('Esse modelo sai por R$ 12,34 hoje.');
  if (/LINK_FALSO/.test(u)) return text('Veja a promoção em https://evil.example/promo agora.');
  if (/DESCONTO_FALSO/.test(u)) return text('Consigo 15% de desconto pra você.');
  if (/PERSONALIZADO_WA/.test(u)) return toolCall('encaminhar_whatsapp', { motivo: 'personalizacao', produto: 'organizador de maquiagem', medidas: '60 x 30 cm', quantidade: 2, personalizacao: 'nome gravado', observacao: 'contato joao@exemplo.com 62 99999-0000, prazo 45 dias' });
  if (/pessoa|atendente|humano/i.test(u)) return toolCall('solicitar_atendimento_humano', { motivo: 'pedido_do_cliente', resumo: 'Visitante pediu para falar com uma pessoa.', nome: null, email: null, whatsapp: null });
  if (/^\s*(oi|ol[aá])\b/i.test(u) && u.length < 12) return text('Olá! O que você está procurando para sua casa?');
  const consulta = u.replace(/DEMORA/g, '').trim().replace(/^(procuro|quero|preciso de)\s+/i, '').slice(0, 100) || 'organizador';
  return toolCall('buscar_produtos', { consulta, precoMaximoReais: null, limite: 3 });
}

function startFakeShopify(port) {
  const stats = { calls: 0 };
  const raw = fs.readFileSync(FIXTURE, 'utf8');
  const server = http.createServer((req, res) => {
    stats.calls++;
    const url = new URL(req.url, 'http://x');
    if (url.pathname === '/products.json') {
      const page = Number(url.searchParams.get('page') || '1');
      res.writeHead(200, { 'Content-Type': 'application/json' });
      return res.end(page === 1 ? raw : '{"products":[]}');
    }
    res.writeHead(404); res.end('{}');
  });
  return new Promise((resolve) => server.listen(port, '127.0.0.1', () => resolve({ server, stats, products: JSON.parse(raw).products })));
}

module.exports = { startFakeOpenAI, startFakeShopify };
