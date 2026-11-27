import { Controller, Inject } from "@nestjs/common";
import { Implement, implement } from "@orpc/nest";
import { contract } from "@selfhost/contracts";
import { requireCaller } from "../../../gateway/context.js";
import { TeamService } from "../team.service.js";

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
