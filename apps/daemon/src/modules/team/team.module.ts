import { Module } from "@nestjs/common";
import type { Store } from "@selfhost/db";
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
      inject: [STORE, AuthService],
      useFactory: (store: Store, auth: AuthService) => new TeamService(store, auth.accessTokens),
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
