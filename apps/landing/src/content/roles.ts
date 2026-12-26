/** The roles every new workspace starts with, and what they allow (packages/domain hierarchy.ts). */
export const ROLES = ["Viewer", "Operator", "Developer", "Admin"] as const;
export type Role = (typeof ROLES)[number];

export const ABILITIES: { can: string; roles: readonly Role[] }[] = [
  { can: "See apps and read logs", roles: ROLES },
  { can: "Stop and restart apps", roles: ["Operator", "Developer", "Admin"] },
  { can: "Put apps online", roles: ["Operator", "Admin"] },
  { can: "Manage backups", roles: ["Operator", "Admin"] },
  { can: "Deploy", roles: ["Developer", "Admin"] },
  { can: "Edit code and settings", roles: ["Developer", "Admin"] },
  { can: "Invite people", roles: ["Admin"] },
];
