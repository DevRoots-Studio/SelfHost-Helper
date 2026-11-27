import { authContract } from "./auth.js";
import { systemContract } from "./system.js";
import {
  auditContract,
  devicesContract,
  invitesContract,
  membersContract,
  rolesContract,
} from "./team.js";

/** The full daemon API. Grows router by router (05-api-and-transport). */
export const contract = {
  system: systemContract,
  auth: authContract,
  roles: rolesContract,
  members: membersContract,
  invites: invitesContract,
  devices: devicesContract,
  audit: auditContract,
};

export type DaemonContract = typeof contract;
