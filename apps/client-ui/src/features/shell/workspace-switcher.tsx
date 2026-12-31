import type { Connection } from "@selfhost/client-sdk";
import { useNavigate } from "@tanstack/react-router";
import {
  CheckIcon,
  ChevronsUpDownIcon,
  LaptopIcon,
  PencilIcon,
  PlusIcon,
  ServerIcon,
  UnplugIcon,
} from "lucide-react";
import { useState, type FormEvent } from "react";
import {
  Alert,
  Button,
  ConfirmDialog,
  Dialog,
  Field,
  Input,
  Menu,
  MenuItem,
  MenuLabel,
  MenuPopup,
  MenuSeparator,
  MenuTrigger,
  SwapLabel,
} from "../../components/ui";
import { Logo } from "../../components/brand/logo";
import { connectionsAtom, daemon, useConnections } from "../../lib/broker/atoms";
import { connectBroker } from "../../lib/broker/connect";
import { isMobileApp } from "../../lib/device/phone";
import { refresh } from "../../lib/state/registry";
import { useAction } from "../../lib/state/use-action";
import { StatusDot } from "../projects/status";

/** The workspace (daemon) this window shows, and a menu to switch or add one. */
export function WorkspaceSwitcher({ connectionId }: { connectionId: string }) {
  const connections = useConnections();
  const navigate = useNavigate();
  const current = connections.find((c) => c.id === connectionId);
  const [renaming, setRenaming] = useState(false);
  const [leaving, setLeaving] = useState(false);

  return (
    <>
      <Menu>
        <MenuTrigger className="app-no-drag flex h-8 min-w-0 flex-1 cursor-pointer items-center gap-2 rounded-md px-1.5 text-left outline-none hover:bg-sidebar-row-hover focus-visible:ring-2 focus-visible:ring-ring data-[popup-open]:bg-sidebar-row-hover">
          <Logo className="size-5 text-foreground" />
          <span className="min-w-0 flex-1 truncate text-sm font-semibold">
            {current?.label ?? "Workspace"}
          </span>
          <ChevronsUpDownIcon className="size-3.5 shrink-0 text-muted-foreground" />
        </MenuTrigger>
        <MenuPopup className="w-60 touch:w-72">
          <MenuLabel>Workspaces</MenuLabel>
          {connections.map((c) => (
            <MenuItem
              key={c.id}
              onClick={() =>
                void navigate({ to: "/w/$connectionId", params: { connectionId: c.id } })
              }
            >
              {c.kind === "local" ? <LaptopIcon /> : <ServerIcon />}
              <span className="min-w-0 flex-1 truncate">{c.label}</span>
              {c.state !== "connected" && <StatusDot tone="amber" />}
              {c.id === connectionId && <CheckIcon className="text-foreground" />}
            </MenuItem>
          ))}
          <MenuSeparator />
          {current && (
            <MenuItem onClick={() => setRenaming(true)}>
              <PencilIcon />
              Rename this workspace…
            </MenuItem>
          )}
          {current && current.kind !== "local" && (
            <MenuItem onClick={() => setLeaving(true)}>
              <UnplugIcon />
              Remove from this device…
            </MenuItem>
          )}
          <MenuItem onClick={() => void navigate({ to: "/", search: { choose: true } })}>
            <PlusIcon />
            {isMobileApp() ? "Join a workspace" : "Add or pair a workspace"}
          </MenuItem>
        </MenuPopup>
      </Menu>
      {current && (
        <RenameWorkspace
          key={`${current.id}:${renaming}`}
          open={renaming}
          onOpenChange={setRenaming}
          connectionId={current.id}
          label={current.label}
        />
      )}
      {current && <RemoveWorkspace open={leaving} onOpenChange={setLeaving} connection={current} />}
    </>
  );
}

/** How long signing out may take. An engine that's away must not keep its entry here. */
const SIGN_OUT_MS = 4000;

/** Forget a joined workspace on this device, and sign the device out of it when it answers. */
function RemoveWorkspace({
  open,
  onOpenChange,
  connection,
}: {
  open: boolean;
  onOpenChange(open: boolean): void;
  connection: Connection;
}) {
  const navigate = useNavigate();
  const remove = useAction(async () => {
    const { id, deviceId } = connection;
    const signOut = daemon(id).then((engine) => engine.devices.revoke({ id: deviceId }));
    await Promise.race([
      signOut.catch(() => {}), // away, or signed out already
      new Promise((resolve) => setTimeout(resolve, SIGN_OUT_MS)),
    ]);
    await navigate({ to: "/", search: { choose: true } });
    await (await connectBroker()).connections.remove({ id });
    refresh(connectionsAtom);
  });
  return (
    <ConfirmDialog
      open={open}
      onOpenChange={onOpenChange}
      title={`Remove ${connection.label} from this device?`}
      description="This device is signed out of it. Its apps keep running. To come back, you need a new invite link."
      confirmLabel="Remove"
      pendingLabel="Removing…"
      pending={remove.pending}
      error={remove.error}
      onConfirm={() => void remove.run()}
    />
  );
}

/** Name a workspace on this device only; others keep their own names for it. */
function RenameWorkspace({
  open,
  onOpenChange,
  connectionId,
  label,
}: {
  open: boolean;
  onOpenChange(open: boolean): void;
  connectionId: string;
  label: string;
}) {
  const [name, setName] = useState(label);
  const save = useAction(async () => {
    await (await connectBroker()).connections.rename({ id: connectionId, label: name.trim() });
    refresh(connectionsAtom);
    onOpenChange(false);
  });
  const submit = (event: FormEvent) => {
    event.preventDefault();
    void save.run();
  };
  const unchanged = name.trim() === label;

  return (
    <Dialog
      open={open}
      onOpenChange={onOpenChange}
      title="Rename this workspace"
      description="Only on this device. Other people see their own name for it."
    >
      <form id="rename-workspace" onSubmit={submit} className="flex flex-col gap-4">
        <Field label="Name">
          <Input
            value={name}
            onChange={(e) => setName(e.target.value)}
            maxLength={60}
            required
            autoFocus
          />
        </Field>
        {save.error && <Alert tone="error">{save.error}</Alert>}
        <div className="flex justify-end gap-2">
          <Button type="button" variant="outline" onClick={() => onOpenChange(false)}>
            Cancel
          </Button>
          <Button type="submit" disabled={!name.trim() || unchanged || save.pending}>
            <SwapLabel show={save.pending ? "Saving…" : "Save"} all={["Save", "Saving…"]} />
          </Button>
        </div>
      </form>
    </Dialog>
  );
}
