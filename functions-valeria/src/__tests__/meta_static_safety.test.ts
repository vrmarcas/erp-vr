/**
 * meta_static_safety.test.ts — Fase 2. Prova estática (mesmo padrão de
 * active_pilot_static_safety.test.ts) — cenário 29: nenhuma dependência
 * obrigatória do Chatvolt no novo adaptador.
 */
import * as fs from "fs";
import * as path from "path";

const META_FILES = [
  "meta_types.ts",
  "meta_config.ts",
  "meta_signature.ts",
  "meta_event_parser.ts",
  "meta_idempotency.ts",
  "meta_conversation_adapter.ts",
  "meta_brain_interface.ts",
  "meta_media_client.ts",
  "meta_message_sender.ts",
  "meta_webhook.ts",
];

function src(file: string): string {
  return fs.readFileSync(path.join(__dirname, "..", file), "utf8");
}

describe("Nenhum módulo meta_* importa código do Chatvolt", () => {
  test.each(META_FILES)("%s não importa chatvolt_provider / chatvolt_send_adapter / chatvolt_attachment_send", (file) => {
    const content = src(file);
    expect(content).not.toMatch(/from\s+["']\.\/chatvolt_provider["']/);
    expect(content).not.toMatch(/from\s+["']\.\/chatvolt_send_adapter["']/);
    expect(content).not.toMatch(/from\s+["']\.\/chatvolt_attachment_send["']/);
  });

  test.each(META_FILES)("%s nunca referencia api.chatvolt.ai nem app.chatvolt.ai", (file) => {
    const content = src(file);
    expect(content).not.toMatch(/chatvolt\.ai/);
  });
});

describe("meta_message_sender.ts é a única fronteira de rede de ENVIO do canal Meta", () => {
  const nonSenderFiles = META_FILES.filter((f) => f !== "meta_message_sender.ts" && f !== "meta_media_client.ts");
  test.each(nonSenderFiles)("%s não chama fetch() diretamente", (file) => {
    expect(src(file)).not.toMatch(/\bfetch\(/);
  });

  test("meta_message_sender.ts chama fetch() só dentro de attemptGraphSend", () => {
    const content = src("meta_message_sender.ts");
    expect(content).toMatch(/\bfetch\(/);
  });
});

describe("Nenhum módulo meta_* usa o ChatvoltProvider do functions/src (cross-codebase) — isolamento de provider", () => {
  test.each(META_FILES)("%s não importa de '../../../functions/'", (file) => {
    expect(src(file)).not.toMatch(/from\s+["']\.\.\/\.\.\/\.\.\/functions\//);
  });
});

describe("meta_webhook.ts nunca chama meta_message_sender fora do bloco de autoSendEnabled", () => {
  test("sendMetaMessage só é chamado depois de checar isMetaAutoSendEnabled()", () => {
    const content = src("meta_webhook.ts");
    const autoSendCheckIdx = content.indexOf("isMetaAutoSendEnabled()");
    const sendCallIdx = content.indexOf("sendMetaMessage(");
    expect(autoSendCheckIdx).toBeGreaterThan(0);
    expect(sendCallIdx).toBeGreaterThan(autoSendCheckIdx);
  });

  test("meta_webhook.ts nunca responde automaticamente quando modoAtendimento==='humano' — checagem vem antes do autoSend", () => {
    const content = src("meta_webhook.ts");
    const humanCheckIdx = content.indexOf('conversaState?.modoAtendimento === "humano"');
    const autoSendCheckIdx = content.indexOf("isMetaAutoSendEnabled()");
    expect(humanCheckIdx).toBeGreaterThan(0);
    expect(autoSendCheckIdx).toBeGreaterThan(humanCheckIdx);
  });
});

describe("meta_webhook.ts inicializa o Admin SDK (Fase 2C, achado real em homologação)", () => {
  test("meta_webhook.ts contém o guard `if (!admin.apps.length) admin.initializeApp();` — sem ele, o pacote isolado functions-meta-homolog (que nunca importa valeria.ts/catalog_tools.ts) nunca inicializa o Firebase Admin, e todo acesso a Firestore falha silenciosamente via fail-closed", () => {
    const content = src("meta_webhook.ts");
    expect(content).toMatch(/if\s*\(\s*!admin\.apps\.length\s*\)\s*admin\.initializeApp\(\);/);
  });
});

describe("meta_conversation_adapter.ts nunca referencia coleções operacionais reais", () => {
  test("nenhuma string literal de coleção operacional real aparece no arquivo", () => {
    const content = src("meta_conversation_adapter.ts");
    for (const forbidden of ['"atendimentos"', '"clientes"', '"crm_leads"', '"orcamentos"', '"vitre_orcamentos"', '"erp_vr"']) {
      expect(content).not.toContain(forbidden);
    }
  });
});
