# Fase 5 — Piloto: Central de Inteligência (5.7), Retenção (5.11) e Incentivos (5.10) — 2026-12-12

Estado: homologado com dados SINTÉTICOS. Nada ativado em produção. Nenhuma conversa real analisada, nenhuma exclusão executada, nenhum cupom real criado (PRIMEIRA10 e demais cupons da loja intocados), nenhum preço alterado.

Importante sobre "flags": estas três frentes NÃO têm flag em Firestore. Os interruptores são constantes de código (`EXCLUSAO_AUTOMATICA_ATIVA`, `ANALISE_CONVERSAS_REAIS_ATIVA`, ambas `false as const` em `functions-valeria/src/inteligencia/retencao_relatorio.ts`) e o fato de a Central só consumir o conjunto sintético. Ligar qualquer uma exige mudança de código revisada, não configuração. Isso é intencional.

## 5.7 Central de Inteligência (oportunidades, perdidas, objeções, fila de conhecimento)

- Já existia: `insights_core.ts` (agregados com mínimo `minConversas=3`), `oportunidades.ts`, `oportunidades_perdidas.ts`, `propostas_conhecimento.ts` (fila: salvar → testar → autorizar/rejeitar/reverter, versões, `publicadoNaBaseOficial: false`), `inteligencia_callable.ts` (`valeriaInteligencia`, só Master), dados em `dados_sinteticos.ts` e `avaliacoes_sinteticas.json`.
- Implementado agora: testes de homologação e a guarda `exigirDadosSinteticos` (recusa qualquer origem diferente de `"sintetico"`). Nenhuma mudança de comportamento no código existente.
- Teste: `functions-valeria/src/__tests__/central_5_7_homologacao.test.ts` (22 testes). Prova:
  - limiar: 2 conversas = oculto; 3 = aparece; 4 = aparece (temas, objeções, produtos, oportunidades de produto, melhorias e oportunidades da Central); teste/apagadas não contam; saída sem nome/CPF/trechos;
  - origem `real` nunca devolve exemplos textuais;
  - fila: não autoriza sem rascunho nem teste aprovado; teste reprovado não autoriza; editar invalida o teste; autorizar registra o Master e mesmo assim `publicadoNaBaseOficial=false`; rejeição exige motivo, não gera rascunho e bloqueia edição; desconto/cupom/frete grátis/prazo/preço em R$ ou % são recusados no salvar, no aprovar e no teste;
  - nenhum módulo de `inteligencia/` referencia `valeria_web_knowledge` fora de comentários; `propostas_conhecimento.ts` não importa Firestore; a fila grava apenas em `valeria_conhecimento_propostas_demo` (fake em memória), nunca em `erp_vr/`.
- Lacuna honesta: não existe expiração automática por tempo. "Expiração" é provada no sentido de que o tempo nunca promove nem publica uma proposta; ela fica pendente/rascunho até o Master agir. Se a política exigir validade, é feature nova.
- Ativação (quando liberado): hoje o callable `valeriaInteligencia` (ações `consultar`, `oportunidadesPerdidas`, `propostasConhecimento`, `acaoProposta`, `decidirProposta`) está exportado em `src/index.ts` e opera em modo demonstração. Coleções: `valeria_inteligencia_oportunidades` (`modo="sintetico"`) e `valeria_conhecimento_propostas_demo`. Análise de conversas reais NÃO tem caminho de ativação no código.
- Teste rápido pós-deploy: como Master, `valeriaInteligencia({acao:"consultar"})` deve retornar `modo:"sintetico"` e `retencao.ativa:false`; `acaoProposta` com `autorizar` sem teste deve falhar com `TESTE_APROVADO_OBRIGATORIO`; conferir que `erp_vr/valeria_web_knowledge` não mudou (updateTime).
- Desligar: não exportar `valeriaInteligencia` (remover de `src/index.ts`) e redeploy, ou `firebase functions:delete valeriaInteligencia`.
- Falta: política de privacidade consolidada aprovada (5.1) antes de qualquer dado real; decisão do Master sobre limiar definitivo (hoje 3) e sobre validade das propostas.

## 5.11 Retenção (simulação do primeiro corte)

- Já existia: `retencao_historico_core.ts` (`planejarRetencao` dry-run, `POLITICA_PROPOSTA` 180/90/365/7 dias, transferências 30, tentativas 2, contatos 365), `situacaoHistorico`, teste de dry-run em `p3_p4_estruturas.test.ts`. Não existia o conceito de proteção (guarda legal, pedido em andamento, disputa, opt-in) nem relatório por regra.
- Implementado: `functions-valeria/src/inteligencia/retencao_relatorio.ts`:
  - `gerarRelatorioRetencao(registros, politica, now)` puro/determinístico; reaproveita `planejarRetencao` para decidir o vencimento (consistência provada em teste) e separa em `primeiroCorte`, `protegidos` (vencidos mas com `protecoes`: `guarda_legal`, `pedido_em_andamento`, `disputa_aberta`, `optin_ativo`, `retencao_fiscal`) e `mantidos` (recente, no limite exato, conversa em andamento). Cada linha: regra (`R1_TESTE`, `R2_ATENDIMENTO_ENCERRADO`, `R3_RASTRO_TECNICO`, `R4_EVENTO_WIDGET`, `R5_TRANSFERENCIA`, `R6_TENTATIVAS`, `R7_CONTATO_VOLUNTARIO`), ref, idade em dias, limite, motivo. Totais por regra;
  - saídas: objeto JSON, `relatorioCsv`, `relatorioMarkdown`;
  - `executarRetencao` recusa sempre (`EXCLUSAO_AUTOMATICA_DESLIGADA`) e nunca chama `apagar`.
- Teste: `src/__tests__/retencao_relatorio.test.ts` (12 testes): 7 registros no corte (um por regra), 4 protegidos (cada tipo de proteção, inclusive duas juntas), mantidos com motivo, coleção desconhecida ignorada, totais batem com o planejador original, saída idêntica com entrada embaralhada, módulo sem Firestore/`.delete(`/`.set(`/rede, nenhuma rotina agendada usa o planejador, origem não sintética recusada.
- Atenção: o relatório depende de o chamador informar `protecoes`. Hoje nenhum código de produção as preenche (o callable só usa dados sintéticos). Antes de qualquer exclusão real, é preciso definir de onde vêm essas marcações (pedidos em andamento, contestações, opt-in) e testá-las contra dados reais em modo leitura.
- Ativação: não há. Exclusão automática exige alterar a constante, implementar o executor e ter a política 5.1 publicada.
- Teste rápido pós-deploy: `valeriaInteligencia({acao:"consultar"})` retorna `retencao.ativa:false`, `dryRun:true`; nenhum trigger agendado de retenção existe (o teste garante que só o callable de consulta referencia o planejador).
- Desligar: já desligado.
- Falta: política de privacidade 5.1 publicada com os prazos definitivos; mapeamento das fontes de proteção; revisão jurídica dos prazos fiscais.

## 5.10 Incentivos comerciais

- Já existia: `incentivos_core.ts` (regras, `ofertaPermitida`, `analisarMargem`, `aplicarAcaoRegra`), `incentivos_callable.ts` (demo isolada em `valeria_incentivos_demo`; ações `incentivosDemo`, `incentivoAcaoDemo`, `incentivosProntidao`, `financeiroDemo`), `vitre_financeiro_core.ts` (`calcularPedido`, `custosParaIncentivos`).
- Implementado: somente testes de homologação (nenhuma alteração de regra de negócio).
- Teste: `src/__tests__/incentivos_homologacao.test.ts` (27 testes):
  - canal: site/chat oferecem; WhatsApp e e-mail só com liberação externa E consentimento (cada um sozinho não basta); canal não autorizado e "painel" (não é canal de oferta no motor) não recebem; rascunho/pausada/encerrada nunca ofertam; só devolve texto oficial e código da equipe;
  - vigência inclusiva: início-1 ms não, início sim, fim sim, fim+1 ms não;
  - acumulação: regra não acumulável não é oferecida a quem já tem promoção (modelo do PRIMEIRA10, via `jaTemPromocao`), só combina com `acumulavel=true`; padrão de todas as regras demo é não acumulável;
  - exemplo à mão (Pix, cupom 10% só do produto, Pix 5% sobre produto-após-cupom + frete): produto 14.850, total pago 16.007,50, margem final R$ 90,87 (64,4%); segundo exemplo com 2 peças prova tarifa fixa, etiqueta e embalagem uma vez;
  - margem: Lumi R$ 189,90 − 10% = R$ 170,91, margem 33,0%; mínimo 30% aprova, 35% bloqueia (`MARGEM_ABAIXO_DO_MINIMO: 1 produto(s)`);
  - bloqueios, cada um isolado: sem embalagem = `MARGEM_NAO_VERIFICADA` + `CUSTOS_COMERCIAIS_NAO_INFORMADOS: embalagemCents`; sem margem mínima = `MARGEM_MINIMA_NAO_DEFINIDA`; sem custo do produto = `PRODUTOS_SEM_CUSTO_NO_ERP: 1`; sem elegível = `NENHUM_PRODUTO_ELEGIVEL`; cada custo (gateway, parcelamento, Pix, impostos, frete subsidiado, outros) ausente cita o campo; validade/limites/canal/teto ausentes = `REGRA_INVALIDA` com o código; `custosParaIncentivos` devolve null sem embalagem ou com parâmetro faltando; todos presentes aprova com auditoria.
- Observação: o motor trata "primeira compra" por `comprasAnteriores===0`, mas o cupom PRIMEIRA10 existe só na loja (Shopify); a ValerIA não o conhece. A exclusão de acúmulo depende do chamador informar `jaTemPromocao`; essa integração com o carrinho real não foi feita nem testada.
- Ativação: a coleção `valeria_incentivos_demo` (docs `regra_*`, `custos_comerciais`, `parametros_financeiros`) é isolada; nada é lido pela loja nem pela ValerIA. `canaisExternosLiberados` fica `false` (exige ativações Meta/Yever). Para um piloto real seria preciso cadastrar o cupom na Shopify pela equipe e informar o código em `codigoCupomExterno`.
- Teste rápido pós-deploy: `valeriaInteligencia({acao:"incentivosProntidao"})` deve listar o que falta; tentar aprovar regra sem custos retorna `MARGEM_NAO_VERIFICADA`.
- Desligar: pausar/encerrar a regra (`incentivoAcaoDemo`), ou remover a exportação do callable.
- Falta: política 5.1 (consentimento para WhatsApp/e-mail); margem mínima definida pelo Master (hoje null nas regras de exemplo; os 30/35% dos testes são fictícios); custos de embalagem do fornecedor (os R$ 4.500 etc. de `PARAMETROS_DEMO` são fictícios); custo de produção no ERP para todos os produtos elegíveis; aprovação do Master.

## Não verificado

Nenhum teste contra Firestore real ou emulador (o fake em memória cobre só a fila). Não foi rodada a suíte completa nem testes fora dos arquivos de inteligência/financeiro. UI do ERP (Central) não foi alterada nem testada.
