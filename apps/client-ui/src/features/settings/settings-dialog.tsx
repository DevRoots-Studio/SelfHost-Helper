import { useAtomValue } from "@effect/atom-react";
import { Suspense, useEffect, useRef, useState, type ReactNode } from "react";
import { ChevronRightIcon } from "lucide-react";
import {
  CardList,
  Modal,
  ModalClose,
  ModalTitle,
  ScreenBar,
  Skeleton,
  SkeletonText,
  cardRow,
} from "../../components/ui";
import { usePhone } from "../../lib/device/phone";
import {
  SettingsSearchInput,
  SettingsSearchResults,
  useSettingFlash,
} from "../../components/settings-search";
import { cn } from "../../lib/cn";
import { AboutSettings } from "./sections/about";
import { ActivitySettings } from "./sections/activity";
import { AppearanceSettings } from "./sections/appearance";
import { DevicesSettings } from "./sections/devices";
import { BackupsSettings } from "./sections/backups";
import { DomainSettings } from "./sections/domains";
import { LogsSettings } from "./sections/logs";
import { MembersSettings } from "./sections/members";
import { RolesSettings } from "./sections/roles";
import { PhoneAppSettings } from "./sections/phone-app";
import { RemoteAccessSettings } from "./sections/remote-access";
import { ShortcutsSettings } from "./sections/shortcuts";
import { ToolsSettings } from "./sections/tools";
import {
  SECTION_BY_ID,
  closeSettings,
  openSettings,
  searchSettings,
  settingsAtom,
  settingsGroups,
  showSettingsList,
  type SettingsSectionId,
} from "./settings-state";

function Section({ id, connectionId }: { id: SettingsSectionId; connectionId: string }) {
  switch (id) {
    case "appearance":
      return <AppearanceSettings />;
    case "shortcuts":
      return <ShortcutsSettings />;
    case "members":
      return <MembersSettings connectionId={connectionId} />;
    case "roles":
      return <RolesSettings connectionId={connectionId} />;
    case "devices":
      return <DevicesSettings connectionId={connectionId} />;
    case "phone-app":
      return <PhoneAppSettings connectionId={connectionId} />;
    case "activity":
      return <ActivitySettings connectionId={connectionId} />;
    case "tools":
      return <ToolsSettings connectionId={connectionId} />;
    case "remote-access":
      return <RemoteAccessSettings connectionId={connectionId} />;
    case "logs":
      return <LogsSettings connectionId={connectionId} />;
    case "backups":
      return <BackupsSettings connectionId={connectionId} />;
    case "domains":
      return <DomainSettings connectionId={connectionId} />;
    case "about":
      return <AboutSettings connectionId={connectionId} />;
  }
}

/**
 * Settings as a pop-up over the app (design: T3 Code): searchable section nav on the left,
 * the section's grouped rows on the right. Ctrl/⌘+, opens it.
 */
export function SettingsDialog({ connectionId }: { connectionId: string }) {
  const { open, list, section } = useAtomValue(settingsAtom);
  const phone = usePhone();

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if ((event.ctrlKey || event.metaKey) && event.key === ",") {
        event.preventDefault();
        openSettings();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  const meta = SECTION_BY_ID.get(section)!;
  if (phone) {
    return (
      // Back (and Escape) goes up one screen: from a section to the list, from the list out.
      <Modal
        open={open}
        onOpenChange={(next) => {
          if (next) return;
          if (list) closeSettings();
          else showSettingsList();
        }}
        label="Settings"
      >
        {list ? (
          <PhoneSettingsList />
        ) : (
          <div
            key={section}
            className="flex min-h-0 flex-1 animate-screen-in flex-col motion-reduce:animate-none"
          >
            <ScreenBar
              title={<ModalTitle className="truncate">{meta.label}</ModalTitle>}
              backLabel="All settings"
              onBack={showSettingsList}
            />
            <TargetScroller>
              <p className="text-sm text-muted-foreground">{meta.description}</p>
              <Suspense fallback={<SettingsSkeleton />}>
                <Section id={section} connectionId={connectionId} />
              </Suspense>
            </TargetScroller>
          </div>
        )}
      </Modal>
    );
  }
  return (
    <Modal open={open} onOpenChange={(next) => !next && closeSettings()} label="Settings">
      <div className="flex min-h-0 flex-1">
        <SettingsNav current={section} />
        <div className="flex min-w-0 flex-1 flex-col">
          <header className="flex shrink-0 items-start justify-between gap-4 px-8 pt-6 pb-4">
            <div className="flex flex-col gap-1">
              <ModalTitle className="font-heading text-2xl leading-tight">{meta.label}</ModalTitle>
              <p className="text-sm text-muted-foreground">{meta.description}</p>
            </div>
            <ModalClose className="-mt-1 -mr-3" />
          </header>
          <TargetScroller key={section}>
            <Suspense fallback={<SettingsSkeleton />}>
              <Section id={section} connectionId={connectionId} />
            </Suspense>
          </TargetScroller>
        </div>
      </div>
    </Modal>
  );
}

/** Scrolls to the searched-for setting and flashes it once it renders. */
function TargetScroller({ children }: { children: ReactNode }) {
  const { target } = useAtomValue(settingsAtom);
  const box = useRef<HTMLDivElement>(null);
  useSettingFlash(box, target);
  return (
    <div
      ref={box}
      className="min-h-0 flex-1 overflow-y-auto px-8 pb-10 phone:px-4 phone:pt-1 phone:pb-safe"
    >
      <div className="mx-auto flex max-w-3xl flex-col gap-6">{children}</div>
    </div>
  );
}

/** Settings on a phone: a search and the sections, each opening its own screen. */
function PhoneSettingsList() {
  const [query, setQuery] = useState("");
  const results = searchSettings(query);
  return (
    <>
      <ScreenBar
        title={<ModalTitle>Settings</ModalTitle>}
        backLabel="Close settings"
        onBack={closeSettings}
      />
      <nav
        aria-label="Settings sections"
        className="flex min-h-0 flex-1 flex-col gap-5 overflow-y-auto px-4 pt-1 pb-safe"
      >
        <SettingsSearchInput
          query={query}
          onQueryChange={setQuery}
          onSubmit={() => results[0] && openSettings(results[0].section, results[0].id)}
          placeholder="Search settings"
          label="Search settings"
        />
        {query.trim() !== "" ? (
          <SettingsSearchResults
            query={query}
            results={results}
            sections={SECTION_BY_ID}
            onPick={(item) => openSettings(item.section, item.id)}
            onClear={() => setQuery("")}
          />
        ) : (
          settingsGroups().map((group, i) => (
            <section key={i} className="flex flex-col gap-2">
              {group.title && (
                <h2 className="px-1 text-sm font-medium text-muted-foreground">{group.title}</h2>
              )}
              <CardList>
                {group.sections.map(({ id, label, icon: Icon }) => (
                  <li key={id}>
                    <button type="button" className={cardRow} onClick={() => openSettings(id)}>
                      <Icon />
                      <span className="min-w-0 flex-1 truncate">{label}</span>
                      <ChevronRightIcon />
                    </button>
                  </li>
                ))}
              </CardList>
            </section>
          ))
        )}
      </nav>
    </>
  );
}

function SettingsNav({ current }: { current: SettingsSectionId }) {
  const [query, setQuery] = useState("");
  const results = searchSettings(query);
  const searching = query.trim() !== "";

  return (
    <nav
      aria-label="Settings sections"
      className="flex w-60 shrink-0 flex-col gap-3 border-r border-border bg-sidebar px-3 pt-5 pb-3"
    >
      <div className="px-2 text-sm font-semibold">Settings</div>
      <SettingsSearchInput
        query={query}
        onQueryChange={setQuery}
        onSubmit={() => {
          if (results[0]) {
            openSettings(results[0].section, results[0].id);
            setQuery("");
          }
        }}
        placeholder="Search settings"
        label="Search settings"
      />

      <div className="min-h-0 flex-1 overflow-y-auto">
        {searching ? (
          <SettingsSearchResults
            query={query}
            results={results}
            sections={SECTION_BY_ID}
            onPick={(item) => {
              openSettings(item.section, item.id);
              setQuery("");
            }}
          />
        ) : (
          <div className="flex flex-col gap-4">
            {settingsGroups().map((group, i) => (
              <div key={i} className="flex flex-col gap-0.5">
                {group.title && (
                  <div className="px-2 pb-1 text-xs font-medium text-muted-foreground">
                    {group.title}
                  </div>
                )}
                {group.sections.map(({ id, label, icon: Icon }) => (
                  <button
                    key={id}
                    type="button"
                    aria-current={id === current ? "page" : undefined}
                    onClick={() => openSettings(id)}
                    className={cn(
                      "flex h-8 items-center gap-2.5 rounded-md px-2 text-sm text-sidebar-foreground outline-none transition-colors hover:bg-sidebar-row-hover focus-visible:ring-2 focus-visible:ring-ring [&_svg]:size-4 [&_svg]:text-muted-foreground",
                      id === current &&
                        "bg-sidebar-row-active font-medium shadow-xs/5 hover:bg-sidebar-row-active [&_svg]:text-foreground",
                    )}
                  >
                    <Icon />
                    {label}
                  </button>
                ))}
              </div>
            ))}
          </div>
        )}
      </div>
    </nav>
  );
}

/** A settings section's content wrapper (the dialog header shows its title). */
export function SettingsPage({ children }: { children: ReactNode }) {
  return <>{children}</>;
}

/** A few setting rows: a label with its hint on the left, a control on the right. */
function SettingsSkeleton() {
  return (
    <div className="flex flex-col gap-6">
      {Array.from({ length: 3 }, (_, i) => (
        <div key={i} className="flex items-center justify-between gap-6">
          <div className="flex flex-1 flex-col gap-1.5">
            <Skeleton className="h-3.5 w-32" />
            <Skeleton className="h-3 w-3/5" />
          </div>
          <Skeleton className="h-8 w-40 shrink-0" />
        </div>
      ))}
      <SkeletonText lines={2} />
    </div>
  );
}
