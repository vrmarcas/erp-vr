# Integração Yever real: passo a passo (usar SÓ após autorização específica)

> Nada daqui foi executado com credenciais comerciais.
> Os nomes de menus são os vistos no painel em 10/12/2026 (Configurações > Webhook e Configurações > API). Os rótulos exatos dos campos e das caixas de eventos podem variar: siga o que a tela mostrar.
> **Nunca** cole tokens no chat, em arquivos do repositório ou em mensagens. Digite-os só no Terminal, nos comandos abaixo.

## 0. Pré-requisitos (decisões suas)

1. Resposta do suporte da Yever sobre **chave somente leitura**.
   - Se não existir, aprovar o risco: a chave permite, pela API, criar ou excluir cupons. O nosso adaptador nunca faz isso, mas a chave em si permitiria.
2. Complemento de privacidade aprovado e publicado, antes de ligar `yeverEvents` em **produção**.
3. Deploy das Functions novas em **produção** autorizado: `valeriaYeverWebhook` e, se quiser o painel, `valeriaEcommerceMetrics`.

## 1. Criar a credencial da API (somente consulta, no que depender de nós)

1. Painel da Yever → **Configurações → API → Nova API**.
2. Nome sugerido: `ValerIA - consulta de pedidos (somente leitura no adaptador)`.
3. Permissões:
   - se a tela oferecer escopos, marque **somente leitura de pedidos** e, opcionalmente, de carrinhos abandonados;
   - **não** marque cupons, cashback, assinaturas nem qualquer escrita;
   - se não houver escolha, a chave terá o acesso padrão da Yever (risco aceito no item 0.1).
4. O token aparece **uma única vez** (formato `número|texto`). Não feche a tela antes do passo 3.

## 2. Cadastrar o webhook (eventos de CLIENTES REAIS)

1. Painel → **Configurações → Webhook → Novo webhook**.
2. Nome: `ValerIA - pedidos e carrinhos`.
3. URL de destino, **somente produção** (`erp-vrmarcas`): `https://us-central1-erp-vrmarcas.cloudfunctions.net/valeriaYeverWebhook`.
   - Não aponte a conta comercial para a homologação sem autorização específica: ela receberia eventos de clientes reais.
4. Eventos:
   - **Pedido criado**, **Pedido atualizado** e **Pedido pago** (a doc avisa que "Pedido pago" precisa ser marcado à parte);
   - **Carrinho abandonado**;
   - **não** marque "Pedido enviado", cashback nem assinatura.
5. A Yever informará o **token do webhook** (64 caracteres). Guarde para o passo 3.

## 3. Gravar os secrets pelo Terminal (o valor não aparece na tela)

Os comandos pedem o valor de forma interativa, sem mostrá-lo. Use uma pasta do repositório: `~/Desktop/ERP VR - go-live` ou o worktree.

```bash
firebase functions:secrets:set YEVER_WEBHOOK_TOKEN --project erp-vrmarcas
```

```bash
firebase functions:secrets:set YEVER_API_TOKEN --project erp-vrmarcas
```

Depois, apague a área de transferência, se o token tiver passado por ela.

## 4. Validar sem revelar os valores

```bash
node scripts/vitre_web_chat/verificar_yever_setup.js --project erp-vrmarcas
```

```bash
node scripts/vitre_web_chat/yever_api_check.js --project erp-vrmarcas
```

- O primeiro mostra flags, a existência dos secrets (nunca o valor), a Function e as contagens.
- O segundo faz uma consulta de leitura com uma referência inexistente e diz só "credencial aceita" ou "recusada".

## 5. Ligar por etapas (em produção, após o deploy autorizado)

Use o mapa **completo** de `features`, com 14 chaves, mantendo as da 2.0 como estão:

1. `yeverEvents=true` e `paymentReconciliation=true` (registro e confirmação). Atribuição **desligada**.
2. Aguardar o 1º evento real.

## 6. Verificar o primeiro evento

```bash
node scripts/vitre_web_chat/verificar_yever_setup.js --project erp-vrmarcas
```

```bash
node scripts/vitre_web_chat/resumo_metricas_web.js --project erp-vrmarcas --dias 1
```

**Esperado:**
- 1 pedido em `pagamento_pendente/…` ou `pagamento_confirmado/confirmado`;
- valores iguais aos do painel da Yever;
- falhas = 0.

**Se aparecer `TOKEN_INVALIDO`:** o secret do webhook não confere com o token da Yever. Refaça o passo 3.

## 7. Desativar

- **Imediato, sem apagar nada:** `features.yeverEvents=false` (o endpoint passa a responder 204 sem gravar).
- **Parar a consulta à API:** `features.paymentReconciliation=false`.
- **Emergência total do chat:** ver `scripts/VALERIA_VITRE_DESLIGAMENTO_EMERGENCIAL.md`.

## 8. Revogar ou rotacionar

1. **Revogar:**
   - painel da Yever → Configurações → API → excluir a chave (efeito imediato);
   - Configurações → Webhook → excluir o webhook.
2. **Rotacionar** (a cada 90 dias ou em qualquer suspeita):
   1. criar a nova chave na Yever;
   2. rodar `firebase functions:secrets:set YEVER_API_TOKEN --project erp-vrmarcas`;
   3. republicar **só** `valeriaYeverWebhook`;
   4. rodar `yever_api_check.js`;
   5. excluir a chave antiga.

   O webhook segue o mesmo processo: recriar e atualizar `YEVER_WEBHOOK_TOKEN`.
3. **Limpar versões antigas** do secret: `gcloud secrets versions destroy <n> --secret YEVER_API_TOKEN --project erp-vrmarcas`.

## Onde a credencial existe

| Local | Chave da API | Token do webhook |
|---|---|---|
| Secret Manager do projeto | sim | sim |
| Variável de ambiente da Function `valeriaYeverWebhook` | sim | sim |
| Navegador, widget ou ERP | não | não |
| Ferramentas da IA / OpenAI | não | não |
| Repositório e logs | não | não |

**Limitação atual (honesta):** nas Functions 1ª geração, o acesso ao Secret Manager é concedido à conta de serviço padrão do projeto, compartilhada pelas Functions. O código só liga os secrets a `valeriaYeverWebhook`, mas outra Function do projeto poderia, em tese, ler o secret pela API do Google.

**Recomendação antes da produção:** uma conta de serviço **dedicada** (sem custo) só para `valeriaYeverWebhook`, com acesso apenas a esses dois secrets.
