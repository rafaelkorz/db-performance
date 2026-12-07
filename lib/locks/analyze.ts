import { formatDuration } from "../format";
import type { Diagnosis, LockInfo, LockSnapshot, SessionNode } from "./types";

/*
 * Lógica pura (sem acesso ao banco): transforma as linhas das DMVs em
 * cadeias de bloqueio e gera o diagnóstico de cada sessão causadora.
 */

export type SessionRow = Omit<
  SessionNode,
  "locks" | "waitingFor" | "children" | "totalBlocked" | "diagnosis"
>;

export type LockRow = {
  sessionId: number;
  resourceType: string;
  databaseId: number;
  databaseName: string | null;
  entityId: string;
  mode: string;
  status: string;
  lockCount: number;
  sampleDescription: string | null;
};

export type ObjectRow = {
  kind: "object" | "hobt";
  entityId: string;
  schemaName: string;
  objectName: string;
  indexName: string | null;
};

/** Tipos de lock cujo resource_associated_entity_id é um hobt_id. */
export const HOBT_TYPES = new Set(["KEY", "PAGE", "RID", "HOBT"]);

export function buildChains(
  rows: SessionRow[],
  lockRows: LockRow[],
  names: Map<string, string>,
  warnings: string[],
): Pick<LockSnapshot, "chains" | "summary"> {
  const nodes = new Map<number, SessionNode>();
  for (const row of rows) {
    nodes.set(row.sessionId, {
      ...row,
      locks: [],
      waitingFor: [],
      children: [],
      totalBlocked: 0,
      diagnosis: null,
    });
  }

  for (const lock of lockRows) {
    const node = nodes.get(lock.sessionId);
    if (!node) continue;
    const info = toLockInfo(lock, names);
    if (lock.status === "GRANT") node.locks.push(info);
    else node.waitingFor.push(info);
  }

  // Monta a árvore: cada sessão bloqueada vira filha de quem a bloqueia.
  const roots: SessionNode[] = [];
  for (const node of nodes.values()) {
    const parent = node.blockedBy != null ? nodes.get(node.blockedBy) : undefined;
    if (parent) parent.children.push(node);
    else roots.push(node);
  }

  // Ciclos (raros: o deadlock monitor costuma resolvê-los) não têm raiz;
  // escolhemos uma sessão do ciclo e cortamos a aresta para não perder ninguém.
  const reachable = new Set<number>();
  const visit = (n: SessionNode) => {
    if (reachable.has(n.sessionId)) return;
    reachable.add(n.sessionId);
    n.children.forEach(visit);
  };
  roots.forEach(visit);
  for (const node of nodes.values()) {
    if (reachable.has(node.sessionId)) continue;
    const parent = node.blockedBy != null ? nodes.get(node.blockedBy) : undefined;
    if (parent) parent.children = parent.children.filter((c) => c !== node);
    roots.push(node);
    visit(node);
    warnings.push(
      `Ciclo de bloqueio detectado envolvendo a sessão ${node.sessionId} (possível deadlock em andamento).`,
    );
  }

  for (const root of roots) {
    countAndMarkContention(root);
    root.diagnosis = diagnose(root);
  }

  // Uma "raiz" sem filhos é uma sessão bloqueada cujo bloqueador sumiu entre as
  // leituras das DMVs (corrida); não é causadora, então descartamos.
  const chains = roots.filter((r) => r.children.length > 0);
  chains.sort((a, b) => b.totalBlocked - a.totalBlocked);

  const blocked: SessionNode[] = [];
  const collect = (n: SessionNode) =>
    n.children.forEach((c) => {
      blocked.push(c);
      collect(c);
    });
  chains.forEach(collect);
  return {
    summary: {
      blockedSessions: blocked.length,
      headBlockers: chains.length,
      maxWaitMs: Math.max(0, ...blocked.map((r) => r.waitTimeMs ?? 0)),
    },
    chains,
  };
}

export function nameKey(db: string, kind: "object" | "hobt", id: string) {
  return `${db}|${kind}|${id}`;
}

function toLockInfo(lock: LockRow, names: Map<string, string>): LockInfo {
  let resourceName: string;
  const db = lock.databaseName ?? `db#${lock.databaseId}`;
  if (lock.resourceType === "OBJECT") {
    resourceName =
      names.get(nameKey(db, "object", lock.entityId)) ?? `objeto #${lock.entityId}`;
  } else if (HOBT_TYPES.has(lock.resourceType)) {
    resourceName =
      names.get(nameKey(db, "hobt", lock.entityId)) ?? `hobt #${lock.entityId}`;
  } else if (lock.resourceType === "DATABASE") {
    resourceName = db;
  } else {
    resourceName = lock.sampleDescription || lock.resourceType;
  }
  return {
    resourceType: lock.resourceType,
    databaseName: lock.databaseName,
    resourceName,
    description: lock.sampleDescription || null,
    mode: lock.mode,
    status: lock.status,
    count: lock.lockCount,
    contended: false,
  };
}

function resourceKey(l: LockInfo) {
  return `${l.databaseName}|${l.resourceType}|${l.resourceName}`;
}

/** Conta descendentes e marca, nos locks do bloqueador, os recursos disputados. */
function countAndMarkContention(node: SessionNode): number {
  let total = 0;
  const waited = new Set<string>();
  for (const child of node.children) {
    total += 1 + countAndMarkContention(child);
    child.waitingFor.forEach((w) => waited.add(resourceKey(w)));
  }
  for (const lock of node.locks) {
    if (waited.has(resourceKey(lock))) lock.contended = true;
  }
  node.totalBlocked = total;
  return total;
}

function describeHeldLocks(node: SessionNode): string {
  const relevant = node.locks.filter((l) => l.contended);
  const list = (relevant.length > 0 ? relevant : node.locks)
    .filter((l) => l.resourceType !== "DATABASE")
    .slice(0, 3)
    .map((l) => `${l.mode} em ${l.resourceName} (${l.resourceType})`);
  return list.length > 0 ? ` Locks que estão travando: ${list.join("; ")}.` : "";
}

function diagnose(head: SessionNode): Diagnosis {
  const who = `Sessão ${head.sessionId}`;
  const blocked = `${head.totalBlocked} sessão(ões)`;
  const held = describeHeldLocks(head);
  const kill = `Como último recurso: KILL ${head.sessionId}; (desfaz a transação inteira dessa sessão).`;

  if (head.requestStatus == null && head.openTransactionCount > 0) {
    return {
      kind: "idle_open_transaction",
      title: "Transação aberta sem COMMIT/ROLLBACK",
      detail:
        `${who} está ociosa (${head.sessionStatus ?? "sleeping"}) há ${formatDuration(head.idleSec)}, ` +
        `mas tem ${head.openTransactionCount} transação(ões) aberta(s) há ${formatDuration(head.transactionAgeSec)}. ` +
        `Ela executou comandos dentro de uma transação e não finalizou, então os locks continuam presos e bloqueiam ${blocked}.${held}`,
      suggestion: `Finalize a transação na origem (COMMIT ou ROLLBACK em ${head.programName || "aplicação"} no host ${head.hostName || "?"}). ${kill}`,
    };
  }

  if (head.waitType === "ASYNC_NETWORK_IO") {
    return {
      kind: "client_not_consuming",
      title: "Aplicação cliente não está lendo os resultados",
      detail:
        `${who} já processou a query, mas está esperando a aplicação (${head.programName || "?"}) consumir o resultado (ASYNC_NETWORK_IO). ` +
        `Enquanto isso, os locks ficam retidos e bloqueiam ${blocked}.${held}`,
      suggestion: `Verifique a aplicação: ela pode estar lendo linha a linha e processando no meio, ou travada. ${kill}`,
    };
  }

  if (head.requestStatus != null && head.waitType && head.waitType !== "") {
    return {
      kind: "waiting_other_resource",
      title: `Query em execução esperando ${head.waitType}`,
      detail:
        `${who} está executando há ${formatDuration(head.requestAgeSec)} e no momento espera ${head.waitType} ` +
        `(${head.waitResource || "sem recurso específico"}). Enquanto não terminar, bloqueia ${blocked}.${held}`,
      suggestion: `Analise a query em execução (plano, índices, I/O). ${kill}`,
    };
  }

  if (head.requestStatus != null) {
    return {
      kind: "long_running_query",
      title: "Query longa segurando locks",
      detail:
        `${who} está executando (${head.command ?? "?"}) há ${formatDuration(head.requestAgeSec)}. ` +
        `Os locks que ela adquiriu bloqueiam ${blocked} até ela terminar.${held}`,
      suggestion: `Analise a query em execução e o plano. Se for uma operação em lote, considere quebrá-la em partes menores. ${kill}`,
    };
  }

  return {
    kind: "unknown",
    title: "Sessão sem requisição ativa segurando locks",
    detail: `${who} não tem requisição ativa nem transação registrada, mas aparece como bloqueadora de ${blocked}. Pode ter acabado de terminar.${held}`,
    suggestion: "Atualize em alguns segundos para confirmar se o bloqueio persiste.",
  };
}
