import { createFileRoute } from "@tanstack/react-router";
import { Notice } from "../components/ui";
import { insideClient } from "../lib/broker/connect";
import { ClaimLocalDaemon } from "../features/setup/claim-local-daemon";
import { ConnectionList } from "../features/setup/connection-list";

export const Route = createFileRoute("/")({
  component: Home,
});

function Home() {
  return (
    <main className="mx-auto flex max-w-xl flex-col gap-4 p-8">
      <header className="mb-2">
        <h1 className="text-2xl font-semibold tracking-tight">SelfHost Helper</h1>
        <p className="text-sm text-neutral-600 dark:text-neutral-400">
          Run your apps on your own computer or server.
        </p>
      </header>
      {insideClient() ? (
        <>
          <ConnectionList />
          <ClaimLocalDaemon />
        </>
      ) : (
        <Notice tone="error">Open SelfHost Helper from the desktop app.</Notice>
      )}
    </main>
  );
}
