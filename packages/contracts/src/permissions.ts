/**
 * Permission registry (ADR-0009).
 *
 * APPEND-ONLY: bit positions are a compatibility surface between client and daemon versions.
 * Never renumber or reuse a bit. To retire a permission, move it to `RESERVED_BITS`.
 * `permissions.test.ts` snapshots this registry so accidental changes fail CI.
 *
 * Always `bigint` — JavaScript bitwise operators on `number` truncate to 32 bits.
 */
export const Permission = {
  // workspace
  VIEW_WORKSPACE: 1n << 0n,
  ADMINISTRATOR: 1n << 1n,
  MANAGE_WORKSPACE: 1n << 2n,
  MANAGE_MEMBERS: 1n << 3n,
  MANAGE_ROLES: 1n << 4n,
  VIEW_AUDIT_LOG: 1n << 5n,
  // projects & services
  PROJECT_VIEW: 1n << 10n,
  PROJECT_CREATE: 1n << 11n,
  PROJECT_EDIT: 1n << 12n,
  PROJECT_DELETE: 1n << 13n,
  SERVICE_CONTROL: 1n << 14n,
  SERVICE_DEPLOY: 1n << 15n,
  SERVICE_EDIT_COMMANDS: 1n << 16n,
  ENV_VIEW: 1n << 17n,
  ENV_EDIT: 1n << 18n,
  SECRETS_READ: 1n << 19n,
  LOGS_VIEW: 1n << 20n,
  METRICS_VIEW: 1n << 21n,
  // code
  FILES_READ: 1n << 25n,
  FILES_WRITE: 1n << 26n,
  GIT_READ: 1n << 27n,
  GIT_WRITE: 1n << 28n,
  TERMINAL_OPEN: 1n << 29n,
  // network
  EXPOSURE_VIEW: 1n << 35n,
  EXPOSURE_MANAGE: 1n << 36n,
  // operations
  BACKUPS_MANAGE: 1n << 40n,
  SCHEDULES_MANAGE: 1n << 41n,
  RUNTIMES_MANAGE: 1n << 42n,
  TOOLS_MANAGE: 1n << 43n,
  NOTIFICATIONS_MANAGE: 1n << 44n,
  DAEMON_UPDATE: 1n << 45n,
} as const satisfies Record<string, bigint>;

export type PermissionName = keyof typeof Permission;

/** Bits that were used by removed permissions. Never assign these again. */
export const RESERVED_BITS: readonly bigint[] = [];

/**
 * Permissions that amount to code execution or secret access on the daemon host.
 * Not included in default non-admin roles; the UI marks them as dangerous (06-security).
 */
export const DANGEROUS_PERMISSIONS: readonly PermissionName[] = [
  "SERVICE_EDIT_COMMANDS",
  "SECRETS_READ",
  "FILES_WRITE",
  "TERMINAL_OPEN",
  "RUNTIMES_MANAGE",
  "TOOLS_MANAGE",
];

export const NO_PERMISSIONS = 0n;

export const ALL_PERMISSIONS: bigint = Object.values(Permission).reduce<bigint>(
  (acc, bit) => acc | bit,
  0n,
);

/** Combine permission names into a bitfield. */
export function permissionsOf(...names: PermissionName[]): bigint {
  return names.reduce<bigint>((acc, name) => acc | Permission[name], 0n);
}

/** True when `bits` contains every bit of `required`. */
export function hasAll(bits: bigint, required: bigint): boolean {
  return (bits & required) === required;
}

/** List the known permission names set in `bits` (unknown bits are ignored, never an error). */
export function permissionNames(bits: bigint): PermissionName[] {
  return (Object.keys(Permission) as PermissionName[]).filter(
    (name) => (bits & Permission[name]) !== 0n,
  );
}

const DECIMAL = /^(0|[1-9][0-9]*)$/;

/** Wire/storage format is a decimal string (ADR-0009). */
export function serializePermissions(bits: bigint): string {
  if (bits < 0n) throw new RangeError("Permission bitfield cannot be negative");
  return bits.toString(10);
}

export function parsePermissions(value: string): bigint {
  if (!DECIMAL.test(value)) throw new TypeError(`Invalid permission bitfield: "${value}"`);
  return BigInt(value);
}
