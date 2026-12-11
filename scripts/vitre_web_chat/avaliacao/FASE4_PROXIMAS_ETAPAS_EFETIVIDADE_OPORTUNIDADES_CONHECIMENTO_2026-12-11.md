# Fase 4 — Próximas etapas: efetividade comercial, oportunidades perdidas e conhecimento supervisionado (planejamento)

**Só planejamento.** Nada foi implementado nem ativado.

- **Continuam desligadas:**
  - análise de conversas reais (`ANALISE_REAL_HABILITADA=false`);
  - exclusão automática;
  - retomada de jornada;
  - Yever;
  - funções que dependem da Meta.
- **Antes de mudar qualquer uma delas:** aprovação da política de privacidade, retorno da Yever e App Review da Meta,
  conforme o caso.
- **Reaproveitamento:** sem módulo redundante. Vamos usar:
  - a Central de Inteligência da Fase 3 (`inteligencia/insights_core.ts`, `oportunidades.ts`, `inteligencia_callable.ts`, em
    modo de demonstração);
  - os eventos já gravados (`valeria_web_events`);
  - os traços de turno (`valeria_web_turn_traces`);
  - a base curada (`erp_vr/valeria_web_knowledge`, com `confirmadoEm`/`confirmadoPor`);
  - as réguas da Fase 4.

## O que já existe (inventário)
| Fonte | Conteúdo | Dado pessoal? |
|---|---|---|
| `valeria_web_events` | `card_click`, `cart_add`, `cart_remove`, `cart_change`, `checkout_click`, `cart_view`, `dismiss`, `whatsapp_click` por atendimento (pseudônimo) e produto | Não (pseudônimo, sem conteúdo) |
| `valeria_web_turn_traces` | tipo de resposta (`stopReason`: busca, objeção, "vou pensar", encaixe, presente…), ferramentas, cartões (contagem), custo, tempos | Não (sem texto) |
| `atendimentos.resumoComercial` | produtos recomendados, orçamento, quantidade, motivo de encaminhamento | Ligado a conversa real → **depende da política** |
| Conversas (textos) | o que o cliente escreveu | **Depende da política** |
| Base curada | entradas oficiais confirmadas por uma pessoa | Não |
| Avaliações (réguas) | conversas **sintéticas** com resultado e traços | Não |

## Etapa 5 — Efetividade comercial
- **Pergunta:** quais respostas da ValerIA levam ao carrinho e ao checkout?
- **Indicadores**, só contagens e taxas:
  - cartão exibido → clique → adicionar ao carrinho → "Finalizar minha compra", por **tipo de recomendação**:
    - busca;
    - complemento;
    - opção superior;
    - combinação;
    - resposta à objeção de preço;
    - resumo do "vou pensar";
    - presente;
  - tempo até a adição;
  - recomendações recusadas ("Agora não").
- **Lacuna técnica:**
  - o traço registra a *contagem* de cartões, mas não qual produto e qual papel (busca, complemento, superior) foi exibido;
  - proposta: gravar a **impressão pseudonimizada** do cartão (produtoId, papel, tipo de resposta) no próprio traço, sem
    texto;
  - essa gravação fica **desligada em produção** até a aprovação da política, por ser tratamento adicional de uso.
- **Sem Yever (possível já):** efetividade até o **clique em finalizar**.
- **Com Yever (depois):** venda confirmada, receita assistida e recuperação.
- **Entrega em homologação:**
  - cálculo do funil (puro, com testes);
  - painel na Central em modo demonstração, com eventos sintéticos;
  - interruptor de ativação desligado.

## Etapa 6 — Oportunidades perdidas
**Sinais operacionais, todos já observáveis nos traços e eventos:**
| Sinal | Como detectar | Categoria na Central |
|---|---|---|
| Intenção de compra sem recomendação | resposta sem cartão depois de pedido de produto | `necessidade_nao_atendida` |
| Produto procurado inexistente | busca vazia / "não encontrei" | `produto_procurado` / `novo_produto` |
| Objeção não resolvida | objeção de preço sem adição ao carrinho na conversa | `objecao_comercial` |
| Abandono após preço/frete/prazo | última mensagem do cliente sobre preço, frete ou prazo, sem retorno | `objecao_comercial` |
| Encaminhamento por falta de dado | encaminhamento por "dúvida sem dado oficial" | `melhoria_valeria` (liga à Etapa 7) |
| Resposta lenta ou guarda acionada | traço com tempo > 8 s ou guarda de preço/medida | `falha_atendimento` |

- **Agora, sem dados reais:** rodar o motor de oportunidades sobre as **avaliações sintéticas** da Fase 4 (centenas de
  conversas com traços). Isso já mostra, por exemplo, os produtos procurados que não existem (sapateira, porta-canetas).
- **Com dados reais:** só depois da política, mantendo as proteções da Fase 3:
  - apenas contagens;
  - k-anonimato (itens raros omitidos);
  - nenhum trecho de conversa;
  - conversas de teste fora.

## Etapa 7 — Melhoria supervisionada do conhecimento
- **Lacunas detectadas automaticamente:**
  - `consultar_loja` sem trecho;
  - guarda que removeu preço, medida ou capacidade;
  - encaminhamento por falta de dado oficial;
  - pergunta de uso que nenhuma ficha confirma.
- **Fluxo:**
  - lacuna → **fila no ERP (só Master)**: sugestão de texto *a partir de fonte oficial* (ficha, política da loja), nunca
    inventada;
  - a pessoa aprova ou edita;
  - entra na base com `confirmadoEm`/`confirmadoPor` e versão;
  - antes de valer, roda a régua 1.2 e as baterias pertinentes;
  - só então é publicada.
- **Agora:** fila alimentada pelas avaliações sintéticas.
- **Depois da política:** alimentada também por conversas reais, só com o rótulo do tema, nunca com o texto do cliente.
- **Guardas obrigatórias:**
  - nada entra na base sem confirmação humana;
  - nenhuma condição comercial nova (desconto, prazo, frete) sem fonte oficial;
  - histórico de versões com rollback.

## Ordem sugerida e dependências
| Ordem | Etapa | Pode começar já? | Depende de |
|---|---|---|---|
| 1 | Etapa 6 sobre avaliações sintéticas | Sim | — |
| 2 | Etapa 7: fila e fluxo de aprovação com lacunas das avaliações | Sim | — |
| 3 | Etapa 5: cálculo do funil + impressão de cartão (desligada) | Sim, em homologação | Ativação real: política de privacidade |
| 4 | Etapas 5/6/7 com dados reais | Não | Aprovação da política |
| 5 | Venda confirmada e receita assistida | Não | Yever (integração aprovada) |
| — | Canal WhatsApp (Meta) | Não | App Review da Meta |

**Critérios de aceite:**
- régua 1.2 sem regressão;
- zero falha crítica;
- nenhuma alteração de comportamento comercial publicado sem aprovação;
- painéis só com contagens;
- custo de teste ≤ R$ 2 por rodada;
- nenhuma infraestrutura nova.

## Backlog de ajustes menores (registrado, não iniciar ciclo novo)
1. **Tempo fora do turno em produção:** o cliente percebe de 2 a 3 s além do turno medido no servidor. Hipóteses a
   investigar:
   - etapas de leitura e gravação da requisição fora do turno;
   - região us-central1 vista do Brasil.
2. **Priorização no lavabo:** potes de maquiagem às vezes vêm antes do Porta Toalha de Lavabo, inclusive em produção. Sinal
   de que a ficha do Cesena/Matera cita banheiro.
3. **Picos raros da OpenAI:** uma chamada de 14,6 s, sem relação com o código. Avaliar um limite de espera com nova
   tentativa, sem aumentar o custo.
4. **Início a frio:** a 1ª resposta após o início leva cerca de 5 s a mais, com carregamento de catálogo e base.
5. **Listas de presente:** ainda mencionam o tamanho maior da Cannes, sem o preço.
6. **Testes fora do canal web:**
   - paridade `vitre_draft_writer` (VR Marcas);
   - `web_model_admin` estoura 5 s com a suíte inteira.
