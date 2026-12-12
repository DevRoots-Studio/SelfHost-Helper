package projects

import (
	"context"
	"crypto/rand"
	"database/sql"
	"encoding/base64"
	"encoding/json"
	"os"
	"path/filepath"
	"strconv"
	"strings"

	"github.com/DevRoots-Studio/SelfHost-Helper/engine-go/internal/contract"
	"github.com/DevRoots-Studio/SelfHost-Helper/engine-go/internal/db"
	"github.com/DevRoots-Studio/SelfHost-Helper/engine-go/internal/docker"
	"github.com/DevRoots-Studio/SelfHost-Helper/engine-go/internal/ids"
)

// DatabaseEngine is a database people can add in one click (ADR-0027, ADR-0053), run in Docker:
// @selfhost/contracts' catalogue.
type DatabaseEngine struct {
	ID, Label string
	// Image is fully qualified, with an exact version: Podman's docker refuses short names when
	// it can't ask which registry to use.
	Image    string
	Port     int
	DataPath string
	// Env creates its user and database on first start; ${USER}, ${PASSWORD}, ${NAME}. In order.
	Env  [][2]string
	Args []string
	// ConnectionKey is the setting an app gets when connected; ConnectionURL its value.
	ConnectionKey, ConnectionURL string
}

// DatabaseEngines is the catalogue.
var DatabaseEngines = []DatabaseEngine{
	{ID: "postgres", Label: "PostgreSQL", Image: "docker.io/library/postgres:17.7-alpine", Port: 5432,
		DataPath:      "/var/lib/postgresql/data",
		Env:           [][2]string{{"POSTGRES_USER", "${USER}"}, {"POSTGRES_PASSWORD", "${PASSWORD}"}, {"POSTGRES_DB", "${NAME}"}},
		ConnectionKey: "DATABASE_URL", ConnectionURL: "postgresql://${USER}:${PASSWORD}@${HOST}:${PORT}/${NAME}"},
	{ID: "mysql", Label: "MySQL", Image: "docker.io/library/mysql:8.4.7", Port: 3306, DataPath: "/var/lib/mysql",
		Env: [][2]string{{"MYSQL_USER", "${USER}"}, {"MYSQL_PASSWORD", "${PASSWORD}"}, {"MYSQL_DATABASE", "${NAME}"},
			{"MYSQL_RANDOM_ROOT_PASSWORD", "yes"}},
		ConnectionKey: "DATABASE_URL", ConnectionURL: "mysql://${USER}:${PASSWORD}@${HOST}:${PORT}/${NAME}"},
	{ID: "mariadb", Label: "MariaDB", Image: "docker.io/library/mariadb:11.8.5", Port: 3306, DataPath: "/var/lib/mysql",
		Env: [][2]string{{"MARIADB_USER", "${USER}"}, {"MARIADB_PASSWORD", "${PASSWORD}"}, {"MARIADB_DATABASE", "${NAME}"},
			{"MARIADB_RANDOM_ROOT_PASSWORD", "yes"}},
		ConnectionKey: "DATABASE_URL", ConnectionURL: "mysql://${USER}:${PASSWORD}@${HOST}:${PORT}/${NAME}"},
	// The password comes from a setting inside the container, never the command line (which
	// every account on the computer can see).
	{ID: "redis", Label: "Redis", Image: "docker.io/library/redis:7.4.7-alpine", Port: 6379, DataPath: "/data",
		Env:           [][2]string{{"REDIS_PASSWORD", "${PASSWORD}"}},
		Args:          []string{"sh", "-c", `exec redis-server --appendonly yes --requirepass "$REDIS_PASSWORD"`},
		ConnectionKey: "REDIS_URL", ConnectionURL: "redis://:${PASSWORD}@${HOST}:${PORT}"},
	{ID: "mongodb", Label: "MongoDB", Image: "docker.io/library/mongo:8.0.16", Port: 27017, DataPath: "/data/db",
		Env: [][2]string{{"MONGO_INITDB_ROOT_USERNAME", "${USER}"}, {"MONGO_INITDB_ROOT_PASSWORD", "${PASSWORD}"},
			{"MONGO_INITDB_DATABASE", "${NAME}"}},
		ConnectionKey: "MONGODB_URL", ConnectionURL: "mongodb://${USER}:${PASSWORD}@${HOST}:${PORT}/${NAME}?authSource=admin"},
}

type databaseValues struct {
	User, Password, Name, Host string
	Port                       int
}

// fillDatabase fills ${USER}, ${PASSWORD}, ${NAME}, ${HOST} and ${PORT} in a catalogue value.
func fillDatabase(template string, v databaseValues) string {
	host, port := v.Host, ""
	if host == "" {
		host = "127.0.0.1"
	}
	if v.Port != 0 {
		port = strconv.Itoa(v.Port)
	}
	return strings.NewReplacer("${USER}", v.User, "${PASSWORD}", v.Password, "${NAME}", v.Name,
		"${HOST}", host, "${PORT}", port).Replace(template)
}

func databaseEngine(id string) *DatabaseEngine {
	for i := range DatabaseEngines {
		if DatabaseEngines[i].ID == id {
			return &DatabaseEngines[i]
		}
	}
	return nil
}

// CreateDatabase adds a database from the catalogue: its own app, in Docker, with a generated
// user and password, deployed at once.
func (s *Service) CreateDatabase(ctx context.Context, c Caller, engineID, name string) (contract.Project, error) {
	engine := databaseEngine(engineID)
	if engine == nil {
		return contract.Project{}, &Error{Code: "BAD_REQUEST", Message: "That database isn't in the list."}
	}
	if s.DatabasesDir == "" {
		return contract.Project{}, &Error{Code: "PRECONDITION_FAILED", Message: "Databases aren't set up on this engine."}
	}
	secret := make([]byte, 24)
	if _, err := rand.Read(secret); err != nil {
		return contract.Project{}, err
	}
	dbName := strings.ReplaceAll(Slugify(name), "-", "_")
	values := databaseValues{User: "app", Password: base64.RawURLEncoding.EncodeToString(secret), Name: dbName}
	folder := filepath.Join(s.DatabasesDir, ids.UUIDv7())
	if err := os.MkdirAll(folder, 0o700); err != nil {
		return contract.Project{}, err
	}
	image, _ := json.Marshal(docker.Image{Name: engine.Image, Port: engine.Port, DataPath: engine.DataPath, Args: engine.Args})
	// A database's first start creates its files; give it time.
	timeout := 180
	plan := contract.Plan{Detector: "database:" + engine.ID, Confidence: 1, Install: []contract.Step{}, Build: []contract.Step{},
		Start: &contract.Step{Command: engine.ID, Args: []string{}}, Workdir: ".",
		Ports: []contract.PlanPort{{Name: "db", Protocol: "tcp"}}, Env: []contract.PlanEnvVar{},
		Notes:               []string{engine.Label + ", in Docker (" + engine.Image + "). Its data is kept in a Docker volume."},
		StartTimeoutSeconds: &timeout, Image: image}
	env := make([]contract.EnvInput, 0, len(engine.Env))
	for _, kv := range engine.Env {
		value := fillDatabase(kv[1], values)
		env = append(env, contract.EnvInput{Key: kv[0], Value: &value, Secret: strings.Contains(kv[1], "${PASSWORD}")})
	}
	project, err := s.insert(ctx, c, insertInput{Name: name, Folder: folder, Plan: plan, Env: env, Driver: "docker",
		Deploy: true, Audit: map[string]any{"name": name, "database": engine.ID}})
	if err != nil {
		return contract.Project{}, err
	}
	return s.Get(ctx, c, project)
}

// ConnectDatabase gives an app a database's connection URL as a secret setting (DATABASE_URL…).
func (s *Service) ConnectDatabase(ctx context.Context, c Caller, appID, databaseID string) ([]contract.EnvVar, error) {
	app, err := db.GetService(ctx, s.DB, c.WorkspaceID, appID)
	if err != nil {
		return nil, err
	}
	database, err := db.GetService(ctx, s.DB, c.WorkspaceID, databaseID)
	if err != nil {
		return nil, err
	}
	if app == nil || database == nil {
		return nil, notFound("Service")
	}
	var engine *DatabaseEngine
	if database.Plan != nil {
		engine = databaseEngine(strings.TrimPrefix(database.Plan.Detector, "database:"))
		if engine != nil && database.Plan.Detector != "database:"+engine.ID {
			engine = nil
		}
	}
	if engine == nil || !database.Port.Valid {
		return nil, &Error{Code: "BAD_REQUEST", Message: "That isn't a database."}
	}
	dbEnv, err := db.ListEnv(ctx, s.DB, c.WorkspaceID, database.ID)
	if err != nil {
		return nil, err
	}
	read := func(key string) (string, error) {
		for _, r := range dbEnv {
			if r.Key == key {
				if r.Secret {
					return s.Secrets.Decrypt(r.Value)
				}
				return r.Value, nil
			}
		}
		return "", nil
	}
	valueOf := func(marker string) (string, error) {
		for _, kv := range engine.Env {
			if kv[1] == marker {
				return read(kv[0])
			}
		}
		return "", nil
	}
	var values databaseValues
	for _, f := range []struct {
		marker string
		into   *string
	}{{"${USER}", &values.User}, {"${PASSWORD}", &values.Password}, {"${NAME}", &values.Name}} {
		if *f.into, err = valueOf(f.marker); err != nil {
			return nil, err
		}
	}
	values.Host, values.Port = "127.0.0.1", int(database.Port.Int64)
	url := fillDatabase(engine.ConnectionURL, values)
	existing, err := db.ListEnv(ctx, s.DB, c.WorkspaceID, app.ID)
	if err != nil {
		return nil, err
	}
	added, err := s.envRows(c, app.ID, []contract.EnvInput{{Key: engine.ConnectionKey, Value: &url, Secret: true}})
	if err != nil {
		return nil, err
	}
	rows := []db.EnvRow{}
	for _, r := range existing {
		if r.Key != engine.ConnectionKey {
			rows = append(rows, r)
		}
	}
	rows = append(rows, added...)
	err = s.DB.Tx(ctx, func(tx *sql.Tx) error {
		if err := db.ReplaceEnv(ctx, tx, c.WorkspaceID, app.ID, rows); err != nil {
			return err
		}
		return s.audit(ctx, tx, c, "service.database_connected", app.ProjectID,
			map[string]any{"database": database.ProjectID, "key": engine.ConnectionKey})
	})
	if err != nil {
		return nil, err
	}
	s.changed(c, "project.changed", "projectId", app.ProjectID, "updated")
	return s.toEnv(c, rows)
}
