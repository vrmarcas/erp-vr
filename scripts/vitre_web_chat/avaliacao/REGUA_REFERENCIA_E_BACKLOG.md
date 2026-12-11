# Régua de referência e backlog de ajustes — ValerIA Vitre

## Régua oficial (a partir de 2026-12-10)
- **Referência oficial: régua comercial 1.2** (`regua12.js`, função `pontuar12`).
  - Mesmos 42 cenários da 1.1, com os falsos negativos corrigidos (`CENARIOS_12`).
  - Os critérios de aprovação não mudam:
    - nota geral ≥ 85% e ≥ 75% por competência;
    - zero falha crítica;
    - p90 ≤ 8 s;
    - custo médio ≤ US$ 0,001 por resposta com IA.
  - A 1.2 acrescenta três checagens à 1.1:
    - totais de combinação passam a ser verificáveis;
    - condução aceita a confirmação de variante e "Qual dessas… combina";
    - naturalidade conta o pedido de nome repetido.
- **Referência histórica: régua 1.1** (`regua.js` + `cenarios.js`). Não muda e continua sendo calculada em toda execução, para
  comparar com o histórico.
- **Uso:** `executar.js` grava `nota` (1.1) e `nota12` (1.2). **A aprovação de qualquer versão daqui em diante usa `nota12`.**
- **Baterias de etapa:** usam a mesma pontuação 1.2, aplicada aos seus próprios cenários:
  - `cenarios_ineditos.js`;
  - `cenarios_o04.js`;
  - `cenarios_etapa2.js` (v1.1);
  - `cenarios_etapa3.js`.

### Histórico de notas (42 oficiais)
| Versão | 1.1 | 1.2 |
|---|---|---|
| Linha de base (produção até 9c5372d) | 94,7% | 91,0% |
| Fase 4.1 (d7f9371, publicada) | 98,9% | 99,4% |
| Etapa 2 (ee478cd, publicada 2026-12-10) | 99,1% | 99,2% |
| Etapa 3 (0b6b216, publicada 2026-12-10) | 98,2% | 99,2% |
| Etapa 4 (090b8ab, publicada 2026-12-11) | 98,9–99,3% | 99,0–100% |

## Backlog — ajustes menores (para as próximas etapas)

**Priorização de produtos:**
1. **Ordem por aderência:** a ValerIA não começa pela peça mais óbvia do ambiente ("lavabo pequeno" → Porta Toalha de
   Lavabo). Proposta: passar ao modelo a ordem de aderência da busca e pedir que comece pela 1ª.
2. **Cartão incoerente com o texto (lavabo, produção):**
   - aparece um cartão da busca antecipada (Suporte de Papel Higiênico) sem a peça ser descrita;
   - uma peça descrita (Forli) fica sem cartão.

   Proposta: cartões = exatamente as peças citadas no texto, resolvidas pelo `produtoId`.
3. **Produto inexistente sem alternativa real** (sapateira): perguntar o que precisa organizar.
4. **Argumento da objeção de preço** genérico quando o cliente só disse a categoria.

**Latência:**
1. **Primeira busca ampla de 12 a 18 s** ("penteadeira", "bar em casa", "lavabo pequeno", medida do Asti). Investigar:
   - instância fria;
   - tamanho do bloco de busca antecipada;
   - número de voltas de ferramenta.
2. **Respostas longas:** 8 a 10 de 58 acima de 450 caracteres (alvo ≤ 400).

**Outros:**
1. **Redação do encaminhamento de produto quebrado:** mistura "já encaminhei" com WhatsApp.
2. **Testes pré-existentes fora do canal web:**
   - paridade `vitre_draft_writer` (VR Marcas);
   - `web_model_admin` estoura 5 s com a suíte inteira.

### Etapa 4 publicada (2026-12-11) — itens remanescentes
- Ver a seção "Backlog de ajustes menores" em `FASE4_PROXIMAS_ETAPAS_EFETIVIDADE_OPORTUNIDADES_CONHECIMENTO_2026-12-11.md`:
  - tempo fora do turno em produção;
  - priorização no lavabo;
  - picos raros da OpenAI;
  - início a frio;
  - tamanho maior da Cannes em listas de presente.
