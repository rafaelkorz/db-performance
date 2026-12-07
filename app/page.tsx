import { LockMonitor } from "./components/lock-monitor";

export default function Home() {
  return (
    <main className="flex flex-1 flex-col bg-white font-sans text-zinc-900 dark:bg-zinc-950 dark:text-zinc-100">
      <LockMonitor />
    </main>
  );
}
