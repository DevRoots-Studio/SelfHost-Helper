package contract

import "math/big"

// Permission bits (ADR-0009). APPEND-ONLY, the same positions as packages/contracts: they are a
// compatibility surface between clients and engines.
const (
	ViewWorkspace       uint64 = 1 << 0
	Administrator       uint64 = 1 << 1
	ManageWorkspace     uint64 = 1 << 2
	ManageMembers       uint64 = 1 << 3
	ManageRoles         uint64 = 1 << 4
	ViewAuditLog        uint64 = 1 << 5
	ProjectView         uint64 = 1 << 10
	ProjectCreate       uint64 = 1 << 11
	ProjectEdit         uint64 = 1 << 12
	ProjectDelete       uint64 = 1 << 13
	ServiceControl      uint64 = 1 << 14
	ServiceDeploy       uint64 = 1 << 15
	ServiceEditCommands uint64 = 1 << 16
	EnvView             uint64 = 1 << 17
	EnvEdit             uint64 = 1 << 18
	SecretsRead         uint64 = 1 << 19
	LogsView            uint64 = 1 << 20
	MetricsView         uint64 = 1 << 21
	FilesRead           uint64 = 1 << 25
	FilesWrite          uint64 = 1 << 26
	GitRead             uint64 = 1 << 27
	GitWrite            uint64 = 1 << 28
	TerminalOpen        uint64 = 1 << 29
	ExposureView        uint64 = 1 << 35
	ExposureManage      uint64 = 1 << 36
	BackupsManage       uint64 = 1 << 40
	SchedulesManage     uint64 = 1 << 41
	RuntimesManage      uint64 = 1 << 42
	ToolsManage         uint64 = 1 << 43
	NotificationsManage uint64 = 1 << 44
	DaemonUpdate        uint64 = 1 << 45
)

// AllPermissions is every known bit.
const AllPermissions = ViewWorkspace | Administrator | ManageWorkspace | ManageMembers | ManageRoles |
	ViewAuditLog | ProjectView | ProjectCreate | ProjectEdit | ProjectDelete | ServiceControl |
	ServiceDeploy | ServiceEditCommands | EnvView | EnvEdit | SecretsRead | LogsView | MetricsView |
	FilesRead | FilesWrite | GitRead | GitWrite | TerminalOpen | ExposureView | ExposureManage |
	BackupsManage | SchedulesManage | RuntimesManage | ToolsManage | NotificationsManage | DaemonUpdate

// DefaultRole is one of the roles every new workspace starts with.
type DefaultRole struct {
	Name        string
	Position    int
	Color       string
	Permissions uint64
}

var DefaultRoles = []DefaultRole{
	{"Admin", 40, "#e11d48", Administrator},
	{"Developer", 30, "#2563eb", ViewWorkspace | ProjectView | ProjectCreate | ProjectEdit | ServiceControl |
		ServiceDeploy | EnvView | EnvEdit | LogsView | MetricsView | FilesRead | FilesWrite | GitRead | GitWrite | ExposureView},
	{"Operator", 20, "#16a34a", ViewWorkspace | ProjectView | ServiceControl | LogsView | MetricsView |
		ExposureView | ExposureManage | BackupsManage},
	{"Viewer", 10, "#64748b", ViewWorkspace | ProjectView | LogsView | MetricsView},
}

// ParsePermissions reads the decimal storage format; bits beyond 64 are unknown and ignored.
func ParsePermissions(s string) uint64 {
	n, ok := new(big.Int).SetString(s, 10)
	if !ok || n.Sign() < 0 {
		return 0
	}
	return new(big.Int).And(n, new(big.Int).SetUint64(^uint64(0))).Uint64()
}

// BasePermissions is the OR of a member's roles; owners and administrators have everything.
func BasePermissions(isOwner bool, roles []uint64) uint64 {
	if isOwner {
		return AllPermissions
	}
	var base uint64
	for _, r := range roles {
		base |= r
	}
	if base&Administrator != 0 {
		return AllPermissions
	}
	return base
}
