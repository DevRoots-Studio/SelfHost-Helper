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
  /** This client knows how to start the engine (`local.start`). */
  canStart: z.boolean(),
});
export type LocalDaemonStatus = z.infer<typeof LocalDaemonStatusSchema>;

const Id = z.string().min(1).max(64);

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
