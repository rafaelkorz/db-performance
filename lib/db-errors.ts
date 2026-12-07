import { MissingConfigError } from "@/lib/db";
import type { LockApiError } from "@/lib/locks/types";

/** Traduz erros do driver em mensagem + dica de como resolver. */
export function describeDbError(err: unknown): LockApiError {
  const message = err instanceof Error ? err.message : String(err);
  const code = (err as { code?: string } | null)?.code;

  if (err instanceof MissingConfigError) {
    return { error: message, code: "NOT_CONFIGURED" };
  }
  if (code === "ELOGIN") {
    return { error: message, hint: "Usuário ou senha inválidos." };
  }
  if (code === "ESOCKET" || code === "ETIMEOUT") {
    if (/certificate|self[- ]signed|SSL|TLS/i.test(message)) {
      return {
        error: message,
        hint: "Falha no certificado TLS. Para servidor local/teste, marque \"Confiar no certificado do servidor\".",
      };
    }
    return {
      error: message,
      hint: "Não foi possível alcançar o servidor. Confira servidor, porta, firewall e se o TCP/IP está habilitado no SQL Server.",
    };
  }
  if (/VIEW SERVER (PERFORMANCE )?STATE/i.test(message)) {
    return {
      error: message,
      hint: "Conceda a permissão: GRANT VIEW SERVER STATE TO [seu_login];",
    };
  }
  return { error: message };
}
