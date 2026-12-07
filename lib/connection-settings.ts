/*
 * Dados de conexão com o SQL Server. Ficam no localStorage do navegador e são
 * enviados ao servidor a cada consulta; nada é gravado no servidor.
 * Este módulo é usado tanto no navegador quanto no servidor.
 */

export type ConnectionSettings = {
  server: string;
  port: number;
  user: string;
  password: string;
  database: string;
  encrypt: boolean;
  trustServerCertificate: boolean;
};

export type SettingsField = keyof ConnectionSettings;

export type ParsedSettings =
  | { ok: true; values: ConnectionSettings }
  | { ok: false; errors: Partial<Record<SettingsField, string>> };

/** Valida um objeto qualquer (formulário, localStorage ou corpo da requisição). */
export function validateSettings(raw: unknown): ParsedSettings {
  const o = (raw && typeof raw === "object" ? raw : {}) as Record<string, unknown>;
  const text = (key: SettingsField) => {
    const v = o[key];
    return typeof v === "string" ? v.trim() : typeof v === "number" ? String(v) : "";
  };
  const errors: Partial<Record<SettingsField, string>> = {};

  const server = text("server");
  if (!server) errors.server = "Informe o servidor.";

  const port = Number(text("port") || "1433");
  if (!Number.isInteger(port) || port < 1 || port > 65535) {
    errors.port = "Porta deve ser um número entre 1 e 65535.";
  }

  const user = text("user");
  if (!user) errors.user = "Informe o usuário.";

  if (Object.keys(errors).length > 0) return { ok: false, errors };

  return {
    ok: true,
    values: {
      server,
      port,
      user,
      // senha não leva trim: espaço pode fazer parte dela
      password: typeof o.password === "string" ? o.password : "",
      database: text("database") || "master",
      encrypt: o.encrypt === true,
      trustServerCertificate: o.trustServerCertificate === true,
    },
  };
}
