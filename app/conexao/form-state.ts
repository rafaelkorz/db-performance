import type { SettingsField } from "@/lib/connection-settings";
import type { ServerInfo } from "@/lib/locks/types";

export type ConnectionFormState =
  | { status: "idle" }
  | {
      status: "error";
      message: string;
      hint?: string;
      fieldErrors?: Partial<Record<SettingsField, string>>;
    }
  | { status: "success"; server: ServerInfo };
