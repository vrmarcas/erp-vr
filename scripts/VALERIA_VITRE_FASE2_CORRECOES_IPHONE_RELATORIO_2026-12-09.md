# ValerIA Vitre 2.0 — correções do teste real no iPhone (relatório A–L)

Branch `feat/valeria-vitre-commerce-conversion` · homologação `erp-vrmarcas-homolog` · widget **v1.4.0** · prompt **vitre-web-2.3.0**. Produção, App Review, Rules, números, ChatVolt: não tocados (fingerprint do App Review idêntico; Functions Meta/ponte sem mudança de `updateTime`).

## A. Causa comprovada do "chamar uma pessoa da equipe" no pedido de presente
Fonte: trace do atendimento do teste (`valeria_web_turn_traces`), turno "Quero dar um presente":
`stopReason = MAX_TOKENS`, `guardResult = null`, ferramentas `buscar_produtos:VALIDATION_ERROR → buscar_produtos:ok → mostrar_produtos:ok`, 1 cartão, **16.473 tokens acumulados > teto de 16.000 por turno**.
Sequência: (1) a 1ª `buscar_produtos` veio com `consulta` vazia (pedido amplo) e falhou na validação; (2) o modelo repetiu a busca; (3) `mostrar_produtos` exigiu a 3ª rodada; (4) cada rodada reenvia ~5,5 mil tokens de prompt; o teto do **turno** (não o financeiro) estourou antes da redação da resposta; (5) o motor descartou o trabalho e o backend usou `MSG_FALLBACK` = "prefiro chamar uma pessoa da equipe", mantendo o cartão já verificado.
Não foi timeout, falha do modelo, output guard, preço não verificado, limite financeiro nem falha de busca.
Correções: (a) estouro de tokens **depois de ferramentas** faz UMA última chamada sem ferramentas para redigir (em vez de descartar); (b) `consulta` vazia usa as palavras do visitante e `precoMaximo`/`limite` aceitam texto numérico; (c) fallback **comercial**: com cartões "Encontrei algumas opções da nossa coleção que podem ser ótimas para presentear. Confira as sugestões abaixo!"; sem cartões "É para alguma ocasião especial? Tem uma faixa de valor em mente?"; **nenhuma falha pontual encaminha para humano**; (d) indisponibilidade real do provedor: "Estou com uma instabilidade… Pode tentar de novo? … menu (⋯) → Falar com a equipe" (transparente, sem handoff automático); (e) prompt: bloco "Equipe humana é EXCEÇÃO" com a lista de situações em que nunca oferecer equipe.

## B. Nome após cumprimento
Antes: "Olá" ia para a IA (4,1 s) e "Gabriel" depois não era reconhecido (só valia na 1ª mensagem). Agora, sem IA: cumprimento puro (Olá, Oi, Bom dia/tarde/noite, Tudo bem?…) → "Oi! Que bom ter você por aqui! Como posso te chamar?" (uma vez; na 2ª vez "Oi! Como posso te ajudar hoje?"; com nome conhecido "Oi, Gabriel!"). "Gabriel" depois do pedido do nome é nome → "Prazer, Gabriel! Como posso te ajudar hoje?", salvo no ERP e reaproveitado no WhatsApp. Pedido de produto não vira nome. Verificado: E2E IPH-1, testes unitários e na loja real (emulação mobile).

## C. Latência (medida, não suposta)
**Antes** (histórico de homologação, 128 turnos de IA): mediana 6,1 s, p95 14,2 s; com ferramentas mediana 7,6 s / p95 16,5 s; sem ferramentas 3,6 s / 9,4 s.
**Gargalo real:** a chamada ao GPT-5-mini = ~95% do turno. Demais etapas somadas ≈ 0,3–0,7 s (contexto 54–220 ms, ferramentas 1–146 ms, guards 19–83 ms, persistência 64–118 ms, gates+gravação+listagem ≈ 0,25 s). Cada turno de busca fazia 3 chamadas ao modelo (buscar → mostrar → redigir), reenviando ~6 mil tokens de prompt.
**Otimizações:** (1) cartões por citação do nome (sem rodada extra de `mostrar_produtos`), (2) raciocínio "minimal" na redação posterior às ferramentas (mesmo modelo), (3) ferramentas em paralelo, (4) respostas curtas (~400 caracteres), (5) 3 verificações de limite em paralelo + 1 leitura de histórico, (6) saudação/nome/envio de personalização sem IA, (7) indicador "Preparando sua resposta…" → "Só mais um instante…" (6 s) → "Ainda preparando…" (14 s), honesto e sem prometer etapas. Instrumentado: `timings` no trace e cabeçalho `Server-Timing` (cfg, session, gates, record, preHist, list, total).
**Depois (n pequeno por restrição de saldo):**
| Caminho | n | mediana | p95 | observação |
|---|---|---|---|---|
| Saudação/nome determinísticos, ida e volta do navegador (Brasil → us-central1) | 16 | **625 ms** | 881 ms | servidor: mediana 357 ms, p95 589 ms |
| "Quero enviar" (botão WhatsApp, sem IA) via widget | 1 | 1,5 s | — | inclui leitura do carrinho |
| Turno de IA com busca (servidor) | 5 | 7,0 s | 9,4 s | 2 chamadas ao modelo em vez de 3; 1ª chamada 2,8–7,2 s (alta variância) |
Metas: saudação/nome <1 s **atingida**; carrinho simples não medido com IA; **recomendação comum (3–6 s) NÃO atingida** (mediana ~7 s, antes ~11,7 s no mesmo caso). Cold start: não medido de forma limpa (exige ficar ociosa); na 1ª chamada pós-deploy a criação de sessão levou 6,5 s antes das otimizações, depois 0,3 s (instância quente). Próximas alavancas (precisam de decisão/custo): encurtar o prompt de ~5,5 mil tokens, `reasoning minimal` também na 1ª chamada (a validar com testes pagos), instância mínima (custo mensal recorrente, **não ativada**), streaming (só com validação prévia do texto — incompatível com o output guard sem buffer).

## D. Safari iPhone — layout e zoom
**Causa comprovada:** em `.comp textarea` a regra mobile `font-size:16px` vinha ANTES da regra base `font-size:14px` (mesma especificidade) e perdia; além disso `.card select` (12px), campos do formulário (13px) e o resumo do WhatsApp (13px inline) eram < 16px. O Safari aplica zoom automático ao focar campo < 16px; com o zoom, a viewport visual encolhe e painel, preços e botões ultrapassam a largura.
**Correções (só no widget):** todo `textarea/input/select` com 16px no celular (verificado por `getComputedStyle`: mínimo 16 px em 8 campos, inclusive o `select` de variante); filhos flex com `min-width:0`, quebra de linha, preço/subtotal `nowrap` sem cortar, `.cards`/`.box`/`.form` limitados à largura, formulário do WhatsApp responsivo; sem `user-scalable=no`/`maximum-scale` (o zoom do usuário continua); se houver zoom manual, o ajuste de teclado é suspenso em vez de calcular com medidas erradas. `vv.scale>1.02` protegido.
**Verificado:** viewport emulado 320×568, 390×844 e 430×932 com cartão do carrinho, cartões e formulário: painel 0–largura, 0 elementos fora da tela, sem rolagem horizontal do documento. **NÃO verificado em Safari/iOS real nem em WebKit** (este Mac não tem o Xcode completo para o Simulador). O teste no seu iPhone continua obrigatório.
**Barra de prévia da Shopify:** use o link com `&pb=0` (esconde a barra sem publicar o tema); confirmado que a barra some. Cobertura do rodapé pela barra é problema só de administrador.

## E. Botão do WhatsApp
**Causa (trace):** no turno "Quero enviar" `tools: []` — o modelo **não chamou** `encaminhar_whatsapp`, mas escreveu "toque no botão abaixo"; sem ação estruturada, o widget não tinha o que renderizar (nenhuma falha no widget).
**Correção:** (1) intenção inequívoca de enviar a imagem após falar de personalização → o **backend** monta a ação (sem IA, ~1,5 s); (2) se o texto prometer "o botão abaixo" sem ação, o backend monta o botão ou remove a promessa; (3) "Continuar pelo WhatsApp" agora é um **link nativo** (`<a target=_blank rel=noopener>`) com `href` recalculado a cada digitação — nunca é barrado como pop-up no Safari; (4) sem oferta de deixar nome/WhatsApp depois do botão.

## F/G. Personalização e carrinho (loja real, emulação mobile, GPT-5-mini real)
Carrinho: Quadro Decorativo, variante **Avião**, 1 un., R$ 195 (adição real pelo cartão, select a 16px). Pergunta "Quero outra imagem no quadro, tem como personalizar?" → resposta + botão "Solicitar orçamento pelo WhatsApp" (o modelo chamou a ferramenta). "Quero enviar" → botão **"Enviar minha imagem pelo WhatsApp"** + formulário: nome **Gabriel** preenchido, resumo editável ("Produto: Quadro Decorativo em Acrílico Cristalino (variante Avião). Quantidade: 1 unidade. Personalização: …"), WhatsApp opcional, sem e-mail; destino **…0970**; URL sem e-mail/token; nada aberto/enviado. **Carrinho depois: Avião, 1, R$ 195 — intacto.** Prompt: personalização não é variante, não prometer troca no carrinho, não usar preço do pronto, não remover item sem pedido, valor da personalização informado pela equipe (também no texto fixo do botão).

## H. Regressão
- E2E (emulador): **57/57** (2 novos: IPH-1 saudação/nome sem IA; IPH-2 personalização→botão sem IA com número, resumo, ERP e sem contato redundante). Testes unitários web: **117/117** (21 novos: saudação, intenções, fallbacks, botão, teto de tokens).
- Cenário A ✔ (loja real). B ("Quero dar um presente" → recomendou 2 produtos reais com cartões, sem oferecer equipe) ✔; "Até R$ 200" → Quadro R$ 195 ✔. C ✔ (variante Avião, carrinho real). D ✔ (acima). E (layout) — emulação ✔, **iPhone real pendente**. F: teto de tokens/erro de provedor/estouro cobertos por teste unitário e E2E; **timeout real do provedor não simulado em homologação** (custaria chamadas pagas).
- Observações de qualidade: na resposta de "presente" o modelo ainda perguntou duas coisas ao final; no 2º turno repetiu o cartão; a latência de turnos com raciocínio (personalização) chega a 9–11 s.

## I. Custo e saldo
Orçamento de homologação (US$ 0,50): usado **US$ 0,4548** (+US$ 0,042 nesta rodada; 11 turnos de IA). Restante nominal **US$ 0,045**, mas a reserva por turno (US$ 0,02) e uma reserva antiga não reconciliada (US$ 0,02, de um erro de provedor) deixam **só ~1–2 turnos reais**. Não reiniciei nem ampliei. Chave de produção não usada.

## J. Link para o seu novo teste no iPhone
`https://vitredecor.com/?preview_theme_id=163138142399&pb=0` (tema **TESTE ValerIA 2.0 - Fase 2 (nao publicar)**, id 163138142399; `pb=0` esconde a barra de prévia). Roteiro: Olá → nome; "Quero dar um presente"; recomendação; variante + adicionar; ver carrinho; teclado aberto/digitar/enviar/fechar; expandir/minimizar/reabrir; personalização → "Quero enviar" → abrir o WhatsApp (o botão "Continuar pelo WhatsApp" abre o app com a mensagem; **não envie**, só feche).

## K. Pendências reais antes de publicar
1. Seu teste no iPhone real (zoom, teclado, rolagem, abertura do WhatsApp).
2. **Autorização de orçamento extra** (um pedido só) para testes reais restantes: timeout/erro de provedor, cenário B/D completos em ≥3 jornadas, e re-medir a latência (n≥20) — sugestão: **US$ 0,25** (≈ 50 turnos), numa chave/orçamento de homologação, nunca produção.
3. Decidir sobre a meta de latência: prompt mais curto e/ou raciocínio mínimo na 1ª chamada (precisa validar qualidade) e/ou instância mínima (custo mensal; não ativada).
4. Pendências anteriores: parcelamento 6x×12x, textos da base curada, aprovação do complemento de privacidade, pixel só-log, ordem de ativação, merge/deploy para produção.
5. Limpar dados de teste: a conversa do seu iPhone (nome Gabriel, contato) está em homologação e pode ser apagada pelo ERP/`excluir_conversa_web.js`.

## L. GO / NO-GO
**NO-GO de publicação por enquanto.** Os 3 defeitos críticos (handoff indevido, nome, botão do WhatsApp) e o layout/zoom têm causa comprovada e correção validada em homologação/emulação; a latência de turnos de IA melhorou (~11,7 → ~7 s no caso medido) mas **não atinge 3–6 s**; o iPhone real não foi testado. **GO condicionado** a: (1) seu teste no iPhone, (2) aprovação sobre a latência, (3) testes reais restantes (orçamento extra) e (4) sua aprovação final + autorização de merge/deploy.
