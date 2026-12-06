import { Controller, Inject } from "@nestjs/common";
import { Implement, implement } from "@orpc/nest";
import { contract } from "@selfhost/contracts";
import { requireCaller } from "../../../gateway/context.js";
import { ProjectsService } from "../projects.service.js";

@Controller()
export class ProjectsController {
  constructor(@Inject(ProjectsService) private readonly projects: ProjectsService) {}

  @Implement(contract.projects.list)
  list() {
    return implement(contract.projects.list).handler(({ context }) =>
      this.projects.list(requireCaller(context)),
    );
  }

  @Implement(contract.projects.get)
  get() {
    return implement(contract.projects.get).handler(({ context, input }) =>
      this.projects.get(requireCaller(context), input.id),
    );
  }

  @Implement(contract.projects.detect)
  detect() {
    return implement(contract.projects.detect).handler(({ context, input }) =>
      this.projects.detect(requireCaller(context), input.path),
    );
  }

  @Implement(contract.projects.create)
  create() {
    return implement(contract.projects.create).handler(({ context, input }) =>
      this.projects.create(requireCaller(context), input),
    );
  }

  @Implement(contract.projects.update)
  update() {
    return implement(contract.projects.update).handler(({ context, input }) =>
      this.projects.update(requireCaller(context), input),
    );
  }

  @Implement(contract.projects.delete)
  delete() {
    return implement(contract.projects.delete).handler(({ context, input }) =>
      this.projects.delete(requireCaller(context), input.id, input.deleteData),
    );
  }

  @Implement(contract.projects.createDatabase)
  createDatabase() {
    return implement(contract.projects.createDatabase).handler(({ context, input }) =>
      this.projects.createDatabase(requireCaller(context), input),
    );
  }

  @Implement(contract.projects.connectDatabase)
  connectDatabase() {
    return implement(contract.projects.connectDatabase).handler(({ context, input }) =>
      this.projects.connectDatabase(requireCaller(context), input),
    );
  }
}
