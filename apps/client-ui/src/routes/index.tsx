import { createFileRoute } from "@tanstack/react-router";

export const Route = createFileRoute("/")({
  component: Home,
});

function Home() {
  return (
    <main className="flex min-h-full flex-col items-center justify-center gap-3 p-8 text-center">
      <h1 className="text-3xl font-semibold tracking-tight">SelfHost Helper</h1>
      <p className="max-w-md text-neutral-600 dark:text-neutral-400">
        V1 is under construction. Next up: connecting to your daemons.
      </p>
    </main>
  );
}
