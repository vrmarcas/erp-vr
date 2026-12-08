# Instalar o widget da ValerIA no tema Shopify (Vitre Decor)

> **Não publique o tema.** Todo o teste é feito numa **cópia não publicada** do tema, pela pré-visualização.

## Pré-requisitos (backend)

Estes passos precisam da sua autorização e só podem ser feitos depois do deploy da homologação/produção:

1. A Function `valeriaWebChat` está publicada. A URL tem o formato `https://us-central1-<projeto>.cloudfunctions.net/valeriaWebChat`.
2. O arquivo `vitre-chat/vitre-chat.js` está publicado no Firebase Hosting. A URL tem o formato `https://<hosting>/vitre-chat/vitre-chat.js`.
3. O documento `erp_vr/valeria_web_config` existe com `enabled: true`. Sem ele o widget **não aparece**, porque o canal é fail-closed.
4. Em `allowedOrigins` estão `https://vitredecor.com`, `https://www.vitredecor.com` e a origem de preview da Shopify. A origem de preview tem o formato `https://<loja>.myshopify.com`. Confira o domínio exato na barra do navegador ao pré-visualizar.

## Passo a passo (Admin da Shopify)

1. Abra **Loja virtual → Temas**.
2. No tema atual, clique em **⋯ → Duplicar**. Renomeie a cópia para `Vitre — teste ValerIA`.
3. Na **cópia**, clique em **⋯ → Editar código**.
4. Abra `layout/theme.liquid`.
5. Cole o trecho abaixo **imediatamente antes de `</body>`** e salve:

```html
<!-- ValerIA — assistente virtual (chat do site). Remover este bloco = remover o widget. -->
<script src="https://HOSTING/vitre-chat/vitre-chat.js" defer
        data-api="https://us-central1-PROJETO.cloudfunctions.net/valeriaWebChat"
        data-position="left"
        data-offset-bottom="20"
        data-privacy-url="https://vitredecor.com/policies/privacy-policy"></script>
```

6. Volte em **Temas** e, na cópia, clique em **⋯ → Pré-visualizar**. Teste no desktop e no celular. A pré-visualização também pode ser compartilhada por link.
7. Para ir ao ar, faça uma destas duas coisas:
   - publique a cópia;
   - cole o mesmo trecho no `theme.liquid` do tema publicado.

   Só faça isso com autorização.

## Parâmetros

| atributo | padrão | uso |
|---|---|---|
| `data-api` | obrigatório | URL da Function `valeriaWebChat` |
| `data-position` | `left` | `left` ou `right`. O padrão é `left` para não cobrir o botão de WhatsApp, que fica no canto direito. |
| `data-offset-bottom` | `20` | distância do rodapé, em px |
| `data-privacy-url` | `/policies/privacy-policy` da loja | link "Privacidade" no rodapé do chat |

## Garantias de desempenho e de não interferência

- O script é `defer` e só inicia em `requestIdleCallback` (ou depois do `load`).
- Faz **uma** chamada leve (`/status`), que fica em cache por 5 minutos na sessão do navegador.
- Não usa bibliotecas externas, fontes externas ou cookies.
- O CSS fica isolado em **Shadow DOM fechado**: não altera nem herda estilos do tema.
- Não toca no carrinho, no checkout nem no botão de WhatsApp.
- Não abre sozinho e não pede cadastro.

## Rollback

| Situação | O que fazer | Efeito |
|---|---|---|
| Imediato, sem mexer no tema | `erp_vr/valeria_web_config.enabled = false` | O widget some em até 15 s no servidor e em até 5 min no navegador. Nenhuma chamada de IA é feita. |
| Desligar só a IA, mantendo o contato humano | `aiEnabled = false` | O chat continua aberto, mas só para contato com a equipe. |
| Remoção definitiva | Apagar o bloco `<script>` do `theme.liquid` | O widget deixa de existir no site. |
