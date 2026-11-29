import { Controller, Inject } from "@nestjs/common";
import { Implement, implement } from "@orpc/nest";
import { contract } from "@selfhost/contracts";
import { requireCaller } from "../../../gateway/context.js";
import { ProjectsService } from "../projects.service.js";

@Controller()
export class CategoriesController {
  constructor(@Inject(ProjectsService) private readonly projects: ProjectsService) {}

  @Implement(contract.categories.list)
  list() {
    return implement(contract.categories.list).handler(({ context }) =>
      this.projects.listCategories(requireCaller(context)),
    );
  }

  @Implement(contract.categories.create)
  create() {
    return implement(contract.categories.create).handler(({ context, input }) =>
      this.projects.createCategory(requireCaller(context), input),
    );
  }

  @Implement(contract.categories.update)
  update() {
    return implement(contract.categories.update).handler(({ context, input }) =>
      this.projects.updateCategory(requireCaller(context), input),
    );
  }

  @Implement(contract.categories.delete)
  delete() {
    return implement(contract.categories.delete).handler(({ context, input }) =>
      this.projects.deleteCategory(requireCaller(context), input.id),
    );
  }
}
