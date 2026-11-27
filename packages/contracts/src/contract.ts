import { authContract } from "./auth.js";
import { systemContract } from "./system.js";

/** The full daemon API. Grows router by router (05-api-and-transport). */
export const contract = {
  system: systemContract,
  auth: authContract,
};

export type DaemonContract = typeof contract;
