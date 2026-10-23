/**
 * environment_guard.ts — Fase 3.1A (2026-10-21).
 *
 * Fonte ÚNICA de verdade sobre "em que projeto Firebase este processo está
 * rodando" — criado depois de um achado real da Fase 3.0: `human_handoff.ts`
 * tem um endpoint de produção HARDCODED, e o projeto "atual" do `gcloud`
 * neste ambiente de desenvolvimento é `erp-vrmarcas` (produção), não
 * homologação. Qualquer reutilização em processo de ferramentas comerciais
 * pelo futuro cérebro da Valéria precisa de uma checagem de ambiente que
 * NUNCA dependa de: (a) o projeto padrão do `gcloud`/ADC do desenvolvedor,
 * (b) um parâmetro fornecido pelo LLM ou pelo chamador, (c) uma suposição
 * silenciosa. Falha sempre fechada (BLOQUEIA) quando o ambiente não pode
 * ser determinado com certeza.
 *
 * Ordem de resolução (determinística, nunca consulta `gcloud` nem rede):
 *   1. `admin.app().options.projectId` — só populado quando o app foi
 *      inicializado com `projectId` EXPLÍCITO (`admin.initializeApp({
 *      projectId: ... })`). É o sinal mais confiável quando presente.
 *   2. `process.env.GCLOUD_PROJECT` — Cloud Functions Gen 1 injeta isso
 *      automaticamente no ambiente real de execução (confirmado no
 *      deploy real da Fase 2C/2D); scripts locais também podem setá-lo
 *      explicitamente.
 *   3. `process.env.GOOGLE_CLOUD_PROJECT` — equivalente, algumas
 *      ferramentas usam este nome.
 *   4. `process.env.FIREBASE_CONFIG` (JSON) — presente em Cloud Functions
 *      deployadas (`{"projectId":"...", ...}`), confirmado no log real do
 *      deploy da Fase 2C.
 *   5. Nenhum dos anteriores → **INDETERMINADO** (nunca "produção" por
 *      omissão, nunca "homologação" por otimismo).
 *
 * Nunca lê `gcloud config get-value project` nem nenhuma outra fonte
 * ambiental implícita — só o que o próprio processo Node já tem declarado.
 */
import * as admin from "firebase-admin";

export const PRODUCTION_PROJECT_ID = "erp-vrmarcas";
export const HOMOLOG_PROJECT_ID = "erp-vrmarcas-homolog";

export type RuntimeEnvironment = "production" | "homologacao" | "indeterminado";

/** Projetos demo (`demo-*`) só contam como homologação quando o Firestore Emulator está realmente ativo — nunca em produção, nunca por engano (um projeto `demo-*` fora do emulador nunca alcança nenhum GCP real, mas também não deve ser tratado como "produção" nem travar silenciosamente como homologação sem essa segunda condição). */
function isDemoEmulatorProject(projectId: string): boolean {
  return projectId.startsWith("demo-") && !!process.env.FIRESTORE_EMULATOR_HOST;
}

function classifyProjectId(projectId: string | null | undefined): RuntimeEnvironment {
  if (!projectId) return "indeterminado";
  if (projectId === PRODUCTION_PROJECT_ID) return "production";
  if (projectId === HOMOLOG_PROJECT_ID) return "homologacao";
  if (isDemoEmulatorProject(projectId)) return "homologacao";
  return "indeterminado";
}

function readFirebaseConfigProjectId(): string | null {
  const raw = process.env.FIREBASE_CONFIG;
  if (!raw) return null;
  try {
    const parsed = JSON.parse(raw) as { projectId?: string };
    return parsed.projectId ?? null;
  } catch {
    return null;
  }
}

/**
 * Resolve o `projectId` cru (antes de classificar) — exportado separado de
 * `resolveRuntimeEnvironment` para que os testes possam provar CADA fonte
 * de sinal isoladamente, e para detectar INCONSISTÊNCIA entre fontes (ver
 * `resolveRuntimeEnvironment`).
 */
export function resolveRawProjectIdSignals(): { fromAdminApp: string | null; fromGcloudProjectEnv: string | null; fromGoogleCloudProjectEnv: string | null; fromFirebaseConfigEnv: string | null } {
  let fromAdminApp: string | null = null;
  try {
    if (admin.apps.length > 0) {
      fromAdminApp = admin.app().options.projectId ?? null;
    }
  } catch {
    fromAdminApp = null;
  }
  return {
    fromAdminApp,
    fromGcloudProjectEnv: process.env.GCLOUD_PROJECT ?? null,
    fromGoogleCloudProjectEnv: process.env.GOOGLE_CLOUD_PROJECT ?? null,
    fromFirebaseConfigEnv: readFirebaseConfigProjectId(),
  };
}

/**
 * Decisão pura a partir dos sinais já coletados — testável sem
 * `admin`/`process.env` reais. Nunca escolhe "produção" por ausência de
 * sinal; só escolhe uma classificação quando TODOS os sinais presentes
 * (não nulos) concordam entre si — sinais conflitantes são tratados como
 * INDETERMINADO, nunca resolvidos "na dúvida" para um dos dois lados.
 */
export function computeRuntimeEnvironment(signals: {
  fromAdminApp: string | null;
  fromGcloudProjectEnv: string | null;
  fromGoogleCloudProjectEnv: string | null;
  fromFirebaseConfigEnv: string | null;
}): RuntimeEnvironment {
  const presentes = [signals.fromAdminApp, signals.fromGcloudProjectEnv, signals.fromGoogleCloudProjectEnv, signals.fromFirebaseConfigEnv].filter(
    (v): v is string => !!v
  );
  if (presentes.length === 0) return "indeterminado";

  const distintos = new Set(presentes);
  if (distintos.size > 1) {
    // Sinais presentes mas DIVERGENTES (ex.: admin inicializado para um
    // projeto, variável de ambiente apontando para outro) — nunca escolher
    // um lado por prioridade; é exatamente o cenário "inconsistente" que
    // deve falhar fechado.
    return "indeterminado";
  }

  return classifyProjectId(presentes[0]);
}

/** Ponto de entrada real (lê `admin`/`process.env` de verdade). */
export function resolveRuntimeEnvironment(): RuntimeEnvironment {
  return computeRuntimeEnvironment(resolveRawProjectIdSignals());
}

/**
 * Log de tentativa bloqueada — NUNCA inclui payload de negócio (texto de
 * cliente, telefone, conversationId completo), só metadados técnicos
 * suficientes para investigar.
 */
export function logBlockedAttempt(operation: string, reason: string): void {
  console.warn(`[environment_guard] BLOQUEADO — operação="${operation}" motivo="${reason}"`);
}

/**
 * Guarda de uso obrigatório antes de QUALQUER operação EXTERNAL_EFFECT
 * (ver commercial_tools_classification.ts). Lança uma exceção — nunca
 * devolve um valor "quase certo" — para que o chamador seja forçado a
 * tratar o bloqueio explicitamente (nunca ignorado silenciosamente).
 */
export function assertEnvironmentForExternalEffect(operation: string): RuntimeEnvironment {
  const env = resolveRuntimeEnvironment();
  if (env === "indeterminado") {
    logBlockedAttempt(operation, "AMBIENTE_INDETERMINADO");
    throw new Error(`BLOQUEADO: ambiente indeterminado para operação de efeito externo "${operation}".`);
  }
  return env;
}

/**
 * Fase 3.7K, seção 4 — guarda MAIS ESTRITA que `assertEnvironmentForExternalEffect`:
 * exige não só "homologacao" (que também aceita `HOMOLOG_PROJECT_ID` real,
 * `erp-vrmarcas-homolog`, um projeto GCP de verdade), mas especificamente
 * um `projectId` `demo-*` RODANDO SOB O FIRESTORE EMULATOR — nunca nenhum
 * projeto GCP real, mesmo de homologação. Uso exclusivo da simulação
 * local da Central de Inteligência (`cia_local_simulation.ts`), que o
 * pedido exige rodar "exclusivamente em ambiente de emuladores".
 */
export function assertStrictEmulatorEnvironment(operation: string): void {
  const signals = resolveRawProjectIdSignals();
  const presentes = [signals.fromAdminApp, signals.fromGcloudProjectEnv, signals.fromGoogleCloudProjectEnv, signals.fromFirebaseConfigEnv].filter(
    (v): v is string => !!v
  );
  const distintos = new Set(presentes);
  const projectId = distintos.size === 1 ? presentes[0] : null;
  const ok = !!projectId && isDemoEmulatorProject(projectId);
  if (!ok) {
    logBlockedAttempt(operation, "NAO_E_AMBIENTE_DE_EMULADOR_ESTRITO");
    throw new Error(`BLOQUEADO: operação "${operation}" exige rodar exclusivamente sob o Firestore Emulator (projectId demo-* + FIRESTORE_EMULATOR_HOST) — nunca em nenhum projeto GCP real, mesmo de homologação.`);
  }
}
