"use server";

import { redirect } from "next/navigation";
import { parseSettingsForm, saveSettings } from "@/lib/connection-settings";
import { testConnection } from "@/lib/db";
import { describeDbError } from "@/lib/db-errors";
import type { ServerInfo } from "@/lib/locks/types";
import type { ConnectionFormState } from "./form-state";

/**
 * "Testar conexão" só testa. "Salvar e conectar" testa e, se conectar,
 * salva a configuração e volta para o monitor.
 */
export async function submitConnection(
  _prev: ConnectionFormState,
  formData: FormData,
): Promise<ConnectionFormState> {
  const intent = formData.get("intent") === "save" ? "save" : "test";

  const parsed = parseSettingsForm(formData);
  if (!parsed.ok) {
    return {
      status: "error",
      message: "Corrija os campos destacados.",
      fieldErrors: parsed.errors,
    };
  }

  let server: ServerInfo;
  try {
    server = await testConnection(parsed.values);
  } catch (err) {
    const { error, hint } = describeDbError(err);
    return { status: "error", message: error, hint };
  }

  if (intent === "save") {
    await saveSettings(parsed.values);
    // fora do try: redirect() interrompe a execução lançando uma exceção do framework
    redirect("/");
  }

  return { status: "success", server };
}
