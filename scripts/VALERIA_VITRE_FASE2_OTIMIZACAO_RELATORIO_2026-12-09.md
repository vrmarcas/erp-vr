# ValerIA Vitre 2.0 — otimização final e homologação (relatório A–L)

Branch `feat/valeria-vitre-commerce-conversion` (tudo commitado) · homologação `erp-vrmarcas-homolog` · widget v1.4.0 · prompt `vitre-web-2.4.0-enxuto` · produção, App Review, Rules e números: **não tocados** (fingerprint idêntico; produção segue com R$ 5/dia).

## A/B. Tokens e chamadas por turno
| | Antes | Depois |
|---|---|---|
| Prompt de sistema | 17.970 caracteres (~5,3 mil tokens) | 8.484 (~2,5 mil) — **−53%**, com as mesmas regras em estrutura única (sem duplicação equipe/personalização/frete/desconto; detalhe de personalização só quando o assunto aparece) |
| Ferramentas por turno | 12 esquemas sempre (~2,4 mil tokens) | só as que a intenção pode exigir (compra simples: 6; handoff/WhatsApp/contato/comparar/loja só com sinal; `mostrar_produtos` fora) |
| Busca de produtos comum (mesmo pedido) | 18.005 tokens de entrada, **3 chamadas**, US$ 0,0051, 11,7 s | ~3,1–6,6 mil tokens, **1–2 chamadas**, ~US$ 0,002, 4–6 s |
| Complemento / upgrade / mais barato | 2–3 chamadas e produto inventado | **1 chamada** (2,5–3,7 mil tokens): o backend roda a consulta verificada antes e o modelo só redige |
Amostra "depois" (6 prompts × 2 repetições, config final, n=12): entrada mediana 6,6 mil, saída mediana 190, 1,83 chamadas em média, custo médio US$ 0,0019 por resposta.

## C. Latência (warm; mesmos 6 pedidos)
| Caminho | n | mediana | p95 | meta |
|---|---|---|---|---|
| Saudação/nome/carrinho/subtotal/checkout/apagar/botão WhatsApp (sem IA) | 16 (+≈12 nas jornadas) | **0,63 s** (0,75–1,0 s nas jornadas) | 0,88 s | <1 s / 1–2 s ✔ |
| Busca/recomendação comum (config final, raciocínio mínimo) | 12 | **5,8 s** | 6,4 s (máx 6,4) | 3–6 s ✔ (limite superior) |
| Complemento / upgrade / mais barato (consulta antecipada) | 3 | 2,2 / 3,2 / 4,0 s | — | 2–4 s ✔ |
| Combinação | 3 | 12,9 s (1 amostra com 2 chamadas e esforço "low") | — | 5–8 s ✘ |
| Antes (histórico de 128 turnos de IA, mix de pedidos) | 128 | 6,1 s | 14,2 s | — |
Comparação com cuidado: "antes" é um histórico misto; o caso controlado (busca comum) caiu de 11,7 s para ~5–6 s. Experimento A/B (n=6 cada, mesmos prompts): esforço "low" na 1ª chamada teve mediana 7,7 s e p95 18,8 s (combinação 15–19 s); "minimal" teve mediana 5,8 s e p95 6,4 s, com qualidade equivalente nas amostras lidas. Por isso: "minimal" por padrão e "low" só para combinação/comparação (esforço adaptativo). **Cold start:** /session na primeira chamada após deploy 3,1 s (n=1; antes 6,5 s). **Gargalo:** 95% do tempo é a chamada ao modelo; contexto 50–220 ms, ferramentas 1–146 ms, guards 20–80 ms, persistência 65–120 ms. Streaming não adotado (incompatível com o output guard sem buffer); instância mínima **não contratada**.
Limite: a última amostra ampliada (exp3) foi interrompida por queda de DNS da rede local; usei as amostras já completas (n=12 + jornadas).

## D. Custo
US$ 0,0019 por resposta com IA (antes ~0,005 na busca comum). Respostas sem IA: US$ 0.

## E/F/H. Qualidade comercial e jornadas reais (GPT-5-mini, homologação)
- **Nome** (Olá→Gabriel→"Prazer, Gabriel!") ✔ 0,8 s, ERP atualizado.
- **Presente**: recomenda produto real sem oferecer equipe ✔ (às vezes faz uma pergunta junto; uma só opção quando poucos itens cabem — limitação do catálogo).
- **Compra**: quadro → variante Avião → proposta de carrinho ✔; "O que tem no carrinho?" e "finalizar" ✔ em 0,8 s.
- **Upsell** (Cosenza → Lyon, 9×30×17 vs 33×30×17 cm): só com ganho MEDIDO ≥15% de volume e mesmo tipo ✔ 3,2 s. **Complemento** (Lyon → Caixa para Gin): produto real do mesmo universo de uso ✔ 2,2 s (antes o modelo inventava "bandeja"/"porta-taças"). **Mais barato** (organizador de maquiagem → Matera R$ 175): mesma categoria ✔ (antes sugeria porta-guardanapo).
- **Combinação com orçamento total**: R$ 600 → Ancona + Matera = R$ 595 ✔; a soma agora é validada (antes passava de R$ 820).
- **Personalização**: botão de WhatsApp, "Quero enviar" → formulário com nome, produto/variante Avião, 1 unidade, destino …0970, sem e-mail/token, carrinho intacto ✔ (1 s); sem "já encaminhei"; oferta de contato após o botão removida pelo backend.
- **Humano** (pedido expresso) ✔ encaminha na hora. **Apagar conversa** ✔ orientação em 1 s, sem humano.
- Falhas observadas e corrigidas: busca antecipada sem `produtoId`; "mais barato" trazendo itens de outra categoria; cartão do Lyon aparecendo ao citar o Cosenza (agora exige palavra distintiva); orçamento "tenho R$ 600 no total" não reconhecido.
- Ainda fraco: combinação (12,9 s) e a pergunta ampla de presente (poucos itens ≤ R$ 200 relevantes).

## G. Limites financeiros e reservas
- A chamada final de redação depois do teto de tokens fica **dentro** do teto efetivo: o cost guard checa antes de cada chamada (teto de custo por execução = reserva − US$ 0,01) e o limite de tokens passa de 16 mil para 25 mil só para essa chamada; pior caso por turno ≈ US$ 0,013 < reserva de US$ 0,02. Se o guard bloquear com produtos já verificados → fallback determinístico coerente com os cartões (sem humano).
- Reserva presa de US$ 0,02: **causa** = erro de provedor (regra "reserva fica") + turno recusado depois de reservar. **Correção:** (1) recusa por turno em andamento devolve a reserva (nenhuma chamada feita); (2) varredura (≥3 min, no máx. 1×/min) reconcilia reservas interrompidas: custo REAL quando há rastro; sem prova (ex.: timeout) registra o **pior caso como consumo estimado** — não libera nada indevidamente e nunca toca operação em andamento. Verificado em E2E (IPH-4) e em homologação (reservado = consumido).
- Teto de homologação: US$ 0,75 (config), produção inalterada (R$ 5/dia, chave própria).

## I. Complemento de privacidade
Texto integral: `scripts/vitre_web_chat/POLITICA_PRIVACIDADE_VALERIA_COMPLEMENTO_FASE2.md` (não publicado). Pendências comerciais em lista única: `scripts/VALERIA_VITRE_PENDENCIAS_COMERCIAIS_2026-12-09.md` (parcelamento 6x×12x, Pix, cuidados, trocas, personalização, prazo, e-mail oficial).

## J. Saldo de homologação
Usado **US$ 0,6288 de 0,75** (235 chamadas); restante **US$ 0,121**.

## K. Link para o seu teste no iPhone
**https://vitredecor.com/?preview_theme_id=163138142399&pb=0** (tema "TESTE ValerIA 2.0 - Fase 2 (nao publicar)"; `pb=0` esconde a barra). Config final já ativa: modo enxuto + consulta antecipada + raciocínio mínimo. Roteiro: Olá → nome; "Quero dar um presente"; produto → variante → adicionar; "o que tem no meu carrinho?"; "tem algo melhor/mais barato/o que combina"; teclado; personalização → "Quero enviar" → "Continuar pelo WhatsApp" (só abra e feche; não envie).

## L. GO/NO-GO
**GO para o seu teste no iPhone.** **NO-GO de publicação em produção** até: (1) seu teste no iPhone real; (2) aprovação do complemento de privacidade e das decisões comerciais; (3) sua autorização de merge/deploy e ativação das flags (incluindo `perf` em produção). Riscos conhecidos: combinação lenta; Web Pixel/atribuição não validados; testes de Safari real pendentes.
