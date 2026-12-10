/**
 * inteligencia/dados_sinteticos.ts — conjunto SINTÉTICO e determinístico para homologar a Central de Inteligência.
 * Nenhuma linha vem de conversa real. Todo registro é marcado como sintético.
 */
import type { ConversaInsumo } from "./insights_core";
import type { AtendimentoResumo, ItemRetencao } from "./retencao_historico_core";

export const CATEGORIAS_CATALOGO_SINTETICAS = ["porta vinho", "organizador de maquiagem", "organizador de bonés", "bandeja", "quadro decorativo", "porta cápsulas"];

const rep = <T>(n: number, f: (i: number) => T) => Array.from({ length: n }, (_, i) => f(i));
const c = (o: Partial<ConversaInsumo>): ConversaInsumo => ({ falasVisitante: [], respostas: [], turnos: [], ...o });

export function conversasSinteticas(): ConversaInsumo[] {
  return [
    ...rep(14, (i) => c({ falasVisitante: ["Quero um organizador de maquiagem", i % 2 ? "Qual o prazo de entrega?" : "Achei caro, tem desconto?"], respostas: ["Separei duas opções."], adicionouCarrinho: i % 3 === 0 })),
    ...rep(9, (i) => c({ falasVisitante: ["Tem porta vinho para 12 garrafas?"], respostas: ["Não encontrei porta vinho para 12 garrafas."], turnos: [{ stopReason: "FINAL_TEXT", durationMs: i % 2 ? 9500 : 4000 }] })),
    ...rep(8, () => c({ falasVisitante: ["Vocês fazem com o logo da minha empresa?", "Seriam 50 unidades para brinde"], respostas: ["A equipe avalia pedidos personalizados."], encaminhadoWhatsapp: true })),
    ...rep(7, (i) => c({ falasVisitante: ["Preciso de um organizador de bonés", i % 2 ? "Muito pequeno, não cabe minha coleção" : "Em quantas vezes posso pagar?"], respostas: ["O Asti mede 29 × 8 × 5 cm."] })),
    ...rep(6, () => c({ falasVisitante: ["E se eu quiser trocar?"], respostas: ["Você pode solicitar em até 7 dias."], encaminhadoHumano: true, turnos: [{ tools: ["solicitar_atendimento_humano:NOT_NEEDED"] }] })),
    ...rep(5, () => c({ falasVisitante: ["Como limpar o acrílico sem riscar?"], respostas: ["Use pano macio e sabão neutro."] })),
    ...rep(4, () => c({ falasVisitante: ["Tem bandeja na cor fumê?"], respostas: ["A bandeja Lille é transparente."], turnos: [{ stopReason: "PROVIDER_ERROR", durationMs: 30000 }] })),
    ...rep(3, () => c({ falasVisitante: ["Quero uma luminária de acrílico"], respostas: ["Não encontrei luminária no catálogo."] })),
    c({ isTeste: true, falasVisitante: ["teste interno"] }),
    c({ apagada: true, falasVisitante: ["conversa apagada pelo visitante"] }),
  ];
}

export function atendimentosSinteticos(now: number): Array<AtendimentoResumo & { encerradoEm?: number | null }> {
  const d = 86400e3;
  return [
    ...rep(12, (i) => ({ id: `syn_a${i}`, createdAt: now - (i + 1) * d, status: "aberto" })),
    ...rep(20, (i) => ({ id: `syn_e${i}`, createdAt: now - (i + 5) * d, status: "resolvido", resolvidoEm: now - (i + 2) * d })),
    ...rep(9, (i) => ({ id: `syn_r${i}`, createdAt: now - (60 + i * 25) * d, status: "resolvido", resolvidoEm: now - (40 + i * 25) * d })),
    ...rep(3, (i) => ({ id: `syn_x${i}`, createdAt: now - (i + 3) * d, status: "resolvido", excluidoPeloVisitanteEm: now - i * d })),
  ];
}

export function itensRetencaoSinteticos(now: number): ItemRetencao[] {
  const d = 86400e3;
  return [
    ...atendimentosSinteticos(now).map((a) => ({ colecao: "atendimentos", id: a.id, createdAt: a.createdAt, encerradoEm: a.status === "resolvido" ? (a.resolvidoEm ?? null) : null })),
    ...rep(40, (i) => ({ colecao: "valeria_web_turn_traces", id: `syn_t${i}`, createdAt: now - i * 4 * d })),
    ...rep(30, (i) => ({ colecao: "valeria_web_events", id: `syn_ev${i}`, createdAt: now - i * 20 * d })),
    ...rep(5, (i) => ({ colecao: "atendimentos", id: `syn_teste${i}`, createdAt: now - (i * 3 + 1) * d, isTeste: true })),
  ];
}
