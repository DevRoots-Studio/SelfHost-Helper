import { useNavigate } from "@tanstack/react-router";
import { CheckIcon, ChevronsUpDownIcon, LaptopIcon, PlusIcon, ServerIcon } from "lucide-react";
import {
  Menu,
  MenuItem,
  MenuLabel,
  MenuPopup,
  MenuSeparator,
  MenuTrigger,
} from "../../components/ui";
import { useConnections } from "../../lib/broker/atoms";
import { StatusDot } from "../projects/status";

/** The workspace (daemon) this window shows, and a menu to switch or add one. */
export function WorkspaceSwitcher({ connectionId }: { connectionId: string }) {
  const connections = useConnections();
  const navigate = useNavigate();
  const current = connections.find((c) => c.id === connectionId);
  const Icon = current?.kind === "local" ? LaptopIcon : ServerIcon;

  return (
    <Menu>
      <MenuTrigger className="app-no-drag flex h-8 min-w-0 flex-1 cursor-pointer items-center gap-2 rounded-md px-1.5 text-left outline-none hover:bg-sidebar-row-hover focus-visible:ring-2 focus-visible:ring-ring data-[popup-open]:bg-sidebar-row-hover">
        <span className="flex size-6 shrink-0 items-center justify-center rounded-md bg-primary text-primary-foreground shadow-xs inset-shadow-[0_1px_--theme(--color-white/16%)]">
          <Icon className="size-3.5" />
        </span>
        <span className="min-w-0 flex-1 truncate text-sm font-semibold">
          {current?.label ?? "Workspace"}
        </span>
        <ChevronsUpDownIcon className="size-3.5 shrink-0 text-muted-foreground" />
      </MenuTrigger>
      <MenuPopup className="w-60">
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
        <MenuItem onClick={() => void navigate({ to: "/", search: { choose: true } })}>
          <PlusIcon />
          Add or pair a workspace
        </MenuItem>
      </MenuPopup>
    </Menu>
  );
}
