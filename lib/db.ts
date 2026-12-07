import sql from "mssql";
import type { ConnectionSettings } from "@/lib/connection-settings";
import { SERVER_INFO_SQL } from "@/lib/locks/queries";
import type { ServerInfo } from "@/lib/locks/types";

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

/** Quantos pools (conexões distintas) manter abertos ao mesmo tempo. */
const MAX_POOLS = 5;

// Um pool por configuração de conexão, reaproveitado entre requisições enquanto
// o processo (ou a instância serverless) estiver vivo. Fica em globalThis para
// sobreviver às recargas do dev server.
const globalForDb = globalThis as unknown as {
  __mssqlPools?: Map<string, Promise<sql.ConnectionPool>>;
};
const pools: Map<string, Promise<sql.ConnectionPool>> = (globalForDb.__mssqlPools ??=
  new Map());

export function getPool(settings: ConnectionSettings): Promise<sql.ConnectionPool> {
  const key = JSON.stringify(settings);
  const existing = pools.get(key);
  if (existing) {
    // move para o fim: o Map funciona como LRU (o primeiro é o menos usado)
    pools.delete(key);
    pools.set(key, existing);
    return existing;
  }

  const pool = new sql.ConnectionPool(toMssqlConfig(settings));
  const connecting = pool.connect().catch((err) => {
    // Falhou ao conectar: descarta para tentar de novo na próxima requisição.
    if (pools.get(key) === connecting) pools.delete(key);
    throw err;
  });
  pool.on("error", () => {
    if (pools.get(key) === connecting) pools.delete(key);
  });
  pools.set(key, connecting);

  while (pools.size > MAX_POOLS) {
    const [oldestKey, oldest] = pools.entries().next().value!;
    pools.delete(oldestKey);
    oldest.then((p) => p.close()).catch(() => {});
  }
  return connecting;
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
