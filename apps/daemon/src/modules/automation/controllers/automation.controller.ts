import { Controller, Inject } from "@nestjs/common";
import { Implement, implement } from "@orpc/nest";
import { contract } from "@selfhost/contracts";
import { requireCaller } from "../../../gateway/context.js";
import { AutomationService } from "../automation.service.js";

@Controller()
export class AutomationController {
  constructor(@Inject(AutomationService) private readonly automation: AutomationService) {}

  @Implement(contract.automation.get)
  get() {
    return implement(contract.automation.get).handler(({ context, input }) =>
      this.automation.get(requireCaller(context), input.id),
    );
  }

  @Implement(contract.automation.setGit)
  setGit() {
    return implement(contract.automation.setGit).handler(({ context, input }) =>
      this.automation.setGit(requireCaller(context), input),
    );
  }

  @Implement(contract.automation.setSchedule)
  setSchedule() {
    return implement(contract.automation.setSchedule).handler(({ context, input }) =>
      this.automation.setSchedule(requireCaller(context), input),
    );
  }

  @Implement(contract.automation.setWebhook)
  setWebhook() {
    return implement(contract.automation.setWebhook).handler(({ context, input }) =>
      this.automation.setWebhook(requireCaller(context), input),
    );
  }

  @Implement(contract.automation.check)
  check() {
    return implement(contract.automation.check).handler(({ context, input }) =>
      this.automation.check(requireCaller(context), input.id),
    );
  }

  @Implement(contract.automation.deployPending)
  deployPending() {
    return implement(contract.automation.deployPending).handler(({ context, input }) =>
      this.automation.deployPending(requireCaller(context), input.id),
    );
  }
}
