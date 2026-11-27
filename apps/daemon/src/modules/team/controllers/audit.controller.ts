import { Controller, Inject } from "@nestjs/common";
import { Implement, implement } from "@orpc/nest";
import { contract } from "@selfhost/contracts";
import { requireCaller } from "../../../gateway/context.js";
import { TeamService } from "../team.service.js";

@Controller()
export class AuditController {
  constructor(@Inject(TeamService) private readonly team: TeamService) {}

  @Implement(contract.audit.list)
  list() {
    return implement(contract.audit.list).handler(({ context, input }) =>
      this.team.listAudit(requireCaller(context), input),
    );
  }
}
