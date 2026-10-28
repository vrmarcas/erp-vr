/**
 * catalog_snapshot_validator.ts — Etapa 9G (2026-10-27).
 *
 * Validação PURA (sem I/O, sem Firestore) de um `CatalogSnapshot` antes de
 * qualquer conversão/escrita. Fail-closed por desenho (mesmo princípio já
 * usado em `resolveMaterialId`/`catalog.ts::validateCatalogConfig`): um
 * único erro estrutural invalida o snapshot INTEIRO — nunca aplica
 * correção silenciosa em nome, preço ou referência (seção 2 do pedido).
 * Quem chama decide o que fazer com os `issues` — este módulo nunca
 * grava nada.
 */
import type { CatalogSnapshot, SnapshotMaterial, SnapshotProduto, SnapshotCatalogo } from "./catalog_snapshot_schema";
import { CATEGORIAS_VALIDAS } from "./catalog_snapshot_schema";

export interface SnapshotValidationIssue {
  campo: string;
  motivo: string;
}

export interface SnapshotValidationResult {
  ok: boolean;
  issues: SnapshotValidationIssue[];
}

/**
 * Campos que NUNCA podem aparecer em um snapshot comercial (dados
 * pessoais ou operacionais fora do escopo autorizado) — checagem
 * estrutural simples (nomes de chave), nunca uma varredura de conteúdo
 * (não há PII esperada em nenhum campo legítimo deste contrato).
 */
const CAMPOS_PROIBIDOS = [
  "cpf", "cnpj", "telefone", "telefoneE164", "email", "endereco", "senha",
  "password", "token", "secret", "apiKey", "cartao", "nomeCliente", "clienteId",
  "pedidoId", "historico", "margem", "markup", "custoInterno",
];

function objetoContemCampoProibido(obj: unknown, path: string, issues: SnapshotValidationIssue[]): void {
  if (!obj || typeof obj !== "object") return;
  for (const [key, value] of Object.entries(obj as Record<string, unknown>)) {
    const keyLower = key.toLowerCase();
    if (CAMPOS_PROIBIDOS.some((proibido) => keyLower === proibido.toLowerCase())) {
      issues.push({ campo: `${path}.${key}`, motivo: `campo não autorizado neste contrato (possível dado pessoal/operacional/confidencial): "${key}"` });
    }
    if (value && typeof value === "object") objetoContemCampoProibido(value, `${path}.${key}`, issues);
  }
}

function validarFinanceiro(fin: CatalogSnapshot["financeiro"], issues: SnapshotValidationIssue[]): void {
  if (!fin) {
    issues.push({ campo: "financeiro", motivo: "obrigatório — ver pricing.ts::computePricing, que bloqueia sem cfg.financeiro" });
    return;
  }
  for (const campo of ["overhead", "vrml", "impostos"] as const) {
    const v = fin[campo];
    if (typeof v !== "number" || !Number.isFinite(v) || v < 0) {
      issues.push({ campo: `financeiro.${campo}`, motivo: "obrigatório, número >= 0" });
    }
  }
  const soma = (fin.overhead ?? 0) + (fin.vrml ?? 0) + (fin.impostos ?? 0);
  if (soma >= 100) {
    issues.push({ campo: "financeiro", motivo: `overhead+vrml+impostos=${soma} >= 100 — pricing.ts calcularia fator<=0, nunca aceito (HUMAN_VALIDATION_REQUIRED)` });
  }
}

function validarMateriais(materiais: SnapshotMaterial[], issues: SnapshotValidationIssue[]): void {
  if (!Array.isArray(materiais) || materiais.length === 0) {
    issues.push({ campo: "materiais", motivo: "obrigatório, array não vazio" });
    return;
  }
  const nomesVistos = new Set<string>();
  materiais.forEach((m, i) => {
    const prefixo = `materiais[${i}]`;
    if (!m.nome || typeof m.nome !== "string" || !m.nome.trim()) {
      issues.push({ campo: `${prefixo}.nome`, motivo: "obrigatório, string não vazia — é o único campo usado por resolveMaterialId" });
    } else {
      const chave = m.nome.trim().toLowerCase();
      if (nomesVistos.has(chave)) {
        issues.push({ campo: `${prefixo}.nome`, motivo: `nome duplicado (mesmo após normalização): "${m.nome}" — resolveMaterialId ficaria permanentemente ambíguo` });
      }
      nomesVistos.add(chave);
    }
    const temRsm2 = typeof m.rsm2 === "number" && m.rsm2 > 0;
    const temCustoArea = typeof m.custo === "number" && m.custo > 0 && typeof m.comp === "number" && m.comp > 0 && typeof m.larg === "number" && m.larg > 0;
    if (!temRsm2 && !temCustoArea) {
      issues.push({ campo: prefixo, motivo: "precisa de rsm2>0 OU (custo>0 + comp>0 + larg>0) — ver getMaterialPriceM2, senão o preço nunca será calculável para este material" });
    }
    if (typeof m.ativo !== "boolean") {
      issues.push({ campo: `${prefixo}.ativo`, motivo: "obrigatório, boolean" });
    }
  });
}

function validarProdutos(produtos: SnapshotProduto[], issues: SnapshotValidationIssue[]): { idsValidos: Set<string> } {
  const idsValidos = new Set<string>();
  if (!Array.isArray(produtos)) {
    issues.push({ campo: "produtos", motivo: "obrigatório, array (pode ser vazio se nenhum produto pronto for incluído)" });
    return { idsValidos };
  }
  const idsVistos = new Set<string>();
  const skusVistos = new Set<string>();
  produtos.forEach((p, i) => {
    const prefixo = `produtos[${i}]`;
    if (!p.id || typeof p.id !== "string") issues.push({ campo: `${prefixo}.id`, motivo: "obrigatório, string" });
    else if (idsVistos.has(p.id)) issues.push({ campo: `${prefixo}.id`, motivo: `id duplicado: "${p.id}"` });
    else idsVistos.add(p.id);
    if (!p.sku || typeof p.sku !== "string") issues.push({ campo: `${prefixo}.sku`, motivo: "obrigatório, string" });
    else if (skusVistos.has(p.sku)) issues.push({ campo: `${prefixo}.sku`, motivo: `sku duplicado: "${p.sku}"` });
    else skusVistos.add(p.sku);
    if (!p.nome || typeof p.nome !== "string") issues.push({ campo: `${prefixo}.nome`, motivo: "obrigatório, string" });
    if (typeof p.precoVenda !== "number" || !(p.precoVenda > 0)) issues.push({ campo: `${prefixo}.precoVenda`, motivo: "obrigatório, número > 0" });
    if (typeof p.larguraCm !== "number" || !(p.larguraCm > 0)) issues.push({ campo: `${prefixo}.larguraCm`, motivo: "obrigatório, número > 0" });
    if (typeof p.alturaCm !== "number" || !(p.alturaCm > 0)) issues.push({ campo: `${prefixo}.alturaCm`, motivo: "obrigatório, número > 0" });
    if (p.status !== "ativo" && p.status !== "inativo") {
      issues.push({ campo: `${prefixo}.status`, motivo: 'obrigatório, "ativo" ou "inativo" — vitre_draft_writer.ts só aceita a string exata "ativo" como disponível' });
    }
    if (p.id) idsValidos.add(p.id);
  });
  return { idsValidos };
}

function validarCatalogos(catalogos: SnapshotCatalogo[], idsProdutosValidos: Set<string>, issues: SnapshotValidationIssue[]): void {
  if (!Array.isArray(catalogos)) {
    issues.push({ campo: "catalogos", motivo: "obrigatório, array (pode ser vazio)" });
    return;
  }
  const categoriasVistas = new Set<string>();
  catalogos.forEach((c, i) => {
    const prefixo = `catalogos[${i}]`;
    if (!CATEGORIAS_VALIDAS.includes(c.categoria as (typeof CATEGORIAS_VALIDAS)[number])) {
      issues.push({ campo: `${prefixo}.categoria`, motivo: `deve ser uma de ${JSON.stringify(CATEGORIAS_VALIDAS)} (grafia exata usada como id de valeria_catalogos) — valor recebido: "${c.categoria}"` });
    } else if (categoriasVistas.has(c.categoria)) {
      issues.push({ campo: `${prefixo}.categoria`, motivo: `categoria duplicada: "${c.categoria}" — valeria_catalogos usa a categoria como id do documento, nunca pode haver 2` });
    } else {
      categoriasVistas.add(c.categoria);
    }
    if (typeof c.ativo !== "boolean") issues.push({ campo: `${prefixo}.ativo`, motivo: "obrigatório, boolean" });
    if (!Array.isArray(c.grupos) || c.grupos.length === 0) {
      issues.push({ campo: `${prefixo}.grupos`, motivo: "obrigatório, array não vazio — catalog.ts::validateCatalogConfig exige pelo menos 1 grupo" });
      return;
    }
    const groupIds = new Set<string>();
    c.grupos.forEach((g, gi) => {
      const prefixoG = `${prefixo}.grupos[${gi}]`;
      if (!g.catalogGroupId) issues.push({ campo: `${prefixoG}.catalogGroupId`, motivo: "obrigatório" });
      else if (groupIds.has(g.catalogGroupId)) issues.push({ campo: `${prefixoG}.catalogGroupId`, motivo: `id duplicado: "${g.catalogGroupId}"` });
      else groupIds.add(g.catalogGroupId);
      if (!g.nome) issues.push({ campo: `${prefixoG}.nome`, motivo: "obrigatório" });
      if (!Array.isArray(g.tamanhos)) {
        issues.push({ campo: `${prefixoG}.tamanhos`, motivo: "obrigatório, array (pode ser vazio = CATALOG_KNOWN_NO_OPERATIONAL_MATCH, válido por desenho)" });
        return;
      }
      const tamanhosVistos = new Set<string>();
      g.tamanhos.forEach((t, ti) => {
        const prefixoT = `${prefixoG}.tamanhos[${ti}]`;
        if (!t.tamanho) issues.push({ campo: `${prefixoT}.tamanho`, motivo: "obrigatório" });
        else if (tamanhosVistos.has(t.tamanho)) issues.push({ campo: `${prefixoT}.tamanho`, motivo: `tamanho duplicado dentro do grupo: "${t.tamanho}"` });
        else tamanhosVistos.add(t.tamanho);
        if (typeof t.larguraCm !== "number" || !(t.larguraCm > 0)) issues.push({ campo: `${prefixoT}.larguraCm`, motivo: "obrigatório, número > 0" });
        if (typeof t.alturaCm !== "number" || !(t.alturaCm > 0)) issues.push({ campo: `${prefixoT}.alturaCm`, motivo: "obrigatório, número > 0" });
        if (!t.vitreProductId) {
          issues.push({ campo: `${prefixoT}.vitreProductId`, motivo: "obrigatório — catalog.ts::validateCatalogConfig rejeita tamanho sem vitreProductId" });
        } else if (!idsProdutosValidos.has(t.vitreProductId)) {
          issues.push({ campo: `${prefixoT}.vitreProductId`, motivo: `referência quebrada: "${t.vitreProductId}" não existe em produtos[].id deste snapshot` });
        }
        if (!t.vitreProductSku) {
          issues.push({ campo: `${prefixoT}.vitreProductSku`, motivo: "obrigatório — catalog.ts::validateCatalogConfig rejeita tamanho sem vitreProductSku" });
        }
      });
    });
  });
}

/**
 * Valida o snapshot inteiro. Fail-closed: `ok:false` se QUALQUER issue
 * for encontrado — nunca "parcialmente válido". Nunca modifica `snapshot`.
 */
export function validateCatalogSnapshot(snapshot: CatalogSnapshot): SnapshotValidationResult {
  const issues: SnapshotValidationIssue[] = [];

  if (!snapshot || typeof snapshot !== "object") {
    return { ok: false, issues: [{ campo: "(raiz)", motivo: "snapshot ausente ou não é um objeto" }] };
  }
  if (!snapshot.catalogVersion || typeof snapshot.catalogVersion !== "string") {
    issues.push({ campo: "catalogVersion", motivo: "obrigatório, string não vazia" });
  }
  if (typeof snapshot.updatedAt !== "number" || snapshot.updatedAt <= 0) {
    issues.push({ campo: "updatedAt", motivo: "obrigatório, epoch ms > 0" });
  }
  if (!snapshot.sourceDeclaration || typeof snapshot.sourceDeclaration !== "string" || snapshot.sourceDeclaration.trim().length < 10) {
    issues.push({ campo: "sourceDeclaration", motivo: "obrigatório, descrição com pelo menos 10 caracteres — nunca um snapshot sem rastreabilidade de origem/aprovação" });
  }

  validarFinanceiro(snapshot.financeiro, issues);
  validarMateriais(snapshot.materiais, issues);
  const { idsValidos } = validarProdutos(snapshot.produtos, issues);
  validarCatalogos(snapshot.catalogos, idsValidos, issues);

  objetoContemCampoProibido(snapshot, "snapshot", issues);

  return { ok: issues.length === 0, issues };
}
