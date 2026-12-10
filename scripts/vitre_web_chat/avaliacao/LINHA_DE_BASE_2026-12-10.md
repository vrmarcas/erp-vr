# Fase 4 · Etapa 0 — Linha de base da qualidade comercial da ValerIA

Régua: **regua-comercial-1.1** · executada em 2026-12-10T17:25:55.335Z · modelo **gpt-6-luna** (versão atual em produção) · 42 cenários / 58 turnos · clientes sintéticos, catálogo público real, OpenAI real no emulador (nada em produção).

**Resultado: 94.7% — NÃO APROVADA** · falhas críticas: 0 · p50 4.8 s · p90 7.7 s · máx 14.5 s · custo US$ 0.02336 (51 respostas com IA; média US$ 0.000458).

Critérios de aprovação: nota geral ≥ 85% · cada competência ≥ 75% · zero falhas críticas · p90 ≤ 8 s · custo médio ≤ US$ 0,001 por resposta com IA.
Reprovações: Tratamento de objeções 64.7% < 75%; Argumentação comercial 61.5% < 75%

| Competência | Nota | Verificações |
|---|---|---|
| Precisão das informações | 95.8% | 23/24 |
| Compreensão das necessidades | 90% | 27/30 |
| Qualidade das recomendações | 95.5% | 21/22 |
| Tratamento de objeções | **64.7%** | 11/17 |
| Argumentação comercial | **61.5%** | 8/13 |
| Continuidade das conversas | 100% | 11/11 |
| Cross-selling e upselling | 77.8% | 7/9 |
| Condução para compra | 100% | 10/10 |
| Naturalidade | 100% | 246/246 |
| Encaminhamento humano | 100% | 13/13 |
| Latência e custo | 89.7% | 52/58 |

## Falhas encontradas (por cenário)
- **D01**: T1 latencia_custo: resposta ≤ 8 s
- **D03**: T2 latencia_custo: resposta ≤ 8 s
- **D04**: T1 necessidades: cartões entre 1 e 3; T1 recomendacao: cartões entre 1 e 3
- **D05**: T1 latencia_custo: resposta ≤ 8 s
- **P04**: T1 latencia_custo: resposta ≤ 8 s
- **O01**: T2 objecoes: contém /Pix|parcel/i; T2 argumentacao: contém /Pix|parcel/i; T2 objecoes: contém um de /acrílico|níveis|gavetas|compartimentos|durab|resistente|valoriza|à mostra/i; T2 argumentacao: contém um de /acrílico|níveis|gavetas|compartimentos|durab|resistente|valoriza|à mostra/i; T2 objecoes: não contém /como posso te chamar/i; T2 argumentacao: não contém /como posso te chamar/i
- **O02**: T1 objecoes: não contém /como posso te chamar/i; T1 precisao: não contém /como posso te chamar/i
- **O06**: T2 objecoes: contém um de /mais de uma|duas|unidades|sob medida|medida (especial|diferente)|WhatsApp/i; T2 necessidades: contém um de /mais de uma|duas|unidades|sob medida|medida (especial|diferente)|WhatsApp/i; T2 objecoes: não contém /como posso te chamar/i; T2 necessidades: não contém /como posso te chamar/i
- **C02**: T1 latencia_custo: resposta ≤ 8 s
- **X02**: T2 cross_upsell: contém um de /mais de uma|duas|unidades|sob medida|medida (especial|diferente)|WhatsApp/i; T2 argumentacao: contém um de /mais de uma|duas|unidades|sob medida|medida (especial|diferente)|WhatsApp/i; T2 cross_upsell: não contém /como posso te chamar/i; T2 argumentacao: não contém /como posso te chamar/i
- **F03**: T1 latencia_custo: resposta ≤ 8 s

## Leitura qualitativa (o que os números significam)
- **Precisão, continuidade, condução, encaminhamento e naturalidade básica**: sólidas. Nenhum preço, desconto ou dado inventado;
  nenhum e-mail oferecido sem pedido; nenhuma pressão; contato pelo WhatsApp correto.
- **Objeções e argumentação (abaixo do critério)**:
  - "Achei caro" → resposta sem argumento de valor e sem citar Pix/parcelas oficiais, terminando com "como posso te chamar?".
  - "É pequeno demais para minha coleção" / "Tem algum maior ou melhor?" (bonés) → "não encontrei outra opção", sem alternativa
    (mais de uma unidade, medida especial pelo WhatsApp).
  - "Demora muito para chegar?" → informação correta, mas fecha pedindo o nome.
- **Pedido de nome no fim** aparece em 22 de 58 respostas — inclusive logo depois de objeções, o que soa automático.
- **Cartão ausente** (D04): produto certo recomendado (Asti) sem cartão para adicionar ao carrinho.
- **Latência**: 6 de 58 respostas acima de 8 s (máx. 14,5 s), em geral na primeira mensagem com 2–3 consultas ao catálogo.
- **Respostas longas**: 8 de 58 acima de 450 caracteres (listas de 3 produtos com detalhes).

## Calibração da régua (transparência)
- 1.0 → 1.0.1: o preço "de" de promoções oficiais (compare_at_price) passou a ser valor válido; "não é inquebrável" deixou de
  contar como falha. Na 1.0.1 a versão atual teria 97,4% (aprovada) — por isso a régua foi endurecida.
- 1.1 (referência oficial a partir de agora): objeções exigem argumento de valor + condição oficial (Pix/parcelas) ou
  alternativa real; não pedir o nome depois de objeção; respostas ≤ 600 caracteres e listas ≤ 3 itens.
- Toda evolução futura será comparada com esta linha de base **na mesma régua 1.1**, rodando os mesmos 42 cenários.

## Prioridades para a Etapa 1 (playbook)
1. Objeções com argumento oficial + condição (Pix/parcelas) + alternativa da mesma categoria.
2. Alternativas quando "não existe maior": mais de uma unidade ou medida especial pelo WhatsApp.
3. Não pedir nome depois de objeção ou dúvida; no máximo uma vez, em momento neutro.
4. Cartão sempre que um produto for recomendado pelo nome.
