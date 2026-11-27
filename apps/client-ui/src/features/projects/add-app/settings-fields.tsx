import type { PlanEnvVar } from "@selfhost/contracts";
import { Field } from "../../../components/ui";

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
    return <p className="text-sm text-neutral-500">This app doesn't ask for any settings.</p>;
  }
  return (
    <>
      {vars.map((v) => (
        <Field
          key={v.key}
          label={`${v.key}${v.required ? "" : " (optional)"}`}
          type={v.secret ? "password" : "text"}
          autoComplete="off"
          value={values[v.key] ?? ""}
          onChange={(e) => onChange({ ...values, [v.key]: e.target.value })}
          hint={[v.description, v.secret ? "Kept secret: stored encrypted, hidden in logs." : ""]
            .filter(Boolean)
            .join(" ")}
        />
      ))}
    </>
  );
}
