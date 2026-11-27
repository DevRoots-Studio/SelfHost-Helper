import { useMutation, useQueryClient, useSuspenseQuery } from "@tanstack/react-query";
import { useNavigate } from "@tanstack/react-router";
import { useState, type FormEvent } from "react";
import { Button, Card, Field, Notice } from "../../components/ui";
import { keys, useBroker } from "../../lib/broker/hooks";
import { errorMessage } from "../../lib/errors";

/**
 * First run on this computer (ADR-0021): find the local daemon and make the user its owner.
 * The setup code is redeemed by the broker over the local pipe — nothing to copy or type.
 */
export function ClaimLocalDaemon() {
  const broker = useBroker();
  const queryClient = useQueryClient();
  const navigate = useNavigate();
  const [displayName, setDisplayName] = useState("");

  const {
    data: status,
    refetch,
    isFetching,
  } = useSuspenseQuery({
    queryKey: keys.localStatus,
    queryFn: () => broker.local.status(),
  });

  const claim = useMutation({
    mutationFn: () => broker.local.claim({ displayName }),
    onSuccess: async (connection) => {
      await queryClient.invalidateQueries({ queryKey: ["broker"] });
      await navigate({ to: "/w/$connectionId", params: { connectionId: connection.id } });
    },
  });

  if (status.connectionId) return null; // already paired; the connection list shows it

  if (!status.running) {
    return (
      <Card title="This computer">
        <p className="mb-3 text-sm text-neutral-600 dark:text-neutral-400">
          The SelfHost Helper engine isn't running on this computer yet. It's the part that keeps
          your apps running, even when this window is closed.
        </p>
        <Button variant="secondary" onClick={() => void refetch()} disabled={isFetching}>
          {isFetching ? "Checking…" : "Check again"}
        </Button>
      </Card>
    );
  }

  if (status.ownerClaimed) {
    return (
      <Card title="This computer">
        <Notice>The engine on this computer already has an owner. Ask them to invite you.</Notice>
      </Card>
    );
  }

  const submit = (event: FormEvent) => {
    event.preventDefault();
    claim.mutate();
  };

  return (
    <Card title="Set up this computer">
      <form className="flex flex-col gap-3" onSubmit={submit}>
        <p className="text-sm text-neutral-600 dark:text-neutral-400">
          You'll be the owner: you can run apps here and later invite others to help.
        </p>
        <Field
          label="Your name"
          value={displayName}
          onChange={(e) => setDisplayName(e.target.value)}
          placeholder="e.g. Sam"
          maxLength={100}
          required
          autoFocus
          hint="Shown to people you invite."
        />
        {claim.isError && <Notice tone="error">{errorMessage(claim.error)}</Notice>}
        <Button type="submit" disabled={!displayName.trim() || claim.isPending}>
          {claim.isPending ? "Setting up…" : "Become the owner"}
        </Button>
      </form>
    </Card>
  );
}
