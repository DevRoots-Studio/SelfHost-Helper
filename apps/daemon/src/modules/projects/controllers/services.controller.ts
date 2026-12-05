import { Controller, Inject } from "@nestjs/common";
import { Implement, implement } from "@orpc/nest";
import { contract } from "@selfhost/contracts";
import { requireCaller } from "../../../gateway/context.js";
import { ProjectsService } from "../projects.service.js";

@Controller()
export class ServicesController {
  constructor(@Inject(ProjectsService) private readonly projects: ProjectsService) {}

  @Implement(contract.services.deploy)
  deploy() {
    return implement(contract.services.deploy).handler(({ context, input }) =>
      this.projects.deploy(requireCaller(context), input.id),
    );
  }

  @Implement(contract.services.update)
  update() {
    return implement(contract.services.update).handler(({ context, input }) =>
      this.projects.updateService(requireCaller(context), input),
    );
  }

  @Implement(contract.services.stop)
  stop() {
    return implement(contract.services.stop).handler(({ context, input }) =>
      this.projects.stop(requireCaller(context), input.id),
    );
  }

  @Implement(contract.services.deployments)
  deployments() {
    return implement(contract.services.deployments).handler(({ context, input }) =>
      this.projects.deployments(requireCaller(context), input.id, input.limit),
    );
  }

  @Implement(contract.services.logs)
  logs() {
    return implement(contract.services.logs).handler(({ context, input }) =>
      this.projects.logs(requireCaller(context), input.id, input.cursor, input.limit),
    );
  }

  @Implement(contract.services.exportLogs)
  exportLogs() {
    return implement(contract.services.exportLogs).handler(({ context, input }) =>
      this.projects.exportLogs(requireCaller(context), input),
    );
  }

  @Implement(contract.services.env)
  env() {
    return implement(contract.services.env).handler(({ context, input }) =>
      this.projects.env(requireCaller(context), input.id),
    );
  }

  @Implement(contract.services.setEnv)
  setEnv() {
    return implement(contract.services.setEnv).handler(({ context, input }) =>
      this.projects.setEnv(requireCaller(context), input.id, input.vars),
    );
  }
}
