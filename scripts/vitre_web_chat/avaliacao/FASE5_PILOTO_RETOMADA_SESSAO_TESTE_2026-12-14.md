# Piloto restrito da retomada — somente sessão interna de teste (preparado; NÃO executado)

## Resultado da verificação (código + configuração, 2026-12-14)
O isolamento **não existe hoje**. O único controle em produção é a flag geral `erp_vr/valeria_yever_config.recuperacao.siteResume`: ligada, vale para **todos** os visitantes. Por isso a flag continua **desligada** (o documento sequer existe) e o piloto não foi executado.

| Pergunta | Achado |
|---|---|
| O servidor distingue sessões de teste? | **Sim, no chat**: `createSession(..., isTeste)` marca a sessão e o atendimento (`isTeste`) quando o header `X-Valeria-Test-Key` confere com `valeria_web_config.testKeyHash` (que **está** configurado em produção). |
| A retomada usa isso? | **Não.** `tentarRetomadaNoSite` só olhava a flag geral (o `isTeste` já está no atendimento, mas não era consultado). → **controle que faltava** (a restrição aplicada pelo servidor). |
| Dá para criar a sessão de teste pelo navegador na loja real? | **Não direto**: o widget não envia o header e o CORS só permite `Content-Type, X-Valeria-Session` (o header de teste seria barrado no preflight). **Contorno sem alterar o servidor:** criar a sessão de teste fora do navegador (script, com a credencial de teste) e colocar o token no `localStorage` da loja (`vitre_valeria_session_v1`); o widget retoma essa sessão (que continua `isTeste` no servidor). |

## Menor alteração proposta (PR)
Duas linhas de lógica, testadas:
- `recuperacao.somenteSessoesDeTeste` (padrão **true**; só `false` literal abre): com `siteResume` ligado, só atendimentos com `isTeste === true` recebem a retomada; os demais recebem `null` e **nenhuma tentativa é registrada**.
- Aplicada no servidor (`recuperacao_site.ts`), antes de qualquer escrita. Ligar a flag sem tocar no novo campo já fica restrito ao teste; abrir para visitantes reais exige `somenteSessoesDeTeste:false` (decisão separada).
Provas: `recuperacao_site.test.ts` (+3), `recuperacao_executor.test.ts` (parser), E2E **P5b** (sessão real → `null` e 0 tentativas; com `false` → aviso; sessão de teste → aviso no P5).

## Cenário preparado (depois do deploy desse PR e da sua autorização do piloto)
Ferramenta: `scripts/vitre_web_chat/piloto_retomada_sessao_teste.js` (`criar-sessao`, `estado`, `apagar`; só lê o Firestore; não imprime credenciais).
1. Pré: deploy do PR (Function) → confirmar `retomada:null` e flag ausente. Ligar: `erp_vr/valeria_yever_config` → `recuperacao = { siteResume: true, externalChannels: false }` (restrito por padrão). Captura de contato, atribuição Yever e canais externos permanecem desligados (não são tocados).
2. `criar-sessao --key-file ~/.vitre-valeria-prod/test_key_prod_2026-12-09.txt --out /tmp/sessao.token` → confirma `sessaoDeTeste:true` (senão apagar e parar).
3. Na loja real (Chrome): `localStorage.setItem('vitre_valeria_session_v1', <token>)` e recarregar. Conversar até receber recomendações; adicionar um produto ao carrinho pelo fluxo normal; **anotar a hora de Brasília (HH:MM:SS) e fechar a aba**. Rodar `estado` e anotar `ultimaInteracaoBRT`, `recomendados`, `tentativas: []`.
4. Esperar **1 h real sem interagir** (nada de abrir o chat).
5. Abrir a loja em **nova aba**, abrir o chat: o aviso "Você deixou itens no carrinho…" deve listar o produto certo. Anotar a hora. Recarregar: sem novo aviso. `estado`: **1** tentativa `site`/`executada`.
6. Encerrar: `apagar`; `recuperacao.siteResume=false`; confirmar com `estado`/Console. Em qualquer falha ou perda da sessão: `apagar`, flag desligada e, se quiser cortar o acesso de teste, `prod_web_config.js --project erp-vrmarcas test-key-off --apply`.

## Estado
Produção: flag desligada (documento inexistente), `testKeyHash` presente, nada gravado nesta rodada.
