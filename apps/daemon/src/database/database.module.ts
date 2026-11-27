import { Global, Inject, Logger, Module, type OnApplicationShutdown } from "@nestjs/common";
import { createStore, openDatabase, type Store } from "@selfhost/db";
import { DAEMON_CONFIG, type DaemonConfig } from "../core/config.js";

/** Nest injection token for the {@link Store}. */
export const STORE = Symbol("STORE");

class StoreLifecycle implements OnApplicationShutdown {
  constructor(@Inject(STORE) private readonly store: Store) {}
  async onApplicationShutdown(): Promise<void> {
    await this.store.close();
  }
}

/** Opens (backing up and migrating) the database at startup — step 2 of 03-daemon. */
@Global()
@Module({
  providers: [
    {
      provide: STORE,
      inject: [DAEMON_CONFIG],
      useFactory: async (config: DaemonConfig): Promise<Store> => {
        const store = createStore(await openDatabase(config.database));
        new Logger("Database").log(
          config.database.dialect === "sqlite"
            ? `SQLite at ${config.database.file}`
            : "Postgres (SELFHOST_DATABASE_URL)",
        );
        return store;
      },
    },
    StoreLifecycle,
  ],
  exports: [STORE],
})
export class DatabaseModule {}
