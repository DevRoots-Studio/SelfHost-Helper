import { Controller, Inject } from "@nestjs/common";
import { Implement, implement } from "@orpc/nest";
import { contract } from "@selfhost/contracts";
import { requireCaller } from "../../gateway/context.js";
import { OnboardingService } from "./onboarding.service.js";

@Controller()
export class OnboardingController {
  constructor(@Inject(OnboardingService) private readonly onboarding: OnboardingService) {}

  @Implement(contract.onboarding.get)
  get() {
    return implement(contract.onboarding.get).handler(({ context }) =>
      this.onboarding.get(requireCaller(context)),
    );
  }

  @Implement(contract.onboarding.start)
  start() {
    return implement(contract.onboarding.start).handler(({ context, input }) =>
      this.onboarding.start(requireCaller(context), input.example),
    );
  }

  @Implement(contract.onboarding.complete)
  complete() {
    return implement(contract.onboarding.complete).handler(({ context }) =>
      this.onboarding.complete(requireCaller(context)),
    );
  }
}
