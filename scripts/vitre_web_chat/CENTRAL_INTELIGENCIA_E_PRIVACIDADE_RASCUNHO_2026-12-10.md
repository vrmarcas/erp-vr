# Central de Inteligência Estratégica — estado + rascunho de política consolidada (2026-12-10)

**Nada ativado.** Núcleos puros testados com dados sintéticos em `functions-valeria/src/inteligencia/`.
Nenhuma rotina lê dados reais para estas finalidades até a aprovação da política abaixo.

## O que está pronto (branch `feat/valeria-central-inteligencia`)
- `insights_core.ts`: dúvidas frequentes, objeções comerciais, oportunidades de produto (categorias do catálogo
  procuradas sem resultado), melhorias sugeridas para a ValerIA (lentidão, guarda, encaminhamento sem pedido,
  ferramenta desnecessária). Saída só com contagens e rótulos de vocabulário fechado; mínimo de 3 conversas por item.
- `retencao_historico_core.ts`: situações do histórico administrativo (em andamento / encerrada / arquivada /
  excluída pelo visitante) e planejador de retenção **dry-run** (lista, não apaga).
- Reaproveitamento: mesma autorização Master (`assertMaster`), mesmo estilo de painel (`vec-*`), mesmos rastros e
  eventos já gravados; nenhuma coleção nova de dados pessoais.

## Próximos passos (após aprovação da política)
1. Callable Master `valeriaInteligencia` + página no ERP (reaproveita o painel E-commerce).
2. Rotina agendada de retenção: primeiro só relatório semanal (dry-run), depois exclusão com aprovação explícita.
3. Recuperação da jornada **dentro do site** (sem mensagem externa): ao voltar, o widget oferece "continuar de onde
   parou" com os últimos produtos e o carrinho do próprio navegador; nenhum contato é usado; desligável por flag.

## Rascunho — Política de privacidade consolidada da ValerIA (para revisão jurídica; NÃO publicar)
**A. Dados tratados no chat do site:** mensagens escritas pelo visitante, nome e contato só se ele informar,
página/produto visto, itens do carrinho (lidos do navegador), cliques nos cartões. Não usamos dados de pagamento.
**B. Integração com a plataforma de checkout (Yever):** desativada. Quando ativada, só receberemos o status e o valor
do pedido e a marca de itens adicionados pelo chat; não armazenamos dados de cartão. Dados recebidos e não necessários
serão descartados no recebimento.
**C. Análises (Google Analytics e similares):** não ativas no chat. Se forem ativadas, haverá aviso e consentimento
próprios.
**D. Inteligência estratégica:** relatórios internos agregados (temas, dúvidas, objeções, produtos procurados), sem
identificar pessoas, com mínimo de ocorrências por item, para melhorar catálogo e atendimento.
**E. Retenção:** conversas encerradas por até 180 dias; registros técnicos por até 90 dias; eventos de navegação por
até 12 meses, convertidos em números agregados; conversas de teste por 7 dias. (Prazos propostos — só publicar
depois que a exclusão automática estiver implementada e testada.)
**F. Exclusão pelo visitante:** o botão "apagar conversa" remove as mensagens imediatamente; fica só o registro
mínimo de que houve exclusão. Pedidos por e-mail seguem o canal oficial da loja.
**G. Inteligência artificial:** respostas geradas por IA (OpenAI), sem uso das conversas para treinar modelos do
fornecedor (configuração `store: false` / política do fornecedor); a equipe humana pode assumir a conversa.
