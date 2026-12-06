import { Module } from "@nestjs/common";
import type { Store } from "@selfhost/db";
import { findExecutable } from "../../core/tools/find-executable.js";
import { STORE } from "../../database/database.module.js";
import { ProjectsModule, appBaseEnv } from "../projects/projects.module.js";
import { ProjectsService } from "../projects/projects.service.js";
import { GitCli } from "../workbench/git/git-cli.js";
import { OnboardingController } from "./onboarding.controller.js";
import { OnboardingService } from "./onboarding.service.js";

/** The first-run guide's engine side: example apps, and who has finished it. */
@Module({
  imports: [ProjectsModule],
  providers: [
    {
      provide: OnboardingService,
      inject: [STORE, ProjectsService],
      useFactory: (store: Store, projects: ProjectsService) => {
        // Looked up again while missing, so installing Git later works without a restart.
        let git: string | undefined;
        return new OnboardingService({
          store,
          projects,
          git: new GitCli(() => (git ??= findExecutable("git")), appBaseEnv),
          ...(process.env.SELFHOST_EXAMPLES_HOME && { home: process.env.SELFHOST_EXAMPLES_HOME }),
          ...(process.env.SELFHOST_EXAMPLES_REPO && { repo: process.env.SELFHOST_EXAMPLES_REPO }),
        });
      },
    },
  ],
  controllers: [OnboardingController],
})
export class OnboardingModule {}
