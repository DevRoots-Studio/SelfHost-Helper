import { Controller, Inject } from "@nestjs/common";
import { Implement, implement } from "@orpc/nest";
import { contract } from "@selfhost/contracts";
import { AuthService } from "../../auth/auth.service.js";
import { requireCaller } from "../../../gateway/context.js";
import { TeamService } from "../team.service.js";

@Controller()
export class InvitesController {
  constructor(
    @Inject(TeamService) private readonly team: TeamService,
    @Inject(AuthService) private readonly auth: AuthService,
  ) {}

  @Implement(contract.invites.create)
  create() {
    return implement(contract.invites.create).handler(({ context, input }) =>
      this.team.createInvite(requireCaller(context), input),
    );
  }

  @Implement(contract.invites.list)
  list() {
    return implement(contract.invites.list).handler(({ context }) =>
      this.team.listInvites(requireCaller(context)),
    );
  }

  @Implement(contract.invites.revoke)
  revoke() {
    return implement(contract.invites.revoke).handler(({ context, input }) =>
      this.team.revokeInvite(requireCaller(context), input.id),
    );
  }

  @Implement(contract.invites.redeem)
  redeem() {
    return implement(contract.invites.redeem).handler(({ input }) => this.auth.redeemInvite(input));
  }
}
