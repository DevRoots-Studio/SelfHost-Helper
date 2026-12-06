import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { ORPCError } from "@orpc/server";
import {
  EXAMPLES_REPO,
  ONBOARDING_EXAMPLES,
  type OnboardingExampleId,
  type OnboardingState,
} from "@selfhost/contracts";
import { identityQueries, type Store } from "@selfhost/db";
import type { Caller } from "../../gateway/access.js";
import { detectFolder } from "../projects/detection/detect.js";
import type { ProjectsService } from "../projects/projects.service.js";
import type { GitCli } from "../workbench/git/git-cli.js";

type Stored = Record<string, { done?: boolean; projectId?: string | null }>;

/**
 * The first-run guide (15-onboarding-ux): each person launches one of the example apps, then goes
 * on alone. Progress is kept per person in the workspace settings, so it follows them.
 */
export class OnboardingService {
  constructor(
    private readonly o: {
      store: Store;
      projects: ProjectsService;
      git: GitCli;
      /** The engine computer's home folder; the examples go in "SelfHost Apps" there. */
      home?: string;
      /** Where to clone the examples from (tests use a local repository). */
      repo?: string;
    },
  ) {}

  async #all(): Promise<{
    workspaceId: string;
    settings: Record<string, unknown>;
    stored: Stored;
  }> {
    const ws = await this.o.store.run((db) => identityQueries(this.o.store.t).getWorkspace(db));
    if (!ws)
      throw new ORPCError("PRECONDITION_FAILED", { message: "This engine has no workspace yet." });
    return {
      workspaceId: ws.id,
      settings: ws.settings,
      stored: (ws.settings.onboarding ?? {}) as Stored,
    };
  }

  async #save(
    userId: string,
    patch: { done?: boolean; projectId?: string | null },
  ): Promise<OnboardingState> {
    let next: OnboardingState = { done: false, projectId: null };
    await this.o.store.tx(async (db) => {
      const q = identityQueries(this.o.store.t);
      const ws = await q.getWorkspace(db);
      if (!ws) return;
      const stored = (ws.settings.onboarding ?? {}) as Stored;
      const mine = { ...stored[userId], ...patch };
      next = { done: mine.done ?? false, projectId: mine.projectId ?? null };
      await q.setWorkspaceSettings(db, ws.id, {
        ...ws.settings,
        onboarding: { ...stored, [userId]: mine },
      });
    });
    return next;
  }

  async get(caller: Caller): Promise<OnboardingState> {
    const mine = (await this.#all()).stored[caller.userId];
    return { done: mine?.done ?? false, projectId: mine?.projectId ?? null };
  }

  async start(caller: Caller, exampleId: OnboardingExampleId): Promise<OnboardingState> {
    const example = ONBOARDING_EXAMPLES.find((e) => e.id === exampleId);
    if (!example)
      throw new ORPCError("BAD_REQUEST", { message: "That example isn't in the list." });
    if (!this.o.git.available) {
      throw new ORPCError("PRECONDITION_FAILED", {
        message:
          "Getting the examples needs Git on the engine's computer. Install it, then try again.",
      });
    }
    const root = path.join(this.o.home ?? os.homedir(), "SelfHost Apps");
    const repo = path.join(root, "selfhost-examples");
    fs.mkdirSync(root, { recursive: true });
    try {
      if (fs.existsSync(path.join(repo, ".git"))) {
        // Already here from an earlier try: bring it up to date when that's simple, else use it as is.
        await this.o.git.run(repo, ["pull", "--ff-only", "-q"], {
          timeoutMs: 120_000,
          allowFailure: true,
        });
      } else {
        if (fs.existsSync(repo) && fs.readdirSync(repo).length > 0) {
          throw new ORPCError("CONFLICT", {
            message: `${repo} already has other files in it. Move them, then try again.`,
          });
        }
        await this.o.git.run(
          root,
          ["clone", "-q", "--depth", "1", "--", this.o.repo ?? EXAMPLES_REPO, repo],
          {
            timeoutMs: 10 * 60_000,
          },
        );
      }
    } catch (error) {
      if (error instanceof ORPCError) throw error;
      throw new ORPCError("PRECONDITION_FAILED", {
        message: `Couldn't get the examples from GitHub. Check the internet connection, then try again. (${error instanceof Error ? error.message : String(error)})`,
      });
    }
    const folder = path.join(repo, ...example.id.split("/"));
    const detected = await detectFolder(folder);
    if (!detected.plan) {
      throw new ORPCError("PRECONDITION_FAILED", {
        message: "That example couldn't be set up. Try another one.",
      });
    }
    const project = await this.o.projects.create(caller, {
      name: example.title,
      path: folder,
      plan: detected.plan,
      env: [],
      deploy: true,
    });
    return this.#save(caller.userId, { projectId: project.id });
  }

  async complete(caller: Caller): Promise<OnboardingState> {
    return this.#save(caller.userId, { done: true });
  }
}
