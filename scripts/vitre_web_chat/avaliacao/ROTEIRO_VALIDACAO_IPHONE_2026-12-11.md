# Roteiro de validação da ValerIA num iPhone real (Safari) — ~10 minutos

**Quem:** qualquer pessoa da equipe com iPhone (iOS 17 ou mais novo), no Safari, **sem** modo privado.
**Onde:** https://vitredecor.com (produção). Use uma conversa normal; nada aqui faz compra.
**Antes:** Ajustes → Safari → Avançado → (opcional) Limpar histórico e dados de sites, para começar do zero.
Anote **OK / FALHOU** e tire print de qualquer falha (botão lateral + volume).

| # | Passo | Resultado esperado |
|---|---|---|
| 1 | Abrir a página inicial e esperar 3 s | Botão redondo da ValerIA no canto inferior direito, sem cobrir o botão do carrinho nem o do WhatsApp |
| 2 | Tocar no botão | O chat abre em tela cheia ou quase; aparece a apresentação da ValerIA e a pergunta do nome |
| 3 | Tocar no campo de mensagem | O teclado sobe **sem** esconder o campo; a página atrás não "pula"; dá para ver a última mensagem |
| 4 | Escrever "Oi, procuro algo para organizar maquiagem" e enviar | Em até ~10 s: resposta curta + 2–3 cartões; os cartões seguem a ordem dos produtos citados no texto |
| 5 | Rolar os cartões para o lado | Rolagem suave; foto, nome, preço; "Ver detalhes" e "Adicionar ao carrinho" visíveis |
| 6 | Tocar "Adicionar ao carrinho" em um cartão | Confirmação no chat; o contador do carrinho da loja muda |
| 7 | Menu "⋯" → "Meu carrinho" | Mostra os itens; "Finalizar minha compra" leva ao checkout oficial (Yever). **Não pagar** — voltar |
| 8 | Voltar à loja e reabrir o chat | A conversa continua (mesmas mensagens) |
| 9 | Escrever "quero falar com uma pessoa" | Resposta com o botão do WhatsApp; **sem** opção de "aguardar aqui"; fora do horário (seg–sex 9h–18h) avisa que a resposta pode não ser imediata |
| 10 | Tocar o botão do WhatsApp | Abre o app do WhatsApp com a mensagem pronta (não é enviada sozinha). **Não enviar** — voltar ao Safari |
| 11 | Menu "⋯" → "Iniciar nova conversa" | Conversa limpa; a ValerIA volta a responder normalmente |
| 12 | Girar o iPhone (paisagem) e voltar | Chat continua legível; nada fica cortado |
| 13 | Menu "⋯" → "Apagar esta conversa" → confirmar | Aviso "Conversa apagada"; dá para começar outra |
| 14 | Menu "⋯" → "Política de privacidade" | Abre a política da loja em nova aba |

**Também anotar:** modelo do iPhone, versão do iOS (Ajustes → Geral → Sobre), horário do teste e se estava no Wi‑Fi ou 4G/5G.

**Não testar aqui:** pagamento, envio de mensagem no WhatsApp, recursos desligados (contato voluntário, cupons).

**Se algo falhar:** mande o print e o número do passo. O item 3 (teclado) e o 12 (rotação) são os mais sensíveis no iPhone e não aparecem na simulação de tela do computador.
