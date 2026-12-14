# Fase 5b — Roteiro do piloto INTERNO de contato voluntário (2026-12-14)

> Roteiro para o piloto com contatos **internos** (equipe), só depois da política aprovada e publicada. **Nada foi ligado** e nenhuma configuração de produção foi tocada para escrever este roteiro.
> Complementa `FASE5_PILOTO_CONTATO_CRM_2026-12-12.md` (o quê/onde configurar) e `POLITICA_COMPLEMENTO_FINAL_PARA_APROVACAO_2026-12-14.md` (bloco B1, texto da política).

## 0. Pré-condições (todas obrigatórias)
1. Política aprovada (dono + jurídico) e **publicada** com o bloco B1; anotar o identificador da versão publicada.
2. Procedimento real de cancelamento de campanhas definido (a caixa "dá para cancelar quando quiser" não tem revogação automática no código — J6).
3. Widget com a captura no tema da loja (o formulário existe desde 1.5.x; a versão atual do código é 1.6.2, ainda **não publicada** no tema: verificar qual está no ar).
4. Participantes: 2 a 3 pessoas da equipe, com números/e-mails próprios, avisadas de que são dados de teste e de que serão removidos ao final.

## 1. O que já está provado (não repetir)
| Requisito | Evidência existente | Onde |
|---|---|---|
| Formulário opcional, "Agora não", vazio não registra, WhatsApp válido confirma e o chat segue | Verificação no **navegador** contra o Emulator (`fase5_demo_contato.js`), 12/12 | `FASE5_PILOTO_CONTATO_CRM_2026-12-12.md` (commit `dae062f`) |
| Lead criado em `erp_vr/crm_leads` (`ia_novo`, marca `vitre`, origem "ValerIA — site") + `valeria_contatos_voluntarios` com versão da política | Idem + `p3_contato_crm.test.ts` | idem |
| Deduplicação (telefone legado, e-mail, mesmo atendimento) sem alterar etapa/temperatura/marca | `p3_contato_crm.test.ts` e E2E "P3" (`e2e_web_chat.test.js`, 2 pedidos = 1 lead) | idem |
| Campanhas separadas e desmarcadas; marcar é escolha explícita datada; desmarcar depois não revoga | tela + `podeReceberCampanhas:false` / `escolhasCampanha[0].aceito:false` | idem |
| Bloqueio sem versão da política | E2E "P3" (404 em `/contato`) + `web_config.ts` | idem |
| Apagar a conversa remove lead intocado / só desvincula lead mexido | `p3_contato_crm.test.ts` | idem |
| **Novo nesta rodada** — travas no handler real: `/status` esconde a captura sem versão, `/contato` = 404 (flag sem versão, versão sem flag, versão inválida), 401 sem sessão, campanhas só com `true` literal, mesmo WhatsApp 2x = 1 lead, versão gravada em cada consentimento | `functions-valeria/src/__tests__/fase5_contato_gate_http.test.ts` (8 testes, Firestore em memória) | este PR |

## 2. O que mudou desde a verificação de 12/12 (repetir SÓ isto)
- **Widget 1.6.2** (`e3f4571`, retomada no site): a diferença no `vitre-chat.js` não tocou nas linhas do formulário de contato (conferido por `git diff dae062f HEAD -- vitre-chat/vitre-chat.js`: 0 ocorrências de "contato/campanha"). Basta uma **passada rápida** no navegador (Emulator) para confirmar que o menu e o formulário continuam abrindo (seção 3, passos E1–E2).
- **Texto da política** agora existe como bloco B1 (precisa bater com o que o formulário diz: "É opcional…", finalidade antes do envio, caixa de campanhas desmarcada).
- **Produção** (só no piloto real, seção 4): não repetir o que o Emulator já provou; apenas confirmar o encadeamento ponta a ponta com a versão publicada.

## 3. Verificação local antes do piloto (Emulator; nada toca produção)
```bash
# com política
node scripts/vitre_web_chat/run_e2e.js "node scripts/vitre_web_chat/fase5_demo_contato.js"
# sem política (deve esconder a opção)
FASE5_SEM_POLITICA=1 node scripts/vitre_web_chat/run_e2e.js "node scripts/vitre_web_chat/fase5_demo_contato.js"
```
Abrir `http://localhost:5055/demo.html`. (Recusa-se a rodar sem `FIRESTORE_EMULATOR_HOST`; projeto `demo-erp-homolog`.)

| # | Passo | Esperado |
|---|---|---|
| E1 | Sem política: menu "..." | **Não** há "Receber ajuda ou continuar depois" |
| E2 | Com política: menu "..." → "Receber ajuda ou continuar depois" | Abre o formulário: texto "É opcional…", escolha de finalidade ANTES, botão "Agora não" |
| E3 | Enviar vazio | Aviso, nada registrado |
| E4 | WhatsApp válido, caixa de campanhas **desmarcada** | Chat confirma e segue; lead no CRM (Emulator) |
| E5 | Mesmo WhatsApp de novo (outra finalidade) | Continua 1 lead (dedupe) |
| E6 | Marcar a caixa de campanhas num novo contato | `podeReceberCampanhas`/`aceito:true` com data; sem marcar = `false` |
| E7 | "Apagar esta conversa" | Registro voluntário removido; lead intocado removido |
Automatizado equivalente: `cd functions-valeria && npx jest src/__tests__/fase5_contato_gate_http.test.ts src/__tests__/p3_contato_crm.test.ts`.

## 4. Piloto real interno (produção, com a política publicada) — somente com autorização do dono
**Ativar** (grava produção; só depois da seção 0): ver `FASE5_PILOTO_CONTATO_CRM_2026-12-12.md` ("Onde configurar a versão da política"): primeiro `contactPolicyVersion`, depois `features.contactCapture:true` (copiar o objeto `features` atual do `show` e acrescentar a chave — `set` substitui o objeto inteiro).
**Desligar (kill switch):** `features.contactCapture:false` (ou `contactPolicyVersion=null`) — efeito imediato; o widget esconde a opção.

| # | Passo (com conversa REAL de um participante interno, sem chave de teste, para exercitar o caminho real) | Esperado |
|---|---|---|
| P1 | `GET .../valeriaWebChat/status` | `features.contactCapture:true` (só com flag + versão) |
| P2 | Formulário opcional: abrir, "Agora não" | Fecha; conversa segue; nada gravado |
| P3 | Enviar WhatsApp interno com caixa de campanhas **desmarcada** | Mensagem de confirmação no chat; lead "ValerIA — site" na coluna inicial do CRM; `valeria_contatos_voluntarios/{atendimento}` com a **versão da política publicada** |
| P4 | Repetir com o mesmo número | Mesmo lead (sem duplicar), etapa preservada |
| P5 | Outro participante: marcar campanhas | Registro `aceito:true` e data; ninguém recebe nada (não há envio de campanhas automatizado nesta fase) |
| P6 | Mover um lead no Kanban, depois o participante apaga a conversa | Lead movido **permanece** (só desvincula); lead intocado é removido |
| P7 | Conferir o texto publicado × tela do formulário | Finalidade, "opcional", caixa desmarcada, canal de cancelamento — iguais ao bloco B1 |
| P8 | Desligar o kill switch | `/status` volta a `contactCapture:false`; `/contato` = 404 |
| P9 | Limpeza | Remover os contatos de teste do CRM e de `valeria_contatos_voluntarios` (pelo ERP/Console, com o dono presente) |

## 5. Critérios de aprovação do piloto
Todos os passos P1–P9 conforme esperado; nenhum envio automático ocorreu; nenhum contato fora dos participantes; o texto publicado bate com a tela; procedimento de cancelamento de campanhas testado uma vez (participante pede, equipe atende e registra).

## 6. Não verificado nesta rodada
Navegador (E1–E7 repetidos no widget 1.6.2) **não foi rodado agora** — apenas a verificação automatizada do handler; piloto em produção; versão do widget realmente no ar; existência de retenção/TTL para `valeria_contatos_voluntarios` (a exclusão automática está desligada: contatos ficam até o titular apagar a conversa ou a equipe remover).
