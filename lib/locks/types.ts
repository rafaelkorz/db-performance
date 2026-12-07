export type LockInfo = {
  resourceType: string; // OBJECT, KEY, PAGE, RID, HOBT, DATABASE, METADATA...
  databaseName: string | null;
  /** Nome legível do recurso, ex.: "dbo.Pedidos (PK_Pedidos)". */
  resourceName: string;
  /** Exemplo de resource_description (ex.: hash da chave), útil em KEY/PAGE/RID. */
  description: string | null;
  mode: string; // S, X, U, IS, IX, SIX, Sch-S, Sch-M...
  status: "GRANT" | "WAIT" | "CONVERT" | string;
  count: number;
  /** true quando alguma sessão bloqueada está esperando exatamente este recurso. */
  contended: boolean;
};

export type DiagnosisKind =
  | "idle_open_transaction"
  | "client_not_consuming"
  | "long_running_query"
  | "waiting_other_resource"
  | "unknown";

export type Diagnosis = {
  kind: DiagnosisKind;
  title: string;
  detail: string;
  suggestion: string;
};

export type SessionNode = {
  sessionId: number;
  blockedBy: number | null;
  loginName: string | null;
  hostName: string | null;
  programName: string | null;
  databaseName: string | null;
  sessionStatus: string | null; // sleeping, running, ...
  requestStatus: string | null; // null = sem requisição ativa
  command: string | null;
  waitType: string | null;
  waitTimeMs: number | null;
  waitResource: string | null;
  openTransactionCount: number;
  transactionAgeSec: number | null;
  idleSec: number | null;
  requestAgeSec: number | null;
  /** Instrução em execução agora (se houver requisição ativa). */
  currentStatement: string | null;
  /** Último lote enviado pela sessão (input buffer). */
  lastBatch: string | null;
  /** Locks concedidos à sessão. */
  locks: LockInfo[];
  /** Locks que a sessão está aguardando. */
  waitingFor: LockInfo[];
  children: SessionNode[];
  /** Total de sessões abaixo desta na cadeia. */
  totalBlocked: number;
  diagnosis: Diagnosis | null;
};

export type ServerInfo = {
  serverName: string;
  productVersion: string;
  edition: string;
  database: string;
  canViewServerState: boolean;
};

export type LockSnapshot = {
  capturedAt: string;
  server: ServerInfo;
  summary: {
    blockedSessions: number;
    headBlockers: number;
    maxWaitMs: number;
  };
  /** Uma entrada por sessão causadora (raiz da cadeia de bloqueio). */
  chains: SessionNode[];
  warnings: string[];
};

export type LockApiError = {
  error: string;
  hint?: string;
  /** NOT_CONFIGURED: ainda não há dados de conexão (nem na tela, nem no .env). */
  code?: "NOT_CONFIGURED";
};
