"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { validateSettings, type ConnectionSettings } from "@/lib/connection-settings";
import {
  clearConnection,
  saveConnection,
  useStoredConnection,
} from "@/lib/connection-storage";
import { testConnectionAction } from "./actions";
import type { ConnectionTestResult } from "./form-state";

type FormValues = Omit<ConnectionSettings, "port"> & { port: string };

const DEFAULTS: FormValues = {
  server: "",
  port: "1433",
  user: "",
  password: "",
  database: "master",
  encrypt: false,
  trustServerCertificate: true,
};

export function ConnectionForm() {
  const stored = useStoredConnection();
  if (stored === undefined) {
    return <p className="text-sm text-zinc-500">Carregando configuração…</p>;
  }
  // key: ao esquecer a conexão, o formulário reinicia com os valores padrão
  return <ConnectionFormFields key={stored ? "salva" : "vazia"} initial={stored} />;
}

function ConnectionFormFields({ initial }: { initial: ConnectionSettings | null }) {
  const router = useRouter();
  const [values, setValues] = useState<FormValues>(() =>
    initial ? { ...initial, port: String(initial.port) } : DEFAULTS,
  );
  const [showPassword, setShowPassword] = useState(false);
  const [pending, setPending] = useState<"test" | "save" | null>(null);
  const [result, setResult] = useState<ConnectionTestResult | null>(null);

  const set = <K extends keyof FormValues>(key: K, value: FormValues[K]) => {
    setValues((v) => ({ ...v, [key]: value }));
    setResult(null); // o resultado anterior deixa de valer
  };
  const fieldError = (name: keyof ConnectionSettings) =>
    result?.status === "error" ? result.fieldErrors?.[name] : undefined;

  /** Testa no servidor; em "save", se conectou, guarda neste navegador e volta ao monitor. */
  async function run(intent: "test" | "save") {
    setPending(intent);
    setResult(null);
    try {
      const outcome = await testConnectionAction(values);
      const parsed = validateSettings(values);
      if (intent === "save" && outcome.status === "success" && parsed.ok) {
        saveConnection(parsed.values);
        router.push("/");
        return;
      }
      setResult(outcome);
    } catch (err) {
      setResult({ status: "error", message: (err as Error).message });
    } finally {
      setPending(null);
    }
  }

  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        const submitter = (e.nativeEvent as SubmitEvent).submitter as HTMLButtonElement | null;
        run(submitter?.value === "save" ? "save" : "test");
      }}
      className="space-y-6"
      noValidate
    >
      <div className="flex flex-wrap items-center justify-between gap-2 text-sm text-zinc-500 dark:text-zinc-400">
        <span>
          {initial
            ? "Conexão salva neste navegador."
            : "Nenhuma conexão salva neste navegador."}{" "}
          Os dados ficam só aqui (localStorage) e vão ao servidor apenas para cada consulta.
        </span>
        {initial && (
          <button
            type="button"
            onClick={() => clearConnection()}
            className="font-medium text-red-700 hover:underline dark:text-red-400"
          >
            Esquecer conexão
          </button>
        )}
      </div>

      <div className="grid grid-cols-1 gap-4 sm:grid-cols-[1fr_8rem]">
        <Field label="Servidor" error={fieldError("server")} hint={"Nome ou IP. Para instância nomeada use HOST\\INSTANCIA (a porta é ignorada)."}>
          <input
            name="server"
            value={values.server}
            onChange={(e) => set("server", e.target.value)}
            placeholder="localhost"
            autoComplete="off"
            className={inputClass(fieldError("server"))}
          />
        </Field>
        <Field label="Porta" error={fieldError("port")}>
          <input
            name="port"
            inputMode="numeric"
            value={values.port}
            onChange={(e) => set("port", e.target.value)}
            placeholder="1433"
            className={inputClass(fieldError("port"))}
          />
        </Field>
      </div>

      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
        <Field label="Usuário" error={fieldError("user")}>
          <input
            name="user"
            value={values.user}
            onChange={(e) => set("user", e.target.value)}
            placeholder="sa"
            autoComplete="off"
            className={inputClass(fieldError("user"))}
          />
        </Field>
        <Field label="Senha">
          <div className="relative">
            <input
              name="password"
              type={showPassword ? "text" : "password"}
              value={values.password}
              onChange={(e) => set("password", e.target.value)}
              autoComplete="off"
              className={`${inputClass()} pr-16`}
            />
            <button
              type="button"
              onClick={() => setShowPassword((s) => !s)}
              className="absolute inset-y-0 right-0 px-3 text-xs font-medium text-zinc-500 hover:text-zinc-900 dark:hover:text-zinc-100"
            >
              {showPassword ? "Ocultar" : "Mostrar"}
            </button>
          </div>
        </Field>
      </div>

      <Field label="Banco" hint="As views de diagnóstico são do servidor inteiro, então master funciona.">
        <input
          name="database"
          value={values.database}
          onChange={(e) => set("database", e.target.value)}
          placeholder="master"
          autoComplete="off"
          className={inputClass()}
        />
      </Field>

      <fieldset className="space-y-3">
        <Checkbox
          name="trustServerCertificate"
          checked={values.trustServerCertificate}
          onChange={(v) => set("trustServerCertificate", v)}
          label="Confiar no certificado do servidor"
          hint="Necessário para certificado autoassinado (Docker, servidor local ou de teste)."
        />
        <Checkbox
          name="encrypt"
          checked={values.encrypt}
          onChange={(v) => set("encrypt", v)}
          label="Criptografar a conexão"
          hint="Obrigatório no Azure SQL."
        />
      </fieldset>

      {result && <Result state={result} />}

      <div className="flex flex-wrap gap-3 border-t border-zinc-200 pt-6 dark:border-zinc-800">
        <button
          type="submit"
          value="test"
          disabled={pending !== null}
          className="rounded-md border border-zinc-300 px-4 py-2 text-sm font-medium hover:bg-zinc-100 disabled:opacity-50 dark:border-zinc-700 dark:hover:bg-zinc-800"
        >
          {pending === "test" ? "Testando…" : "Testar conexão"}
        </button>
        <button
          type="submit"
          value="save"
          disabled={pending !== null}
          className="rounded-md bg-zinc-900 px-4 py-2 text-sm font-medium text-white hover:bg-zinc-700 disabled:opacity-50 dark:bg-zinc-100 dark:text-zinc-900 dark:hover:bg-zinc-300"
        >
          {pending === "save" ? "Conectando…" : "Salvar e conectar"}
        </button>
      </div>
    </form>
  );
}

function Result({ state }: { state: ConnectionTestResult }) {
  if (state.status === "success") {
    const s = state.server;
    return (
      <div className="space-y-2" aria-live="polite">
        <div className="rounded-lg border border-emerald-300 bg-emerald-50 p-4 text-sm dark:border-emerald-900 dark:bg-emerald-950/30">
          <p className="font-semibold text-emerald-800 dark:text-emerald-300">Conexão OK</p>
          <p className="mt-1 text-emerald-700 dark:text-emerald-400">
            {s.serverName} · SQL Server {s.productVersion} · {s.edition} · banco {s.database}
          </p>
        </div>
        {!s.canViewServerState && (
          <div className="rounded-lg border border-amber-300 bg-amber-50 p-3 text-sm text-amber-900 dark:border-amber-900 dark:bg-amber-950/40 dark:text-amber-200">
            Conectou, mas este login não tem a permissão VIEW SERVER STATE. Sem ela os bloqueios de outras sessões não aparecem no monitor.
          </div>
        )}
      </div>
    );
  }
  if (state.status === "error") {
    return (
      <div
        className="rounded-lg border border-red-300 bg-red-50 p-4 text-sm dark:border-red-900 dark:bg-red-950/40"
        aria-live="polite"
      >
        <p className="font-semibold text-red-800 dark:text-red-300">Não conectou</p>
        <p className="mt-1 font-mono text-red-700 dark:text-red-400">{state.message}</p>
        {state.hint && <p className="mt-2 text-red-800 dark:text-red-300">{state.hint}</p>}
      </div>
    );
  }
  return null;
}

function Field({
  label,
  hint,
  error,
  children,
}: {
  label: string;
  hint?: string;
  error?: string;
  children: React.ReactNode;
}) {
  return (
    <label className="block">
      <span className="mb-1 block text-sm font-medium">{label}</span>
      {children}
      {error ? (
        <span className="mt-1 block text-xs text-red-600 dark:text-red-400">{error}</span>
      ) : (
        hint && <span className="mt-1 block text-xs text-zinc-500 dark:text-zinc-400">{hint}</span>
      )}
    </label>
  );
}

function Checkbox({
  name,
  checked,
  onChange,
  label,
  hint,
}: {
  name: string;
  checked: boolean;
  onChange: (value: boolean) => void;
  label: string;
  hint: string;
}) {
  return (
    <label className="flex items-start gap-3">
      <input
        type="checkbox"
        name={name}
        checked={checked}
        onChange={(e) => onChange(e.target.checked)}
        className="mt-0.5 h-4 w-4 rounded border-zinc-300 accent-zinc-900 dark:accent-zinc-100"
      />
      <span>
        <span className="block text-sm font-medium">{label}</span>
        <span className="block text-xs text-zinc-500 dark:text-zinc-400">{hint}</span>
      </span>
    </label>
  );
}

function inputClass(error?: string) {
  return `w-full rounded-md border bg-white px-3 py-2 text-sm outline-none focus:ring-2 dark:bg-zinc-900 ${
    error
      ? "border-red-400 focus:ring-red-200 dark:border-red-700 dark:focus:ring-red-900"
      : "border-zinc-300 focus:ring-zinc-200 dark:border-zinc-700 dark:focus:ring-zinc-800"
  }`;
}
