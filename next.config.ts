import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  /* config options here */
  experimental: {
    agentFeedback: true,
  },
  cacheComponents: true,
  // No build do Docker gera .next/standalone (server.js + só as dependências usadas).
  // Fora dele fica desligado para o `next start` local continuar funcionando normalmente.
  output: process.env.STANDALONE_BUILD === "1" ? "standalone" : undefined,
  partialPrefetching: true,
  // O driver mssql/tedious usa APIs do Node (sockets TCP); carregamos via require nativo.
  serverExternalPackages: ["mssql"],
  turbopack: {
    rules: {
      "*.css": {
        loaders: ["@tailwindcss/turbopack"],
        as: "*.css",
      },
    },
  },
};

export default nextConfig;
