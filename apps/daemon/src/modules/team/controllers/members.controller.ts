import { Controller, Inject } from "@nestjs/common";
import { Implement, implement } from "@orpc/nest";
import { contract } from "@selfhost/contracts";
import { requireCaller } from "../../../gateway/context.js";
import { TeamService } from "../team.service.js";

@Controller()
export class MembersController {
  constructor(@Inject(TeamService) private readonly team: TeamService) {}

  @Implement(contract.members.list)
  list() {
    return implement(contract.members.list).handler(({ context }) =>
      this.team.listMembers(requireCaller(context)),
    );
  }

  @Implement(contract.members.setRoles)
  setRoles() {
    return implement(contract.members.setRoles).handler(({ context, input }) =>
      this.team.setMemberRoles(requireCaller(context), input.userId, input.roleIds),
    );
  }

  @Implement(contract.members.remove)
  remove() {
    return implement(contract.members.remove).handler(({ context, input }) =>
      this.team.removeMember(requireCaller(context), input.userId),
    );
  }
}
