# Comparativo real GPT-6 Luna × GPT-6.1 Terra — ValerIA web (2026-12-10)

Mesmos 16 turnos (8 conversas), mesmo código (`feat/valeria-modelos-admin`), emulador + OpenAI REAL + catálogo público real.
Nada em produção. Luna: Chat Completions, raciocínio `none`. Terra: Responses API, raciocínio `low`.
Arquivos: `comparativo_luna_2026-12-10.json`, `comparativo_terra_2026-12-10.json`; script `comparativo_modelos_tests.js`.

| Critério | Luna | Terra |
|---|---|---|
| Custo total (16 turnos, 14 com IA) | US$ 0,0073 | US$ 0,0603 (≈ 8×) |
| Custo médio por resposta com IA | US$ 0,00052 | US$ 0,00431 |
| Tempo p50 / p90 (HTTP) | 2,9 s / 6,0 s | 3,7 s / 16,1 s (picos de 16–20 s) |
| Chamadas ao modelo | 29 | 21 |
| Ferramentas usadas | 17 | 8 |
| Erros / bloqueios | 0 | 0 |

Qualidade (mesmas perguntas):
- Contexto ("maior", "mais barato", "aquele primeiro", "diferença"): ambos corretos.
- Terra: respostas um pouco mais naturais em casos sensíveis (produto quebrado: pede desculpas) e mais diretas.
- Terra **errou uso de ferramenta** em personalização com logo: não ofereceu o botão de orçamento pelo WhatsApp
  (Luna ofereceu). Em "Qual desses você recomenda?" levou 19,7 s.
- Nenhum dos dois inventou produto/preço; ambos respeitaram orçamento.

Conclusão: Terra não traz ganho de qualidade que justifique ~8× o custo e a cauda de latência no chat comercial.
Recomendação: manter Luna como principal; Terra só como candidato a escalonamento futuro em casos complexos
(comparações/combinações), após nova rodada focada e aprovação. Terra continua travado no código como modelo ativo.
