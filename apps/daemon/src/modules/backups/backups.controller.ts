import { Controller, Inject } from "@nestjs/common";
import { Implement, implement } from "@orpc/nest";
import { contract } from "@selfhost/contracts";
import { requireCaller } from "../../gateway/context.js";
import { BackupsService } from "./backups.service.js";

@Controller()
export class BackupsController {
  constructor(@Inject(BackupsService) private readonly backups: BackupsService) {}

  @Implement(contract.backups.get)
  get() {
    return implement(contract.backups.get).handler(() => this.backups.get());
  }

  @Implement(contract.backups.setSettings)
  setSettings() {
    return implement(contract.backups.setSettings).handler(({ context, input }) =>
      this.backups.setSettings(requireCaller(context), input),
    );
  }

  @Implement(contract.backups.setPassphrase)
  setPassphrase() {
    return implement(contract.backups.setPassphrase).handler(({ context, input }) =>
      this.backups.setPassphrase(requireCaller(context), input.passphrase),
    );
  }

  @Implement(contract.backups.create)
  create() {
    return implement(contract.backups.create).handler(({ context }) =>
      this.backups.create(requireCaller(context)),
    );
  }

  @Implement(contract.backups.download)
  download() {
    return implement(contract.backups.download).handler(({ input }) =>
      this.backups.download(input.name),
    );
  }

  @Implement(contract.backups.remove)
  remove() {
    return implement(contract.backups.remove).handler(({ context, input }) =>
      this.backups.remove(requireCaller(context), input.name),
    );
  }

  @Implement(contract.backups.restore)
  restore() {
    return implement(contract.backups.restore).handler(({ context, input }) =>
      this.backups.restore(requireCaller(context), input),
    );
  }
}
