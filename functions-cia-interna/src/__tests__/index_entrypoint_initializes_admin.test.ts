/**
 * index_entrypoint_initializes_admin.test.ts — Implantação Controlada,
 * Etapa 5Q (2026-10-23).
 *
 * ACHADO REAL: as 3 Functions publicadas falharam em produção com
 * `FirebaseAppError: The default Firebase app does not exist` — nenhum
 * teste existente pegou isso porque todos chamam `admin.initializeApp()`
 * no próprio `beforeAll`, mascarando a ausência dessa chamada no
 * entrypoint real (`index.ts`). Este teste existe especificamente para
 * nunca deixar essa classe de bug voltar: roda num processo Jest
 * ISOLADO (`testEnvironment` próprio via `jest.resetModules` +
 * `beforeAll` que NÃO chama `admin.initializeApp()`), exatamente como o
 * runtime real do Cloud Functions — só `require("../index")` deveria
 * bastar para a função funcionar.
 */
describe("index.ts (entrypoint real) inicializa o Admin SDK por conta própria", () => {
  test("ciaRegistrarFeedback funciona sem NENHUMA chamada externa a admin.initializeApp()", async () => {
    jest.resetModules();
    const admin = require("firebase-admin");
    // Pré-condição do teste: garante que NENHUM app já foi inicializado
    // por outro teste nesta mesma suíte (processo Jest isolado por
    // arquivo, mas reforça a intenção explicitamente).
    expect(admin.apps.length).toBe(0);

    const { ciaRegistrarFeedback } = require("../index");
    // Se o entrypoint não chamar admin.initializeApp(), isso lança
    // FirebaseAppError("app/no-app") ANTES de qualquer erro de negócio
    // — a mesma falha vista em produção na Etapa 5Q.
    await expect(
      ciaRegistrarFeedback.run(
        { atendimentoId: "x", mensagemId: "y", resultado: "adequada" },
        { auth: { uid: "uid_inexistente_de_proposito", token: { role: "master" } } }
      )
    ).rejects.toMatchObject({ code: "permission-denied" }); // erro de NEGÓCIO (uid sem cadastro) — nunca app/no-app.
  });
});
