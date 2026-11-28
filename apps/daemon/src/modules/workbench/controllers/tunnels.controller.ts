import { Controller, Inject } from "@nestjs/common";
import { Implement, implement } from "@orpc/nest";
import { contract } from "@selfhost/contracts";
import { requireCaller } from "../../../gateway/context.js";
import { TunnelsService } from "../tunnels/tunnels.service.js";

@Controller()
export class TunnelsController {
  constructor(@Inject(TunnelsService) private readonly tunnels: TunnelsService) {}

  @Implement(contract.tunnels.get)
  get() {
    return implement(contract.tunnels.get).handler(({ context, input }) =>
      this.tunnels.get(requireCaller(context), input.id),
    );
  }

  @Implement(contract.tunnels.start)
  start() {
    return implement(contract.tunnels.start).handler(({ context, input }) =>
      this.tunnels.start(requireCaller(context), input),
    );
  }

  @Implement(contract.tunnels.stop)
  stop() {
    return implement(contract.tunnels.stop).handler(({ context, input }) =>
      this.tunnels.stop(requireCaller(context), input.id),
    );
  }

  @Implement(contract.tunnels.remove)
  remove() {
    return implement(contract.tunnels.remove).handler(({ context, input }) =>
      this.tunnels.remove(requireCaller(context), input.id),
    );
  }
}
