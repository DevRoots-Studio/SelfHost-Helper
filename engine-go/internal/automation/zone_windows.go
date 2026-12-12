package automation

import (
	"os"

	"golang.org/x/sys/windows/registry"
)

// localZoneName is the computer's time zone: TZ when set, else Windows' own name for it (the
// IANA name the TypeScript engine shows needs CLDR's table, which isn't carried here).
func localZoneName() string {
	if tz := os.Getenv("TZ"); tz != "" {
		return tz
	}
	k, err := registry.OpenKey(registry.LOCAL_MACHINE, `SYSTEM\CurrentControlSet\Control\TimeZoneInformation`, registry.QUERY_VALUE)
	if err != nil {
		return ""
	}
	defer k.Close()
	name, _, _ := k.GetStringValue("TimeZoneKeyName")
	return name
}
