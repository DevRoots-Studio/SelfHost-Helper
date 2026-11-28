import type { PlanEnvVar } from "@selfhost/contracts";
import { LockIcon } from "lucide-react";
import { Field, Input } from "../../../components/ui";

export type SettingValues = Record<string, string>;

export const initialSettings = (vars: readonly PlanEnvVar[]): SettingValues =>
  Object.fromEntries(vars.map((v) => [v.key, v.default ?? ""]));

/** Only settings the user actually filled in are sent; plan defaults apply otherwise. */
export const toEnvInput = (vars: readonly PlanEnvVar[], values: SettingValues) =>
  vars
    .filter((v) => (values[v.key] ?? "") !== "" && values[v.key] !== v.default)
    .map((v) => ({ key: v.key, value: values[v.key] ?? "", secret: v.secret }));

/** The settings an app asks for (from its .env.example), with their descriptions. */
export function SettingsFields({
  vars,
  values,
  onChange,
}: {
  vars: readonly PlanEnvVar[];
  values: SettingValues;
  onChange(values: SettingValues): void;
}) {
  if (vars.length === 0) {
    return <p className="text-sm text-muted-foreground">This app doesn't ask for any settings.</p>;
  }
  return (
    <>
      {vars.map((v) => (
        <Field
          key={v.key}
          label={
            <span className="font-mono text-xs">
              {v.key}
              {!v.required && (
                <span className="ms-1.5 font-sans text-muted-foreground">optional</span>
              )}
            </span>
          }
          description={[
            v.description,
            v.secret ? "Kept secret: stored encrypted, hidden in logs." : "",
          ]
            .filter(Boolean)
            .join(" ")}
        >
          <Input
            type={v.secret ? "password" : "text"}
            autoComplete="off"
            value={values[v.key] ?? ""}
            onChange={(e) => onChange({ ...values, [v.key]: e.target.value })}
            start={v.secret ? <LockIcon /> : undefined}
          />
        </Field>
      ))}
    </>
  );
}
