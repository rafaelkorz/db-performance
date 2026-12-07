"use client";

import Link from "next/link";
import { useCallback, useEffect, useState } from "react";
import { useStoredConnection } from "@/lib/connection-storage";
import { formatDuration, formatMs } from "@/lib/format";
import type {
  LockApiError,
  LockInfo,
  LockSnapshot,
  SessionNode,
} from "@/lib/locks/types";

const REFRESH_MS = 3000;

const LOCK_MODES: Record<string, string> = {
  S: "Compartilhado (leitura)",
  X: "Exclusivo (escrita): ninguém mais lê nem escreve",
  U: "Update: leitura com intenção de alterar",
  IS: "Intenção compartilhada",
  IX: "Intenção exclusiva: há locks X em nível mais baixo",
  SIX: "Compartilhado com intenção exclusiva",
  "Sch-S": "Estabilidade de schema",
  "Sch-M": "Modificação de schema (DDL): bloqueia tudo na tabela",
  BU: "Bulk update",
};

type State =
  | { status: "loading" }
  | { status: "ok"; data: LockSnapshot }
  | { status: "error"; error: LockApiError; last?: LockSnapshot };

export function LockMonitor() {
  const [state, setState] = useState<State>({ status: "loading" });
  const [paused, setPaused] = useState(false);
  // undefined: ainda lendo o navegador; null: nenhuma conexão salva
  const conn = useStoredConnection();

  const load = useCallback(async (signal?: AbortSignal) => {
    if (!conn) return;
    try {
      const res = await fetch("/api/locks", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ connection: conn }),
        cache: "no-store",
        signal,
      });
      const body = await res.json();
      if (!res.ok) {
        setState((prev) => ({
          status: "error",
          error: body as LockApiError,
          last: prev.status === "ok" ? prev.data : prev.status === "error" ? prev.last : undefined,
        }));
        return;
      }
      setState({ status: "ok", data: body as LockSnapshot });
    } catch (err) {
      if ((err as Error).name === "AbortError") return;
      setState((prev) => ({
        status: "error",
        error: { error: (err as Error).message },
        last: prev.status === "ok" ? prev.data : prev.status === "error" ? prev.last : undefined,
      }));
    }
  }, [conn]);

  useEffect(() => {
    if (paused || !conn) return;
    const controller = new AbortController();
    let timer: ReturnType<typeof setTimeout> | undefined;
    let stopped = false;
    const tick = async () => {
      await load(controller.signal);
      if (!stopped) timer = setTimeout(tick, REFRESH_MS);
    };
    tick();
    return () => {
      stopped = true;
      clearTimeout(timer);
      controller.abort();
    };
  }, [paused, load, conn]);

  const data = !conn
    ? undefined
    : state.status === "ok"
      ? state.data
      : state.status === "error"
        ? state.last
        : undefined;

  return (
    <div className="mx-auto w-full max-w-6xl px-6 py-8">
      <header className="flex flex-wrap items-start justify-between gap-4 border-b border-zinc-200 pb-6 dark:border-zinc-800">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight">Monitor de locks</h1>
          <p className="mt-1 text-sm text-zinc-500 dark:text-zinc-400">
            {data ? (
              <>
                <span className="font-medium text-zinc-700 dark:text-zinc-300">{data.server.serverName}</span>
                {" · "}SQL Server {data.server.productVersion}
                {" · "}
                {data.server.edition}
              </>
            ) : conn ? (
              <>SQL Server em {conn.server}</>
            ) : (
              "SQL Server"
            )}
          </p>
        </div>
        <div className="flex items-center gap-3 text-sm">
          <LiveIndicator paused={paused} state={state} />
          <Link
            href="/conexao"
            className="rounded-md border border-zinc-300 px-3 py-1.5 font-medium hover:bg-zinc-100 dark:border-zinc-700 dark:hover:bg-zinc-800"
          >
            Conexão
          </Link>
          <button
            onClick={() => setPaused((p) => !p)}
            className="rounded-md border border-zinc-300 px-3 py-1.5 font-medium hover:bg-zinc-100 dark:border-zinc-700 dark:hover:bg-zinc-800"
          >
            {paused ? "Retomar" : "Pausar"}
          </button>
          <button
            onClick={() => load()}
            disabled={!conn}
            className="rounded-md bg-zinc-900 disabled:opacity-50 px-3 py-1.5 font-medium text-white hover:bg-zinc-700 dark:bg-zinc-100 dark:text-zinc-900 dark:hover:bg-zinc-300"
          >
            Atualizar
          </button>
        </div>
      </header>

      {conn === null && (
        <div className="mt-8 rounded-lg border border-zinc-300 bg-zinc-50 p-8 text-center dark:border-zinc-700 dark:bg-zinc-900">
          <p className="text-lg font-semibold">Nenhuma conexão configurada</p>
          <p className="mt-1 text-sm text-zinc-500 dark:text-zinc-400">
            Informe os dados do SQL Server que o monitor deve observar. Eles ficam salvos só neste navegador.
          </p>
          <Link
            href="/conexao"
            className="mt-4 inline-block rounded-md bg-zinc-900 px-4 py-2 text-sm font-medium text-white hover:bg-zinc-700 dark:bg-zinc-100 dark:text-zinc-900 dark:hover:bg-zinc-300"
          >
            Configurar conexão
          </Link>
        </div>
      )}

      {conn && state.status === "error" && (
        <div className="mt-6 rounded-lg border border-red-300 bg-red-50 p-4 text-sm dark:border-red-900 dark:bg-red-950/40">
          <p className="font-semibold text-red-800 dark:text-red-300">Falha ao consultar o banco</p>
          <p className="mt-1 font-mono text-red-700 dark:text-red-400">{state.error.error}</p>
          {state.error.hint && <p className="mt-2 text-red-800 dark:text-red-300">{state.error.hint}</p>}
          <Link href="/conexao" className="mt-2 inline-block font-medium text-red-800 underline dark:text-red-300">
            Revisar dados de conexão
          </Link>
          {state.last && (
            <p className="mt-2 text-xs text-red-700/80 dark:text-red-400/80">
              Exibindo a última leitura bem-sucedida ({timeOf(state.last.capturedAt)}).
            </p>
          )}
        </div>
      )}

      {data?.warnings.map((w) => (
        <div
          key={w}
          className="mt-4 rounded-lg border border-amber-300 bg-amber-50 p-3 text-sm text-amber-900 dark:border-amber-900 dark:bg-amber-950/40 dark:text-amber-200"
        >
          {w}
        </div>
      ))}

      {conn && state.status === "loading" && (
        <p className="mt-10 text-zinc-500">Conectando a {conn.server}…</p>
      )}

      {data && (
        <>
          <section className="mt-6 grid grid-cols-1 gap-4 sm:grid-cols-3">
            <Stat label="Sessões bloqueadas" value={data.summary.blockedSessions} alert={data.summary.blockedSessions > 0} />
            <Stat label="Sessões causadoras" value={data.summary.headBlockers} alert={data.summary.headBlockers > 0} />
            <Stat label="Maior espera" value={formatMs(data.summary.maxWaitMs)} alert={data.summary.maxWaitMs > 0} />
          </section>

          {data.chains.length === 0 ? (
            <div className="mt-8 rounded-lg border border-emerald-300 bg-emerald-50 p-8 text-center dark:border-emerald-900 dark:bg-emerald-950/30">
              <p className="text-lg font-semibold text-emerald-800 dark:text-emerald-300">Nenhum bloqueio no momento</p>
              <p className="mt-1 text-sm text-emerald-700 dark:text-emerald-400">
                Nenhuma sessão está esperando um lock de outra sessão.
              </p>
            </div>
          ) : (
            <section className="mt-8 space-y-6">
              {data.chains.map((head) => (
                <BlockerCard key={head.sessionId} head={head} />
              ))}
            </section>
          )}
        </>
      )}
    </div>
  );
}

function LiveIndicator({ paused, state }: { paused: boolean; state: State }) {
  const captured = state.status === "ok" ? state.data.capturedAt : undefined;
  const color = paused ? "bg-zinc-400" : state.status === "error" ? "bg-red-500" : "bg-emerald-500";
  return (
    <span className="flex items-center gap-2 text-zinc-500 dark:text-zinc-400">
      <span className={`h-2 w-2 rounded-full ${color} ${!paused && state.status === "ok" ? "animate-pulse" : ""}`} />
      {paused ? "Pausado" : captured ? `Atualizado às ${timeOf(captured)}` : "Aguardando…"}
    </span>
  );
}

function Stat({ label, value, alert }: { label: string; value: string | number; alert: boolean }) {
  return (
    <div className="rounded-lg border border-zinc-200 p-4 dark:border-zinc-800">
      <p className="text-xs font-medium uppercase tracking-wide text-zinc-500 dark:text-zinc-400">{label}</p>
      <p className={`mt-1 text-3xl font-semibold tabular-nums ${alert ? "text-red-600 dark:text-red-400" : ""}`}>{value}</p>
    </div>
  );
}

function BlockerCard({ head }: { head: SessionNode }) {
  const d = head.diagnosis;
  return (
    <article className="overflow-hidden rounded-xl border border-red-300 dark:border-red-900">
      <div className="flex flex-wrap items-center justify-between gap-3 bg-red-50 px-5 py-3 dark:bg-red-950/40">
        <div className="flex items-center gap-3">
          <span className="rounded bg-red-600 px-2 py-0.5 text-xs font-bold uppercase tracking-wide text-white">Causador</span>
          <span className="text-lg font-semibold">Sessão {head.sessionId}</span>
          <SessionStatusBadge node={head} />
        </div>
        <span className="text-sm text-red-800 dark:text-red-300">
          bloqueando <strong>{head.totalBlocked}</strong> sessão(ões)
        </span>
      </div>

      <div className="space-y-5 p-5">
        {d && (
          <div className="rounded-lg bg-zinc-50 p-4 dark:bg-zinc-900">
            <p className="font-semibold">{d.title}</p>
            <p className="mt-1 text-sm leading-6 text-zinc-700 dark:text-zinc-300">{d.detail}</p>
            <p className="mt-2 text-sm leading-6 text-zinc-600 dark:text-zinc-400">
              <span className="font-medium text-zinc-800 dark:text-zinc-200">O que fazer: </span>
              {d.suggestion}
            </p>
          </div>
        )}

        <SessionFacts node={head} />

        <SqlBlock node={head} />

        <div>
          <h3 className="mb-2 text-sm font-semibold">Locks que a sessão {head.sessionId} está segurando</h3>
          <LockTable locks={head.locks} emptyText="Nenhum lock relevante concedido." />
        </div>

        <div>
          <h3 className="mb-2 text-sm font-semibold">Sessões esperando</h3>
          <ul className="space-y-3">
            {head.children.map((c) => (
              <BlockedNode key={c.sessionId} node={c} depth={0} />
            ))}
          </ul>
        </div>
      </div>
    </article>
  );
}

function BlockedNode({ node, depth }: { node: SessionNode; depth: number }) {
  return (
    <li className={depth > 0 ? "ml-6 border-l-2 border-amber-300 pl-4 dark:border-amber-800" : ""}>
      <div className="rounded-lg border border-amber-300 bg-amber-50/60 p-4 dark:border-amber-900 dark:bg-amber-950/20">
        <div className="flex flex-wrap items-center gap-x-4 gap-y-1">
          <span className="font-semibold">Sessão {node.sessionId}</span>
          <span className="text-sm text-amber-900 dark:text-amber-300">
            esperando há <strong>{formatMs(node.waitTimeMs)}</strong> pela sessão {node.blockedBy}
          </span>
          {node.waitType && (
            <code className="rounded bg-amber-100 px-1.5 py-0.5 text-xs dark:bg-amber-900/50">{node.waitType}</code>
          )}
          {node.children.length > 0 && (
            <span className="text-xs font-medium text-red-700 dark:text-red-400">
              e bloqueando {node.totalBlocked} outra(s)
            </span>
          )}
        </div>

        {node.waitingFor.length > 0 && (
          <p className="mt-2 text-sm">
            Quer lock{" "}
            {node.waitingFor.map((w, i) => (
              <span key={i}>
                {i > 0 && ", "}
                <ModeBadge mode={w.mode} /> em <strong>{w.resourceName}</strong>{" "}
                <span className="text-zinc-500">({w.resourceType})</span>
              </span>
            ))}
          </p>
        )}

        <div className="mt-3">
          <SessionFacts node={node} compact />
        </div>
        <div className="mt-3">
          <SqlBlock node={node} />
        </div>
      </div>
      {node.children.length > 0 && (
        <ul className="mt-3 space-y-3">
          {node.children.map((c) => (
            <BlockedNode key={c.sessionId} node={c} depth={depth + 1} />
          ))}
        </ul>
      )}
    </li>
  );
}

function SessionFacts({ node, compact = false }: { node: SessionNode; compact?: boolean }) {
  const facts: [string, string][] = [
    ["Login", node.loginName ?? "—"],
    ["Host", node.hostName || "—"],
    ["Aplicação", node.programName || "—"],
    ["Banco", node.databaseName ?? "—"],
  ];
  if (!compact) {
    facts.push(
      ["Transações abertas", String(node.openTransactionCount)],
      ["Transação aberta há", formatDuration(node.transactionAgeSec)],
      node.requestStatus
        ? ["Executando há", formatDuration(node.requestAgeSec)]
        : ["Ociosa há", formatDuration(node.idleSec)],
      ["Comando", node.command ?? "nenhum (sem requisição ativa)"],
    );
  }
  return (
    <dl className={`grid gap-x-6 gap-y-2 text-sm ${compact ? "grid-cols-2 sm:grid-cols-4" : "grid-cols-2 sm:grid-cols-4"}`}>
      {facts.map(([k, v]) => (
        <div key={k} className="min-w-0">
          <dt className="text-xs text-zinc-500 dark:text-zinc-400">{k}</dt>
          <dd className="truncate font-medium" title={v}>{v}</dd>
        </div>
      ))}
    </dl>
  );
}

function SqlBlock({ node }: { node: SessionNode }) {
  const sql = node.currentStatement ?? node.lastBatch;
  if (!sql) return null;
  const label = node.currentStatement ? "Instrução em execução" : "Último comando enviado pela sessão";
  return (
    <div>
      <p className="mb-1 text-xs text-zinc-500 dark:text-zinc-400">{label}</p>
      <pre className="max-h-56 overflow-auto rounded-md bg-zinc-900 p-3 font-mono text-xs leading-5 whitespace-pre-wrap text-zinc-100">
        {sql.trim()}
      </pre>
    </div>
  );
}

function LockTable({ locks, emptyText }: { locks: LockInfo[]; emptyText: string }) {
  if (locks.length === 0) return <p className="text-sm text-zinc-500">{emptyText}</p>;
  const sorted = [...locks].sort((a, b) => Number(b.contended) - Number(a.contended));
  return (
    <div className="overflow-x-auto rounded-md border border-zinc-200 dark:border-zinc-800">
      <table className="w-full text-left text-sm">
        <thead className="bg-zinc-50 text-xs text-zinc-500 uppercase dark:bg-zinc-900 dark:text-zinc-400">
          <tr>
            <th className="px-3 py-2 font-medium">Recurso</th>
            <th className="px-3 py-2 font-medium">Tipo</th>
            <th className="px-3 py-2 font-medium">Modo</th>
            <th className="px-3 py-2 text-right font-medium">Qtde</th>
            <th className="px-3 py-2 font-medium" />
          </tr>
        </thead>
        <tbody className="divide-y divide-zinc-200 dark:divide-zinc-800">
          {sorted.map((l, i) => (
            <tr key={i} className={l.contended ? "bg-red-50/70 dark:bg-red-950/30" : ""}>
              <td className="px-3 py-2">
                <span className="font-medium">{l.resourceName}</span>
                {l.databaseName && <span className="ml-2 text-xs text-zinc-500">{l.databaseName}</span>}
              </td>
              <td className="px-3 py-2 font-mono text-xs">{l.resourceType}</td>
              <td className="px-3 py-2"><ModeBadge mode={l.mode} /></td>
              <td className="px-3 py-2 text-right tabular-nums">{l.count}</td>
              <td className="px-3 py-2 text-xs font-medium text-red-700 dark:text-red-400">
                {l.contended ? "← disputado" : ""}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function ModeBadge({ mode }: { mode: string }) {
  const strong = mode === "X" || mode === "Sch-M" || mode === "U";
  return (
    <code
      title={LOCK_MODES[mode] ?? mode}
      className={`cursor-help rounded px-1.5 py-0.5 text-xs font-semibold ${
        strong
          ? "bg-red-100 text-red-800 dark:bg-red-900/50 dark:text-red-200"
          : "bg-zinc-100 text-zinc-700 dark:bg-zinc-800 dark:text-zinc-300"
      }`}
    >
      {mode}
    </code>
  );
}

function SessionStatusBadge({ node }: { node: SessionNode }) {
  const idle = node.requestStatus == null;
  return (
    <span
      className={`rounded-full px-2 py-0.5 text-xs font-medium ${
        idle
          ? "bg-zinc-200 text-zinc-700 dark:bg-zinc-800 dark:text-zinc-300"
          : "bg-blue-100 text-blue-800 dark:bg-blue-900/50 dark:text-blue-200"
      }`}
    >
      {idle ? node.sessionStatus ?? "sleeping" : node.requestStatus}
    </span>
  );
}

function timeOf(iso: string) {
  return new Date(iso).toLocaleTimeString("pt-BR");
}
