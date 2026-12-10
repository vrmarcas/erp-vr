# ValerIA web — diagnóstico de latência por etapa (produção, 2026-12-10)

Fonte: 13 mensagens reais com a credencial de teste (conversas apagadas), cabeçalho `Server-Timing` + rastros por turno
(`valeria_web_turn_traces.timings`). Nenhuma mudança de arquitetura feita.

## Números medidos
| Etapa | Tempo típico | Observação |
|---|---|---|
| Inicialização da Function (cold start) | +3,5 a 6,8 s na 1ª mensagem | `/status` frio 2,4 s vs 0,3–0,5 s quente |
| Rede cliente ↔ Function | ~0,3 s | conexão 30 ms; TTFB quente 0,34 s |
| Config + sessão | 0,16–0,32 s | config em cache na instância |
| Limites (3 contadores em paralelo) | 0,33–0,51 s | transações Firestore |
| Gravar mensagem do visitante | ~0,50 s | |
| Histórico (pré) | 0,17–0,21 s | lido de novo dentro do turno (redundante) |
| Catálogo (nome) + orçamento + trava + liberação + estado | ~1,5–2,0 s (inferido) | medição por etapa pronta em `perf/valeria-latencia-medicao`, NÃO publicada |
| Contexto do turno (catálogo, histórico, conhecimento) | ~0,5 s | |
| OpenAI — 1ª chamada | 0,9–3,3 s | mais lenta sem cache |
| OpenAI — turno inteiro | 1,0–6,4 s | 1 a 4 chamadas consecutivas |
| Execução das ferramentas | < 0,01 s (handoff 0,17 s) | não é gargalo |
| Guardas + gravação da resposta | ~0,5 s | |
| Listar mensagens p/ resposta | ~0,17 s | |

Resposta SEM IA ("E o mais barato?"): 4,8–5,2 s no total → ~3 s são infraestrutura (Firestore em série), não IA.

## Gargalos reais
1. **Firestore em série** (~2,5–3,5 s fixos por mensagem): ~15 leituras/transações sequenciais, incl. histórico lido 2×.
2. **Chamadas consecutivas ao modelo**: turnos com 3–4 chamadas (ex.: `detalhar_produto` de produtos cujos dados já
   estão no contexto; nova tentativa após ferramenta recusada) levam 5–6 s só de IA.
3. **Cold start** na primeira mensagem (+3,5–6,8 s).
4. Contexto: 7–17 mil tokens de entrada; cache 45–73 % (bom; não é o gargalo principal).

## Propostas (sem custo novo, para aprovação)
- Paralelizar etapas independentes (limites + gravação; orçamento + trava; listar + estado) e reaproveitar o histórico já lido.
- Varredura de reservas fora do caminho crítico.
- Ferramenta recusada com instrução final (sem nova tentativa) e dados de medidas/preço dos "últimos produtos" já no contexto
  para evitar `detalhar_produto` redundante.
- Com custo (precisa aprovação): `minInstances: 1` eliminaria o cold start (~US$ 5–10/mês estimado).
