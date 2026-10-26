/**
 * regression_case_comparison_parity.test.ts — Implantação Controlada,
 * Etapa 6L (2026-10-26), seção 2.
 *
 * A Hosting (`hosting-cia-interna/index.html`) é HTML estático sem
 * bundler — não pode importar `regression_case_comparison.ts`, só
 * replicar a lógica em JS vanilla (`compararExecucoesJs`). Esse teste
 * extrai o bloco de funções JS REAL do arquivo publicado (nunca uma
 * cópia colada manualmente, que divergiria em silêncio) e roda os MESMOS
 * vetores de teste contra as duas implementações, exigindo resultado
 * byte-a-byte idêntico — nunca permite que a Hosting fique desalinhada
 * com `regression_case_comparison.ts` sem o teste quebrar.
 */
import fs from "fs";
import path from "path";
import vm from "vm";
import { compararExecucoes, type ContextoCasoParaComparacao } from "../regression_case_comparison";
import type { ResultadoExecucaoCaso } from "../regression_case_runner";

function carregarCompararExecucoesJs(): (a: unknown, b: unknown, c: unknown, d: unknown) => unknown {
  const htmlPath = path.resolve(__dirname, "../../../hosting-cia-interna/index.html");
  const html = fs.readFileSync(htmlPath, "utf8");
  const inicio = html.indexOf("function contextosCompativeisParaComparacaoJs");
  const fim = html.indexOf("function labelStatusMelhoria");
  if (inicio === -1 || fim === -1 || fim <= inicio) {
    throw new Error("Não foi possível extrair o bloco compararExecucoesJs de hosting-cia-interna/index.html — a Hosting pode ter sido reestruturada; atualize este extrator junto.");
  }
  const bloco = html.slice(inicio, fim);
  const contexto: { compararExecucoesJs?: (a: unknown, b: unknown, c: unknown, d: unknown) => unknown } = {};
  vm.createContext(contexto);
  vm.runInContext(`${bloco}\nthis.compararExecucoesJs = compararExecucoesJs;`, contexto);
  if (typeof contexto.compararExecucoesJs !== "function") {
    throw new Error("compararExecucoesJs não foi extraída corretamente do Hosting.");
  }
  return contexto.compararExecucoesJs;
}

function contexto(overrides: Partial<ContextoCasoParaComparacao> = {}): ContextoCasoParaComparacao {
  return { categoria: "repetiu_pergunta", mensagemQueMotivouResposta: "Uma placa de acrílico com 35 x 40 cm", contextoAnterior: null, ...overrides };
}

function exec(overrides: Partial<ResultadoExecucaoCaso> = {}): ResultadoExecucaoCaso {
  return {
    statusGeral: "nao_testado",
    camadas: [{ camada: "linguagem_requer_revisao_humana", status: "nao_aplicavel_requer_llm_real", detalhe: "..." }],
    executadoEm: 1700000000000,
    versaoMotor: "6L-2026-10-26",
    ...overrides,
  };
}

describe("Paridade TS × Hosting (JS) — compararExecucoes", () => {
  const compararExecucoesJs = carregarCompararExecucoesJs();

  const vetores: Array<{ nome: string; a: ContextoCasoParaComparacao; execA: ResultadoExecucaoCaso; b: ContextoCasoParaComparacao; execB: ResultadoExecucaoCaso }> = [
    {
      nome: "mesma versão + falhou→passou (instabilidade)",
      a: contexto(),
      execA: exec({ statusGeral: "falhou", versaoMotor: "6L", camadas: [{ camada: "backend_deterministico", status: "falhou", detalhe: "..." }] }),
      b: contexto(),
      execB: exec({ statusGeral: "passou", versaoMotor: "6L", camadas: [{ camada: "backend_deterministico", status: "passou", detalhe: "..." }] }),
    },
    {
      nome: "versões diferentes conhecidas + falhou→passou (diferença observada)",
      a: contexto(),
      execA: exec({ statusGeral: "falhou", versaoMotor: "6I", camadas: [{ camada: "backend_deterministico", status: "falhou", detalhe: "..." }] }),
      b: contexto(),
      execB: exec({ statusGeral: "passou", versaoMotor: "6J", camadas: [{ camada: "backend_deterministico", status: "passou", detalhe: "..." }] }),
    },
    {
      nome: "versão desconhecida de um lado",
      a: contexto(),
      execA: { statusGeral: "falhou", camadas: [{ camada: "backend_deterministico", status: "falhou", detalhe: "..." }], executadoEm: 1 } as unknown as ResultadoExecucaoCaso,
      b: contexto(),
      execB: exec({ statusGeral: "passou", camadas: [{ camada: "backend_deterministico", status: "passou", detalhe: "..." }] }),
    },
    {
      nome: "sem mudança (falhou em ambas)",
      a: contexto(),
      execA: exec({ statusGeral: "falhou", versaoMotor: "6I", camadas: [{ camada: "backend_deterministico", status: "falhou", detalhe: "..." }] }),
      b: contexto(),
      execB: exec({ statusGeral: "falhou", versaoMotor: "6J", camadas: [{ camada: "backend_deterministico", status: "falhou", detalhe: "..." }] }),
    },
    {
      nome: "contextos incompatíveis (categoria diferente)",
      a: contexto({ categoria: "repetiu_pergunta" }),
      execA: exec({ statusGeral: "falhou", camadas: [{ camada: "backend_deterministico", status: "falhou", detalhe: "..." }] }),
      b: contexto({ categoria: "alterou_dado_confirmado" }),
      execB: exec({ statusGeral: "passou", camadas: [{ camada: "backend_deterministico", status: "passou", detalhe: "..." }] }),
    },
    {
      nome: "camada ausente de um lado (inconclusivo)",
      a: contexto(),
      execA: exec({ statusGeral: "passou", camadas: [{ camada: "backend_deterministico", status: "passou", detalhe: "..." }] }),
      b: contexto(),
      execB: exec({
        statusGeral: "passou",
        camadas: [
          { camada: "backend_deterministico", status: "passou", detalhe: "..." },
          { camada: "contrato_ferramentas", status: "passou", detalhe: "..." },
        ],
      }),
    },
    {
      nome: "camada inconclusivo_requer_mais_contexto de um lado",
      a: contexto(),
      execA: exec({ statusGeral: "nao_testado", versaoMotor: "6I", camadas: [{ camada: "backend_deterministico", status: "inconclusivo_requer_mais_contexto", detalhe: "..." }] }),
      b: contexto(),
      execB: exec({ statusGeral: "passou", versaoMotor: "6J", camadas: [{ camada: "backend_deterministico", status: "passou", detalhe: "..." }] }),
    },
  ];

  test.each(vetores)("$nome — TS e JS produzem o mesmo veredito", ({ a, execA, b, execB }) => {
    const resultadoTs = compararExecucoes(a, execA, b, execB);
    const resultadoJs = compararExecucoesJs(a, execA, b, execB);
    expect(resultadoJs).toEqual(resultadoTs);
  });
});
