import { z } from "zod";
import { base } from "../meta.js";

/** Where the first-run guide gets its example apps (one folder per app). */
export const EXAMPLES_REPO = "https://github.com/DevRoots-Studio/selfhost-examples.git";

/** The examples the first-run guide offers: quick to start, nothing to set up. */
export const ONBOARDING_EXAMPLES = [
  {
    id: "static/plain-html",
    title: "A web page",
    language: "HTML",
    description: "One page, nothing to install. Ready in seconds.",
  },
  {
    id: "node/web-server",
    title: "A Node.js website",
    language: "Node.js",
    description: "A small server. Node.js is downloaded for you.",
  },
  {
    id: "node/express-api",
    title: "An API with Express",
    language: "Node.js",
    description: "A JSON API you can call from other apps.",
  },
  {
    id: "python/flask-web",
    title: "A Python website",
    language: "Python",
    description: "A Flask site. Python is downloaded for you.",
  },
  {
    id: "go/web-server",
    title: "A Go web server",
    language: "Go",
    description: "Built into a fast program. Go is downloaded for you.",
  },
  {
    id: "php/plain-page",
    title: "A PHP page",
    language: "PHP",
    description: "A page made by PHP. PHP is downloaded for you.",
  },
] as const;

export type OnboardingExampleId = (typeof ONBOARDING_EXAMPLES)[number]["id"];

export const OnboardingStateSchema = z.object({
  /** The guide is finished for this person. */
  done: z.boolean(),
  /** The example app it started, while the guide isn't finished. */
  projectId: z.string().nullable(),
});
export type OnboardingState = z.infer<typeof OnboardingStateSchema>;

const ExampleId = z.enum(
  ONBOARDING_EXAMPLES.map((e) => e.id) as [OnboardingExampleId, ...OnboardingExampleId[]],
);

export const onboardingContract = {
  /** Where this person is in the first-run guide. */
  get: base
    .meta({ access: { kind: "authenticated" } })
    .route({ method: "GET", path: "/onboarding" })
    .output(OnboardingStateSchema),
  /**
   * Get the examples (cloned into "SelfHost Apps" in the engine computer's home folder, or
   * brought up to date) and launch this one as an app.
   */
  start: base
    .meta({ access: { kind: "permission", permissions: ["PROJECT_CREATE"], scope: "workspace" } })
    .route({ method: "POST", path: "/onboarding/start" })
    .input(z.object({ example: ExampleId }))
    .output(OnboardingStateSchema),
  complete: base
    .meta({ access: { kind: "authenticated" } })
    .route({ method: "POST", path: "/onboarding/complete" })
    .output(OnboardingStateSchema),
};
