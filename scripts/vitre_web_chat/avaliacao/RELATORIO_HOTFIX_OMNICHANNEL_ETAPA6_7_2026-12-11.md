# ValerIA — Hotfix do atendimento humano, continuidade omnichannel e Etapas 6/7 (2026-12-11)

## P0 — ValerIA parava de responder após o pedido de atendimento humano (CORRIGIDO E PUBLICADO)

**Causa efetiva (duas, combinadas):**
1. **Backend.** Pedir uma pessoa colocava o atendimento em `status = "aguardando_humano"`. A partir daí, **toda** mensagem do
   cliente era registrada sem resposta (`HUMAN_CONTROL`) até alguém da equipe assumir no ERP. Se ninguém assumia, o cliente
   ficava falando sozinho. Os três caminhos levavam a esse estado:
   - o menu "Falar com a equipe" (formulário);
   - a frase "pode ser por aqui";
   - o encaminhamento automático em problemas de pedido.
2. **Widget (navegador).** `newConversation()` **recusava** abrir uma nova conversa enquanto havia encaminhamento pendente ("Há um
   atendimento com a equipe em andamento. Continue por aqui…"), e o aviso de retorno escondia a opção "Iniciar nova
   conversa". O token da sessão ficava no `localStorage`; sem a opção de nova conversa, o cliente não tinha saída.

**Correção:**
- **Backend:**
  - Só um atendimento **assumido por uma pessoa no ERP** (`modoAtendimento = "humano"`) silencia a ValerIA. Atendimentos humanos
    em andamento continuam preservados.
  - O pedido de atendimento não cria mais espera. O pedido fica registrado no ERP (`requiresHuman`, `humanReason`,
    `canalHumanoPreferido: "whatsapp"`) para a equipe ver.
  - Conversas antigas presas em `aguardando_humano`, sem ninguém ter assumido, voltam a ser atendidas na próxima mensagem. Em
    produção havia **1 conversa real** nesse estado, provavelmente a do relato.
  - O estado público enviado ao widget nunca diz "aguardando".
- **Widget 1.6.0-hotfix:**
  - "Iniciar nova conversa" sempre cria uma **sessão nova e independente**; a conversa anterior fica guardada.
  - Se uma pessoa estiver de fato conversando, o widget pede confirmação antes.
  - O aviso de retorno sempre oferece a nova conversa.

## P1 — WhatsApp como canal humano preferencial (PUBLICADO)
- **Qualquer pedido de pessoa** (frase, menu "Falar com a equipe", formulário antigo, problema com pedido) recebe **duas
  opções**:
  - **Continuar com a ValerIA** (botão no widget novo);
  - **Falar com a Vitre no WhatsApp**: botão para o número oficial cadastrado (final 0970), com mensagem pré-preenchida em 1ª
    pessoa e sem dados de contato.
- **Pós-venda:** "Sinto muito por isso. A equipe da Vitre resolve esse caso pelo nosso WhatsApp oficial — … envie o número do
  pedido e fotos. Se preferir, sigo ajudando você por aqui."
- **Sem espera:** não existe mais a opção de aguardar um vendedor dentro do site, nem o formulário de "deixe seu contato
  enquanto aguarda".
- **Contato espontâneo:** se o cliente escrever o próprio WhatsApp ou e-mail depois de pedir a equipe, o contato fica
  registrado para o retorno daquele atendimento.
- **O que fica igual:** o clique no WhatsApp **não interrompe** a ValerIA, e e-mail continua disponível quando pedido, mas não é
  oferecido como canal prioritário.
- **Fora do horário:**
  - a mensagem está implementada: *"Nossa equipe está fora do horário de atendimento neste momento (…), mas posso continuar
    ajudando você por aqui. Se preferir, envie uma mensagem pelo WhatsApp para continuar com nossa equipe; a resposta vem no
    horário de atendimento."*;
  - não promete resposta imediata nem atendimento automático no WhatsApp;
  - horário oficial publicado na loja: **Seg. a Sex., 9h às 18h**.
  - ⚠️ **PENDENTE:** o cadastro desse horário na configuração de produção foi bloqueado pela política de segurança desta
    sessão. Até ele ser feito, a ValerIA usa a resposta do horário comercial em qualquer horário. O comando a executar está no
    fim deste documento.

**Publicação:**
- **Função:** `master` = `3aecc9e`, deploy só de `valeriaWebChat`, verificação pós-deploy OK.
- **Widget:** release oficial do hosting **completo, sem pular testes**. A verificação confirmou que a produção corresponde ao
  commit; o widget servido é `1.6.0-hotfix`.
- **Cache:** 1 hora. Durante esse tempo, quem ainda tiver o widget antigo já é atendido pelo backend corrigido.
- **Rollback:** função → redeploy de `090b8ab`; hosting → reverter a versão no console do Firebase Hosting.

**Testes:**
- 422 testes do canal web e E2E 69 de 69. Três cenários novos:
  - conversa antiga presa volta a responder;
  - nova conversa é sessão independente;
  - a ValerIA responde depois do pedido de pessoa.
- **Navegador (demo local, IA simulada):**
  - menu "Falar com a equipe" → duas opções;
  - "Continuar com a ValerIA" → produtos com cartões;
  - "Iniciar nova conversa" → conversa limpa;
  - console sem erros.
- **Produção (credencial de teste):**
  - "Quero falar com uma pessoa da equipe" → WhatsApp e continuar; a mensagem seguinte é respondida com cartões;
  - "Meu pedido chegou quebrado" → pós-venda pelo WhatsApp; "tem porta vinho?" é respondido;
  - 0 frases de pressão.

## P2 — Continuidade site → WhatsApp (DESENVOLVIDO, DESLIGADO, NÃO PUBLICADO)
Branch `feat/valeria-omnichannel-etapa6`, módulo `web_channel/transferencia_canais.ts`, chave `features.transferCode = false`.
- **Código:** `VT-XXXXXX` aleatório, num alfabeto sem caracteres ambíguos.
  - Sem dado pessoal, credencial, id interno ou conteúdo.
  - Validade de 7 dias e uso único.
  - Vai na mensagem pré-preenchida, onde o cliente vê e pode apagar.
- **Clique ≠ mensagem recebida:**
  - o clique só marca `clicadoEm`;
  - `recebidoEm` e a associação só acontecem quando o webhook **oficial** do WhatsApp (Meta) recebe uma mensagem com código
    válido (`associarTransferenciaRecebida`);
  - sem código, com código expirado, desconhecido ou já usado, **não há associação**, nem especulativa por telefone ou nome.
- **ERP:** reaproveita `atendimentos`:
  - `canalOrigem`, `canalAtual`, `vinculos` (histórico vinculado nos dois sentidos);
  - `resumoTransferencia()` monta, só com o que o atendimento já guarda, produtos de interesse, necessidade, orçamento,
    objeções, etapa da compra e responsável. Campos ausentes ficam vazios, nunca inventados.
- **Testes:** 6, incluindo o fluxo completo no emulador.
- **Para ativar:**
  - aprovação da política;
  - integração oficial da Meta;
  - ligar o recurso;
  - chamar a associação no webhook do WhatsApp.

## P3 — Captura voluntária de contatos (PLANO)
| Situação | Oferta (opcional, só quando pertinente) | Contato pedido | Finalidade registrada |
|---|---|---|---|
| Cliente pede pessoa | Botão WhatsApp (o cliente inicia) | nenhum | — |
| Cliente vai sair / "vou pensar" | "Quer receber esta seleção pelo WhatsApp?" | WhatsApp (e-mail como alternativa) | envio da seleção |
| Carrinho montado e hesitação | "Quer o link para continuar a compra depois?" | WhatsApp | link de retomada |
| Caso que precisa da equipe | "Quer que a equipe te chame?" | WhatsApp | retorno sobre este atendimento |
| Condição comercial aprovada (quando existir) | oferta só com regra aprovada | WhatsApp | envio da condição |

**Regras:**
- **Nunca exigir contato** para conversar, consultar produtos ou comprar.
- **Sem formulário invasivo:** uma pergunta curta no fluxo, com a finalidade explícita.
- **Sem pedido repetido:** não pedir de novo um contato já informado para a mesma finalidade.
- **Duas autorizações separadas:**
  - **retorno/atendimento**: finalidade específica, vinculada ao pedido;
  - **campanhas e ofertas**: opt-in próprio, desmarcado, revogável.
- **Registro:** em `consentimentoContato` (já existe), com a finalidade e a origem. Nada é enviado automaticamente enquanto a
  Meta e o fluxo de envio não estiverem aprovados.

## P4 — Recuperação integrada, incentivos e indicadores (PLANO)
**Canais, sem duplicação:**
| Canal | Quando | Dono do envio |
|---|---|---|
| E-mail | carrinho abandonado no checkout | **Yever** (recuperação nativa) — o ERP NÃO envia e-mail em paralelo |
| WhatsApp (API oficial Meta, futuro) | cliente com WhatsApp e autorização para "link de retomada"/"retorno" | ERP/ValerIA, com aprovação do texto |
| Site | cliente volta ao site | retomada da jornada (já desenvolvida, desligada) |

**Regra de envio (desenhada):**
- Envia só se: contato informado + autorização compatível + pedido **não pago** (status Yever) + nenhum envio do mesmo
  carrinho por outro canal nas últimas X horas + no máximo 1 lembrete por carrinho.
- Conteúdo: produtos escolhidos, necessidade dita, objeção tratada, link oficial de recuperação do checkout.

**Incentivos:**
- Nunca automáticos para todo abandono.
- Só a partir de uma **tabela de regras aprovada pela Vitre** (margem mínima, valor mínimo, 1ª compra, campanha vigente,
  validade, uso único). A ValerIA só pode mencionar um cupom que exista nessa tabela e esteja ativo.
- **Criar ou ativar cupom exige autorização** (não autorizado agora).
- O mesmo incentivo não é oferecido por e-mail e WhatsApp ao mesmo tempo.

**Indicadores (painel E-commerce e Central, reaproveitados):**
| Indicador | Fonte | Disponível |
|---|---|---|
| Cliques para o WhatsApp | `valeria_web_events` (`whatsapp_click`) | já registrado |
| Conversas efetivamente iniciadas no WhatsApp | webhook oficial Meta + código de transferência | após Meta |
| Transferências entre canais | `valeria_transferencias` | após ativação do P2 |
| Contatos captados voluntariamente / solicitações de retorno | `consentimentoContato` por finalidade | após P3 |
| Carrinhos abandonados / oportunidades recuperadas | Yever (status do pedido) | após Yever |
| Cupons utilizados | Yever (cupom no pedido) | após Yever + cupons aprovados |
| Vendas confirmadas / receita recuperada | Yever (pedido pago com a marca `_valeria` ou o código) | após Yever |

**Separação obrigatória:**
- **Intenção** (clique, adição ao carrinho, checkout iniciado) ≠ **venda** (pedido pago confirmado pela Yever).
- Nenhuma venda é atribuída à ValerIA sem evidência verificável: a marca no item, o código de transferência ou o pedido
  associado.

## Etapa 6 — Oportunidades comerciais perdidas (DESENVOLVIDO, só conversas FICTÍCIAS)
`inteligencia/oportunidades_perdidas.ts` (puro) + conjunto `inteligencia/avaliacoes_sinteticas.json`.
- **Origem dos dados:** 108 conversas fictícias das avaliações da Fase 4, nas rodadas mais recentes. Gerado por
  `etapa6_gerar_dataset.js`.
- **Na Central:** ação `oportunidadesPerdidas`, em modo demonstração.
- **Comprovada:** evidência explícita na própria conversa (a resposta disse que não encontrou; a ficha não informa) ou checagem
  objetiva reprovada pela régua 1.2.
- **Hipótese:** padrão que pede confirmação humana (ex.: item inexistente procurado em várias conversas sugere novo produto).
- **Silêncio ou saída do cliente:** nunca contam como venda perdida.
- **Tempo de resposta:** não conta como oportunidade comercial.
- **Dados reais:** os exemplos de texto só aparecem para dados sintéticos; com dados reais, valem só os rótulos.

**Resultado (12 comprovadas, 0 hipóteses):**
| Evidência | Categoria | Oportunidade | Exemplo (fictício) |
|---|---|---|---|
| Comprovada | Informação ausente na ficha | capacidade — Organizador de Bolsas Catânia | "cabe quantas bolsas?" |
| Comprovada | Informação ausente na ficha | capacidade — Porta Cápsulas Cubo | "três cafés por dia, qual faz sentido?" |
| Comprovada | Informação ausente na ficha | resistência — acrílico (geral) | "O acrílico não quebra fácil?" |
| Comprovada | Informação ausente na ficha | uso indicado — Bandeja para Mesa Cannes | "A segunda é para servir?" |
| Comprovada | Informação ausente na ficha | outros tamanhos (bonés) | "Tem algum maior ou melhor?" |
| Comprovada | Produto inexistente + necessidade não atendida | sapateira | "Vocês têm sapateira de acrílico?" |
| Comprovada | Produto inexistente + necessidade não atendida | cadeira gamer | "Vendem cadeira gamer de acrílico?" |
| Comprovada | Recomendação inadequada (régua) | lavabo pequeno | potes de maquiagem antes da peça de lavabo |
| Comprovada | Venda não explorada (régua) | lista sem próximo passo | "Quero algo para organizar maquiagem" |

- **Categorias sem ocorrência nesta amostra:**
  - **Dúvidas sem resposta:** a ValerIA respondeu todas as dúvidas de política com a base oficial.
  - **Objeções mal tratadas:** todas as objeções de preço vieram com condição oficial ou alternativa.
  - **Novo produto:** nenhum item inexistente apareceu em 2 ou mais conversas.
- **Detector pronto para essas categorias:** os testes cobrem os três casos.

## Etapa 7 — Melhoria supervisionada do conhecimento (DESENVOLVIDO, modo demonstração)
`inteligencia/propostas_conhecimento.ts` + ações `propostasConhecimento` e `decidirProposta` na Central (só Master).
- **5 propostas** geradas das informações ausentes. Cada uma traz alvo, pergunta fictícia, o que a ValerIA responde hoje e a
  fonte oficial necessária. **Nenhuma traz texto sugerido inventado.**
- **Aprovar exige:**
  - texto escrito pelo Master;
  - **fonte oficial** (medição/produção, ficha, política);
  - texto sem condições comerciais (desconto, cupom, prazo, preço) — se houver, é recusado.
- **Ao aprovar:**
  - gera só um **rascunho inativo** (`ativo: false`, `requerValidacaoRegua: true`), numa coleção de demonstração isolada;
  - **a base oficial não é tocada** (há teste que garante isso);
  - publicar exige validar com a régua 1.2 numa ação separada.
- **Rejeitar:** exige motivo. Uma proposta decidida não é decidida de novo.
- **ERP:** a tela da Central ganhou as seções "Oportunidades perdidas (Etapa 6)" e "Propostas de melhoria do conhecimento
  (Etapa 7)", com Aprovar (rascunho) e Rejeitar. A sintaxe foi validada; **não houve verificação visual** (exige login de
  Master).

**Testes:**
- 15 testes novos para as Etapas 6/7 e 6 para o P2;
- suíte completa de `functions-valeria`: 1391 de 1392. A única falha é a de paridade da VR Marcas (`vitre_draft_writer`), que
  já existia.

## Política de privacidade (proposta atualizada, NÃO publicada)
`inteligencia/politica_privacidade_rascunho.ts` (versão `rascunho-2026-12-11`). Acrescenta:
- atendimento humano pelo WhatsApp, com o clique registrado como intenção;
- código de continuidade entre canais (temporário, sem dados pessoais, ativar só com Meta);
- contato e retorno por escolha do cliente, com finalidade explícita e campanhas como **opt-in separado**;
- recuperação de carrinho e incentivos só com autorização e regras aprovadas;
- todas as seções novas marcadas como "ativar só após aprovação".

## O que NÃO foi feito (conforme as restrições)
Nada disso foi feito:
- ativar o tratamento de conversas reais;
- enviar mensagens comerciais automáticas;
- criar ou ativar cupons;
- alterar preços;
- ativar a Yever;
- alterar o App Review da Meta;
- aumentar o orçamento.

Luna, carrinho, checkout e as melhorias comerciais publicadas foram preservados.

## Pendente do seu lado
**Horário oficial na configuração** (bloqueado para mim pela política de segurança). Comando, a partir de um checkout do
repositório no `master`:
```
node scripts/vitre_web_chat/prod_web_config.js --project erp-vrmarcas set 'teamHours={"days":[1,2,3,4,5],"start":"09:00","end":"18:00","label":"de segunda a sexta, das 9h às 18h"}' --apply
```
