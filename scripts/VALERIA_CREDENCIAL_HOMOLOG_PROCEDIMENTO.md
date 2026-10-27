# Procedimento — Credencial OpenAI exclusiva de homologação (Central de Inteligência)

**Etapa 8C (2026-10-26). Documentação apenas — nenhuma credencial ou Secret foi criado ao escrever este documento. Nenhum valor secreto aparece neste arquivo em nenhum momento (nem aqui, nem em nenhum log/teste desta etapa).**

## 1. Por que uma credencial separada (nunca a de produção)

O código (`cia_llm_real_mode.ts`, `meta_brain_cost_guard.ts`) já bloqueia tecnicamente o modo `llm_real` por padrão (`LLM_REAL_MODE_AUTHORIZED = false`), mas essa é uma proteção de CÓDIGO. A credencial é uma proteção de CONTA/FATURAMENTO independente: se algum dia a constante for alterada por engano ou um ambiente divergente ligar o caminho real, uma credencial dedicada de homologação:
- Nunca compartilha teto de gasto com a produção.
- Pode ser revogada isoladamente, sem afetar o atendimento real.
- Tem seu uso 100% atribuível à Central (nenhuma mistura de métricas de uso no painel do provedor).

## 2. Nome sugerido do Secret

`VALERIA_CIA_INTERNA_OPENAI_API_KEY` — deliberadamente diferente de `VALERIA_META_BRAIN_OPENAI_API_KEY` (o nome já reservado no código para a credencial de produção/piloto manual, lido hoje só pelo harness de CLI local, `local_shadow_harness.ts`). Nomes diferentes tornam impossível uma Function ler a credencial errada "por coincidência de nome".

## 3. Onde seria configurado (quando autorizado, em etapa futura)

1. Criar a chave no painel da OpenAI (`platform.openai.com`), numa organização/projeto de billing SEPARADO do usado em produção, se a OpenAI permitir (ou, no mínimo, com um limite de gasto mensal configurado no próprio painel da OpenAI — isso É uma trava real do provedor, diferente do alerta de orçamento do Google Cloud, que nunca bloqueia nada).
2. Armazenar como Secret do Google Secret Manager, vinculado EXCLUSIVAMENTE ao projeto `erp-vrmarcas-cia-interna` — nunca ao projeto de produção `erp-vrmarcas`. Nome do Secret: `VALERIA_CIA_INTERNA_OPENAI_API_KEY` (seção 2).
3. Conceder acesso de leitura do Secret SOMENTE à conta de serviço das 2 Functions `cia_valeria` (`ciaSimularMensagemValeria`, `ciaExecutarCasoRegressaoLocal`) — nunca a uma conta de serviço mais ampla.
4. No código, ler a credencial com uma constante de nome de env var PRÓPRIA (nunca reaproveitar `OPENAI_API_KEY_ENV_VAR`/`VALERIA_META_BRAIN_OPENAI_API_KEY` já existente em `local_shadow_harness.ts`) — isso é o que impede, estruturalmente, que um deploy futuro da Central acabe lendo a credencial de produção "porque o nome bateu".

## 4. Nunca reutilizar a credencial de produção automaticamente

Regra de código (a ser mantida em qualquer implementação futura): nenhuma função que leia a credencial de homologação (`VALERIA_CIA_INTERNA_OPENAI_API_KEY`) pode ter, em nenhum caminho, um fallback para `VALERIA_META_BRAIN_OPENAI_API_KEY` ou qualquer outra credencial de produção. Se a credencial de homologação estiver ausente, a chamada deve FALHAR (fail-closed) — nunca "tentar com a outra chave disponível". Isso deveria ser coberto por um teste automatizado específico antes de qualquer ativação real (fora do escopo desta etapa — nenhuma credencial existe ainda para testar).

## 5. Como revogar o acesso / interromper o piloto imediatamente

Em ordem de velocidade (do mais rápido ao mais lento, mas todos aplicáveis em minutos):
1. **Revogar a chave no painel da OpenAI** — efeito imediato, independente do estado do código/deploy do ERP. É a ação mais rápida e não depende de nenhum deploy.
2. **Remover/desvincular o Secret do Google Secret Manager** — a próxima invocação da Function que tentar ler a credencial falha (fail-closed, nunca silenciosamente "sem IA").
3. **Reverter `LLM_REAL_MODE_AUTHORIZED` para `false`** (se um dia tiver sido alterado para `true`) e fazer um novo deploy — a camada de código volta a bloquear tudo, independente de qualquer credencial ainda válida.
4. Qualquer uma das três ações acima, isoladamente, já interrompe o piloto — elas são independentes e redundantes de propósito (defesa em profundidade), nunca uma suposição de que só uma seria suficiente.

## 6. O que esta etapa NÃO fez

Nenhuma credencial foi criada. Nenhum Secret foi criado ou modificado no Google Secret Manager. Nenhuma API foi habilitada. Este documento é só o procedimento a seguir numa etapa FUTURA, com autorização explícita separada — a mesma disciplina de todas as etapas anteriores deste projeto.

## 7. Ações que exigem autorização específica do usuário (Etapa 8F) — nenhuma delas executada ainda

Cada uma destas ações é irreversível ou tem custo/risco próprio — nenhuma deve ser feita sem o usuário autorizar explicitamente ESSA ação específica, nunca inferida de uma autorização genérica anterior:

1. **Criar a chave na OpenAI** (platform.openai.com) — ação em conta externa ao GCP, fora do controle de qualquer guarda deste repositório. Exige decisão do usuário sobre organização/projeto de billing e limite de gasto mensal no próprio painel da OpenAI.
2. **Criar o Secret `VALERIA_CIA_INTERNA_OPENAI_API_KEY` no Google Secret Manager** do projeto `erp-vrmarcas-cia-interna` — primeira vez que a Secret Manager API precisaria estar habilitada NESSE projeto especificamente para este uso (confirmar se já está habilitada por outro motivo antes de assumir que precisa habilitar).
3. **Conceder a permissão de leitura do Secret** à conta de serviço das Functions `cia_valeria` (IAM) — uma mudança de IAM, categoria que todas as Etapas deste projeto trataram como exigindo autorização explícita separada, nunca incluída em uma autorização de "implementação local".
4. **Mudar `LLM_REAL_MODE_AUTHORIZED` de `false` para `true`** em `cia_llm_real_mode.ts` — a MUDANÇA DE CÓDIGO que efetivamente liga o modo experimental; é, por desenho, a barreira final e deliberadamente deixada para uma etapa dedicada e nomeada, nunca combinada com a criação da credencial na mesma autorização (duas decisões distintas, dois riscos distintos).
5. **Deploy das Functions `cia_valeria` com o código acima** — cai na mesma disciplina de deploy já seguida em todas as etapas anteriores (7C, 7J, 7L, etc.): autorização explícita, checklist de verificação pré/pós-deploy, nunca incluída silenciosamente em uma etapa de preparação.
6. **A primeira chamada paga de fato** — mesmo com os 5 itens acima completos, esta é uma ação separada e ainda mais específica: qual bateria, quantas conversas, qual teto (`maxCostUsdPerBatch`) para ESSA execução.

Nenhum destes 6 itens foi executado pela Etapa 8F — ela só preparou e testou (com provedor simulado) o código que os itens 4-6 ativariam.

## 8. Confirmações reais (Etapa 8H, 2026-10-27) — somente leitura, nenhuma escrita

Via `gcloud ... list/describe/get-iam-policy` (nunca `create`/`add-iam-policy-binding`), confirmado no projeto `erp-vrmarcas-cia-interna`:

- **Secret Manager API ainda NÃO está habilitada** neste projeto (`gcloud secrets list` retornou `SERVICE_DISABLED`). A própria habilitação da API é uma ação que exige autorização explícita do usuário (item 2 da seção 7) — não foi habilitada nesta etapa, nem mesmo quando o `gcloud` perguntou interativamente se deveria habilitar.
- **Conta de serviço real das 2 Functions `cia_valeria`**: ambas (`ciaSimularMensagemValeria` e `ciaExecutarCasoRegressaoLocal`) rodam sob `erp-vrmarcas-cia-interna@appspot.gserviceaccount.com` (a conta de serviço padrão do App Engine do projeto — nenhuma conta de serviço dedicada foi configurada até hoje). É esta a conta que precisaria do papel `roles/secretmanager.secretAccessor`, escopado SOMENTE ao Secret `VALERIA_CIA_INTERNA_OPENAI_API_KEY` (binding de IAM no próprio recurso do Secret, nunca no projeto inteiro).
- `updateTime` de ambas as Functions reconfirmado idêntico ao estado pós-Etapa 8G (`2026-10-26T19:38:47.002Z` / `2026-10-26T19:38:52.468Z`) — nenhum deploy ocorreu.
