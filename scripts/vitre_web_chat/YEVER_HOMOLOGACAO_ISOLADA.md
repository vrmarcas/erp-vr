# Webhook Yever — homologação isolada (Fase 3.1)

**Situação em 2026-12-10: publicada e validada só com dados sintéticos.**

| Item | Estado |
|---|---|
| Projeto | `erp-vrmarcas-homolog` |
| Codebase | `yeverhomolog` (próprio, isolado) |
| Function | `valeriaYeverWebhook`: `https://us-central1-erp-vrmarcas-homolog.cloudfunctions.net/valeriaYeverWebhook` |
| Secret `YEVER_WEBHOOK_TOKEN` | Token **sintético** aleatório, guardado só em `~/.vitre-valeria-homolog/yever_webhook_token_homolog.txt` (permissão 600, fora do git). **Não** está cadastrado na Yever |
| Secret `YEVER_API_TOKEN` | **Placeholder** inválido de propósito. O adaptador recusa antes da rede, então nenhuma chamada é feita à Yever real |
| Flags 3.1 na homologação | Todas **desligadas** (ligadas só durante o smoke e restauradas) |
| Webhook na conta comercial da Yever | **Nenhum** cadastrado |

## Garantias verificadas (antes × depois do deploy)

- Nenhuma outra Function da homologação mudou: Meta (`metahomolog`), ponte (`pontehomolog`) e chat (`vitrewebhomolog`).
- Hosting live da homologação inalterado: release `1796612799878000`, de 2026-12-07.
- Firestore Rules inalteradas (release de 2026-12-07).
- Conta do analista e conversas demonstrativas não foram tocadas.
- O fingerprint do App Review difere só pela contagem e pela lista de codebases: +1 Function, +`yeverhomolog`.

## Como republicar ou validar

```bash
node scripts/vitre_web_chat/deploy_yever_homolog.js
```

Esse é o **único** caminho de deploy. O guard recusa deploy direto e confere colisões e secrets.

```bash
node scripts/vitre_web_chat/yever_homolog_smoke.js --token-file ~/.vitre-valeria-homolog/yever_webhook_token_homolog.txt
```

O smoke é sintético: liga as flags 3.1, testa e depois limpa e restaura.

## Validação com dados reais, sem sandbox da Yever

Requer autorização específica. Alternativa controlada:

1. Usar **produção** (não a homologação) como destino do webhook comercial, com `yeverEvents` ligado e **atribuição desligada**.
2. O endpoint já minimiza os dados: nenhum dado de contato é gravado.
3. Conferir 1 pedido real contra o painel e, se necessário, desligar com `yeverEvents=false`.

Assim os dados reais ficam só no ambiente de produção, sob a mesma política, e a homologação continua só com dados sintéticos.

## Remover a homologação da Yever, se desejado

```bash
firebase functions:delete valeriaYeverWebhook --project erp-vrmarcas-homolog
```

```bash
gcloud secrets delete YEVER_WEBHOOK_TOKEN --project erp-vrmarcas-homolog
```

```bash
gcloud secrets delete YEVER_API_TOKEN --project erp-vrmarcas-homolog
```
