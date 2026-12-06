import { Controller, Inject } from "@nestjs/common";
import { Implement, implement } from "@orpc/nest";
import { contract } from "@selfhost/contracts";
import { requireCaller } from "../../gateway/context.js";
import { DomainsService } from "./domains.service.js";

@Controller()
export class DomainsController {
  constructor(@Inject(DomainsService) private readonly domains: DomainsService) {}

  @Implement(contract.domains.list)
  list() {
    return implement(contract.domains.list).handler(({ context, input }) =>
      this.domains.list(requireCaller(context), input.id),
    );
  }

  @Implement(contract.domains.add)
  add() {
    return implement(contract.domains.add).handler(({ context, input }) =>
      this.domains.add(requireCaller(context), input.id, input.hostname),
    );
  }

  @Implement(contract.domains.remove)
  remove() {
    return implement(contract.domains.remove).handler(({ context, input }) =>
      this.domains.remove(requireCaller(context), input.id, input.domainId),
    );
  }

  @Implement(contract.domains.settings)
  settings() {
    return implement(contract.domains.settings).handler(() => this.domains.state());
  }

  @Implement(contract.domains.setSettings)
  setSettings() {
    return implement(contract.domains.setSettings).handler(({ input }) =>
      this.domains.setSettings(input),
    );
  }
}
