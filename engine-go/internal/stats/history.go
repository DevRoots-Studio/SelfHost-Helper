package stats

import (
	"context"
	"database/sql"
	"math"
	"strconv"
	"strings"
	"sync"
	"time"

	"github.com/DevRoots-Studio/SelfHost-Helper/engine-go/internal/db"
)

const (
	minute = int64(60_000)
	hour   = 60 * minute
	day    = 24 * hour
	// How long each resolution is kept (ADR-0050).
	keepMinutes = 7 * day
	keepHours   = 90 * day
	// Hours re-rolled each time: catches up after the engine was off, idempotently.
	rerollHours = 24
)

// Ranges are the history ranges a client may ask for.
var Ranges = map[string]struct {
	Span       int64
	Resolution string
}{
	"1h":  {hour, "minute"},
	"24h": {day, "minute"},
	"7d":  {7 * day, "hour"},
	"30d": {30 * day, "hour"},
}

// Row is one period of a service's samples: CPU in tenths of a percent of a core, memory in bytes.
type Row struct {
	ServiceID, WorkspaceID, Resolution string
	At                                 int64
	CPUAvg, CPUMax                     int64
	MemoryAvg, MemoryMax               int64
	Samples                            int64
}

// Point is one period as the API returns it.
type Point struct {
	T         int64   `json:"t"`
	CPU       float64 `json:"cpu"`
	CPUMax    float64 `json:"cpuMax"`
	Memory    int64   `json:"memory"`
	MemoryMax int64   `json:"memoryMax"`
}

// History is a service's points over a range.
type History struct {
	Range      string  `json:"range"`
	Resolution string  `json:"resolution"`
	Points     []Point `json:"points"`
}

func floor(t, unit int64) int64 { return t / unit * unit }

// roundHalfUp is JavaScript's Math.round.
func roundHalfUp(x float64) int64 { return int64(math.Floor(x + 0.5)) }

// combine merges rows of one period: averages weighted by samples, the highest peaks.
func combine(rows []Row, resolution string, at int64) Row {
	out := Row{ServiceID: rows[0].ServiceID, WorkspaceID: rows[0].WorkspaceID, Resolution: resolution, At: at}
	var cpu, mem float64
	for _, r := range rows {
		out.Samples += r.Samples
		cpu += float64(r.CPUAvg * r.Samples)
		mem += float64(r.MemoryAvg * r.Samples)
		out.CPUMax = max(out.CPUMax, r.CPUMax)
		out.MemoryMax = max(out.MemoryMax, r.MemoryMax)
	}
	n := float64(out.Samples)
	if n == 0 {
		n = 1
	}
	out.CPUAvg, out.MemoryAvg = roundHalfUp(cpu/n), roundHalfUp(mem/n)
	return out
}

func toPoint(r Row) Point {
	return Point{T: r.At, CPU: float64(r.CPUAvg) / 10, CPUMax: float64(r.CPUMax) / 10, Memory: r.MemoryAvg, MemoryMax: r.MemoryMax}
}

type open struct {
	workspaceID                    string
	at                             int64
	cpuSum, cpuMax, memSum, memMax int64
	samples                        int64
}

// Recorder keeps apps' CPU and memory over time (12-observability, ADR-0050): live samples are
// summed into the current minute, written when it ends; once an hour the last day of minutes
// is rolled into hour rows, and rows past their retention are dropped.
type Recorder struct {
	DB  *db.DB
	Now func() time.Time
	Log func(string)

	mu         sync.Mutex
	open       map[string]*open
	rolledHour int64
}

func (h *Recorder) now() int64 {
	if h.Now != nil {
		return h.Now().UnixMilli()
	}
	return time.Now().UnixMilli()
}

func (h *Recorder) warn(msg string) {
	if h.Log != nil {
		h.Log(msg)
	}
}

func (o *open) row(serviceID string) Row {
	return Row{ServiceID: serviceID, WorkspaceID: o.workspaceID, Resolution: "minute", At: o.at,
		CPUAvg: roundHalfUp(float64(o.cpuSum) / float64(o.samples)), CPUMax: o.cpuMax,
		MemoryAvg: roundHalfUp(float64(o.memSum) / float64(o.samples)), MemoryMax: o.memMax, Samples: o.samples}
}

// Add records one live sample of a running app: CPU in percent of a core, memory in bytes.
func (h *Recorder) Add(serviceID, workspaceID string, s Sample) {
	at := floor(s.T, minute)
	h.mu.Lock()
	if h.open == nil {
		h.open = map[string]*open{}
	}
	var ended []Row
	o := h.open[serviceID]
	if o != nil && o.at != at {
		ended = append(ended, o.row(serviceID))
		o = nil
	}
	if o == nil {
		o = &open{workspaceID: workspaceID, at: at}
		h.open[serviceID] = o
	}
	cpu := roundHalfUp(s.CPU * 10)
	o.cpuSum += cpu
	o.cpuMax = max(o.cpuMax, cpu)
	o.memSum += s.Memory
	o.memMax = max(o.memMax, s.Memory)
	o.samples++
	h.mu.Unlock()
	h.write(ended)
}

// Tick writes minutes that have ended, and once an hour rolls up and sweeps.
func (h *Recorder) Tick(ctx context.Context) {
	now := h.now()
	current := floor(now, minute)
	h.mu.Lock()
	var ended []Row
	for id, o := range h.open {
		if o.at < current {
			ended = append(ended, o.row(id))
			delete(h.open, id)
		}
	}
	hr := floor(now, hour)
	roll := hr != h.rolledHour
	h.rolledHour = hr
	h.mu.Unlock()
	h.write(ended)
	if roll {
		if err := h.Rollup(ctx, hr); err != nil {
			h.warn("Couldn't roll up metrics: " + err.Error())
		}
	}
}

func scanRows(rows *sql.Rows, err error) ([]Row, error) {
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	var out []Row
	for rows.Next() {
		var r Row
		if err := rows.Scan(&r.ServiceID, &r.WorkspaceID, &r.Resolution, &r.At, &r.CPUAvg, &r.CPUMax, &r.MemoryAvg, &r.MemoryMax, &r.Samples); err != nil {
			return nil, err
		}
		out = append(out, r)
	}
	return out, rows.Err()
}

const metricCols = `service_id, workspace_id, resolution, at, cpu_avg, cpu_max, memory_avg, memory_max, samples`

// Rollup writes hour rows for the last day of completed hours before hr, then applies retention.
func (h *Recorder) Rollup(ctx context.Context, hr int64) error {
	minutes, err := scanRows(h.DB.QueryContext(ctx, `SELECT `+metricCols+` FROM service_metrics WHERE resolution = 'minute' AND at >= ? AND at < ?`,
		hr-rerollHours*hour, hr))
	if err != nil {
		return err
	}
	groups := map[string][]Row{}
	var order []string
	for _, r := range minutes {
		key := r.ServiceID + "@" + itoa(floor(r.At, hour))
		if _, ok := groups[key]; !ok {
			order = append(order, key)
		}
		groups[key] = append(groups[key], r)
	}
	now := h.now()
	return h.DB.Tx(ctx, func(tx *sql.Tx) error {
		for _, key := range order {
			rows := groups[key]
			r := combine(rows, "hour", floor(rows[0].At, hour))
			if _, err := tx.ExecContext(ctx, `INSERT INTO service_metrics (`+metricCols+`) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
				ON CONFLICT (service_id, resolution, at) DO UPDATE SET cpu_avg = excluded.cpu_avg, cpu_max = excluded.cpu_max,
				memory_avg = excluded.memory_avg, memory_max = excluded.memory_max, samples = excluded.samples`,
				r.ServiceID, r.WorkspaceID, r.Resolution, r.At, r.CPUAvg, r.CPUMax, r.MemoryAvg, r.MemoryMax, r.Samples); err != nil {
				return err
			}
		}
		if _, err := tx.ExecContext(ctx, `DELETE FROM service_metrics WHERE resolution = 'minute' AND at < ?`, now-keepMinutes); err != nil {
			return err
		}
		_, err := tx.ExecContext(ctx, `DELETE FROM service_metrics WHERE resolution = 'hour' AND at < ?`, now-keepHours)
		return err
	})
}

func itoa(n int64) string { return strconv.FormatInt(n, 10) }

// write stores minute rows; a period that already has one (the engine restarted mid-minute) is
// merged: averages weighted by their samples, the higher peaks.
func (h *Recorder) write(rows []Row) {
	for _, r := range rows {
		_, err := h.DB.ExecContext(context.Background(), `INSERT INTO service_metrics (`+metricCols+`) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
			ON CONFLICT (service_id, resolution, at) DO UPDATE SET
			cpu_avg = (cpu_avg * samples + excluded.cpu_avg * excluded.samples) / (samples + excluded.samples),
			memory_avg = (memory_avg * samples + excluded.memory_avg * excluded.samples) / (samples + excluded.samples),
			cpu_max = case when cpu_max > excluded.cpu_max then cpu_max else excluded.cpu_max end,
			memory_max = case when memory_max > excluded.memory_max then memory_max else excluded.memory_max end,
			samples = samples + excluded.samples`,
			r.ServiceID, r.WorkspaceID, r.Resolution, r.At, r.CPUAvg, r.CPUMax, r.MemoryAvg, r.MemoryMax, r.Samples)
		if err != nil {
			h.warn("Couldn't save metrics: " + err.Error())
		}
	}
}

func (h *Recorder) list(ctx context.Context, workspaceID, serviceID, resolution string, from int64) ([]Row, error) {
	return scanRows(h.DB.QueryContext(ctx, `SELECT `+metricCols+` FROM service_metrics
		WHERE workspace_id = ? AND service_id = ? AND resolution = ? AND at >= ? ORDER BY at`, workspaceID, serviceID, resolution, from))
}

// Read is a service's history over a range.
func (h *Recorder) Read(ctx context.Context, workspaceID, serviceID, rng string) (History, error) {
	spec := Ranges[rng]
	now := h.now()
	h.mu.Lock()
	var live []Row
	if o := h.open[serviceID]; o != nil {
		live = append(live, o.row(serviceID))
	}
	h.mu.Unlock()
	out := History{Range: rng, Resolution: spec.Resolution, Points: []Point{}}
	if spec.Resolution == "minute" {
		rows, err := h.list(ctx, workspaceID, serviceID, "minute", now-spec.Span)
		if err != nil {
			return out, err
		}
		for _, r := range append(rows, live...) {
			out.Points = append(out.Points, toPoint(r))
		}
		return out, nil
	}
	// Hours rolled so far, and the hour under way from its minutes.
	hr := floor(now, hour)
	hours, err := h.list(ctx, workspaceID, serviceID, "hour", now-spec.Span)
	if err != nil {
		return out, err
	}
	minutes, err := h.list(ctx, workspaceID, serviceID, "minute", hr)
	if err != nil {
		return out, err
	}
	for _, r := range hours {
		if r.At < hr {
			out.Points = append(out.Points, toPoint(r))
		}
	}
	if current := append(minutes, live...); len(current) > 0 {
		out.Points = append(out.Points, toPoint(combine(current, "hour", hr)))
	}
	return out, nil
}

// Forget drops removed apps' history.
func (h *Recorder) Forget(ctx context.Context, ids []string) {
	if len(ids) == 0 {
		return
	}
	h.mu.Lock()
	args := []any{}
	for _, id := range ids {
		delete(h.open, id)
		args = append(args, id)
	}
	h.mu.Unlock()
	if _, err := h.DB.ExecContext(ctx, `DELETE FROM service_metrics WHERE service_id IN (`+strings.TrimSuffix(strings.Repeat("?,", len(ids)), ",")+`)`, args...); err != nil {
		h.warn("Couldn't drop metrics: " + err.Error())
	}
}

// Flush writes the minutes under way, so a restart loses nothing.
func (h *Recorder) Flush() {
	h.mu.Lock()
	var rows []Row
	for id, o := range h.open {
		rows = append(rows, o.row(id))
	}
	h.open = map[string]*open{}
	h.mu.Unlock()
	h.write(rows)
}
