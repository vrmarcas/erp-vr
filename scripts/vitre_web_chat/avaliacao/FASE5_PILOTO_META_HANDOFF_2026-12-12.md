# Fase 5 — Piloto de continuidade site → WhatsApp e atendimento oficial (passos 5.2, 5.3, 5.8)

Data: 2026-12-12. Branch: `feat/valeria-fase5-prontidao-meta`. Nada foi publicado, nenhuma mensagem real foi enviada, nenhuma API da Meta/Yever/OpenAI/Shopify foi chamada e nenhum Firestore de produção foi tocado. Tudo abaixo foi validado só com fakes em memória e dados sintéticos.

## 1. Revisão da branch `origin/fix/meta-handoff-credencial-propria`

A branch divergiu há muito: tem 162 commits que a base atual não tem, e a base atual tem 221 que ela não tem. Um merge completo conflita em `functions/package-lock.json`, `functions/src/atendimentos.ts`, `functions/src/finCr.ts`, `functions/src/index.ts`, `functions/tsconfig.test.json`, `index.html` e `firebase-valeria.json`. **Não foi feito merge.**

### 1.1 O que é a correção de "handoff / credencial própria"

| Commit | O que faz | Situação na base atual |
|---|---|---|
| `96f0709` | Pedido de humano em produção usa `VALERIA_HANDOFF_SECRET` em vez do segredo legado do ChatVolt (`erp_vr/valeria_config`). Altera `commercial_effects_gateway.ts` (arquivo inexistente na base atual) e seu teste | **Portado, adaptado** (ver 1.2) |
| `c7d39a2` | Autorização por atendimento (`restritoAoAtendimentoId`) nas Functions do vendedor Meta, via novo `meta_vendedor_access_control.ts` | **Não portável isolado**: depende de `meta_vendedor_callables.ts` e `meta_image_review_access.ts`, que não existem na base. O equivalente para a ponte pré-orçamento já está na base (`dbd4c25`) |
| `5094178` | `vendedorEnviarMensagemHumanaMeta` sem `runWith({secrets:["META_ACCESS_TOKEN"]})` | Só vale com `meta_vendedor_callables.ts` (ausente). Vai junto com o canal Meta |
| `ae1e568` | Cérebro Meta: `gpt-5-mini` → `gpt-6-luna` | Vai junto com o canal Meta |

O restante da branch (~105 arquivos `functions-valeria/src/meta_*`, testes `meta_*`, `functions-meta-homolog/`, `functions-cia-interna/`, ponte ERP, visão multimodal, coexistência `smb_message_echoes`, cotas de piloto, scripts de reconciliação) é o **canal Meta em si**, não a correção de handoff.

### 1.2 O que foi portado (commit `e23bed4`)

`functions-valeria/src/human_handoff.ts`: o pedido de humano (`requestQuoteReview` → `atdSolicitarHumanoValeria`) passa a preferir `process.env.VALERIA_HANDOFF_SECRET` (Secret Manager). O endpoint do lado ERP (`functions/src/handoff_auth.ts`) já aceita a nova credencial ou a legada.

Diferença deliberada em relação à branch: **fallback legado mantido como transição**, com aviso no log (sem imprimir valor). Motivo: nenhuma Function de `functions-valeria` desta base declara o secret em `runWith({ secrets })`; sem o fallback, o handoff atual pararia de funcionar até haver deploy com o vínculo. Quando as Functions consumidoras tiverem o vínculo, remover `loadLegacySecret`. Teste: `human_handoff_credencial_propria.test.ts` (3 testes).

### 1.3 O que NÃO foi portado e por quê

- `c7d39a2`, `5094178`, `ae1e568`, `ccb49ed`, `7a5256d` etc.: pertencem ao canal Meta e dependem de módulos que a base não tem. Portar só fragmentos geraria código morto e arriscaria divergir da branch.
- Não foi alterado nada em `functions-meta-homolog`, nos configs Firebase de homologação, nos secrets ou no webhook da Meta (ambiente do App Review).

### 1.4 Plano de merge do canal Meta (pendente, requer decisão do Gabriel)

1. Fazer a integração em branch própria a partir da base atual, **por cherry-pick em blocos** (não merge): (a) infraestrutura: `functions-meta-homolog/`, `firebase-valeria-homolog.json`, `firebase-emulator-e2e-local.json`; (b) núcleo `functions-valeria/src/meta_*` + testes; (c) ponte/gateway/guardas de ambiente (`environment_guard.ts`, `commercial_effects_gateway.ts`, `erp_bridge_*`); (d) cérebro/LLM (`meta_brain_*`, `llm_*`); (e) callables do vendedor (`meta_vendedor_*`, `meta_image_review_access.ts`) com `c7d39a2` e `5094178`; (f) por último `96f0709` (que então passa a aplicar-se ao `commercial_effects_gateway.ts`, substituindo o ajuste de 1.2).
2. Conflitos esperados e resolução: `functions/src/atendimentos.ts`, `functions/src/index.ts`, `functions/src/finCr.ts`, `index.html`, `firebase-valeria.json`, `functions/tsconfig.test.json`, `functions/package-lock.json`. Regra: manter a versão da base atual e reaplicar só as linhas da branch que dizem respeito ao canal Meta; regenerar o `package-lock.json` com `npm install`, nunca resolver à mão. `finCr.ts` e `index.html` não deveriam ser tocados pela frente Meta — conferir se as mudanças da branch são acidentais antes de aceitar qualquer trecho.
3. Cada bloco: `tsc --noEmit` + testes do bloco; testes `*_firestore_emulator` só com emulador (`--project demo-erp-homolog`).
4. Não mexer em `functions-meta-homolog` publicado enquanto o App Review estiver em andamento.

## 2. O que já existia e o que foi implementado

**Já existia (reutilizado sem alteração):** `functions-valeria/src/web_channel/transferencia_canais.ts` (código `VT-`/`VM-` aleatório de 6 símbolos, TTL padrão 7 dias, uso único, prefixo de marca, bloqueio após 5 códigos inválidos em 24 h, clique ≠ recebido, resumo para a equipe) e seu teste `web_transferencia_continuidade.test.ts` (parte pura roda sempre; parte de emulador só com `FIRESTORE_EMULATOR_HOST`). O botão do site emite o código em `web_turn.ts` (`ensureHumanWhatsapp`) quando `features.transferCode` está ligado.

**Implementado agora (commit `c690900`):** `functions-valeria/src/web_channel/transferencia_whatsapp.ts`, camada agnóstica de provedor que o webhook oficial da Meta chamará:

- `processarMensagemRecebida(cfg, mensagem, provedor)`: identifica a marca pelo número que recebeu; deduplica a entrega pelo id da mensagem do provedor; associa pelo código; enfileira para a equipe; confirma ao cliente pelo número da marca.
- `enfileirarParaEquipe`: espelha `solicitarHumanoCore` (`status: aguardando_humano`, `requiresHuman`, `humanReason: continuidade_site`, mensagem de sistema) e grava `resumoContinuidade` com o que o atendimento do site já guarda.
- `assumirAtendimento`: espelha os campos de `atdAssumirAtendimento` (`modoAtendimento: humano`, `responsavelUid/Nome`).
- `responderComoHumano`: só depois de assumido, só pelo responsável, sempre pelo número da marca do atendimento; falha do provedor fica registrada como `failed`.
- Atendimento de destino por (marca, contato): `wa_<marca>_<hash>`.

**Importante:** nesta base não há webhook Meta chamando `processarMensagemRecebida` (o webhook está na branch do canal Meta). O módulo está testado, mas **ainda não está ligado a nenhum ponto de entrada real**.

### Testes

`src/__tests__/web_transferencia_whatsapp_simulado.test.ts` (16 testes, fake de Firestore em memória + provedor WhatsApp fake). Cobrem: (a) vínculo por código; clique ≠ recebido; (b) fila da equipe com resumo; (c) resposta humana pelo provedor, sem assumir / responsável diferente / falha do provedor / atendimento inexistente; expirado; reuso por outro contato (`JA_USADO`); reentrega e novo envio do mesmo contato (idempotente); código inválido; `VT` no número da VR Marcas e `VM` no da Vitre (`MARCA_DIVERGENTE`); sem código; limite de adivinhação (`BLOQUEADO_TENTATIVAS`, sem avisar o contato, sem afetar outro); número desconhecido; separação Vitre × VR Marcas (atendimentos, vínculos, números, textos e rótulos). Os números são só rótulos: "Vitre final 0970" e "VR Marcas final 6787", identificadores sintéticos `SIM_PNID_*`.

Não verificado: execução contra o Firestore Emulator (o fake em memória cobre a lógica; a transação real de `associarTransferenciaRecebida` só foi exercitada no teste de emulador pré-existente, que fica ignorado sem `FIRESTORE_EMULATOR_HOST`) e contra a Meta real.

## 3. Configuração do primeiro piloto

| Item | Onde vive | Valor no piloto |
|---|---|---|
| `features.transferCode` | Firestore `erp_vr/valeria_web_config`, campo `features` (lido por `web_config.ts` / `parseFeatures`; padrão `false`) | `true` só ao ativar |
| `whatsappNumber` | mesmo documento (`55` + DDD + número, só dígitos; o modelo nunca escreve número) | número **interno de teste** da equipe durante o piloto; depois o oficial da Vitre (final 0970) |
| `features.contactCapture` e política de privacidade vigente | mesmo documento (ver comentário em `web_config.ts` sobre a política declarada) | conforme 5.1; não ligar sem a política publicada |
| Marca do código | emissão: `emitirTransferencia(atendimentoId, now, ttl, marca)`; hoje o site chama sem marca, ou seja `VT-` (Vitre). `VM-` só passa a ser emitido quando o front da VR Marcas (5.9) existir | Vitre apenas |
| TTL | `TTL_PADRAO_MS` = 7 dias; limite de falhas `MAX_FALHAS_DIA` = 5 | padrão |
| Config de números por marca (lado webhook) | `ConfigNumeros` (`transferencia_whatsapp.ts`), chaveada por `vitre` e `vr_marcas` com `phoneNumberId` do provedor. Quando o webhook Meta for integrado, o `phoneNumberId` real deve vir de configuração do ambiente da Meta (não do código) | Vitre (0970) no piloto; VR Marcas (6787) só depois de 5.9 |
| Credencial do pedido de humano | Secret Manager `VALERIA_HANDOFF_SECRET` (já criado em produção, segundo `CHATVOLT_AUDITORIA_DESATIVACAO_2026-12-11.md`); vincular em `runWith({ secrets })` das Functions que chamam `requestQuoteReview` | vinculado antes de qualquer piloto que dependa do handoff |

## 4. Roteiro do piloto (somente números internos da equipe)

Pré-requisito: webhook oficial da Meta integrado e publicado (ver tabela de dependências, seção 7). Sem ele, o passo 4 abaixo não ocorre.

1. Confirmar `features.transferCode=false` e `whatsappNumber` apontando para o número interno de teste.
2. Ligar `features.transferCode=true` (um campo, no ERP/Firestore da homologação primeiro).
3. No site, abrir o chat como visitante de teste (header `X-Valeria-Test-Key`), conversar sobre um produto e pedir para falar com uma pessoa. Verificar que o botão de WhatsApp aparece e que a mensagem pré-preenchida traz `Código do meu atendimento no site: VT-XXXXXX`.
4. Tocar o botão. Verificar no ERP que a transferência fica `clicado` (clique não vincula nada).
5. Enviar a mensagem pelo WhatsApp do celular interno. Verificar: transferência `recebido`; os dois atendimentos com `vinculos`; o atendimento do WhatsApp em `aguardando_humano` com o resumo da conversa do site; o cliente recebeu a confirmação.
6. Um atendente da equipe assume o atendimento no ERP e responde. Verificar que a resposta chega no celular, pelo número da Vitre.
7. Casos negativos (um por vez): reenviar o mesmo código do mesmo celular (sem nova fila nem nova confirmação); enviar o mesmo código de outro celular interno (recusado); enviar uma mensagem sem código (fluxo normal, nada vinculado); esperar/forçar expiração em homologação (recusado com texto de código expirado).
8. Registrar resultados, tirar prints sem dados pessoais e desligar o recurso (seção 6) ao terminar.

## 5. Checklist de ativação

- [ ] Política de privacidade (5.1) publicada e conferida com o texto do widget.
- [ ] Meta: número da Vitre (0970) com permissões aprovadas para produção e webhook de produção apontando para a Function que chama `processarMensagemRecebida`.
- [ ] Integração do canal Meta feita pelo plano da seção 1.4 (a base atual não tem o webhook).
- [ ] `VALERIA_HANDOFF_SECRET` vinculado às Functions consumidoras; fallback legado removido depois de verificado.
- [ ] Configuração `ConfigNumeros` com os identificadores reais lidos do ambiente (não do código), uma entrada por marca.
- [ ] Testes: `web_transferencia_whatsapp_simulado`, `web_transferencia_continuidade`, `web_transferencia_canais`, `human_handoff_credencial_propria` verdes; `tsc --noEmit` limpo.
- [ ] `whatsappNumber` do documento de configuração = número interno de teste.
- [ ] Equipe treinada: assumir antes de responder; resumo em `resumoContinuidade`.
- [ ] Aprovação explícita do Gabriel antes de ligar `features.transferCode`.

## 6. Como desligar

1. Imediato, sem deploy: `erp_vr/valeria_web_config` → `features.transferCode = false`. O site para de emitir código; o botão de WhatsApp continua funcionando sem código. Códigos já emitidos seguem válidos até o TTL, mas só vinculam se o webhook ainda estiver ativo.
2. Se necessário também: desligar o webhook/encaminhamento do número no painel da Meta, ou remover a chamada a `processarMensagemRecebida` (não há nenhum outro efeito colateral).
3. Reversão total do botão de WhatsApp: `whatsappNumber = null`.

## 7. Teste rápido pós-deploy

1. `features.transferCode` ainda `false`: abrir o chat de teste e pedir uma pessoa; botão sem linha de código.
2. Ligar a flag só em homologação; repetir: a mensagem pré-preenchida contém `VT-` + 6 símbolos; documento `valeria_transferencias/<código>` com `status: emitido`, `marca: vitre`, `expiraEm` ≈ +7 dias.
3. Enviar o código de um celular interno; conferir `status: recebido` e fila da equipe; responder como atendente.
4. Reenviar o mesmo código do mesmo celular: nenhuma nova confirmação. Voltar a flag para `false` se houver qualquer divergência.

## 8. Dependências da Meta e de outras frentes

| Dependência | Detalhe | Responsável | Situação |
|---|---|---|---|
| Permissões do App Review para o número da Vitre (final 0970) | `whatsapp_business_messaging` / `whatsapp_business_management` em modo produção | Gabriel / Meta | Não verificada nesta frente |
| Permissões para o número da VR Marcas (final 6787) | idem; só necessária quando 5.9 existir | Gabriel / Meta | Não verificada |
| Webhook de produção | Endpoint de produção registrado na Meta; verificação de assinatura (HMAC) e `phoneNumberId` → marca. **Ausente na base atual** (existe só na branch do canal Meta) | Engenharia | Pendente (seção 1.4) |
| Ambiente do App Review | `functions-meta-homolog`, seus configs, secrets e webhook ficam intocados | — | Respeitado |
| Templates de mensagem | A resposta humana só é livre dentro da janela de 24 h; fora dela exige template aprovado (ex.: retomada de atendimento). Confirmação ao cliente é resposta imediata, dentro da janela | Gabriel / Meta | Não criados |
| Política de privacidade (5.1) | Deve citar a continuidade site → WhatsApp e o uso do código; ver `POLITICA_PRIVACIDADE_COMPLEMENTO_FASE5_2026-12-11.md` | Gabriel | Conferir publicação |
| `VALERIA_HANDOFF_SECRET` | Já existe no Secret Manager de produção; falta o vínculo nas Functions que a usam | Engenharia | Pendente de deploy |
| Credenciais/segredos da Meta | Segredo compartilhado com o ChatVolt interrompido (ver memória da Fase 5); definir o segredo próprio do webhook | Gabriel | Pendente |

## 9. Passo 5.9 (site da VR Marcas) — somente dependências e ponto de integração

Não implementado. Ponto de integração com o front existente: o plugin WordPress `vr-comercial` do site institucional (preservar `vrmarcas.com`, nunca substituir) e a branch `feat/vr-orcamentos-v2-consolidacao` (orçamentos v2/ValerIA VR). Para a continuidade da VR Marcas bastará:

- o front da VR chamar a emissão com `marca: "vr_marcas"` (`emitirTransferencia(..., "vr_marcas")` → código `VM-XXXXXX`) e montar o link `wa.me` com o número da VR (final 6787) usando `linhaCodigoWhatsapp`;
- `ConfigNumeros.vr_marcas.phoneNumberId` configurado no ambiente do webhook;
- política de privacidade e permissões Meta do número 6787 (tabela acima).

Hoje o site da Vitre emite sempre `VT-`; nenhuma alteração foi feita no widget, no plugin ou nos temas.
