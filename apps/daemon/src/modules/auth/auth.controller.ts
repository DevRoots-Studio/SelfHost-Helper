import { Controller, Inject } from "@nestjs/common";
import { Implement, implement } from "@orpc/nest";
import { contract } from "@selfhost/contracts";
import { requireCaller } from "../../gateway/context.js";
import { AuthService } from "./auth.service.js";

@Controller()
export class AuthController {
  constructor(@Inject(AuthService) private readonly auth: AuthService) {}

  @Implement(contract.auth.setupStatus)
  setupStatus() {
    return implement(contract.auth.setupStatus).handler(() => this.auth.setupStatus());
  }

  @Implement(contract.auth.redeemSetup)
  redeemSetup() {
    return implement(contract.auth.redeemSetup).handler(({ input }) =>
      this.auth.redeemSetup(input),
    );
  }

  @Implement(contract.auth.signInLocally)
  signInLocally() {
    return implement(contract.auth.signInLocally).handler(({ input }) =>
      this.auth.signInLocally(input),
    );
  }

  @Implement(contract.auth.refresh)
  refresh() {
    return implement(contract.auth.refresh).handler(({ input }) =>
      this.auth.refresh(input.refreshToken),
    );
  }

  @Implement(contract.auth.whoami)
  whoami() {
    return implement(contract.auth.whoami).handler(({ context }) =>
      this.auth.whoami(requireCaller(context)),
    );
  }
}
