# Fase 5 — passo 5.5, 1º degrau: retomada no próprio site (pronta em homologação, DESLIGADA)

## O que é
Quando o visitante VOLTA ao site (sessão retomada) depois de pelo menos 1 hora parado, com recomendações, carrinho ou checkout iniciado e SEM pedido, a caixa "Que bom ter você de volta" do widget passa a usar um texto fixo da etapa (e até 3 nomes de produtos já recomendados). Nenhum contato externo, nenhum envio, nenhum desconto/cupom/urgência.

## Peças
| Peça | Arquivo |
|---|---|
| Planejador (já existia) e executor | `web_channel/recuperacao_core.ts`, `recuperacao_executor.ts` |
| **Novo:** ledger em Firestore (`valeria_recuperacao_tentativas`, criação atômica), notificador, estado fresco (pedido/pago), orquestração | `web_channel/recuperacao_site.ts` |
| **Novo:** `/session` retomada devolve `retomada` (ou `null`) | `web_channel/web_chat_http.ts` |
| **Novo:** aviso no widget 1.6.2 | `vitre-chat/vitre-chat.js` |

## Garantias (testadas)
- Desligada por padrão: sem `recuperacao.siteResume === true` nada é lido além da configuração, nada é gravado.
- Pedido já pago, compra confirmada na conversa (`assisted_order`) ou qualquer pedido atribuído a ela: sem aviso e sem gastar tentativa.
- Mesmo evento repetido ou chamadas simultâneas: no máximo um aviso (chave reservada antes de agir; 20 reservas simultâneas no emulador → 1 criada).
- Jornada com menos de 1 h, só conversa (nada a retomar) ou atendimento em modo humano: sem aviso.
- Intervalo mínimo de 24 h entre tentativas; uma por etapa.
- Só o canal "site" existe: o ambiente é fixo (WhatsApp/e-mail/Meta/Yever desligados), mesmo com `externalChannels:true`.
- Falha em qualquer adaptador: o chat abre normalmente, sem aviso.

## Testes
`recuperacao_site.test.ts` (11, Firestore em memória), `recuperacao_site_firestore_emulator.test.ts` (2, emulador), E2E "P5" em `e2e_web_chat.test.js` (rota real `/session`), mais os 23 do executor e os de `p3_p4_estruturas`.

## Configuração
`erp_vr/valeria_yever_config` → `recuperacao.siteResume` (true literal liga). `recuperacao.externalChannels` deve permanecer `false` (sem efeito nesta etapa).
Ativar (só com sua autorização): no Console do Firestore, documento `erp_vr/valeria_yever_config`, definir o campo `recuperacao` como `{ siteResume: true, externalChannels: false }` (o `prod_web_config.js` grava `valeria_web_config`, não este documento).
Desligar: `recuperacao.siteResume = false` (efeito imediato; o widget volta ao texto genérico).

## Teste rápido após o deploy
1. Ligar a flag. No site, abrir o chat, conversar até receber recomendações e adicionar ao carrinho; fechar.
2. Com a conversa de teste (chave de teste), atrasar `ultimaInteracaoEm` do atendimento em 2 h (Console) e reabrir o site em nova aba: a caixa mostra o texto de carrinho.
3. Recarregar: nenhum segundo aviso. Em `valeria_recuperacao_tentativas`: 1 documento `executada`, canal `site`.
4. Conversa com pedido pago atribuído: nenhum aviso.

## O que ainda falta para ativar
- Publicar o widget 1.6.2 no tema da loja (mudança no site; hoje é 1.6.1) e fazer o deploy de `valeriaWebChat`.
- Sua autorização para ligar a flag; política de privacidade NÃO é necessária para este degrau (não coleta nem envia nada), mas a mensuração da recuperação (Etapa 5) continua dependendo da Yever.
- Retenção: incluir `valeria_recuperacao_tentativas` (campo `retencaoAte`, 180 dias) na simulação de retenção.
