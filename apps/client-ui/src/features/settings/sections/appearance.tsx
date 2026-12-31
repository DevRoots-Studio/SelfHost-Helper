import { useAtom, useAtomValue } from "@effect/atom-react";
import {
  CheckIcon,
  CopyIcon,
  MonitorIcon,
  MoonIcon,
  MoreHorizontalIcon,
  PencilIcon,
  PlusIcon,
  RotateCcwIcon,
  SunIcon,
  Trash2Icon,
} from "lucide-react";
import { useEffect, useReducer, useState, type CSSProperties, type ReactNode } from "react";
import {
  Button,
  ColorField,
  Dialog,
  Field,
  Input,
  Menu,
  MenuItem,
  MenuPopup,
  MenuSeparator,
  MenuTrigger,
  SegmentedControl,
  Select,
  SettingsRow,
  SettingsSection,
} from "../../../components/ui";
import { cn } from "../../../lib/cn";
import {
  activeThemeAtom,
  allThemesAtom,
  contrastAtom,
  customThemesAtom,
  resolvedThemeAtom,
  themeIdAtom,
  themePreferenceAtom,
  typographyAtom,
  type ThemePreference,
} from "../../../lib/theme/theme";
import {
  DEFAULT_CONTRAST,
  DEFAULT_THEME_ID,
  deriveThemeVariables,
  newThemeId,
  type ThemeColors,
  type ThemeDefinition,
} from "../../../lib/theme/themes";
import {
  CODE_FONTS,
  CODE_SIZES,
  DEFAULT_TYPOGRAPHY,
  HEADING_FONTS,
  UI_FONTS,
  isFontLoaded,
  loadFont,
  UI_SIZES,
  type FontChoice,
  type Typography,
} from "../../../lib/theme/typography";
import { SettingsPage } from "../settings-dialog";

const SCHEMES: readonly { value: ThemePreference; label: string; icon: ReactNode }[] = [
  { value: "system", label: "System", icon: <MonitorIcon /> },
  { value: "light", label: "Light", icon: <SunIcon /> },
  { value: "dark", label: "Dark", icon: <MoonIcon /> },
];

export function AppearanceSettings() {
  const [editing, setEditing] = useState<ThemeDefinition | null>(null);
  return (
    <SettingsPage>
      <ColorScheme />
      <ThemeLibrary onEdit={setEditing} />
      <InterfaceSettings />
      <TypographySettings />
      <ThemeEditor theme={editing} onClose={() => setEditing(null)} />
    </SettingsPage>
  );
}

/** System, light or dark, as three preview tiles. */
function ColorScheme() {
  const [scheme, setScheme] = useAtom(themePreferenceAtom);
  const theme = useAtomValue(activeThemeAtom);
  return (
    <SettingsSection title="Color scheme" data-setting="theme">
      <div className="py-4">
        <div role="radiogroup" aria-label="Color scheme" className="grid grid-cols-3 gap-3">
          {SCHEMES.map((s) => (
            <button
              key={s.value}
              type="button"
              role="radio"
              aria-checked={scheme === s.value}
              onClick={() => setScheme(s.value)}
              className="group flex flex-col gap-2 text-start outline-none"
            >
              <span
                className={cn(
                  "relative flex h-20 overflow-hidden rounded-lg ring-1 ring-border transition-shadow group-focus-visible:ring-2 group-focus-visible:ring-ring",
                  scheme === s.value && "ring-2 ring-primary",
                )}
              >
                {s.value === "system" ? (
                  <>
                    <MiniPreview colors={theme.light} className="w-1/2" />
                    <MiniPreview colors={theme.dark} className="w-1/2" />
                  </>
                ) : (
                  <MiniPreview colors={theme[s.value]} className="w-full" />
                )}
              </span>
              <span className="flex items-center gap-1.5 text-sm [&_svg]:size-3.5 [&_svg]:text-muted-foreground">
                {s.icon}
                {s.label}
              </span>
            </button>
          ))}
        </div>
      </div>
    </SettingsSection>
  );
}

/** A tiny drawing of the app in a theme's colors (sidebar, text lines and a button). */
function MiniPreview({ colors, className }: { colors: ThemeColors; className?: string }) {
  const { vars } = deriveThemeVariables(colors);
  return (
    <span
      aria-hidden
      className={cn("flex h-full bg-background", className)}
      style={vars as CSSProperties}
    >
      <span className="flex w-1/4 shrink-0 flex-col gap-1 border-r border-sidebar-border bg-sidebar p-1.5">
        <span className="h-1 w-3/4 rounded-full bg-muted-foreground/50" />
        <span className="h-1 w-1/2 rounded-full bg-muted-foreground/30" />
        <span className="h-1 w-2/3 rounded-full bg-muted-foreground/30" />
      </span>
      <span className="flex min-w-0 flex-1 flex-col gap-1.5 p-2">
        <span className="h-1.5 w-1/2 rounded-full bg-foreground/80" />
        <span className="h-1 w-3/4 rounded-full bg-muted-foreground/40" />
        <span className="h-1 w-2/3 rounded-full bg-muted-foreground/40" />
        <span className="mt-auto h-2.5 w-8 max-w-full rounded-sm bg-primary" />
      </span>
    </span>
  );
}

function ThemeLibrary({ onEdit }: { onEdit(theme: ThemeDefinition): void }) {
  const themes = useAtomValue(allThemesAtom);
  const [themeId, setThemeId] = useAtom(themeIdAtom);
  const [custom, setCustom] = useAtom(customThemesAtom);
  const mode = useAtomValue(resolvedThemeAtom);
  const active = useAtomValue(activeThemeAtom);

  const duplicate = (theme: ThemeDefinition) => {
    const copy: ThemeDefinition = {
      id: newThemeId(),
      name: `${theme.name} copy`,
      light: { ...theme.light },
      dark: { ...theme.dark },
    };
    setCustom([...custom, copy]);
    setThemeId(copy.id);
    onEdit(copy);
  };
  const remove = (theme: ThemeDefinition) => {
    setCustom(custom.filter((t) => t.id !== theme.id));
    if (themeId === theme.id) setThemeId(DEFAULT_THEME_ID);
  };

  return (
    <SettingsSection
      title="Theme"
      description="Colors for the whole app. Each theme has a light and a dark version."
      data-setting="accent"
    >
      <div className="grid grid-cols-[repeat(auto-fill,minmax(9.5rem,1fr))] gap-x-3 gap-y-4 py-4 phone:grid-cols-2">
        {themes.map((theme) => {
          const selected = theme.id === active.id;
          return (
            <div key={theme.id} className="group relative flex flex-col gap-2">
              <button
                type="button"
                aria-pressed={selected}
                aria-label={`${theme.name} theme`}
                onClick={() => setThemeId(theme.id)}
                className={cn(
                  "relative flex h-20 overflow-hidden rounded-lg ring-1 ring-border outline-none transition-shadow focus-visible:ring-2 focus-visible:ring-ring",
                  selected && "ring-2 ring-primary",
                )}
              >
                <MiniPreview colors={theme[mode]} className="w-full" />
                {selected && (
                  <span className="absolute top-1.5 right-1.5 flex size-4.5 items-center justify-center rounded-full bg-primary text-primary-foreground">
                    <CheckIcon className="size-3" />
                  </span>
                )}
              </button>
              <div className="flex items-center justify-between gap-1">
                <span className="flex min-w-0 items-center gap-1.5 text-sm">
                  <span
                    className="size-2.5 shrink-0 rounded-full"
                    style={{ backgroundColor: theme[mode].accent }}
                  />
                  <span className="truncate">{theme.name}</span>
                </span>
                <Menu>
                  <MenuTrigger
                    render={
                      <Button
                        variant="ghost-muted"
                        size="icon-xs"
                        aria-label={`${theme.name} options`}
                        className="opacity-0 group-hover:opacity-100 focus-visible:opacity-100 data-popup-open:opacity-100"
                      />
                    }
                  >
                    <MoreHorizontalIcon />
                  </MenuTrigger>
                  <MenuPopup align="end">
                    {!theme.builtIn && (
                      <MenuItem onClick={() => onEdit(theme)}>
                        <PencilIcon />
                        Edit
                      </MenuItem>
                    )}
                    <MenuItem onClick={() => duplicate(theme)}>
                      <CopyIcon />
                      {theme.builtIn ? "Customize" : "Duplicate"}
                    </MenuItem>
                    {!theme.builtIn && (
                      <>
                        <MenuSeparator />
                        <MenuItem variant="destructive" onClick={() => remove(theme)}>
                          <Trash2Icon />
                          Remove
                        </MenuItem>
                      </>
                    )}
                  </MenuPopup>
                </Menu>
              </div>
            </div>
          );
        })}
        <button
          type="button"
          onClick={() => duplicate({ ...active, name: "My theme" })}
          className="flex h-20 flex-col items-center justify-center gap-1.5 rounded-lg border border-dashed border-input text-sm text-muted-foreground outline-none hover:border-ring hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring"
        >
          <PlusIcon className="size-4" />
          Create theme
        </button>
      </div>
    </SettingsSection>
  );
}

function InterfaceSettings() {
  const [contrast, setContrast] = useAtom(contrastAtom);
  return (
    <SettingsSection title="Interface">
      <SettingsRow
        data-setting="contrast"
        title="Contrast"
        description="How strongly text, borders and surfaces stand apart."
        control={
          <div className="flex items-center gap-3">
            <input
              type="range"
              min={50}
              max={150}
              step={5}
              value={contrast}
              aria-label="Contrast"
              onChange={(e) => setContrast(Number(e.target.value))}
              className="w-44 accent-primary"
            />
            <span className="w-10 text-end text-xs text-muted-foreground tabular-nums">
              {contrast}%
            </span>
            <Button
              variant="ghost-muted"
              size="icon-xs"
              aria-label="Reset contrast"
              disabled={contrast === DEFAULT_CONTRAST}
              onClick={() => setContrast(DEFAULT_CONTRAST)}
            >
              <RotateCcwIcon />
            </Button>
          </div>
        }
      />
    </SettingsSection>
  );
}

const CUSTOM = "__custom";

/** Options labelled in their own font, but only for fonts that are already loaded. */
function fontOptions(choices: readonly FontChoice[]) {
  return choices.map((c) => ({
    value: c.key,
    label: c.label,
    fontFamily: isFontLoaded(c) ? c.stack : undefined,
  }));
}

/** Loads the selected preset font and re-renders once it's ready, so its option previews itself. */
function useSelectedFontLoaded(choices: readonly FontChoice[], value: string) {
  const [, bump] = useReducer((n: number) => n + 1, 0);
  useEffect(() => {
    let live = true;
    void loadFont(choices, value).then(() => live && bump());
    return () => {
      live = false;
    };
  }, [choices, value]);
}

/** A font select with an "Other…" option for any font installed on the computer. */
function FontSelect({
  label,
  value,
  choices,
  onChange,
}: {
  label: string;
  value: string;
  choices: readonly FontChoice[];
  onChange(value: string): void;
}) {
  useSelectedFontLoaded(choices, value);
  const isPreset = choices.some((c) => c.key === value);
  const [custom, setCustom] = useState(isPreset ? "" : value);
  const [showCustom, setShowCustom] = useState(!isPreset);
  return (
    <div className="flex items-center gap-2 phone:w-full phone:flex-wrap">
      {showCustom && (
        <Input
          size="sm"
          className="w-40 phone:w-full"
          aria-label={`${label} family name`}
          placeholder="Font name"
          value={custom}
          onChange={(e) => setCustom(e.target.value)}
          onBlur={() => custom.trim() && onChange(custom.trim())}
          onKeyDown={(e) => e.key === "Enter" && custom.trim() && onChange(custom.trim())}
        />
      )}
      <Select
        aria-label={label}
        className="phone:min-w-0 phone:flex-1"
        value={showCustom ? CUSTOM : value}
        onValueChange={(next) => {
          if (next === CUSTOM) {
            setShowCustom(true);
            return;
          }
          setShowCustom(false);
          onChange(next);
        }}
        options={[...fontOptions(choices), { value: CUSTOM, label: "Other…" }]}
      />
    </div>
  );
}

function SizeSelect({
  label,
  value,
  sizes,
  normal,
  onChange,
}: {
  label: string;
  value: number;
  sizes: readonly number[];
  normal: number;
  onChange(value: number): void;
}) {
  return (
    <Select
      aria-label={label}
      className="min-w-28"
      value={String(value)}
      onValueChange={(v) => onChange(Number(v))}
      options={sizes.map((s) => ({
        value: String(s),
        label: s === normal ? `${s} px (default)` : `${s} px`,
      }))}
    />
  );
}

function TypographySettings() {
  const [t, setT] = useAtom(typographyAtom);
  const set = (patch: Partial<Typography>) => setT({ ...t, ...patch });
  useSelectedFontLoaded(HEADING_FONTS, t.heading);
  const changed = JSON.stringify(t) !== JSON.stringify(DEFAULT_TYPOGRAPHY);
  return (
    <SettingsSection title="Typography" data-setting="fonts">
      <SettingsRow
        title="Interface font"
        description="Pick “Other…” to use any font installed on this device."
        control={
          <FontSelect
            label="Interface font"
            value={t.ui}
            choices={UI_FONTS}
            onChange={(ui) => set({ ui })}
          />
        }
      />
      <SettingsRow
        data-setting="text-size"
        title="Text size"
        description="Scales the whole interface."
        control={
          <SizeSelect
            label="Text size"
            value={t.uiSize}
            sizes={UI_SIZES}
            normal={DEFAULT_TYPOGRAPHY.uiSize}
            onChange={(uiSize) => set({ uiSize })}
          />
        }
      />
      <SettingsRow
        title="Heading font"
        description={
          <>
            Large titles, like{" "}
            <span className="font-heading text-sm text-foreground">Welcome back</span>.
          </>
        }
        control={
          <Select
            aria-label="Heading font"
            value={HEADING_FONTS.some((h) => h.key === t.heading) ? t.heading : "serif"}
            onValueChange={(heading) => set({ heading })}
            options={fontOptions(HEADING_FONTS)}
          />
        }
      />
      <SettingsRow
        title="Code font"
        description="The code editor and the console."
        control={
          <FontSelect
            label="Code font"
            value={t.code}
            choices={CODE_FONTS}
            onChange={(code) => set({ code })}
          />
        }
      />
      <SettingsRow
        title="Code size"
        control={
          <SizeSelect
            label="Code size"
            value={t.codeSize}
            sizes={CODE_SIZES}
            normal={DEFAULT_TYPOGRAPHY.codeSize}
            onChange={(codeSize) => set({ codeSize })}
          />
        }
      />
      {changed && (
        <div className="flex justify-end py-3">
          <Button variant="outline" size="sm" onClick={() => setT(DEFAULT_TYPOGRAPHY)}>
            <RotateCcwIcon />
            Reset fonts
          </Button>
        </div>
      )}
    </SettingsSection>
  );
}

/** Edit a custom theme: name, then canvas and accent for its light and dark versions. */
function ThemeEditor({ theme, onClose }: { theme: ThemeDefinition | null; onClose(): void }) {
  const [custom, setCustom] = useAtom(customThemesAtom);
  const mode = useAtomValue(resolvedThemeAtom);
  const [draft, setDraft] = useState<ThemeDefinition | null>(theme);
  const [variant, setVariant] = useState<"light" | "dark">(mode);
  const [last, setLast] = useState(theme);
  if (theme !== last) {
    setLast(theme);
    setDraft(theme);
    setVariant(mode);
  }
  if (!draft) return <Dialog open={false} onOpenChange={onClose} title="Edit theme" />;

  const colors = draft[variant];
  const setColors = (patch: Partial<ThemeColors>) =>
    setDraft({ ...draft, [variant]: { ...colors, ...patch } });
  const save = () => {
    const next = { ...draft, name: draft.name.trim() || "My theme" };
    setCustom(
      custom.some((t) => t.id === next.id)
        ? custom.map((t) => (t.id === next.id ? next : t))
        : [...custom, next],
    );
    onClose();
  };
  const { vars } = deriveThemeVariables(colors);

  return (
    <Dialog
      open
      onOpenChange={(open) => !open && onClose()}
      title="Edit theme"
      className="max-w-3xl"
      footer={
        <>
          <Button variant="outline" onClick={onClose}>
            Cancel
          </Button>
          <Button onClick={save}>Save theme</Button>
        </>
      }
    >
      <div className="grid gap-6 sm:grid-cols-[1fr_1.1fr]">
        <div className="flex flex-col gap-5">
          <Field label="Name">
            <Input
              value={draft.name}
              maxLength={40}
              onChange={(e) => setDraft({ ...draft, name: e.target.value })}
            />
          </Field>
          <SegmentedControl<"light" | "dark">
            aria-label="Version"
            value={variant}
            onValueChange={(v) => setVariant(v)}
            options={[
              { value: "light", label: "Light", icon: <SunIcon /> },
              { value: "dark", label: "Dark", icon: <MoonIcon /> },
            ]}
          />
          <div className="flex flex-col gap-1.5">
            <span className="text-sm font-medium">Background</span>
            <span className="text-xs text-muted-foreground">
              Surfaces, borders and text are worked out from it.
            </span>
            <ColorField
              label="Background"
              value={colors.canvas}
              onChange={(canvas) => setColors({ canvas })}
              className="mt-1 self-start"
            />
          </div>
          <div className="flex flex-col gap-1.5">
            <span className="text-sm font-medium">Accent</span>
            <span className="text-xs text-muted-foreground">
              Buttons, links, selections and focus rings.
            </span>
            <ColorField
              label="Accent"
              value={colors.accent}
              onChange={(accent) => setColors({ accent })}
              className="mt-1 self-start"
            />
          </div>
        </div>
        <ThemePreview vars={vars} dark={variant === "dark"} />
      </div>
    </Dialog>
  );
}

/** A larger live preview of a theme, drawn with the theme's own variables. */
function ThemePreview({ vars, dark }: { vars: Record<string, string>; dark: boolean }) {
  return (
    <div
      aria-label="Preview"
      className={cn(
        "flex h-72 overflow-hidden rounded-xl bg-background text-foreground ring-1 ring-border",
        dark && "dark",
      )}
      style={{ ...(vars as CSSProperties), colorScheme: dark ? "dark" : "light" }}
    >
      <div className="flex w-28 flex-col gap-0.5 border-r border-sidebar-border bg-sidebar p-2 text-[11px]">
        <span className="rounded-md bg-sidebar-row-active px-2 py-1 font-medium shadow-xs/5">
          Home
        </span>
        <span className="px-2 py-1 text-sidebar-muted-foreground">New app</span>
        <span className="mt-2 px-2 text-[10px] text-sidebar-muted-foreground">Apps</span>
        <span className="flex items-center gap-1.5 px-2 py-1">
          <span className="size-1.5 rounded-full bg-success" />
          blog
        </span>
        <span className="px-2 py-1">api</span>
      </div>
      <div className="flex flex-1 flex-col gap-3 p-4">
        <span className="font-heading text-xl">Welcome back</span>
        <span className="text-[11px] text-muted-foreground">2 apps running on this computer.</span>
        <div className="flex flex-col border-t border-border text-[11px]">
          {["blog", "api"].map((name) => (
            <span key={name} className="flex justify-between border-b border-border py-2">
              <span>{name}</span>
              <span className="text-muted-foreground">Running</span>
            </span>
          ))}
        </div>
        <div className="mt-auto flex items-center gap-2">
          <span className="rounded-md bg-primary px-2.5 py-1 text-[11px] font-medium text-primary-foreground">
            Restart
          </span>
          <span className="rounded-md border border-input px-2.5 py-1 text-[11px]">Stop</span>
          <span className="text-[11px] text-primary underline">Open</span>
        </div>
      </div>
    </div>
  );
}
