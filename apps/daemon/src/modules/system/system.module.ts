import { Global, Module } from "@nestjs/common";
import { ShutdownRequests } from "../../core/shutdown-requests.js";
import { SystemController } from "./system.controller.js";

@Global()
@Module({
  controllers: [SystemController],
  providers: [{ provide: ShutdownRequests, useValue: new ShutdownRequests() }],
  exports: [ShutdownRequests],
})
export class SystemModule {}
