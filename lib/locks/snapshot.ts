import type sql from "mssql";
import type { ConnectionSettings } from "@/lib/connection-settings";
import { getPool } from "@/lib/db";
import {
  BLOCKING_SESSIONS_SQL,
  SERVER_INFO_SQL,
  locksSql,
  resolveObjectsSql,
} from "./queries";
import {
  HOBT_TYPES,
  buildChains,
  nameKey,
  type LockRow,
  type ObjectRow,
  type SessionRow,
} from "./analyze";
import type { LockSnapshot, ServerInfo } from "./types";

export async function captureLockSnapshot(
  settings: ConnectionSettings,
): Promise<LockSnapshot> {
  const pool = await getPool(settings);
  const warnings: string[] = [];

  const [serverResult, sessionsResult] = await Promise.all([
    pool.request().query<ServerInfo>(SERVER_INFO_SQL),
    pool.request().query<SessionRow>(BLOCKING_SESSIONS_SQL),
  ]);

  const server = serverResult.recordset[0];
  if (!server.canViewServerState) {
    warnings.push(
      "O usuário conectado não tem a permissão VIEW SERVER STATE. Sem ela o SQL Server só mostra a própria sessão, e nenhum bloqueio de outras sessões vai aparecer.",
    );
  }

  const rows = sessionsResult.recordset;
  if (rows.length === 0) {
    return {
      capturedAt: new Date().toISOString(),
      server,
      summary: { blockedSessions: 0, headBlockers: 0, maxWaitMs: 0 },
      chains: [],
      warnings,
    };
  }

  const lockRows = await loadLocks(
    pool,
    rows.map((r) => r.sessionId),
  );
  const names = await resolveNames(pool, lockRows, warnings);

  const { chains, summary } = buildChains(rows, lockRows, names, warnings);
  return {
    capturedAt: new Date().toISOString(),
    server,
    summary,
    chains,
    warnings,
  };
}

async function loadLocks(
  pool: sql.ConnectionPool,
  sessionIds: number[],
): Promise<LockRow[]> {
  const result = await pool.request().query<LockRow>(locksSql(sessionIds));
  return result.recordset;
}

/**
 * Converte ids internos em nomes (schema.tabela / índice). Os catálogos são
 * por banco, então fazemos uma consulta para cada banco envolvido.
 */
async function resolveNames(
  pool: sql.ConnectionPool,
  locks: LockRow[],
  warnings: string[],
): Promise<Map<string, string>> {
  const byDb = new Map<string, { objects: Set<string>; hobts: Set<string> }>();
  for (const lock of locks) {
    if (!lock.databaseName) continue;
    const isObject = lock.resourceType === "OBJECT";
    const isHobt = HOBT_TYPES.has(lock.resourceType);
    if (!isObject && !isHobt) continue;
    if (lock.entityId === "0") continue;
    const entry = byDb.get(lock.databaseName) ?? {
      objects: new Set<string>(),
      hobts: new Set<string>(),
    };
    (isObject ? entry.objects : entry.hobts).add(lock.entityId);
    byDb.set(lock.databaseName, entry);
  }

  const names = new Map<string, string>();
  await Promise.all(
    [...byDb.entries()].map(async ([db, ids]) => {
      try {
        const result = await pool
          .request()
          .query<ObjectRow>(resolveObjectsSql(db, [...ids.objects], [...ids.hobts]));
        for (const row of result.recordset) {
          const base = `${row.schemaName}.${row.objectName}`;
          names.set(
            nameKey(db, row.kind, row.entityId),
            row.indexName ? `${base} (${row.indexName})` : base,
          );
        }
      } catch (err) {
        // Ex.: sem acesso ao banco, ou catálogo bloqueado por Sch-M.
        warnings.push(
          `Não foi possível resolver nomes de objetos no banco ${db}: ${(err as Error).message}`,
        );
      }
    }),
  );
  return names;
}
