import { connection } from "next/server";
import { MissingConfigError } from "@/lib/db";
import { describeDbError } from "@/lib/db-errors";
import { captureLockSnapshot } from "@/lib/locks/snapshot";

export async function GET() {
  // Sempre em tempo de requisição: nunca pré-renderizar nem cachear o snapshot.
  await connection();

  try {
    const snapshot = await captureLockSnapshot();
    return Response.json(snapshot, {
      headers: { "Cache-Control": "no-store" },
    });
  } catch (err) {
    return Response.json(describeDbError(err), {
      status: err instanceof MissingConfigError ? 400 : 502,
      headers: { "Cache-Control": "no-store" },
    });
  }
}
