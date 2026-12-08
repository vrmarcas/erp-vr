# P0: token Admin da Shopify acessível pelo navegador do ERP

Data: 2026-12-08.

Esta rodada **não** leu, revogou nem alterou o token real. Nenhum valor de token aparece neste documento.

## 1. Constatação (verificada no código do `master` @ dbd4c25)

### Onde fica o token

| Item | Detalhe |
|---|---|
| Local | Firestore `erp_vr/shopify_cfg` |
| Formato | `{ data: JSON.stringify({ url, token }) }` |
| Quem grava | `siteSalvarConfig()` e `siteShopifySync()` (`index.html`, por volta das linhas 44295–44307), pela tela **Site Leads → Sync Shopify** |

### Quem consegue acessar

| Perfil | Acesso | Motivo |
|---|---|---|
| Comercial, Admin e Master | **Leitura e escrita**, de qualquer navegador logado no ERP | `firestore.rules:215–221`: `allow read, write: if isComercial() && docId in [..., 'shopify_cfg']` |
| Público sem login | Nenhum acesso | Toda regra exige `request.auth` mais a claim de perfil |

Além disso, o ERP carrega o documento inteiro, token incluído, para a memória de todo usuário Comercial no login: `_cloudLoad("shopify_cfg")` em `_cloudLoadAll`, por volta da linha 2443. Ao abrir o painel, o token também é escrito no campo de senha da tela.

### Permissões do token

- Não foi possível verificar sem usar o token, e esta rodada não o usou.
- As instruções da própria tela mandavam criar o app com **`read_customers` e `read_orders`**. Esse é o escopo provável, mas **não confirmado**.
- Confirme no Admin da Shopify: Configurações → Apps → Desenvolver apps → (app) → Configuração da API Admin.

### Funcionalidade que depende do token

Só uma: o botão **Sincronizar Agora** em Site Leads, que importa os clientes da Shopify (nome, e-mail, telefone, cidade, nº e valor de pedidos) para `crm_site_leads`.

- A chamada era feita **direto do navegador**: `GET https://{loja}.myshopify.com/admin/api/2024-01/customers.json`, com o header `X-Shopify-Access-Token`.
- A Admin API não libera CORS para navegadores. Por isso é provável que esse botão **nunca tenha funcionado**: o próprio código já tratava o erro de CORS e sugeria importar por CSV.
- Isso não reduz o risco. O token fica gravado e legível de qualquer forma.

### Outras credenciais expostas pelo mesmo mecanismo

O mecanismo é "segredo salvo pelo navegador e legível pelo cliente".

| Item | Onde | Situação |
|---|---|---|
| Chave de API de IA (Gemini, Anthropic ou OpenAI) | `localStorage['erp_ia_cfg']` (`iaCfgSalvar`, ~37215) | Usada **direto do navegador** (~36884–36896). Fica só no navegador de quem a digitou, mas é exposta a qualquer script da página e não vai para o Firestore. **Recomendação:** mover para o backend na próxima rodada. |
| `apiKey` + `webhook` de integração | `localStorage['erp_integ_cfg']` (`cfgIntegSalvar`, ~35032) | Mesmo padrão: fica no navegador local. |
| `erp_master_pwd`, `erp_bank_config` | Firestore | Só Master lê (Rules 131–135). Não muda nesta rodada. |
| Chaves `AIza…` no histórico Git | 17 commits | São as chaves **públicas** do Firebase Web SDK, públicas por design (a proteção é feita pelas Rules). **Não** é exposição. |

### Evidência de exposição pública

- **Arquivos do repositório:** nenhum `shpat_` real (busca por `shpat_[0-9a-f]{20,}` só encontrou o placeholder da tela).
- **Histórico Git (todas as branches):** zero commits com `shpat_` real, `sk-…`, `sk-proj-…` ou `EAA…` (token Meta).
- **Logs:** o código nunca loga o token.
- **Firestore de produção:** **não verificado** nesta rodada, porque não há credencial de leitura de produção. Não sei se `erp_vr/shopify_cfg` de produção contém um token.

**Conclusão:**
- Não há exposição **pública** comprovada.
- Há exposição **interna** confirmada por desenho: qualquer conta Comercial/Admin/Master, ou um script malicioso numa sessão dessas, consegue ler o token, **se ele foi salvo**.
- Classificação: **bloqueador de segurança P0 até a contenção** (passo A abaixo).

## 2. Correção implementada (branch `feat/valeria-web-vitre-mvp`, ainda não publicada)

1. **Backend:** novo callable `shopifySincronizarClientes` (`functions/src/shopify_admin_sync.ts`).
   - Token em **Secret Manager** (`SHOPIFY_ADMIN_API_TOKEN`) e domínio em `SHOPIFY_STORE_DOMAIN`.
   - Exige perfil Comercial/Master verificado (`getCallerVerificado` + `requireRole`).
   - Pagina por cursor.
   - Devolve só os campos que a tela usava. Nunca devolve o token nem o payload bruto.
   - Grava auditoria em `erp_audit_server`.
   - Sem secrets configurados, recusa (fail-closed). Nunca cai de volta para um token do Firestore.
2. **ERP (`index.html`):**
   - os campos de URL e token foram removidos da tela;
   - "Salvar Config" não grava mais nada;
   - o sync chama o callable;
   - o carregamento de `shopify_cfg` mantém só `url` na memória e nunca o token.
3. **Rules:** `shopify_cfg` foi **retirado** da lista de leitura/escrita do Comercial e cai no deny padrão. Nenhum perfil lê ou grava esse documento pelo navegador. O `_cloudLoad` trata `permission-denied` sem erro, o que foi coberto pelo teste `hardening_fase2_blocob_cloudload_confirmado`.
4. **Privilégio mínimo:** o novo token precisa **apenas** de `read_customers`.

## 3. Procedimento coordenado de rotação (sem interromper a operação)

O sync automático provavelmente nunca funcionou (CORS), e a importação por CSV continua disponível o tempo todo. Por isso não há operação a interromper.

| Passo | Quem | Ação |
|---|---|---|
| **A. Contenção** (minutos, recomendado já) | Gabriel autoriza | Publicar **só** `firestore.rules` desta branch, com `firebase deploy --only firestore:rules` e o guard de branch. Efeito: nenhum navegador lê mais o token. **Sem nenhum efeito na operação da loja.** |
| **B. Novo token** | Dono da loja, no Admin da Shopify | Criar um app custom novo (ou editar o existente) com **somente `read_customers`**. Gerar o token e **não colar em lugar nenhum além do passo C**. |
| **C. Secret** | Gabriel, no terminal | `firebase functions:secrets:set SHOPIFY_ADMIN_API_TOKEN` (colar o valor quando for pedido) e `firebase functions:secrets:set SHOPIFY_STORE_DOMAIN` (`<loja>.myshopify.com`). |
| **D. Deploy** | Gabriel autoriza | Publicar a função `shopifySincronizarClientes` e o `index.html` desta branch. Testar o botão **Sincronizar Agora**. |
| **E. Revogar o antigo** | Dono da loja | Desinstalar o app antigo ou rotacionar o token dele no Admin da Shopify. Só **depois** de D funcionar, se o antigo for o mesmo app. |
| **F. Limpar o Firestore** | Gabriel (Admin SDK ou console) | Remover o campo `token` de `erp_vr/shopify_cfg`, ou apagar o documento. Mesmo depois de revogado, não deve ficar resto do valor. |
| **G. Verificar** | — | Abrir o ERP como Comercial: o painel não mostra nenhum campo de token, e uma leitura de `erp_vr/shopify_cfg` pelo navegador retorna `permission-denied`. |

Se o passo A ficar pendente, o risco continua: qualquer conta Comercial consegue ler o token salvo. O menor passo possível que fecha o P0 é o **A**, seguido do **E**.
