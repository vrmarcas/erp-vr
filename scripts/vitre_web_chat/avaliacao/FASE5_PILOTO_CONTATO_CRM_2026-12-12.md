# Fase 5 — passos 5.1/5.4: contato voluntário → CRM (pronto para piloto, DESLIGADO)

## O que já existia (master)
`web_channel/captura_contato.ts` (opções, validação, opt-in separado), `web_channel/contato_crm.ts` (lead no `erp_vr/crm_leads`, deduplicação, esquecimento), rota `POST /contato` em `web_chat_http.ts`, formulário no widget `vitre-chat/vitre-chat.js` (menu "Receber ajuda ou continuar depois"), config fail-closed em `web_config.ts`, testes `p3_contato_crm.test.ts`, `p3_p4_estruturas.test.ts` e o E2E "P3" (`e2e_web_chat.test.js`).

## O que esta rodada comprovou
| Requisito | Prova |
|---|---|
| Formulário opcional no widget | Validado no navegador, contra o Emulator (`fase5_demo_contato.js`): o item só aparece com a flag ligada; texto "É opcional…"; botão "Agora não"; enviar vazio mostra aviso e não registra; com WhatsApp válido o chat confirma e segue normal |
| Registro no CRM existente | Lead criado em `erp_vr/crm_leads` (etapa `ia_novo`, marca `vitre`, origem "ValerIA — site") + registro em `valeria_contatos_voluntarios` com a versão da política |
| Deduplicação e etapa preservada | `p3_contato_crm.test.ts` (telefone em formato legado, e-mail, mesmo atendimento; NÃO altera etapa/temperatura/marca) e E2E "P3" (2 pedidos do mesmo contato = 1 lead) |
| Atendimento ≠ campanhas | Na tela: caixa de campanhas desmarcada por padrão; no CRM: `podeReceberCampanhas:false` e `escolhasCampanha[0].aceito:false`; desmarcar depois não revoga; marcar é escolha explícita datada |
| Bloqueio sem versão da política | E2E "P3" (404 em `/contato` sem versão) + `web_config`: `features.contactCapture` só vale com versão válida (padrão `[A-Za-z0-9_.-]{3,60}`) |

## Onde configurar a versão da política (depois da revisão e publicação)
Documento `erp_vr/valeria_web_config` (projeto de produção), campo **`contactPolicyVersion`** (texto, ex.: `2026-12-politica-v1`). Ela é gravada em cada consentimento. Enquanto estiver vazia, a captura não liga, mesmo com a flag.

Ativar (só depois da aprovação da política; `--apply` grava):
```bash
node scripts/vitre_web_chat/prod_web_config.js --project erp-vrmarcas show
node scripts/vitre_web_chat/prod_web_config.js --project erp-vrmarcas set contactPolicyVersion='"2026-12-politica-v1"' --apply
# features é um objeto inteiro: copie o atual do "show" e acrescente contactCapture:true (o "set" substitui o objeto todo)
node scripts/vitre_web_chat/prod_web_config.js --project erp-vrmarcas set features='{...atual...,"contactCapture":true}' --apply
```
Desligar (kill switch da frente): repetir o `set features` com `"contactCapture":false` (ou `contactPolicyVersion=null`).

## Teste rápido após o deploy
1. `GET .../valeriaWebChat/status` → `features.contactCapture:true` só com flag + versão.
2. No site, menu "..." → "Receber ajuda ou continuar depois" → enviar um WhatsApp de teste interno com a caixa de campanhas desmarcada.
3. No ERP (CRM): lead "ValerIA — site" na coluna inicial; `valeria_contatos_voluntarios/{atendimento}` com a versão. Apagar a conversa ("Apagar esta conversa") remove o lead se ainda intocado.

## Requisito que falta para ativar
Política de privacidade consolidada aprovada/publicada (passo 5.1) e a versão informada acima.
