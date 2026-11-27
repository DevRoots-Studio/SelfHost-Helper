import { Controller, Inject } from "@nestjs/common";
import { Implement, implement } from "@orpc/nest";
import { contract } from "@selfhost/contracts";
import { requireCaller } from "../../../gateway/context.js";
import { TeamService } from "../team.service.js";

@Controller()
export class RolesController {
  constructor(@Inject(TeamService) private readonly team: TeamService) {}

  @Implement(contract.roles.list)
  list() {
    return implement(contract.roles.list).handler(({ context }) =>
      this.team.listRoles(requireCaller(context)),
    );
  }

  @Implement(contract.roles.create)
  create() {
    return implement(contract.roles.create).handler(({ context, input }) =>
      this.team.createRole(requireCaller(context), input),
    );
  }

  @Implement(contract.roles.update)
  update() {
    return implement(contract.roles.update).handler(({ context, input }) =>
      this.team.updateRole(requireCaller(context), input),
    );
  }

  @Implement(contract.roles.delete)
  delete() {
    return implement(contract.roles.delete).handler(({ context, input }) =>
      this.team.deleteRole(requireCaller(context), input.id),
    );
  }
}
