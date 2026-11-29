import { Module } from "@nestjs/common";
import type { Store } from "@selfhost/db";
import { EventBus } from "../../core/events/event-bus.js";
import { AuthModule } from "../auth/auth.module.js";
import { AuthService } from "../auth/auth.service.js";
import { RemoteAccessModule } from "../remote-access/remote-access.module.js";
import { STORE } from "../../database/database.module.js";
import {
  AuditController,
  DevicesController,
  InvitesController,
  MembersController,
  RolesController,
} from "./controllers/index.js";
import { TeamService } from "./team.service.js";

@Module({
  imports: [AuthModule, RemoteAccessModule],
  providers: [
    {
      provide: TeamService,
      inject: [STORE, AuthService, EventBus],
      useFactory: (store: Store, auth: AuthService, events: EventBus) =>
        new TeamService(store, auth.accessTokens, Date.now, events),
    },
  ],
  controllers: [
    RolesController,
    MembersController,
    InvitesController,
    DevicesController,
    AuditController,
  ],
})
export class TeamModule {}
