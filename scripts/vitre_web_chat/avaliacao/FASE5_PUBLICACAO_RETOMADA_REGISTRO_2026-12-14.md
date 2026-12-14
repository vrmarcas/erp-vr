# Registro da publicação coordenada da retomada (2026-12-14) — flag DESLIGADA

Autorizada pelo dono: somente `valeriaWebChat` + widget 1.6.2 (Hosting). Flag `erp_vr/valeria_yever_config.recuperacao.siteResume` mantida **desligada** (o documento `valeria_yever_config` não existe em produção = fail-closed; nada foi gravado em configuração).

## O que foi publicado
- **SHA:** `b65dfa12ea51690fefe6b7288d199cd6beb1d9e0` (`origin/master`, inclui `b65dfa1`, PR #14). Projeto `erp-vrmarcas`. Clone limpo, árvore limpa.
- **Function `valeriaWebChat`:** versão **20 → 21**, atualizada 2026-12-14T12:54:12Z (deploy 12:52–12:55Z) com `firebase-valeria-web-prod.json --only functions:valeria:valeriaWebChat`. Só mudaram, para esta Function: `web_chat_http.ts` (campo `retomada`), `recuperacao_site.ts`/`recuperacao_executor.ts` (novos) e `web_config.ts` (captura de contato só com versão da política; a flag está desligada em produção, então nada muda para o visitante).
- **Hosting:** release **1797253015039000** (versão `30f39f1552fbaf9c`, 2026-12-14T12:56:55Z) via `scripts/release_hosting.sh`. Único arquivo servido que mudou desde o release anterior: `vitre-chat/vitre-chat.js` (1.6.1 → **1.6.2-fase5**) — confirmado por diff contra o commit do release anterior com as regras de `ignore` do Hosting.
- Nada alheio: tema da Shopify, PRs abertos (#15–#25), Yever, Meta/App Review e ChatVolt intocados.

## Versões anteriores (para restaurar)
| Componente | Anterior | Como restaurar |
|---|---|---|
| Function `valeriaWebChat` | versão 20, 2026-12-11T17:23:45Z, hash de deploy `9c56eda560eb213348cd58cdc1410efa02b7d0f8`; código = `functions-valeria` do commit `a3b909f` (igual ao `7c00502`) | Clone limpo em `a3b909f`, `npm ci && npm run build`, mesmo comando de deploy do runbook |
| Hosting | release **1797016354763000** (versão `cb75609b044657f9`, 2026-12-11T19:12:34Z), commit `1bc2c58`, widget 1.6.1-fase5 | `firebase hosting:rollback --project erp-vrmarcas` (volta ao release anterior) ou `release_hosting.sh` em clone limpo de `1bc2c58` |
| Flag | ausente (= desligada) | — |

## Verificações pós-publicação
- Pré-deploy: `tsc` limpo; 68 testes (retomada, executor, contato, transferência); guard do ChatVolt verde.
- Pós-deploy (automático e repetido depois): `verify_valeria_web_prod.js` ✔ (secret da OpenAI vinculado, nenhum secret Meta/ChatVolt na Function, `/status` 200, webhook do ChatVolt com 3 secrets e **não republicado**); `assert_chatvolt_fechado.js` ✔ (30 Functions sem acesso público, credencial legada recusada). Sem erros novos nos logs de `valeriaWebChat`/`valeriaWebhookChatvolt` desde 12:52Z.
- **Loja real (vitredecor.com, Chrome):** carrega o widget **1.6.2-fase5** (`data-version`); o chat abre; mensagem de teste "TESTE DE PUBLICACAO" respondida com cartões de produto; "Falar com a equipe" responde com o botão do WhatsApp oficial e "Continuar com a ValerIA" (o formulário de contato voluntário não aparece, como esperado); sem erros no console. `/session` retomada devolve `retomada: null`; `contactCapture:false`, `transferCode:false`; `valeria_recuperacao_tentativas`: 0 documentos. A conversa de teste foi apagada pelo próprio endpoint `/forget` (200).
- Não testado: o encaminhamento por WhatsApp em si (o botão não foi clicado, para não abrir conversa real) e a retomada na tela do widget com a flag ligada (é o piloto).

## Roteiro do próximo piloto (precisa de autorização separada)
1. **Ligar:** Console do Firestore → `erp_vr/valeria_yever_config` (criar o documento) → campo `recuperacao` = `{ siteResume: true, externalChannels: false }`.
2. **Verificar no navegador o retorno após o intervalo real:** abrir `vitredecor.com`, conversar com a ValerIA até receber recomendações, adicionar um item ao carrinho, anotar a hora e fechar a aba. Esperar **1 hora real** sem usar o chat, abrir `vitredecor.com` numa **nova aba**, abrir o chat: a caixa "Que bom ter você de volta" deve trazer "Você deixou itens no carrinho…" com os produtos; recarregar → sem novo aviso. Conferir em `valeria_recuperacao_tentativas`: 1 documento `canal=site`, `desfecho=executada`. (Para antecipar: atrasar `ultimaInteracaoEm` do atendimento em ≥ 2 h no Console.)
3. **Desligar:** `recuperacao.siteResume = false` (efeito imediato, sem deploy). Reversão de código: tabela acima.
