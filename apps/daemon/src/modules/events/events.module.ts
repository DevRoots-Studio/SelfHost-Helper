import { Module } from "@nestjs/common";
import { AuthModule } from "../auth/auth.module.js";
import { EventsController } from "./events.controller.js";

/** Live domain events for clients (ADR-0023). */
@Module({ imports: [AuthModule], controllers: [EventsController] })
export class EventsModule {}
