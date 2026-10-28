/**
 * pre_orcamento_contract.ts — Etapa 9H (2026-10-27).
 *
 * Contrato ESTRUTURADO e UNIFICADO de uma solicitação comercial
 * preparada pela Valéria — NUNCA um terceiro motor de orçamento, nunca
 * um formato que substitui `vitre_orcamentos`/`erp_vr/orcamentos`. É só
 * uma camada de LEITURA/representação que referencia os registros reais
 * já criados por esses dois sistemas (ver `pre_orcamento_aggregator.ts`).
 *
 * Mesmo princípio já usado em toda esta engenharia: aceita MÚLTIPLOS
 * itens de modalidades diferentes na mesma solicitação, mas NUNCA força
 * os dois motores de orçamento a compartilhar armazenamento — cada item
 * continua sendo persistido pelo sistema real da sua própria modalidade
 * (seção 2 do pedido, explícito).
 *
 * ACHADO DA AUDITORIA (VALÉRIA + ERP, 2026-10-27): `vitre_orcamentos` e
 * `erp_vr/orcamentos` vivem hoje em projetos/ambientes potencialmente
 * DIFERENTES do projeto da Central (`erp-vrmarcas-cia-interna`) — nunca
 * presumir que uma coleção com o mesmo nome é compartilhada entre
 * projetos Firebase diferentes. Por isso este contrato também carrega
 * `origemProjeto`/`origemAmbiente` explícitos — nunca implícitos.
 */

export type ModalidadeItem = "pronto" | "personalizado";

export type StatusRevisao =
  | "EM_PREENCHIMENTO_VALERIA" // IA ainda está coletando dados, nenhum rascunho real criado ainda
  | "AGUARDANDO_REVISAO" // rascunho(s) real(is) já criado(s) nos sistemas existentes, ninguém assumiu ainda
  | "EM_REVISAO" // um vendedor já assumiu (ver PreOrcamentoRevisao.assumidoPorUid)
  | "REVISADO"; // revisão humana concluída — a partir daqui a Valéria NUNCA mais escreve neste registro

/** Dado cadastral do cliente — só o que já foi CONFIRMADO, nunca um palpite. */
export interface DadosClienteConfirmados {
  clienteId: string | null; // null = ainda não resolvido/criado
  nome: string | null;
  telefone: string; // sempre a origem confiável do canal (ver client_identification_mvp.ts) — nunca opcional
  email: string | null;
  cpfCnpj: string | null; // só preenchido quando efetivamente solicitado e autorizado (seção 5 do pedido)
  cidade: string | null;
  /** true só quando o cadastro é um registro PROVISÓRIO (ver client_identification_mvp.ts), nunca o cadastro oficial do ERP. */
  provisorio: boolean;
}

export interface PreOrcamentoItemPronto {
  modalidade: "pronto";
  sku: string;
  vitreProductId: string;
  nomeProduto: string;
  tamanho: string | null;
  variacao: string | null;
  quantidade: number;
  precoReferenciaSnapshot: number | null; // nunca o preço final comunicado ao cliente — só referência interna
  /** id do rascunho REAL em vitre_orcamentos (ou equivalente do ambiente de teste) — null até ser criado. */
  vitreOrcamentoRefId: string | null;
}

export interface PreOrcamentoItemPersonalizado {
  modalidade: "personalizado";
  categoriaComercial: "caixa" | "placa" | "trofeu";
  materialSolicitado: string | null; // texto literal do cliente
  materialValidado: string | null; // matKey REAL, só se encontrado no catálogo — nunca inventado
  espessuraMm: number | null;
  comprimentoMm: number | null;
  larguraMm: number | null;
  alturaMm: number | null;
  quantidade: number | null;
  finalidadeUso: string | null;
  arteRecebida: boolean | null;
  arteEhProdutiva: boolean | null;
  referenciaVisual: string | null;
  solicitacoesEspeciais: string[]; // gravação, acabamento, montagem, desconto, etc. — nunca precificadas automaticamente
  /** id do rascunho REAL em erp_vr/orcamentos (ou equivalente do ambiente de teste) — null até ser criado. */
  customOrcamentoRefId: string | null;
}

export type PreOrcamentoItem = PreOrcamentoItemPronto | PreOrcamentoItemPersonalizado;

export interface PreOrcamentoRevisao {
  status: StatusRevisao;
  assumidoPorUid: string | null;
  assumidoEm: number | null;
  revisadoEm: number | null;
  /** incrementado a CADA escrita (Valéria ou humana) — usado para detectar conflito/sobrescrita (seção 7 do pedido). */
  versao: number;
}

export interface PreOrcamento {
  /** Identificador único deste registro agregado — nunca o id de nenhum dos sistemas reais (evita confusão de ownership). */
  preOrcamentoId: string;
  atendimentoId: string;
  conversationId: string;
  organizationId: string;
  cliente: DadosClienteConfirmados;
  itens: PreOrcamentoItem[];
  pendencias: string[]; // campos que a Valéria sabe que ainda faltam, nunca inferidos silenciosamente
  naoValidados: string[]; // dados que o cliente informou mas o backend não confirmou (ex.: material sem catálogo)
  origem: "valeria";
  origemAmbiente: "homologacao" | "producao" | "teste_local"; // nunca implícito — ver nota de topo
  revisao: PreOrcamentoRevisao;
  createdAt: number;
  updatedAt: number;
}

/** Entrada mínima para começar/atualizar um PreOrcamento — nunca aceita campos de preço final/aprovação. */
export interface PreOrcamentoUpsertInput {
  atendimentoId: string;
  conversationId: string;
  organizationId: string;
  cliente: DadosClienteConfirmados;
  itens: PreOrcamentoItem[];
  pendencias?: string[];
  naoValidados?: string[];
  origemAmbiente: PreOrcamento["origemAmbiente"];
}
