# Checklist definitivo — publicação comercial da ValerIA 2.0 (curto)

Pré-requisitos (nenhum item abaixo roda antes de TODOS estes "sim" do Gabriel):
- [ ] Teste final no iPhone aprovado (teclado, botão sobre preço/Pix, continuar/nova conversa, WhatsApp).
- [ ] Complemento de privacidade aprovado **e** publicado por você (a ValerIA não publica texto jurídico).
- [ ] Correções comerciais da loja aprovadas/aplicadas (parcelamento oficial Yever 6x/mín. R$ 70 já no tema de teste; e-mail; políticas de produção/devolução e de frete — trechos exatos no relatório).
- [ ] Autorização expressa: "publicar a ValerIA 2.0".

## Execução (ordem; cada passo tem verificação e reversão)
1. **Congelar e conferir estado** — `node scripts/vitre_web_chat/app_review_fingerprint.js` (anota a impressão digital) e `prod_web_config.js --project erp-vrmarcas show`. Reversão: n/a.
2. **Merge (cópia limpa)** — clonar o repositório limpo, `git checkout -B master origin/master`, `git merge --ff-only feat/valeria-vitre-commerce-conversion` (os commits da Fase 2 partem de `af936f4`), `git push origin master`. Reversão: `git revert` do intervalo (nunca force-push).
3. **Functions (seletivo, a partir do master limpo)** — `firebase deploy --config firebase-valeria-web-prod.json --project erp-vrmarcas --only functions:valeria:valeriaWebChat,functions:valeria:valeriaWebCatalogSync` (guards: branch=master e projeto) + `firebase deploy --config firebase-default-only.json --project erp-vrmarcas --only functions:default:atdLimparConversaTeste` (única Function `default` alterada). Nunca `firebase deploy` sem `--only`. Reversão: redeploy do commit anterior (`af936f4`) com os mesmos comandos.
4. **Hosting/ERP** — `bash scripts/release_hosting.sh` (publica o widget **v1.5.5-fase2** em `/vitre-chat/vitre-chat.js` de produção; o ERP não mudou na Fase 2). Conferir: `curl …/vitre-chat/vitre-chat.js | grep VERSION` = 1.5.5-fase2. Em produção o widget NÃO mostra versão nem diagnóstico (só aparecem quando o script vem do host de homologação). Reversão: Console → Hosting → Reverter para a versão anterior.
4a. **Regra de parcelamento no backend** — `prod_web_config.js --project erp-vrmarcas set 'installments={"maxParcelas":6,"minParcelaCents":7000}' --apply` (o código já usa esse padrão; gravar explicita a configuração central). `viewportDiag` deve permanecer ausente/false em produção (conferir com `show`).
5. **Base de conhecimento oficial em produção** — dry-run: `node scripts/vitre_web_chat/conhecimento_admin.js seed --project erp-vrmarcas`; depois `--apply`; conferir `list`. Reversão: `conhecimento_admin.js active --project erp-vrmarcas <id> off --apply` (desliga por assunto, sem deploy).
6. **Modo de performance** — `prod_web_config.js --project erp-vrmarcas set 'perf={"leanTools":true,"preSearch":true,"effortFirst":"minimal","effortAfterTools":"minimal"}' --apply`. Reversão: mesmo comando com `false`/`low` (vale em ≤15 s).
7. **Tema** (tema de teste `163138142399` contém todas as correções):
   a. **Backup**: Loja virtual → Temas → tema publicado → "Duplicar" (anotar o id da cópia de segurança). Rollback = publicar essa cópia.
   b. **Desvio**: comparar o tema publicado atual com o de teste nos arquivos que não mexemos (Yever, TagPix, apps, `settings_data.json`); se o publicado mudou depois de 09/12, reaplicar no teste antes.
   c. **Apontar para produção** no tema de teste: `layout/theme.liquid` → trocar o `src` do script `…erp-vrmarcas-homolog--vitre-web…/vitre-chat/vitre-chat.js?v=…` pelo `src` de produção usado no tema publicado, com `?v=1.5.5-fase2`. Conferir que nenhum arquivo do tema contém `homolog` (busca do editor).
   d. **Conferir checkout Yever** na pré-visualização: o snippet `yever-checkout` presente e `typeof endShopping === "function"`; no chat, "Finalizar minha compra" chama `endShopping()` (fluxo Yever) — nunca `/checkout` nativo. Sem concluir compra.
   e. **Publicar** o tema de teste (só após autorização). Reversão: publicar a cópia de segurança (a).
8. **Flags (uma de cada vez, com observação de 10–15 min)** — ordem sugerida: `metrics` → `cartAdd`+`cartView` → `complements` → `upsell`+`combos` → `knowledge`. Comando: `prod_web_config.js --project erp-vrmarcas set 'features={…mapa inteiro…}' --apply` (sempre o mapa inteiro). **Pixel/atribuição/receita assistida: permanecem desligados.** Reversão: reenviar o mapa sem a flag (≤15 s; não apaga carrinho nem conversas).
9. **Validação das flags** — `curl -H "Origin: https://vitredecor.com" …/valeriaWebChat/status` mostra `features`; conferir cada uma após cada passo.
10. **Teste controlado em produção** — conversa de teste marcada com `test-key` (nunca visitante real): saudação/nome, presente (nome→ocasião→orçamento), produto da página, "em quantas vezes?" (R$ 13 = integral; R$ 198 = 2x de R$ 99), carrinho→"Finalizar" até abrir a Yever (sem pagar), WhatsApp (só abrir o link, número da Vitre), "Apagar esta conversa", `node scripts/vitre_web_chat/resumo_metricas_web.js --project erp-vrmarcas`. Apagar os dados de teste (`excluir_conversa_web.js`).
11. **Verificações finais** — `app_review_fingerprint.js` igual ao do passo 1; `verify_valeria_web_prod.js`; Functions Meta/ponte sem mudança de `updateTime`; custo do dia ≤ R$ 5.

## Kill switches e rollback
| Situação | Ação | Efeito |
|---|---|---|
| Qualquer problema | `prod_web_config.js … off --apply` | Chat some (≤15 s servidor, ≤5 min navegador); sem IA |
| IA com problema, humano ok | `… ai-off --apply` | Chat só com equipe |
| Uma funcionalidade | mapa `features` sem ela | Desliga só ela; carrinho e conversas intactos |
| Velocidade/qualidade | `perf` com `false`/`low` | Volta ao modo anterior |
| Conhecimento errado | `conhecimento_admin.js active … off` | A ValerIA para de usar aquele assunto |
| Código | redeploy `af936f4` (passo 3) + Hosting anterior | Volta à 1.0 do canal web |
| Tema | publicar a cópia de segurança (passo 7a) | Loja volta ao tema anterior |
| Parcelamento | `installments` na config (sem deploy) / `vp_max`,`vp_min` no snippet do tema | Ajusta a regra em um lugar |
| Orçamento | `dailyBudgetBrl` (R$ 5/dia, inalterado) | Teto atômico no backend |

## Evoluções posteriores (não bloqueiam a publicação)
- **Administrar o conhecimento pelo ERP** (tela para listar/editar/ativar entradas, hoje via `conhecimento_admin.js`).
- Fase 3 (carrinhos abandonados) em branch isolado, só depois desta publicação.
