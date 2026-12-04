/**
 * reconcile_homolog_historico_mensagens.js — "Operação Valéria", rodada
 * "corrigir estado do painel e recuperar histórico Meta" (2026-12-04).
 *
 * Reconciliação ÚNICA e pontual, autorizada exclusivamente para o
 * atendimento de teste sintético do Gabriel em `erp-vrmarcas-homolog`.
 * Copia as mensagens históricas já existentes na FONTE DE VERDADE real
 * (`valeria_meta_homolog_conversas/{conversaId}/mensagens`) para a
 * projeção que o painel exibe (`atendimentos/{atendimentoId}/mensagens`),
 * no MESMO formato que `recordInboundMessageOnRealAtendimento`/
 * `recordOutboundMessageOnRealAtendimento` (meta_identity_bridge.ts) já
 * usam no caminho em tempo real — nunca inventa um formato novo.
 *
 * Motivo de NUNCA reaproveitar diretamente aquelas duas funções aqui:
 * ambas gravam `createdAt: Date.now()` (o instante da CHAMADA), que é a
 * semântica correta em tempo real (quando a mensagem acabou de chegar/
 * sair), mas corromperia a ordem cronológica se usado para uma migração
 * de histórico — aqui, `createdAt` do documento de destino é SEMPRE o
 * `createdAt`/`timestampMs` ORIGINAL já persistido na fonte de verdade,
 * nunca o instante em que este script roda.
 *
 * Nunca escreve na coleção de origem (só leitura lá). Nunca toca
 * `modoAtendimento`/`resolvido`/`travaHumanaPermanente`/qualquer campo de
 * bloqueio da IA. Nunca gera um id novo — usa sempre o `externalMessageId`
 * real (wamid) como id do documento de destino, para que rodar este
 * script 2x produza exatamente o mesmo resultado (idempotente de
 * verdade), e para nunca sobrescrever um documento existente cujo
 * conteúdo DIVIRJA do que seria escrito agora (nesse caso, pula e
 * registra como conflito — nunca força).
 *
 * Uso:
 *   node scripts/reconcile_homolog_historico_mensagens.js --dry-run   (padrão)
 *   node scripts/reconcile_homolog_historico_mensagens.js --execute
 *
 * Projeto SEMPRE `erp-vrmarcas-homolog` (hardcoded) — nunca aceita
 * projectId por parâmetro, para nunca correr o risco de apontar para
 * produção por engano.
 */
const admin = require("firebase-admin");
admin.initializeApp({ projectId: "erp-vrmarcas-homolog" });
const db = admin.firestore();

// Hardcoded — exclusivo do atendimento de teste sintético desta rodada.
// Nunca um padrão genérico que poderia alcançar outro atendimento.
const PHONE_NUMBER_ID = "1422716937597859";
const FROM = "556299396135";
const CONVERSA_ID = `${PHONE_NUMBER_ID}__${FROM}`;
const ATENDIMENTO_ID_ESPERADO = "meta_cmmmk6oqi02hmlcxugbddv62q__1422716937597859__556299396135";
const ORGANIZATION_ID = "cmmmk6oqi02hmlcxugbddv62q";

const EXECUTE = process.argv.includes("--execute");

function destDocFromSource(atendimentoId, msg) {
  const base = {
    id: msg.externalMessageId,
    atendimentoId,
    providerMessageId: msg.externalMessageId,
    idempotencyKey: msg.idempotencyKey || msg.externalMessageId,
    text: msg.text ?? null,
    deliveryStatus: "sent",
    provider: "meta",
    createdAt: msg.createdAt ?? msg.timestampMs, // ORIGINAL — nunca Date.now().
  };
  if (msg.direction === "inbound") {
    return {
      ...base,
      actorType: "customer",
      actorId: null,
      actorName: null,
      attachments: msg.mediaRef ? [msg.mediaRef] : [],
    };
  }
  // outbound
  return {
    ...base,
    actorType: msg.origem === "humano" ? "human" : "valeria",
    actorId: null,
    actorName: null,
    attachments: [],
    promptVersion: null,
    model: null,
    executionId: null,
    entregaReal: false,
  };
}

function sameContent(a, b) {
  // Compara só os campos que este script controla — nunca campos que
  // outro caminho (tempo real) possa legitimamente ter adicionado depois
  // (ex. deliveryStatus atualizado por markOutboundMessageDeliveryStatus).
  const keys = ["id", "atendimentoId", "providerMessageId", "text", "actorType", "createdAt"];
  return keys.every((k) => JSON.stringify(a[k]) === JSON.stringify(b[k]));
}

async function main() {
  console.log(`Modo: ${EXECUTE ? "EXECUÇÃO REAL" : "DRY-RUN (nenhuma escrita)"}`);

  // 1. Validação do vínculo conversa <-> atendimento — nunca confia em um
  // id fixo sem reconferir contra a ponte de identidade real.
  const bridgeId = `${ORGANIZATION_ID}__${PHONE_NUMBER_ID}__${FROM}`;
  const bridgeSnap = await db.collection("meta_identity_bridges").doc(bridgeId).get();
  if (!bridgeSnap.exists) {
    console.error(`ABORTADO: ponte de identidade ${bridgeId} não existe — nunca migra sem confirmar o atendimentoId real.`);
    process.exit(1);
  }
  const atendimentoId = bridgeSnap.data().atendimentoId;
  if (atendimentoId !== ATENDIMENTO_ID_ESPERADO) {
    console.error(`ABORTADO: atendimentoId resolvido (${atendimentoId}) diverge do esperado (${ATENDIMENTO_ID_ESPERADO}) — nunca migra sob incerteza.`);
    process.exit(1);
  }
  const atdSnap = await db.collection("atendimentos").doc(atendimentoId).get();
  if (!atdSnap.exists || atdSnap.data().providerConversationId !== CONVERSA_ID) {
    console.error("ABORTADO: atendimento real não encontrado ou providerConversationId diverge — nunca migra sob incerteza.");
    process.exit(1);
  }
  console.log(`Vínculo confirmado: conversaId=${CONVERSA_ID} -> atendimentoId=${atendimentoId}`);

  // 2. Leitura da origem (só leitura — nunca escreve nesta coleção).
  const sourceSnap = await db
    .collection("valeria_meta_homolog_conversas")
    .doc(CONVERSA_ID)
    .collection("mensagens")
    .orderBy("timestampMs", "asc")
    .get();
  console.log(`Mensagens elegíveis na fonte de verdade: ${sourceSnap.size}`);

  const destCol = db.collection("atendimentos").doc(atendimentoId).collection("mensagens");

  let toInsert = 0;
  let alreadyIdentical = 0;
  let conflicts = 0;
  let failedWrites = 0;
  let latestTimestampMs = null;
  let latestText = null;

  // Cada mensagem é tratada de forma independente — uma falha (conflito OU
  // erro de escrita) em UMA mensagem nunca impede as demais de serem
  // processadas ("falha parcial" nunca derruba o lote inteiro).
  for (const doc of sourceSnap.docs) {
    const msg = doc.data();
    const destId = msg.externalMessageId;
    const destDoc = destDocFromSource(atendimentoId, msg);
    const existing = await destCol.doc(destId).get();

    console.log(
      `- ${destId} | ${msg.direction}/${msg.origem || "-"} | ${new Date(msg.timestampMs).toISOString()} | ` +
        `existe_na_projeção=${existing.exists} | texto="${(msg.text || "").slice(0, 50)}"`
    );

    if (existing.exists) {
      if (sameContent(existing.data(), destDoc)) {
        alreadyIdentical++;
      } else {
        conflicts++;
        console.warn(`  CONFLITO: documento já existe com dados diferentes — nunca sobrescrito. existente=${JSON.stringify(existing.data())}`);
      }
      continue;
    }

    if (EXECUTE) {
      try {
        await destCol.doc(destId).set(destDoc, { merge: false });
        toInsert++;
        if (latestTimestampMs === null || msg.timestampMs > latestTimestampMs) {
          latestTimestampMs = msg.timestampMs;
          latestText = msg.text ?? latestText;
        }
      } catch (e) {
        failedWrites++;
        console.error(`  FALHA DE ESCRITA (isolada — demais mensagens continuam): ${e.message}`);
      }
    } else {
      toInsert++; // dry-run: só contagem, nunca escreve.
      if (latestTimestampMs === null || msg.timestampMs > latestTimestampMs) {
        latestTimestampMs = msg.timestampMs;
        latestText = msg.text ?? latestText;
      }
    }
  }

  console.log("---");
  console.log(
    `Resumo: elegíveis=${sourceSnap.size} inseridas=${EXECUTE ? toInsert : `${toInsert} (dry-run, não escritas)`} ` +
      `já_idênticas=${alreadyIdentical} conflitos=${conflicts} falhas_de_escrita=${failedWrites}`
  );

  if (conflicts > 0 || failedWrites > 0) {
    console.error("ATENÇÃO: há conflitos e/ou falhas de escrita — as mensagens elegíveis sem problema já foram inseridas; decisão humana necessária para o restante.");
    process.exit(2);
  }

  if (EXECUTE && toInsert > 0 && latestTimestampMs !== null) {
    // Só avança ultimaMensagem/ultimaInteracaoEm (metadados de exibição,
    // nunca modoAtendimento/resolvido/travaHumanaPermanente) — e só para
    // frente, nunca regredindo um valor já mais recente de uma atividade
    // posterior real.
    const current = atdSnap.data();
    if (!current.ultimaInteracaoEm || latestTimestampMs > current.ultimaInteracaoEm) {
      await db.collection("atendimentos").doc(atendimentoId).set(
        { ultimaMensagem: latestText, ultimaInteracaoEm: latestTimestampMs, updatedAt: Date.now() },
        { merge: true }
      );
      console.log("ultimaMensagem/ultimaInteracaoEm avançados para refletir a mensagem histórica mais recente migrada.");
    } else {
      console.log("ultimaMensagem/ultimaInteracaoEm já mais recentes que o histórico migrado — não alterados.");
    }
  }

  process.exit(0);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
