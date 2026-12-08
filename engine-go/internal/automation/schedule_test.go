package automation

import (
	"encoding/json"
	"errors"
	"os"
	"os/exec"
	"path/filepath"
	"strconv"
	"strings"
	"testing"
	"time"
)

var expressions = []string{
	"0 3 * * *", "30 2 * * *", "*/15 * * * *", "0 0 1 1 *", "@weekly", "@hourly", "0 9 * * mon-fri",
	"0 0 13 * fri", "15 4 1,15 * *", "0 0 29 2 *", "0 12 * jan,jul sun", "5-10/2 8 * * 7", "0 0 31 * *",
	"0 0 30 2 *", "61 * * * *", "* * *", "0 0 * * 8", "1-2-3 * * * *", "*/0 * * * *", "0 0 5-1 * *",
}

// Every start time is checked in two zones with daylight saving, across its changes.
var starts = []string{"2026-03-08T01:59:00Z", "2026-03-29T00:30:00Z", "2026-03-29T01:30:00Z", "2026-10-25T00:30:00Z",
	"2026-11-01T05:30:00Z", "2026-12-31T23:59:59Z", "2027-02-27T12:00:00Z", "2028-02-28T23:00:00Z"}

func TestNextRunLikeTheTypeScriptEngine(t *testing.T) {
	ts, _ := filepath.Abs("../../../packages/domain/dist/automation/schedule.js")
	_, nodeErr := exec.LookPath("node")
	if _, err := os.Stat(ts); err != nil || nodeErr != nil {
		t.Skip("node or the built domain package (pnpm build) is missing: compared nothing")
	}
	script := `const m = require(process.argv[1]); const out = [];
for (const e of JSON.parse(process.argv[2])) for (const s of JSON.parse(process.argv[3])) {
  try { out.push(String(m.nextRun({ kind: "cron", expression: e }, Date.parse(s)))); } catch (err) { out.push("error: " + err.message); }
}
process.stdout.write(JSON.stringify(out));`
	exprs, _ := json.Marshal(expressions)
	times, _ := json.Marshal(starts)
	for _, zone := range []string{"Europe/Berlin", "America/New_York"} {
		cmd := exec.Command("node", "-e", script, ts, string(exprs), string(times))
		cmd.Env = append(os.Environ(), "TZ="+zone)
		out, err := cmd.Output()
		if err != nil {
			t.Fatal(err)
		}
		var want []string
		_ = json.Unmarshal(out, &want)
		loc, _ := time.LoadLocation(zone)
		i := 0
		for _, e := range expressions {
			for _, s := range starts {
				at, _ := time.Parse(time.RFC3339, s)
				expr := e
				next, err := NextRun(Schedule{Kind: "cron", Expression: &expr}, at.UnixMilli(), loc)
				got := strconv.FormatInt(next, 10)
				var se *ScheduleError
				if errors.As(err, &se) {
					got = "error: " + se.Message
				} else if next == 0 {
					got = "null"
				}
				if got != want[i] {
					t.Errorf("%s %q from %s: TypeScript %s, Go %s", zone, e, s, want[i], got)
				}
				i++
			}
		}
	}
}

func TestValidate(t *testing.T) {
	day, at := 1, "03:30"
	loc, _ := time.LoadLocation("UTC")
	now := time.Date(2026, 12, 8, 12, 0, 0, 0, loc).UnixMilli()
	next, err := Validate(Schedule{Kind: "weekly", Day: &day, Time: &at}, now, loc)
	if err != nil || time.UnixMilli(next).In(loc).Format(time.RFC3339) != "2026-12-14T03:30:00Z" {
		t.Fatal(time.UnixMilli(next).In(loc), err)
	}
	never := "0 0 30 2 *"
	if _, err := Validate(Schedule{Kind: "cron", Expression: &never}, now, loc); err == nil || !strings.Contains(err.Error(), "never runs") {
		t.Fatal(err)
	}
	bad := "25:00"
	if _, err := Validate(Schedule{Kind: "daily", Time: &bad}, now, loc); err == nil {
		t.Fatal("took 25:00")
	}
}
