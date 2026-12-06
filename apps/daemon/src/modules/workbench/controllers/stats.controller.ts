import { Controller, Inject } from "@nestjs/common";
import { Implement, implement } from "@orpc/nest";
import { contract } from "@selfhost/contracts";
import { requireCaller } from "../../../gateway/context.js";
import { StatsService } from "../stats/stats.service.js";

@Controller()
export class StatsController {
  constructor(@Inject(StatsService) private readonly stats: StatsService) {}

  @Implement(contract.stats.get)
  get() {
    return implement(contract.stats.get).handler(({ context, input }) =>
      this.stats.get(requireCaller(context), input.id),
    );
  }

  @Implement(contract.stats.history)
  history() {
    return implement(contract.stats.history).handler(({ context, input }) =>
      this.stats.history(requireCaller(context), input.id, input.range),
    );
  }
}
