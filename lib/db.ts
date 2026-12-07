import sql from "mssql";
import {
  loadSettings,
  type ConnectionSettings,
} from "@/lib/connection-settings";
import { SERVER_INFO_SQL } from "@/lib/locks/queries";
import type { ServerInfo } from "@/lib/locks/types";

export class MissingConfigError extends Error {
  constructor() {
    super("Nenhuma conexão configurada. Preencha os dados do banco na tela de conexão.");
  }
}

function toMssqlConfig(s: ConnectionSettings): sql.config {
  return {
    server: s.server,
    port: s.port,
    user: s.user,
    password: s.password,
    database: s.database,
    connectionTimeout: 8_000,
    requestTimeout: 15_000,
    pool: { min: 0, max: 4, idleTimeoutMillis: 30_000 },
    options: {
      encrypt: s.encrypt,
      trustServerCertificate: s.trustServerCertificate,
      appName: "db-performance-monitor",
      // Datas vêm no fuso local do servidor; calculamos durações no próprio SQL
      // para não depender de conversão de timezone.
      useUTC: false,
    },
  };
}

type PoolEntry = { key: string; pool: Promise<sql.ConnectionPool> };

// Mantém um único pool entre recargas do dev server (HMR recria os módulos).
const globalForDb = globalThis as unknown as { __mssqlPool?: PoolEntry };

/**
 * Pool da conexão configurada. Se a configuração mudar (tela de conexão),
 * o pool antigo é fechado e um novo é criado na próxima chamada.
 */
export async function getPool(): Promise<sql.ConnectionPool> {
  const settings = await loadSettings();
  if (!settings) throw new MissingConfigError();

  const key = JSON.stringify(settings.values);
  const current = globalForDb.__mssqlPool;
  if (current && current.key !== key) {
    globalForDb.__mssqlPool = undefined;
    current.pool.then((p) => p.close()).catch(() => {});
  }

  if (!globalForDb.__mssqlPool) {
    const pool = new sql.ConnectionPool(toMssqlConfig(settings.values));
    const entry: PoolEntry = {
      key,
      pool: pool.connect().catch((err) => {
        // Falhou ao conectar: descarta para tentar de novo na próxima requisição.
        if (globalForDb.__mssqlPool === entry) globalForDb.__mssqlPool = undefined;
        throw err;
      }),
    };
    pool.on("error", () => {
      if (globalForDb.__mssqlPool === entry) globalForDb.__mssqlPool = undefined;
    });
    globalForDb.__mssqlPool = entry;
  }
  return globalForDb.__mssqlPool.pool;
}

/** Abre uma conexão avulsa com os dados informados, consulta o servidor e fecha. */
export async function testConnection(settings: ConnectionSettings): Promise<ServerInfo> {
  const pool = new sql.ConnectionPool({
    ...toMssqlConfig(settings),
    pool: { min: 0, max: 1 },
  });
  try {
    await pool.connect();
    const result = await pool.request().query<ServerInfo>(SERVER_INFO_SQL);
    return result.recordset[0];
  } finally {
    await pool.close().catch(() => {});
  }
}
