import { mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";

export type ConnectionSettings = {
  server: string;
  port: number;
  user: string;
  password: string;
  database: string;
  encrypt: boolean;
  trustServerCertificate: boolean;
};

/** "tela": salvo pela tela de conexão; "env": vindo do .env.local. */
export type SettingsSource = "tela" | "env";

export type LoadedSettings = { values: ConnectionSettings; source: SettingsSource };

// Aplicação de teste: a configuração (inclusive a senha) fica em texto puro neste arquivo.
const SETTINGS_FILE = path.join(process.cwd(), ".data", "connection.json");

export async function loadSettings(): Promise<LoadedSettings | null> {
  try {
    const raw = await readFile(SETTINGS_FILE, "utf8");
    return { values: JSON.parse(raw) as ConnectionSettings, source: "tela" };
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code !== "ENOENT") throw err;
  }

  const env = process.env;
  if (!env.MSSQL_SERVER) return null;
  return {
    source: "env",
    values: {
      server: env.MSSQL_SERVER,
      port: Number(env.MSSQL_PORT || 1433),
      user: env.MSSQL_USER ?? "",
      password: env.MSSQL_PASSWORD ?? "",
      database: env.MSSQL_DATABASE || "master",
      encrypt: env.MSSQL_ENCRYPT === "true",
      trustServerCertificate: (env.MSSQL_TRUST_SERVER_CERTIFICATE ?? "true") === "true",
    },
  };
}

export async function saveSettings(values: ConnectionSettings): Promise<void> {
  await mkdir(path.dirname(SETTINGS_FILE), { recursive: true });
  await writeFile(SETTINGS_FILE, JSON.stringify(values, null, 2), "utf8");
}

export type SettingsField = keyof ConnectionSettings;

export type ParsedSettings =
  | { ok: true; values: ConnectionSettings }
  | { ok: false; errors: Partial<Record<SettingsField, string>> };

export function parseSettingsForm(form: FormData): ParsedSettings {
  const text = (name: string) => String(form.get(name) ?? "").trim();
  const errors: Partial<Record<SettingsField, string>> = {};

  const server = text("server");
  if (!server) errors.server = "Informe o servidor.";

  const portText = text("port") || "1433";
  const port = Number(portText);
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
      password: String(form.get("password") ?? ""),
      database: text("database") || "master",
      encrypt: form.get("encrypt") === "on",
      trustServerCertificate: form.get("trustServerCertificate") === "on",
    },
  };
}
