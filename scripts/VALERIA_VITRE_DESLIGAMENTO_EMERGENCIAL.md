# ValerIA Vitre (canal web) — Desligamento emergencial

Procedimento permanente. Não depende de pastas temporárias, de clones de release nem de nenhuma sessão do Claude.
Vale para a produção (`erp-vrmarcas`), a loja `vitredecor.com` e o widget servido por `https://erp-vrmarcas.web.app/vitre-chat/vitre-chat.js`.

> Nenhum destes passos mexe no ERP, no WhatsApp/Meta, no ChatVolt, na Yever ou no carrinho da Shopify.
> As conversas e o histórico são preservados em todos os níveis.

## Nível 1 — Desligar a IA, manter o chat para atendimento humano (≤ 15 s)

Use quando a IA estiver respondendo mal, gastando demais ou houver suspeita de abuso.

Opção A — terminal (qualquer clone do repositório, ex.: `~/Desktop/ERP VR - go-live`):

```bash
gcloud auth login            # só se o terminal ainda não estiver autenticado na conta do projeto
node scripts/vitre_web_chat/prod_web_config.js --project erp-vrmarcas ai-off --apply
```

Opção B — sem terminal (navegador):

1. Abra o Console do Firebase → projeto **erp-vrmarcas** → Firestore Database.
2. Abra o documento `erp_vr` / `valeria_web_config`.
3. Mude o campo `aiEnabled` para `false` e salve.

## Nível 2 — Desligar o chat inteiro (≤ 15 s)

O botão "Precisa de ajuda para escolher?" deixa de aparecer para novas visitas. Quem estiver com o chat aberto recebe a mensagem de canal indisponível.

Opção A — terminal:

```bash
node scripts/vitre_web_chat/prod_web_config.js --project erp-vrmarcas off --apply
```

Opção B — Console do Firebase: no mesmo documento `erp_vr/valeria_web_config`, coloque `enabled=false` **e** `aiEnabled=false`.

## Nível 3 — Desligar só uma funcionalidade comercial

Mude apenas a chave desejada dentro do mapa `features` do mesmo documento. As chaves são `cartAdd`, `cartView`, `complements`, `upsell`, `combos`, `metrics`, `knowledge` e `attribution`; `false` desliga.

Pelo terminal, envie sempre o mapa **completo** (exemplo desligando apenas `upsell`):

```bash
node scripts/vitre_web_chat/prod_web_config.js --project erp-vrmarcas set 'features={"metrics":true,"cartAdd":true,"cartView":true,"complements":true,"upsell":false,"combos":true,"knowledge":true,"attribution":false}' --apply
```

Fase 3.1 (após o deploy dela): o mapa passa a ter também `yeverEvents`, `paymentReconciliation`, `attributionItem`, `attributionJourney`, `metricsExtended` e `abandonmentDetection` (todas nascem desligadas). Uma chave ausente no mapa enviado fica **desligada**.
Desligar só a integração Yever: `yeverEvents=false` (o webhook passa a responder 204 sem gravar nada). Revogar de vez: excluir o webhook e a chave de API no painel da Yever (Configurações > Webhook / API).

## Nível 4 — Remover o widget da loja (independe do Firebase)

Use somente se os níveis 1–3 não funcionarem, por exemplo se o Firebase estiver fora do ar.

1. Shopify Admin → Loja virtual → Temas → tema publicado → ⋯ → **Editar código**.
2. Em `layout/theme.liquid`, procure `vitre-chat.js`.
3. Apague a linha `<script src="https://erp-vrmarcas.web.app/vitre-chat/vitre-chat.js?...` e clique em **Salvar**.

Não mexa nos snippets `yever-checkout` e `vitre-parcelas`, que pertencem ao checkout e ao parcelamento.

Alternativa de tema completo: publique o tema de backup **"Cópia de Cópia de tema vitre"**. Atenção: ele não tem as correções de parcelamento e os textos de prazo da Fase 2.

## Conferência

```bash
curl -s -H "Origin: https://vitredecor.com" https://us-central1-erp-vrmarcas.cloudfunctions.net/valeriaWebChat/status
```

Resultado esperado: `"enabled":false` (nível 2) ou `"aiEnabled":false` (nível 1), além das `features` vigentes.

## Religar

```bash
node scripts/vitre_web_chat/prod_web_config.js --project erp-vrmarcas on-supervised --apply
```

Depois, confira as `features` com `show` e com o `/status`.
