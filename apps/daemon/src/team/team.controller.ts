import { Controller, Inject } from "@nestjs/common";
import { Implement, implement } from "@orpc/nest";
import { contract } from "@selfhost/contracts";
import { AuthService } from "../auth/auth.service.js";
import { requireCaller } from "../gateway/context.js";
import { TeamService } from "./team.service.js";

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

@Controller()
export class DevicesController {
  constructor(@Inject(TeamService) private readonly team: TeamService) {}

  @Implement(contract.devices.list)
  list() {
    return implement(contract.devices.list).handler(({ context, input }) =>
      this.team.listDevices(requireCaller(context), input.all),
    );
  }

  @Implement(contract.devices.revoke)
  revoke() {
    return implement(contract.devices.revoke).handler(({ context, input }) =>
      this.team.revokeDevice(requireCaller(context), input.id),
    );
  }
}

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
