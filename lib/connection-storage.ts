import { useSyncExternalStore } from "react";
import { validateSettings, type ConnectionSettings } from "./connection-settings";

// Somente navegador: guarda a conexão no localStorage.
const STORAGE_KEY = "dbperf.connection";
const CHANGE_EVENT = "dbperf:connection-change";

// useSyncExternalStore exige o mesmo objeto enquanto o valor não muda.
let cachedRaw: string | null | undefined;
let cachedValue: ConnectionSettings | null = null;

function readStored(): ConnectionSettings | null {
  let raw: string | null = null;
  try {
    raw = window.localStorage.getItem(STORAGE_KEY);
  } catch {
    // localStorage indisponível (modo privado restrito etc.)
  }
  if (raw !== cachedRaw) {
    cachedRaw = raw;
    cachedValue = parse(raw);
  }
  return cachedValue;
}

function parse(raw: string | null): ConnectionSettings | null {
  if (!raw) return null;
  try {
    const parsed = validateSettings(JSON.parse(raw));
    return parsed.ok ? parsed.values : null;
  } catch {
    return null;
  }
}

function subscribe(onChange: () => void) {
  window.addEventListener("storage", onChange); // outras abas
  window.addEventListener(CHANGE_EVENT, onChange); // esta aba
  return () => {
    window.removeEventListener("storage", onChange);
    window.removeEventListener(CHANGE_EVENT, onChange);
  };
}

export function saveConnection(settings: ConnectionSettings) {
  window.localStorage.setItem(STORAGE_KEY, JSON.stringify(settings));
  window.dispatchEvent(new Event(CHANGE_EVENT));
}

export function clearConnection() {
  window.localStorage.removeItem(STORAGE_KEY);
  window.dispatchEvent(new Event(CHANGE_EVENT));
}

/**
 * Conexão salva neste navegador.
 * `undefined` enquanto ainda não leu o navegador (render no servidor / hidratação);
 * `null` quando não há conexão salva.
 */
export function useStoredConnection(): ConnectionSettings | null | undefined {
  return useSyncExternalStore(subscribe, readStored, () => undefined);
}
