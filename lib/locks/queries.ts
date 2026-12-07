/**
 * Queries de diagnóstico de bloqueio para SQL Server (2016+).
 *
 * Todas começam com o mesmo prefixo para que o próprio monitor não fique
 * preso atrás do lock que está tentando diagnosticar.
 */
const SESSION_PREFIX = `
SET NOCOUNT ON;
SET TRANSACTION ISOLATION LEVEL READ UNCOMMITTED;
SET LOCK_TIMEOUT 3000;
SET DEADLOCK_PRIORITY LOW;
`;

export const SERVER_INFO_SQL = `${SESSION_PREFIX}
SELECT
  CAST(@@SERVERNAME AS nvarchar(256))                      AS serverName,
  CAST(SERVERPROPERTY('ProductVersion') AS nvarchar(128))  AS productVersion,
  CAST(SERVERPROPERTY('Edition') AS nvarchar(128))         AS edition,
  DB_NAME()                                                AS [database],
  CAST(
    CASE WHEN HAS_PERMS_BY_NAME(NULL, NULL, 'VIEW SERVER STATE') = 1
           -- SQL Server 2022 separou a permissão; em versões antigas o nome não existe e retorna NULL.
           OR HAS_PERMS_BY_NAME(NULL, NULL, 'VIEW SERVER PERFORMANCE STATE') = 1
         THEN 1 ELSE 0 END
  AS bit)                                                  AS canViewServerState;
`;

/**
 * Todas as sessões envolvidas em bloqueio: quem está esperando e quem está
 * segurando. A sessão causadora geralmente NÃO tem requisição ativa
 * (ficou "sleeping" com transação aberta), por isso o texto vem do input buffer.
 */
export const BLOCKING_SESSIONS_SQL = `${SESSION_PREFIX}
WITH edges AS (
  SELECT DISTINCT r.session_id, r.blocking_session_id
  FROM sys.dm_exec_requests r
  WHERE r.blocking_session_id > 0
    AND r.blocking_session_id <> r.session_id   -- paralelismo reporta a própria sessão
),
involved AS (
  SELECT session_id FROM edges
  UNION
  SELECT blocking_session_id FROM edges
)
SELECT
  s.session_id                                         AS sessionId,
  NULLIF(r.blocking_session_id, 0)                     AS blockedBy,
  s.login_name                                         AS loginName,
  s.host_name                                          AS hostName,
  s.program_name                                       AS programName,
  DB_NAME(COALESCE(r.database_id, s.database_id))      AS databaseName,
  s.status                                             AS sessionStatus,
  r.status                                             AS requestStatus,
  r.command                                            AS command,
  r.wait_type                                          AS waitType,
  r.wait_time                                          AS waitTimeMs,
  r.wait_resource                                      AS waitResource,
  s.open_transaction_count                             AS openTransactionCount,
  DATEDIFF(SECOND, tx.transaction_begin_time, GETDATE()) AS transactionAgeSec,
  CASE WHEN r.session_id IS NULL
       THEN DATEDIFF(SECOND, s.last_request_end_time, GETDATE())
  END                                                  AS idleSec,
  DATEDIFF(SECOND, r.start_time, GETDATE())            AS requestAgeSec,
  CASE WHEN rt.text IS NOT NULL THEN
    SUBSTRING(
      rt.text,
      r.statement_start_offset / 2 + 1,
      (CASE WHEN r.statement_end_offset = -1
            THEN DATALENGTH(rt.text)
            ELSE r.statement_end_offset END
       - r.statement_start_offset) / 2 + 1
    )
  END                                                  AS currentStatement,
  COALESCE(ib.event_info, ct.text)                     AS lastBatch
FROM involved i
JOIN sys.dm_exec_sessions s
  ON s.session_id = i.session_id
OUTER APPLY (
  -- Com MARS pode haver mais de uma requisição; prioriza a que está bloqueada.
  SELECT TOP (1) rr.*
  FROM sys.dm_exec_requests rr
  WHERE rr.session_id = s.session_id
  ORDER BY CASE WHEN rr.blocking_session_id > 0 THEN 0 ELSE 1 END, rr.request_id
) r
LEFT JOIN sys.dm_exec_connections c
  ON c.session_id = s.session_id AND c.parent_connection_id IS NULL
OUTER APPLY sys.dm_exec_sql_text(r.sql_handle) rt
OUTER APPLY sys.dm_exec_sql_text(c.most_recent_sql_handle) ct
OUTER APPLY sys.dm_exec_input_buffer(s.session_id, NULL) ib
OUTER APPLY (
  SELECT TOP (1) at.transaction_begin_time
  FROM sys.dm_tran_session_transactions st
  JOIN sys.dm_tran_active_transactions at
    ON at.transaction_id = st.transaction_id
  WHERE st.session_id = s.session_id
  ORDER BY at.transaction_begin_time
) tx
WHERE s.session_id <> @@SPID;
`;

/**
 * Locks (concedidos e aguardando) das sessões envolvidas, agregados por
 * recurso. Ignora o lock S de banco que toda conexão segura.
 */
export function locksSql(sessionIds: number[]): string {
  const ids = sessionIds.filter((id) => Number.isInteger(id) && id > 0);
  if (ids.length === 0) throw new Error("locksSql: nenhuma sessão informada");
  return `${SESSION_PREFIX}
SELECT
  l.request_session_id                         AS sessionId,
  l.resource_type                              AS resourceType,
  l.resource_database_id                       AS databaseId,
  DB_NAME(l.resource_database_id)              AS databaseName,
  CAST(l.resource_associated_entity_id AS varchar(30)) AS entityId,
  l.request_mode                               AS mode,
  l.request_status                             AS status,
  COUNT(*)                                     AS lockCount,
  MIN(RTRIM(l.resource_description))           AS sampleDescription
FROM sys.dm_tran_locks l
WHERE l.request_session_id IN (${ids.join(",")})
  AND NOT (l.resource_type = 'DATABASE' AND l.request_mode = 'S' AND l.request_status = 'GRANT')
GROUP BY
  l.request_session_id, l.resource_type, l.resource_database_id,
  l.resource_associated_entity_id, l.request_mode, l.request_status;
`;
}

/** Escapa um nome para uso como identificador entre colchetes (QUOTENAME). */
function quoteName(name: string): string {
  return `[${name.replace(/]/g, "]]")}]`;
}

/**
 * Resolve ids de objeto (locks OBJECT) e hobt_id (locks KEY/PAGE/RID/HOBT)
 * para schema.tabela e índice dentro de um banco específico.
 */
export function resolveObjectsSql(
  databaseName: string,
  objectIds: string[],
  hobtIds: string[],
): string {
  const db = quoteName(databaseName);
  const numeric = (v: string) => /^\d+$/.test(v);
  const objs = objectIds.filter(numeric);
  const hobts = hobtIds.filter(numeric);
  const parts: string[] = [];

  if (objs.length > 0) {
    parts.push(`
SELECT 'object' AS kind, CAST(o.object_id AS varchar(30)) AS entityId,
       sc.name AS schemaName, o.name AS objectName, CAST(NULL AS sysname) AS indexName
FROM ${db}.sys.objects o
JOIN ${db}.sys.schemas sc ON sc.schema_id = o.schema_id
WHERE o.object_id IN (${objs.join(",")})`);
  }
  if (hobts.length > 0) {
    parts.push(`
SELECT 'hobt' AS kind, CAST(p.hobt_id AS varchar(30)) AS entityId,
       sc.name AS schemaName, o.name AS objectName, i.name AS indexName
FROM ${db}.sys.partitions p
JOIN ${db}.sys.objects o ON o.object_id = p.object_id
JOIN ${db}.sys.schemas sc ON sc.schema_id = o.schema_id
LEFT JOIN ${db}.sys.indexes i ON i.object_id = p.object_id AND i.index_id = p.index_id
WHERE p.hobt_id IN (${hobts.join(",")})`);
  }
  if (parts.length === 0) throw new Error("resolveObjectsSql: nada para resolver");
  return `${SESSION_PREFIX}${parts.join("\nUNION ALL")};`;
}
