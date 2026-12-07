import { validateSettings } from "@/lib/connection-settings";
import { describeDbError } from "@/lib/db-errors";
import { captureLockSnapshot } from "@/lib/locks/snapshot";
import type { LockApiError } from "@/lib/locks/types";

/**
 * POST /api/locks  { connection: ConnectionSettings }
 * A conexão vem do navegador (localStorage) em cada chamada; POST para a
 * senha não aparecer em URL/logs de acesso. Handlers POST nunca são cacheados.
 */
export async function POST(request: Request) {
  const body = (await request.json().catch(() => null)) as { connection?: unknown } | null;
  const parsed = validateSettings(body?.connection);
  if (!parsed.ok) {
    return json({ error: "Dados de conexão ausentes ou inválidos.", code: "INVALID_CONFIG" }, 400);
  }

  try {
    return json(await captureLockSnapshot(parsed.values), 200);
  } catch (err) {
    return json(describeDbError(err), 502);
  }
}

function json(data: object | LockApiError, status: number) {
  return Response.json(data, { status, headers: { "Cache-Control": "no-store" } });
}
