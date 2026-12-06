import { authContract } from "./routers/auth.js";
import { automationContract } from "./routers/automation.js";
import { onboardingContract } from "./routers/onboarding.js";
import { domainsContract } from "./routers/domains.js";
import { backupsContract } from "./routers/backups.js";
import { eventsContract } from "./routers/events.js";
import { gitContract } from "./routers/git.js";
import { logsContract } from "./routers/logs.js";
import { remoteAccessContract } from "./routers/remote-access.js";
import { categoriesContract, projectsContract, servicesContract } from "./routers/projects.js";
import {
  filesContract,
  statsContract,
  terminalContract,
  tunnelsContract,
} from "./routers/workbench.js";
import { systemContract } from "./routers/system.js";
import { toolchainContract } from "./routers/toolchain.js";
import {
  auditContract,
  devicesContract,
  invitesContract,
  membersContract,
  rolesContract,
} from "./routers/team.js";

/** The full daemon API. Grows router by router (05-api-and-transport). */
export const contract = {
  system: systemContract,
  auth: authContract,
  roles: rolesContract,
  members: membersContract,
  invites: invitesContract,
  devices: devicesContract,
  audit: auditContract,
  projects: projectsContract,
  categories: categoriesContract,
  services: servicesContract,
  automation: automationContract,
  onboarding: onboardingContract,
  domains: domainsContract,
  backups: backupsContract,
  files: filesContract,
  terminal: terminalContract,
  tunnels: tunnelsContract,
  stats: statsContract,
  git: gitContract,
  events: eventsContract,
  remoteAccess: remoteAccessContract,
  logs: logsContract,
  toolchain: toolchainContract,
};

export type DaemonContract = typeof contract;
