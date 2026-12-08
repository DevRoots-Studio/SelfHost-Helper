/**
 * Contract between the client's renderer and its main-process connection broker (04-client).
 * The renderer never sees tokens or transports: it asks the broker, which owns every daemon
 * connection, and daemon procedures are forwarded through `call`.
 */
import { eventIterator, oc } from "@orpc/contract";
import type { DomainEvent } from "@selfhost/contracts";
import { z } from "zod";

export const ConnectionStateSchema = z.enum([
  /** Last request succeeded. */
  "connected",
  /** The daemon rejected this device (revoked, removed): it must be paired again. */
  "unauthorized",
  /** The daemon could not be reached. */
  "unreachable",
]);
export type ConnectionState = z.infer<typeof ConnectionStateSchema>;

export const ConnectionSchema = z.object({
  id: z.string(),
  label: z.string(),
  kind: z.enum(["local", "remote"]),
  workspaceId: z.string(),
  userId: z.string(),
  deviceId: z.string(),
  state: ConnectionStateSchema,
});
export type Connection = z.infer<typeof ConnectionSchema>;

export const LocalDaemonStatusSchema = z.object({
  running: z.boolean(),
  daemonVersion: z.string().nullable(),
  /** null when not running. */
  ownerClaimed: z.boolean().nullable(),
  /** The saved connection to the local daemon, if paired. */
  connectionId: z.string().nullable(),
  /** This client is starting the engine right now (ADR-0014). */
  starting: z.boolean(),
  /** This client knows how to start the engine (`local.start`): in an installed app, it's installed. */
  canStart: z.boolean(),
  /**
   * The engine isn't installed on this computer, and this client can install it
   * (`local.install`, ADR-0059).
   */
  canInstall: z.boolean(),
  /** This client is installing the engine right now. */
  installing: z.boolean(),
});
export type LocalDaemonStatus = z.infer<typeof LocalDaemonStatusSchema>;

const Id = z.string().min(1).max(64);

/** A v0 app as the importer shows it (ADR-0017). Its tunnel token stays in the broker. */
export const V0AppSchema = z.object({
  uuid: z.string(),
  name: z.string(),
  path: z.string(),
  /** The shell command v0 ran. */
  script: z.string(),
  autoStart: z.boolean(),
  env: z.array(z.object({ key: z.string(), value: z.string() })),
  /** Settings v0 kept as text it couldn't read. */
  rawEnv: z.string().nullable(),
  description: z.string().nullable(),
  /** v0's group id. */
  categoryId: z.string().nullable(),
  type: z.string(),
  nodeVersion: z.string().nullable(),
  pythonVersion: z.string().nullable(),
  tunnel: z.object({
    mode: z.enum(["quick", "token"]),
    autoStart: z.boolean(),
    hasToken: z.boolean(),
    tokenUnreadable: z.boolean(),
  }),
  /** The V1 app it already became, if it was imported. */
  imported: z.object({ connectionId: z.string(), projectId: z.string() }).nullable(),
});
export type V0App = z.infer<typeof V0AppSchema>;

export const V0DataSchema = z.discriminatedUnion("state", [
  /** No v0 data on this computer. */
  z.object({ state: z.literal("none") }),
  /** Only v0's oldest format: opening v0 once converts it. */
  z.object({ state: z.literal("legacy") }),
  z.object({
    state: z.literal("found"),
    groups: z.array(
      z.object({
        id: z.string(),
        name: z.string(),
        /** The V1 group it already became, per connection. */
        imported: z.object({ connectionId: z.string(), categoryId: z.string() }).nullable(),
      }),
    ),
    apps: z.array(V0AppSchema),
    /** What couldn't be read. */
    skipped: z.array(z.string()),
    /** The person said not to offer the import (it stays in Settings). */
    dismissed: z.boolean(),
  }),
]);
export type V0Data = z.infer<typeof V0DataSchema>;

export const brokerContract = {
  connections: {
    list: oc.output(z.array(ConnectionSchema)),
    /**
     * Name a connection on this device. It then keeps that name instead of the workspace name the
     * engine reports.
     */
    rename: oc
      .input(z.object({ id: Id, label: z.string().trim().min(1).max(60) }))
      .output(ConnectionSchema),
    /** Forget a connection on this device (its refresh token is deleted). */
    remove: oc.input(z.object({ id: Id })).output(z.object({ id: z.string() })),
    /**
     * Join a workspace on another computer with an invite link (`selfhost://join?…`): the broker
     * connects over HTTPS pinned to the key in the link, redeems the invite and keeps the
     * connection (ADR-0008, ADR-0010).
     */
    join: oc
      .input(
        z.object({
          link: z.string().trim().min(1).max(2000),
          displayName: z.string().trim().min(1).max(100),
          label: z.string().trim().min(1).max(60).optional(),
        }),
      )
      .output(ConnectionSchema),
  },
  local: {
    status: oc.output(LocalDaemonStatusSchema),
    /**
     * Start the engine on this computer and wait until it answers (ADR-0014). Does nothing if it
     * is already running; fails with the reason (and the end of its log) if it doesn't start.
     */
    start: oc.output(LocalDaemonStatusSchema),
    /**
     * Download the engine from the newest release (checked against the release key), install it
     * for this user and start it (ADR-0059). Fails with the reason if it doesn't.
     */
    install: oc.output(LocalDaemonStatusSchema),
    /**
     * Become the owner of the local daemon: the broker reads the one-time setup code over the
     * local pipe and redeems it, so the user never has to type it (04-client).
     */
    claim: oc
      .input(
        z.object({
          displayName: z.string().trim().min(1).max(100),
          label: z.string().trim().min(1).max(60).optional(),
        }),
      )
      .output(ConnectionSchema),
    /**
     * Sign the owner back in to the engine on this computer when this app lost its saved
     * connection (a damaged or deleted connections file). Reaching the engine's local pipe proves
     * it's the same computer account that set it up (ADR-0039).
     */
    signIn: oc
      .input(z.object({ label: z.string().trim().min(1).max(60).optional() }))
      .output(ConnectionSchema),
  },
  /**
   * Bringing over what SelfHost Helper v0 had on this computer (ADR-0017). The page does the
   * import through `call`; the broker reads v0's files and remembers what became what.
   */
  v0: {
    /** v0's apps and groups (backed up beside v0's data the first time). */
    read: oc.output(V0DataSchema),
    /** Remember that a v0 app became this V1 app, so importing again skips it. */
    recordApp: oc
      .input(z.object({ uuid: z.string().min(1).max(100), connectionId: Id, projectId: Id }))
      .output(z.object({ ok: z.literal(true) })),
    /** Remember that a v0 group became this V1 group. */
    recordGroup: oc
      .input(z.object({ id: z.string().min(1).max(100), connectionId: Id, categoryId: Id }))
      .output(z.object({ ok: z.literal(true) })),
    /**
     * Set up an imported app's named tunnel with v0's saved token, which never reaches the page.
     * Starts it now; it starts with the engine when v0 started it with the app.
     */
    startTunnel: oc
      .input(z.object({ uuid: z.string().min(1).max(100), connectionId: Id, serviceId: Id }))
      .output(z.object({ ok: z.literal(true) })),
    /** Don't offer the import again (Settings still can). */
    dismiss: oc.output(z.object({ ok: z.literal(true) })),
  },
  /**
   * Live events of one connection (ADR-0023). The broker keeps the daemon stream open, reconnects
   * after a drop or a token expiry, and sends `stream.connected` each time it (re)connects: events
   * may have been missed in between, so the UI reloads what it shows.
   */
  events: oc
    .input(z.object({ connectionId: Id }))
    .output(eventIterator(z.custom<LiveEvent>((v) => typeof v === "object" && v !== null))),
  /** Forward a daemon procedure (`path` in the daemon contract) on one connection. */
  call: oc
    .input(
      z.object({
        connectionId: Id,
        path: z.array(z.string().min(1).max(40)).min(1).max(4),
        /** Optional: procedures without input send none (undefined is dropped on the wire). */
        input: z.unknown().optional(),
      }),
    )
    .output(z.unknown()),
};

/** A daemon event, or the broker saying the stream (re)connected. */
export type LiveEvent = DomainEvent | { type: "stream.connected"; at: number };

export type BrokerContract = typeof brokerContract;
