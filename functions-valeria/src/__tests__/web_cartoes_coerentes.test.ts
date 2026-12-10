/** Coerência texto × cartões (2026-12-10). */
import { coherentCards } from "../web_channel/vitre_web_tools";
const C = (productId: string, title: string) => ({ productId, title });
const cesena = C("1", "Organizador de Maquiagem em Acrílico Cesena"), ancona = C("2", "Organizador de Maquiagem Ancona em Acrílico"), matera = C("3", "Potes Organizadores em Acrílico Matera");
describe("cartões só para produtos citados na resposta", () => {
  test("nome curto distintivo basta ('o Cesena')", () => expect(coherentCards([cesena, ancona], "Eu recomendo o Cesena para a penteadeira.")).toEqual([cesena]));
  test("complemento não citado some", () => expect(coherentCards([matera, cesena], "Recomendo o **Cesena**: tem gavetas e nichos.")).toEqual([cesena]));
  test("complemento citado fica", () => expect(coherentCards([cesena, matera], "O Cesena combina com os potes Matera.")).toEqual([cesena, matera]));
  test("palavra genérica sozinha não puxa cartão", () => expect(coherentCards([cesena, ancona], "Os organizadores de maquiagem são ótimos.")).toEqual([]));
  test("resposta genérica 'veja abaixo' mantém tudo", () => expect(coherentCards([cesena, matera], "Separei as opções abaixo.", true)).toEqual([cesena, matera]));
});
