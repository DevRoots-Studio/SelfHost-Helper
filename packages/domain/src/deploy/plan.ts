/**
 * Plans are defined (and validated) in @selfhost/contracts because they travel over the API;
 * re-exported here so domain logic and plugins can keep importing them from the domain.
 */
export type {
  HealthCheckSpec,
  Plan,
  PlanEnvVar,
  PlanPort,
  PlanRuntime,
  Step,
} from "@selfhost/contracts";
