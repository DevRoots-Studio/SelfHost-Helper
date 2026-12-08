package keychain

import (
	"bytes"
	"context"
	"errors"
	"fmt"
	"os/exec"
	"strings"
	"time"
)

// The login keychain, through /usr/bin/security: the value goes over its standard input, never
// on a command line other processes can read.
type macKeychain struct{}

func open() (Keychain, error) {
	if _, err := exec.LookPath("/usr/bin/security"); err != nil {
		return nil, ErrUnavailable
	}
	return macKeychain{}, nil
}

func security(stdin string, args ...string) (string, int, error) {
	ctx, cancel := context.WithTimeout(context.Background(), 2*time.Minute)
	defer cancel()
	cmd := exec.CommandContext(ctx, "/usr/bin/security", args...)
	cmd.Stdin = strings.NewReader(stdin)
	var out, errOut bytes.Buffer
	cmd.Stdout, cmd.Stderr = &out, &errOut
	err := cmd.Run()
	var exit *exec.ExitError
	if errors.As(err, &exit) {
		return out.String(), exit.ExitCode(), fmt.Errorf("security: %s", strings.TrimSpace(errOut.String()))
	}
	return out.String(), 0, err
}

// errItemNotFound is errSecItemNotFound as security's exit status.
const errItemNotFound = 44

func (macKeychain) Get(account string) (string, bool, error) {
	out, code, err := security("", "find-generic-password", "-s", Service, "-a", account, "-w")
	if code == errItemNotFound {
		return "", false, nil
	}
	if err != nil {
		return "", false, err
	}
	return strings.TrimSuffix(out, "\n"), true, nil
}

// quote is a word for security's interactive mode.
func quote(s string) (string, error) {
	if strings.ContainsAny(s, "\"\\\n") {
		return "", errors.New("a keychain value can't hold quotes, backslashes or new lines")
	}
	return `"` + s + `"`, nil
}

func (macKeychain) Set(account, value string) error {
	a, err := quote(account)
	if err != nil {
		return err
	}
	v, err := quote(value)
	if err != nil {
		return err
	}
	// -U updates the entry when it exists.
	_, _, err = security(fmt.Sprintf("add-generic-password -U -s %q -a %s -w %s\n", Service, a, v), "-i")
	return err
}
