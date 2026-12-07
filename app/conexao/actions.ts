"use server";

import { validateSettings } from "@/lib/connection-settings";
import { testConnection } from "@/lib/db";
import { describeDbError } from "@/lib/db-errors";
import type { ConnectionTestResult } from "./form-state";

/** Testa os dados de conexão. Não grava nada: quem guarda é o navegador. */
export async function testConnectionAction(raw: unknown): Promise<ConnectionTestResult> {
  const parsed = validateSettings(raw);
  if (!parsed.ok) {
    return {
      status: "error",
      message: "Corrija os campos destacados.",
      fieldErrors: parsed.errors,
    };
  }
  try {
    return { status: "success", server: await testConnection(parsed.values) };
  } catch (err) {
    const { error, hint } = describeDbError(err);
    return { status: "error", message: error, hint };
  }
}
