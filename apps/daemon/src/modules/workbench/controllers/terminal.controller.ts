import { Controller, Inject } from "@nestjs/common";
import { Implement, implement } from "@orpc/nest";
import { contract } from "@selfhost/contracts";
import { requireCaller } from "../../../gateway/context.js";
import { TerminalService } from "../terminal/terminal.service.js";

@Controller()
export class TerminalController {
  constructor(@Inject(TerminalService) private readonly terminal: TerminalService) {}

  @Implement(contract.terminal.run)
  run() {
    return implement(contract.terminal.run).handler(({ context, input }) =>
      this.terminal.run(requireCaller(context), input.id, input.command),
    );
  }

  @Implement(contract.terminal.feed)
  feed() {
    return implement(contract.terminal.feed).handler(({ context, input }) =>
      this.terminal.feed(requireCaller(context), input.id, input.cursor),
    );
  }

  @Implement(contract.terminal.input)
  input() {
    return implement(contract.terminal.input).handler(({ context, input }) =>
      this.terminal.input(requireCaller(context), input.sessionId, input.data),
    );
  }

  @Implement(contract.terminal.kill)
  kill() {
    return implement(contract.terminal.kill).handler(({ context, input }) =>
      this.terminal.kill(requireCaller(context), input.sessionId),
    );
  }

  @Implement(contract.terminal.clear)
  clear() {
    return implement(contract.terminal.clear).handler(({ context, input }) =>
      this.terminal.clear(requireCaller(context), input.id),
    );
  }
}
