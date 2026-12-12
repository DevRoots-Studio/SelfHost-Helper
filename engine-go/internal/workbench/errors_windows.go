package workbench

import (
	"errors"

	"golang.org/x/sys/windows"
)

// isSharingViolation is a file another program holds open (a running app's).
func isSharingViolation(err error) bool {
	return errors.Is(err, windows.ERROR_SHARING_VIOLATION) || errors.Is(err, windows.ERROR_LOCK_VIOLATION)
}
