# Fase 3.6T — Comparação campo a campo: criação de orçamento, Caminho A (wizard humano) × Caminho B (`orcCriarOrcamento`)

Execução real, mesmo ambiente (Firebase Emulator Suite, `demo-erp-homolog`,
usuário sintético `e2e_fasef_20260805_comercial`, mesmo pedido: Armário
50×80×30cm, material `E2E_FASEF_20260805_Acrílico Cristal 3mm`, 1un).

- **Caminho A** — orçamento real `ORC-000001`, criado pelo wizard
  (`_orcSalvarOrcamentoImpl`, index.html), planificação real aplicada
  (custo direto R$93,65 → R$137,72, markup 32,00% → VALOR FINAL R$143,44).
- **Caminho B** — chamada real a `orcCriarOrcamento` (`firebase.functions().httpsCallable`,
  mesma sessão/Auth) com os mesmos dados de identificação/item visíveis,
  `orcamentoId orcmvjr1p6e2pm3kl`, `num 000002`.

Dumps brutos (Firestore real do emulador, lidos via Admin SDK): ver
`/tmp/fase36t_humano.json` / `/tmp/fase36t_funcao.json` (gerados ao vivo
nesta fase — não versionados, dados sintéticos/efêmeros).

Classificação:
1. **Obrigatória para equivalência** — falta hoje; bloqueia promover `orcCriarOrcamento` a caminho oficial sem portar.
2. **Opcional** — campo real do formulário, mas sem valor nesta amostra (toggle desligado) ou não crítico para o contrato mínimo.
3. **Derivada** — calculada a partir de outros campos; recriável sem input novo do usuário.
4. **Exclusiva do frontend** — existe só para exibição/estado de UI, nunca precisa ir ao servidor.
5. **Não suportada com segurança** — depende do motor comercial completo (`orcRecalc()`), nunca deve ser reimplementada "por fora" sem portar o motor.

## Campos presentes no Caminho A, ausentes no Caminho B

| Campo | O que é | Classificação |
|---|---|---|
| `snapshotCompleto` | Breakdown completo do motor comercial real: `itens[]` com `pieces[]` (cada peça física planificada), `parametros` (config de máquina/adesivo no momento), `breakdown` (`matTotal`/`maqTotal`/`mont`/`desl`/descontos/acréscimos) | **5. Não suportada com segurança** — é a prova de como `orcRecalc()` chegou no valor; sem portar o motor, não há como reconstruir isto no servidor |
| `itens[].pieces[]`, `.planLarg/.planAlt/.planProf`, `.planArea`, `.descontosMontagemAplicados` | Peças planificadas automaticamente (Lateral/Tampo/Base/Fundo/Porta) | **5.** mesma dependência do motor acima — `orcCriarOrcamento` aceita `itens` *como veio*, nunca os gera |
| `crmLeadId` | Vínculo automático com CRM (`crmUpsertLeadPorOrcamento`, side-effect do wizard) | **1. Obrigatória** — sem isto, um orçamento criado via Cloud Function nunca aparece no funil comercial |
| `condicaoPagamentoTexto` | Texto de condição de pagamento (ex.: "50% no pedido e 50% na retirada") | **3. Derivada** — função pura (`orcCondicaoPagamentoAtual`), portável sem motor completo |
| `pgto`, `parcelas`, `descPix`, `descCond`, `dcData` | Condição comercial (forma de pagamento, parcelas, desconto PIX/condicional) | **1. Obrigatória** — aparecem no PDF/WhatsApp enviados ao cliente; sem eles o documento oficial fica incompleto |
| `prazo`, `prazoDias`, `prazoDiasMax`, `prazoTextoPromessa` | Prazo de produção prometido | **1. Obrigatória** — usado pela Produção e pelo texto enviado ao cliente |
| `dataPedido` | Data em que o cliente pediu (métrica de prazo médio) | **1. Obrigatória** — alimenta `PRAZO MÉDIO DE ENVIO` no Dashboard Comercial |
| `validadeDias` | Validade do orçamento | **2. Opcional** — tem default razoável (10 dias) |
| `vendedor` | Vendedor responsável | **1. Obrigatória** quando preenchido — vazio nesta amostra |
| `nf`, `nfSolicitada`, `statusFiscal` | Nota fiscal | **2. Opcional** por pedido (toggle desligado nesta amostra) — vira **1.** quando `nfSolicitada=true` |
| `regraComparativo` | Versão da regra de "orçamento comparativo" (múltiplas opções) | **2. Opcional** — só relevante quando o recurso é usado |
| `produto` | Nome do produto resolvido para exibição em lista | **3. Derivada** de `itens[0].prod` |
| `pricingVersion` | Hash não-reversível da config financeira no momento | **1. Obrigatória** — é o único jeito de saber, depois, com qual configuração de custo este orçamento foi calculado (auditoria) |
| `ajusteComercialAudit` | Trilha de um ajuste manual de preço (quando usado) | **2. Opcional** — `null` nesta amostra |

## Campos presentes no Caminho B, ausentes (ou com outro nome) no Caminho A

| Campo | O que é | Classificação |
|---|---|---|
| `criadoPorUid`, `criadoEm` | Auditoria server-side (uid/timestamp reais, nunca confiados do cliente) | **3. Derivada** — estritamente uma MELHORIA de auditoria; o wizard humano não tem equivalente direto (confia em `_currentSession.email`, só no front) |
| `precoOrigem` (novo nesta fase) | Marca explícita "preço informado pelo Comercial, nunca validado pelo servidor" | **3. Derivada** — nunca existia no Caminho A porque lá a distinção nunca precisou ser explícita no dado (documentado só em comentário) |
| `n`, `total`, `totalCost`, `data` | Aliases de compatibilidade com o schema que a Valéria/outros consumidores leem | **3. Derivada** — espelhos de `num`/`valorFinal`/`valorBase`/`dataSalvo` |

## Campos presentes nos dois, idênticos ou equivalentes

`id` (formatos diferentes: `ORC-NNNNNN` vs `orcXXXXXXXX` — ambos únicos, nenhum consumidor depende do formato), `num` (ambos `String(contador).padStart(6,'0')`, mesmo contador atômico desde a Fase 3.6S), `cliente`, `tel`, `email`, `clienteDoc`, `clienteCidade`, `itens` (shape aceito passa-through, ver achado abaixo), `valorBase`, `valorFinal`, `marca`, `status` (`"aguardando"` nos dois), `dataSalvo`, `versoes` (`[]` nos dois).

## Achado real de segurança (seção 5 do pedido)

Até esta fase, `orcCriarOrcamento` aceitava `itens` **sem nenhuma
validação de forma** — um array de strings, números ou objetos vazios
passava pela mesma checagem (`Array.isArray && length > 0`) que um array
de peças reais. **Corrigido nesta fase**: cada item agora precisa ser um
objeto com ao menos um de `total`/`unit`/`qty`/`prod`/`descricao` — nunca
reconstrói nem valida o CONTEÚDO comercial (isso continua dependência do
motor, classificação 5 acima), só recusa a forma estruturalmente
inválida. Dois testes novos (`1b`/`1c`,
`orcamentos_operations_firestore_emulator.test.ts`) travam este
comportamento.

Também adicionado: campo `precoOrigem:
"informado_pelo_comercial_nao_validado_pelo_servidor"`, persistido no
próprio documento e na auditoria — torna explícito, no DADO (não só em
comentário de código), que `valorFinal`/`valorBase` nunca são
recalculados nem conferidos pelo servidor. Mesma confiança que o fluxo
humano já tem hoje (não é uma regressão) — só deixou de ser implícito.

## Conclusão sobre promoção a caminho oficial

**Não promovida nesta fase**, conforme o bloqueador explícito: a
dependência do motor comercial completo (`snapshotCompleto`/`pieces[]`/
`breakdown`) é real e classificada como "5. Não suportada com
segurança" — portar `orcRecalc()` inteiro para o servidor é um esforço
de escopo muito maior que esta fase, e nenhuma tentativa de reimplementar
"por fora" foi feita (nunca inventar fórmula, conforme instrução
explícita). Os itens classificados **1. Obrigatória** (CRM, condição de
pagamento, prazo, NF quando aplicável, `pricingVersion`) são portáveis
sem o motor — ficam como lista de trabalho concreta para uma fase futura
de equivalência, mas sozinhos não resolvem a dependência do motor.
