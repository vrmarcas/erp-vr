# Fase 5 — passo 5.9: site da VR Marcas (registro de prontidão; nada foi alterado)

Fonte: relatórios da frente VR em `~/Desktop/ValerIA-VR-Marcas-Planejamento/` (AA_ a Z_) e o trabalho em andamento no worktree `~/.claude-safe-worktrees/vr-marcas` (branch `feat/vr-orcamentos-v2-consolidacao`, último commit `422f5eb`). **Esta rodada não tocou nessa frente** (somente leitura). O trabalho dela **não está no `master`**.

## Tecnicamente pronto (em homologação local/demonstração)
| Peça | Estado | Evidência |
|---|---|---|
| Plugin `vr-comercial` (WordPress): ValerIA em todas as páginas com contexto por página (`contextos.json`), loja `[vr_loja]` e acompanhamento `[vr_acompanhar_pedido]`, modo Prévia por padrão, só acrescenta (não cria páginas nem altera menus; desativar remove tudo) | Pronto, testado em demonstração com o site preservado | AA_INTEGRACAO_SITE_INSTITUCIONAL…; commits `edf1bdd` e seguintes |
| Compra direta nas páginas do Placa3D, importação das 13 placas, ERP como fonte oficial de preço, suspensão imediata de venda, trava contra o ERP real | Pronto na demonstração | commits `64b5095`, `3d1c92b`, `3155857`, `1362d75` |
| Propostas com link seguro, portfólio, link de acompanhamento desde a ValerIA, fotos no chat, leitura de imagens | Pronto na demonstração; IA real homologada localmente em 10/12 (20/30 conversas, US$ 0,03) | `ae39354`, `8d90978`; Z_RELATORIO_HOMOLOGACAO_IA_REAL |
| Homologação de Mercado Pago/Melhor Envio | **Preparada** (segredos via Keychain, MP de teste local); sem credenciais de homologação | `363328d`; AE_HOMOLOGACAO… |

## Ponto de integração com a Fase 5 (código já no master)
- **Continuidade site → WhatsApp VR Marcas (5.8):** `web_channel/transferencia_canais.ts` já emite códigos **VM-** (`emitirTransferencia(atendimentoId, now, ttl, "vr_marcas")`) e `transferencia_whatsapp.ts` associa por marca (código VT no número VR → `MARCA_DIVERGENTE`). Falta o front da VR chamar a emissão com `marca: "vr_marcas"` e o webhook da Meta do número 6787.
- **Captura de contato / política:** o formulário e o CRM são da ValerIA da Vitre; para a VR é preciso decidir se reaproveita a mesma política ou terá a sua (`X_PRIVACIDADE_EXCLUSAO_VR`).
- **Widget/loja:** o front da VR usa os componentes próprios do worktree `vr-marcas`; não compartilha o `vitre-chat.js` da Vitre.

## Decisões de escopo que dependem de você (AA_ §5)
1. Página da loja: criar `/loja/` (recomendado) ou usar a `/vendas/` vazia.
2. Posição do item "Loja online" no menu.
3. Placas do Placa3D: continuam como estão; migração das 13 placas depende do cadastro com **preço aprovado** (começando pela Placa Cavalo).
4. Botões "Solicitar um Orçamento": hoje vão ao WhatsApp; abrir a ValerIA em vez disso é edição no Elementor, só com autorização.
5. Cores do chat (ajustáveis no plugin).

## Dependências para o piloto no site real
Staging do WordPress com backup restaurável → plugin em modo Prévia no site real (`?vr_previa=<token>`) → páginas `/loja/` e `/acompanhar-pedido/` em rascunho → menu → modo Público. Cada passo pede sua autorização; credenciais do Mercado Pago/Melhor Envio de homologação (suas); número 6787 liberado pela Meta para o canal oficial.

## Regra preservada
O site institucional `vrmarcas.com` **nunca é substituído** (homepage, menus, URLs, SEO). ValerIA e loja entram só como acréscimo.
