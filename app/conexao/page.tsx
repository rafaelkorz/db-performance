import type { Metadata } from "next";
import Link from "next/link";
import { connection } from "next/server";
import { Suspense } from "react";
import { loadSettings } from "@/lib/connection-settings";
import { ConnectionForm } from "./connection-form";

export const metadata: Metadata = {
  title: "Conexão · DB Performance",
};

export default function ConexaoPage() {
  return (
    <main className="flex flex-1 flex-col bg-white font-sans text-zinc-900 dark:bg-zinc-950 dark:text-zinc-100">
      <div className="mx-auto w-full max-w-2xl px-6 py-8">
        <Link
          href="/"
          className="text-sm text-zinc-500 hover:text-zinc-900 dark:text-zinc-400 dark:hover:text-zinc-100"
        >
          ← Voltar ao monitor
        </Link>
        <h1 className="mt-4 text-2xl font-semibold tracking-tight">Conexão com o SQL Server</h1>
        <p className="mt-1 mb-8 text-sm text-zinc-500 dark:text-zinc-400">
          Dados do banco que o monitor vai observar. Teste antes de salvar.
        </p>
        <Suspense fallback={<p className="text-sm text-zinc-500">Carregando configuração…</p>}>
          <CurrentSettings />
        </Suspense>
      </div>
    </main>
  );
}

async function CurrentSettings() {
  // A configuração muda em tempo de execução: ler a cada requisição.
  await connection();
  const loaded = await loadSettings();
  return <ConnectionForm initial={loaded?.values ?? null} source={loaded?.source ?? null} />;
}
