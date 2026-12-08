// Package automation is a service's automatic deployments: push-to-deploy from its Git remote
// (ADR-0034) and a schedule that redeploys it (ADR-0048), as the TypeScript engine has them.
package automation

import (
	"fmt"
	"regexp"
	"sort"
	"strconv"
	"strings"
	"time"
)

// Schedule is when a scheduled redeploy runs: daily or weekly at a time, or a 5-field cron
// expression, in the engine computer's time zone.
type Schedule struct {
	Kind       string  `json:"kind"` // daily | weekly | cron
	Time       *string `json:"time,omitempty"`
	Day        *int    `json:"day,omitempty"` // 0 = Sunday … 6 = Saturday
	Expression *string `json:"expression,omitempty"`
}

// ScheduleError says what's wrong with a schedule.
type ScheduleError struct{ Message string }

func (e *ScheduleError) Error() string { return e.Message }

func scheduleError(format string, a ...any) error {
	return &ScheduleError{fmt.Sprintf(format, a...)}
}

type field struct {
	min, max int
	names    []string
}

var (
	fields = []field{
		{0, 59, nil}, // minute
		{0, 23, nil}, // hour
		{1, 31, nil}, // day of month
		{1, 12, []string{"jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"}},
		{0, 7, []string{"sun", "mon", "tue", "wed", "thu", "fri", "sat"}}, // 7 is Sunday too
	}
	fieldNames = []string{"minute", "hour", "day of the month", "month", "day of the week"}
	macros     = map[string]string{
		"@yearly": "0 0 1 1 *", "@annually": "0 0 1 1 *", "@monthly": "0 0 1 * *", "@weekly": "0 0 * * 0",
		"@daily": "0 0 * * *", "@midnight": "0 0 * * *", "@hourly": "0 * * * *",
	}
	twoDigits = regexp.MustCompile(`^\d{1,2}$`)
	timeOfDay = regexp.MustCompile(`^([01]\d|2[0-3]):[0-5]\d$`)
)

// CronSpec is a read cron expression.
type CronSpec struct {
	Minutes, Hours                     []int
	Days, Months, Weekdays             map[int]bool
	DayOrWeekday                       bool // both restricted: either matching is enough
	DaysRestricted, WeekdaysRestricted bool
}

func parseValue(text string, f field, name string) (int, error) {
	lower := strings.ToLower(text)
	for i, n := range f.names {
		if n == lower {
			return i + f.min, nil
		}
	}
	if !twoDigits.MatchString(text) {
		return 0, scheduleError("“%s” isn't a valid %s", text, name)
	}
	v, _ := strconv.Atoi(text)
	if v < f.min || v > f.max {
		return 0, scheduleError("The %s must be between %d and %d", name, f.min, f.max)
	}
	return v, nil
}

func parseField(text string, f field, name string) ([]int, bool, error) {
	values := map[int]bool{}
	anyValue := false
	for _, part := range strings.Split(text, ",") {
		pieces := strings.Split(part, "/")
		if len(pieces) > 2 {
			return nil, false, scheduleError("“%s” isn't a valid %s", part, name)
		}
		rng, step := pieces[0], 1
		hasStep := len(pieces) == 2
		if hasStep {
			n, _ := strconv.Atoi(pieces[1])
			if !twoDigits.MatchString(pieces[1]) || n == 0 {
				return nil, false, scheduleError("“%s” has an invalid step", part)
			}
			step = n
		}
		var from, to int
		var err error
		switch {
		case rng == "*":
			from, to = f.min, f.max
			if !hasStep {
				anyValue = true
			}
		case strings.Contains(rng, "-"):
			a, b, _ := strings.Cut(rng, "-")
			if from, err = parseValue(a, f, name); err != nil {
				return nil, false, err
			}
			// JavaScript's split keeps only the second piece: "1-2-3" reads as 1-2.
			b, _, _ = strings.Cut(b, "-")
			if to, err = parseValue(b, f, name); err != nil {
				return nil, false, err
			}
			if from > to {
				return nil, false, scheduleError("“%s” goes backwards", rng)
			}
		default:
			if from, err = parseValue(rng, f, name); err != nil {
				return nil, false, err
			}
			to = from
			if hasStep {
				to = f.max
			}
		}
		for v := from; v <= to; v += step {
			values[v] = true
		}
	}
	out := make([]int, 0, len(values))
	for v := range values {
		out = append(out, v)
	}
	sort.Ints(out)
	return out, anyValue, nil
}

func set(values []int, mod int) map[int]bool {
	out := map[int]bool{}
	for _, v := range values {
		if mod > 0 {
			v %= mod
		}
		out[v] = true
	}
	return out
}

// ParseCron reads a cron expression.
func ParseCron(expression string) (*CronSpec, error) {
	text := strings.TrimSpace(expression)
	if m, ok := macros[strings.ToLower(text)]; ok {
		text = m
	}
	parts := strings.Fields(text)
	if len(parts) != 5 {
		return nil, scheduleError("A cron expression has 5 parts: minute, hour, day of the month, month and day of the week")
	}
	var values [5][]int
	var anyValue [5]bool
	for i, p := range parts {
		v, a, err := parseField(p, fields[i], fieldNames[i])
		if err != nil {
			return nil, err
		}
		values[i], anyValue[i] = v, a
	}
	return &CronSpec{Minutes: values[0], Hours: values[1], Days: set(values[2], 0), Months: set(values[3], 0),
		Weekdays: set(values[4], 7), DaysRestricted: !anyValue[2], WeekdaysRestricted: !anyValue[4],
		DayOrWeekday: !anyValue[2] && !anyValue[4]}, nil
}

// Cron is the cron expression a schedule stands for.
func (s Schedule) Cron() string {
	if s.Kind == "cron" && s.Expression != nil {
		return *s.Expression
	}
	h, m := 0, 0
	if s.Time != nil {
		fmt.Sscanf(*s.Time, "%d:%d", &h, &m)
	}
	if s.Kind == "weekly" && s.Day != nil {
		return fmt.Sprintf("%d %d * * %d", m, h, *s.Day)
	}
	return fmt.Sprintf("%d %d * * *", m, h)
}

// Check validates a schedule's shape, as the contract does.
func (s *Schedule) Check() error {
	switch s.Kind {
	case "daily", "weekly":
		if s.Time == nil || !timeOfDay.MatchString(*s.Time) {
			return scheduleError("Use a time like 03:30")
		}
		if s.Kind == "weekly" && (s.Day == nil || *s.Day < 0 || *s.Day > 6) {
			return scheduleError("The day must be 0 (Sunday) to 6 (Saturday)")
		}
	case "cron":
		if s.Expression == nil {
			return scheduleError("A cron schedule needs an expression")
		}
		trimmed := strings.TrimSpace(*s.Expression)
		if n := len([]rune(trimmed)); n < 9 || n > 200 {
			return scheduleError("A cron expression is 9–200 characters")
		}
		s.Expression = &trimmed
	default:
		return scheduleError("A schedule is daily, weekly or cron")
	}
	return nil
}

func (spec *CronSpec) dayMatches(d time.Time) bool {
	if !spec.Months[int(d.Month())] {
		return false
	}
	day, weekday := spec.Days[d.Day()], spec.Weekdays[int(d.Weekday())]
	if spec.DayOrWeekday {
		return day || weekday
	}
	return (!spec.DaysRestricted || day) && (!spec.WeekdaysRestricted || weekday)
}

// horizonDays is how far ahead to look before deciding an expression never runs (30 February).
const horizonDays = 366 * 8

// Next is the first run strictly after `after` (epoch ms) in loc, or 0 when it never runs. A
// time the clock skips (when it goes forward) runs as the clock reads after the jump.
func (spec *CronSpec) Next(after int64, loc *time.Location) int64 {
	start := time.UnixMilli(after).In(loc)
	y, m, d := start.Date()
	for i := 0; i < horizonDays; i++ {
		day := time.Date(y, m, d+i, 0, 0, 0, 0, loc)
		if !spec.dayMatches(day) {
			continue
		}
		for _, h := range spec.Hours {
			for _, min := range spec.Minutes {
				at := localTime(day.Year(), day.Month(), day.Day(), h, min, loc)
				if at > after {
					return at
				}
			}
		}
	}
	return 0
}

// NextRun is a schedule's first run after `after`, or 0 when it never runs.
func NextRun(s Schedule, after int64, loc *time.Location) (int64, error) {
	spec, err := ParseCron(s.Cron())
	if err != nil {
		return 0, err
	}
	return spec.Next(after, loc), nil
}

// Validate checks a schedule and returns its next run; one that never runs is refused.
func Validate(s Schedule, now int64, loc *time.Location) (int64, error) {
	if err := s.Check(); err != nil {
		return 0, err
	}
	next, err := NextRun(s, now, loc)
	if err != nil {
		return 0, err
	}
	if next == 0 {
		return 0, scheduleError("That schedule never runs")
	}
	return next, nil
}

// localTime is a wall-clock time in loc as JavaScript's Date reads it: a time that happens twice
// (clocks going back) is its first occurrence, and a time the clock skips (going forward) is
// read with the offset before the jump, so it lands after it. Go's time.Date picks either.
func localTime(y int, mo time.Month, d, h, mi int, loc *time.Location) int64 {
	wall := time.Date(y, mo, d, h, mi, 0, 0, time.UTC).Unix()
	offsetAt := func(unix int64) int64 {
		_, off := time.Unix(unix, 0).In(loc).Zone()
		return int64(off)
	}
	// The offsets in force a day either side cover any transition.
	before, after := offsetAt(wall-86400), offsetAt(wall+86400)
	first := int64(0)
	found := false
	for _, off := range []int64{before, after} {
		if at := wall - off; offsetAt(at) == off && (!found || at < first) {
			first, found = at, true
		}
	}
	if !found {
		first = wall - before // in the gap
	}
	return first * 1000
}
