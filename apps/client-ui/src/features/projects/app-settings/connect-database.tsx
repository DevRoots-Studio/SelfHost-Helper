import type { Service } from "@selfhost/contracts";
import { DatabaseIcon } from "lucide-react";
import { useState } from "react";
import {
  Alert,
  Button,
  Select,
  SettingsRow,
  SettingsSection,
  SwapLabel,
} from "../../../components/ui";
import { daemon } from "../../../lib/broker/atoms";
import { refresh } from "../../../lib/state/registry";
import { useRemote } from "../../../lib/state/remote";
import { useAction } from "../../../lib/state/use-action";
import { useMe } from "../../workspace/use-me";
import { envAtom, projectsAtom } from "../atoms";

/** Give the app a database's connection URL as a secret setting (ADR-0053). */
export function ConnectDatabase({
  connectionId,
  service,
}: {
  connectionId: string;
  service: Service;
}) {
  const { can } = useMe(connectionId);
  const projects = useRemote(projectsAtom(connectionId));
  const databases = projects.flatMap((p) =>
    p.services[0]?.kind === "database" && p.services[0].id !== service.id
      ? [{ id: p.services[0].id, name: p.name }]
      : [],
  );
  const [picked, setPicked] = useState<string | null>(null);
  const chosen = picked ?? databases[0]?.id ?? null;
  const [added, setAdded] = useState<string | null>(null);
  const connect = useAction(async () => {
    if (!chosen) return;
    const env = await (
      await daemon(connectionId)
    ).projects.connectDatabase({ id: service.id, databaseId: chosen });
    refresh(envAtom(`${connectionId}:${service.id}`));
    setAdded(env.find((v) => /_URL$/.test(v.key))?.key ?? null);
  });
  if (!can("ENV_EDIT")) return null;
  return (
    <SettingsSection data-setting="connect-database">
      <SettingsRow
        title="Connect a database"
        description={
          databases.length === 0
            ? "Add one with New app → A database, then connect it here."
            : added
              ? `Added ${added}. Restart the app to use it.`
              : "Adds its address, with the user and password, as a secret setting (like DATABASE_URL)."
        }
        control={
          databases.length > 0 && (
            <div className="flex items-center gap-1.5">
              <Select<string>
                aria-label="Database to connect"
                value={chosen ?? ""}
                onValueChange={setPicked}
                options={databases.map((d) => ({ value: d.id, label: d.name }))}
              />
              <Button
                variant="outline"
                size="sm"
                disabled={connect.pending}
                onClick={() => void connect.run()}
              >
                <DatabaseIcon />
                <SwapLabel
                  show={connect.pending ? "Connecting…" : "Connect"}
                  all={["Connect", "Connecting…"]}
                />
              </Button>
            </div>
          )
        }
      >
        {connect.error && <Alert tone="error">{connect.error}</Alert>}
      </SettingsRow>
    </SettingsSection>
  );
}
