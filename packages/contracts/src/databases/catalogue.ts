/** A database people can add in one click (ADR-0027, ADR-0053). Runs in Docker. */
export interface DatabaseEngine {
  id: "postgres" | "mysql" | "mariadb" | "redis" | "mongodb";
  label: string;
  /**
   * Image with its registry and an exact version tag: fully qualified, because Podman's `docker`
   * refuses short names when it can't ask which registry to use.
   */
  image: string;
  /** The port it listens on inside its container. */
  port: number;
  /** Where it keeps its data inside the container (a Docker volume is mounted there). */
  dataPath: string;
  /** Settings that create its user and database on first start; ${USER}, ${PASSWORD}, ${NAME}. */
  env: Record<string, string>;
  /** Extra arguments for the container's command (e.g. Redis's password). */
  args?: string[];
  /** The setting an app gets when connected, and its value; ${HOST}, ${PORT} as well. */
  connection: { key: string; url: string };
}

export const DATABASE_ENGINES: readonly DatabaseEngine[] = [
  {
    id: "postgres",
    label: "PostgreSQL",
    image: "docker.io/library/postgres:17.7-alpine",
    port: 5432,
    dataPath: "/var/lib/postgresql/data",
    env: { POSTGRES_USER: "${USER}", POSTGRES_PASSWORD: "${PASSWORD}", POSTGRES_DB: "${NAME}" },
    connection: {
      key: "DATABASE_URL",
      url: "postgresql://${USER}:${PASSWORD}@${HOST}:${PORT}/${NAME}",
    },
  },
  {
    id: "mysql",
    label: "MySQL",
    image: "docker.io/library/mysql:8.4.7",
    port: 3306,
    dataPath: "/var/lib/mysql",
    env: {
      MYSQL_USER: "${USER}",
      MYSQL_PASSWORD: "${PASSWORD}",
      MYSQL_DATABASE: "${NAME}",
      MYSQL_RANDOM_ROOT_PASSWORD: "yes",
    },
    connection: { key: "DATABASE_URL", url: "mysql://${USER}:${PASSWORD}@${HOST}:${PORT}/${NAME}" },
  },
  {
    id: "mariadb",
    label: "MariaDB",
    image: "docker.io/library/mariadb:11.8.5",
    port: 3306,
    dataPath: "/var/lib/mysql",
    env: {
      MARIADB_USER: "${USER}",
      MARIADB_PASSWORD: "${PASSWORD}",
      MARIADB_DATABASE: "${NAME}",
      MARIADB_RANDOM_ROOT_PASSWORD: "yes",
    },
    connection: { key: "DATABASE_URL", url: "mysql://${USER}:${PASSWORD}@${HOST}:${PORT}/${NAME}" },
  },
  {
    id: "redis",
    label: "Redis",
    image: "docker.io/library/redis:7.4.7-alpine",
    port: 6379,
    dataPath: "/data",
    // The password comes from a setting inside the container, never the command line (which
    // every account on the computer can see).
    env: { REDIS_PASSWORD: "${PASSWORD}" },
    args: ["sh", "-c", 'exec redis-server --appendonly yes --requirepass "$REDIS_PASSWORD"'],
    connection: { key: "REDIS_URL", url: "redis://:${PASSWORD}@${HOST}:${PORT}" },
  },
  {
    id: "mongodb",
    label: "MongoDB",
    image: "docker.io/library/mongo:8.0.16",
    port: 27017,
    dataPath: "/data/db",
    env: {
      MONGO_INITDB_ROOT_USERNAME: "${USER}",
      MONGO_INITDB_ROOT_PASSWORD: "${PASSWORD}",
      MONGO_INITDB_DATABASE: "${NAME}",
    },
    connection: {
      key: "MONGODB_URL",
      url: "mongodb://${USER}:${PASSWORD}@${HOST}:${PORT}/${NAME}?authSource=admin",
    },
  },
];

/** Fill ${USER}, ${PASSWORD}, ${NAME}, ${HOST} and ${PORT} in a catalogue value. */
export function fillDatabase(
  template: string,
  values: { user: string; password: string; name: string; host?: string; port?: number },
): string {
  return template
    .replaceAll("${USER}", values.user)
    .replaceAll("${PASSWORD}", values.password)
    .replaceAll("${NAME}", values.name)
    .replaceAll("${HOST}", values.host ?? "127.0.0.1")
    .replaceAll("${PORT}", String(values.port ?? ""));
}
