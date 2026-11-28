import { Controller, Inject } from "@nestjs/common";
import { Implement, implement } from "@orpc/nest";
import { contract, formatInviteLink } from "@selfhost/contracts";
import { AuthService } from "../../auth/auth.service.js";
import { requireCaller } from "../../../gateway/context.js";
import { RemoteAccessService } from "../../remote-access/remote-access.service.js";
import { TeamService } from "../team.service.js";

@Controller()
export class InvitesController {
  constructor(
    @Inject(TeamService) private readonly team: TeamService,
    @Inject(AuthService) private readonly auth: AuthService,
    @Inject(RemoteAccessService) private readonly remote: RemoteAccessService,
  ) {}

  @Implement(contract.invites.create)
  create() {
    return implement(contract.invites.create).handler(async ({ context, input }) => {
      const { address, ...rest } = input;
      const invite = await this.team.createInvite(requireCaller(context), rest);
      // With remote access on, the link carries where to connect and the key to pin (ADR-0010).
      const target = await this.remote.inviteTarget();
      const link = target
        ? formatInviteLink({
            code: invite.code,
            address: address ?? target.address,
            fingerprint: target.fingerprint,
          })
        : null;
      return { ...invite, link };
    });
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
