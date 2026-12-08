package keychain

import (
	"errors"
	"time"

	"github.com/godbus/dbus/v5"
	"golang.org/x/sys/unix"
)

const (
	secrets    = "org.freedesktop.secrets"
	secretsAPI = "org.freedesktop.Secret"
)

// secretService is the freedesktop Secret Service (GNOME Keyring, KWallet), with the attributes
// the keyring library files entries under: service and username.
type secretService struct{}

func open() (Keychain, error) {
	if !hasSecretService() {
		return nil, ErrUnavailable
	}
	return secretService{}, nil
}

func hasSecretService() bool {
	conn, err := dbus.ConnectSessionBus()
	if err != nil {
		return false
	}
	defer conn.Close()
	var has bool
	err = conn.BusObject().Call("org.freedesktop.DBus.NameHasOwner", 0, secrets).Store(&has)
	if err == nil && has {
		return true
	}
	// Activatable services start on the first call.
	var names []string
	if conn.BusObject().Call("org.freedesktop.DBus.ListActivatableNames", 0).Store(&names) != nil {
		return false
	}
	for _, n := range names {
		if n == secrets {
			return true
		}
	}
	return false
}

// secret is the Secret Service's (oayays) struct.
type secret struct {
	Session     dbus.ObjectPath
	Parameters  []byte
	Value       []byte
	ContentType string
}

type session struct {
	conn *dbus.Conn
	path dbus.ObjectPath
}

func connect() (*session, error) {
	conn, err := dbus.ConnectSessionBus()
	if err != nil {
		return nil, err
	}
	var out dbus.Variant
	var path dbus.ObjectPath
	// "plain": the bus is local to this user, as the keyring library also uses it.
	if err := conn.Object(secrets, "/org/freedesktop/secrets").
		Call(secretsAPI+".Service.OpenSession", 0, "plain", dbus.MakeVariant("")).Store(&out, &path); err != nil {
		conn.Close()
		return nil, err
	}
	return &session{conn, path}, nil
}

func (s *session) close() {
	s.conn.Object(secrets, s.path).Call(secretsAPI+".Session.Close", 0)
	s.conn.Close()
}

func attributes(account string) map[string]string {
	return map[string]string{"service": Service, "username": account}
}

// prompt runs a Secret Service prompt (unlocking a keyring asks for its password) and waits.
func (s *session) prompt(path dbus.ObjectPath) error {
	if path == "/" {
		return nil
	}
	if err := s.conn.AddMatchSignal(dbus.WithMatchObjectPath(path), dbus.WithMatchInterface(secretsAPI+".Prompt")); err != nil {
		return err
	}
	signals := make(chan *dbus.Signal, 4)
	s.conn.Signal(signals)
	if err := s.conn.Object(secrets, path).Call(secretsAPI+".Prompt.Prompt", 0, "").Err; err != nil {
		return err
	}
	timeout := time.After(2 * time.Minute)
	for {
		select {
		case sig := <-signals:
			if sig.Path == path && sig.Name == secretsAPI+".Prompt.Completed" {
				if dismissed, _ := sig.Body[0].(bool); dismissed {
					return errors.New("the keychain stayed locked")
				}
				return nil
			}
		case <-timeout:
			return errors.New("the keychain didn't answer")
		}
	}
}

func (s *session) unlock(paths []dbus.ObjectPath) error {
	if len(paths) == 0 {
		return nil
	}
	var unlocked []dbus.ObjectPath
	var prompt dbus.ObjectPath
	if err := s.conn.Object(secrets, "/org/freedesktop/secrets").
		Call(secretsAPI+".Service.Unlock", 0, paths).Store(&unlocked, &prompt); err != nil {
		return err
	}
	return s.prompt(prompt)
}

// find is the one item filed for account, or "" when there is none.
func (s *session) find(account string) (dbus.ObjectPath, error) {
	var unlocked, locked []dbus.ObjectPath
	if err := s.conn.Object(secrets, "/org/freedesktop/secrets").
		Call(secretsAPI+".Service.SearchItems", 0, attributes(account)).Store(&unlocked, &locked); err != nil {
		return "", err
	}
	if err := s.unlock(locked); err != nil {
		return "", err
	}
	all := append(unlocked, locked...)
	switch len(all) {
	case 0:
		return "", nil
	case 1:
		return all[0], nil
	}
	return "", errors.New("the keychain has more than one entry for " + account)
}

func (secretService) Get(account string) (string, bool, error) {
	s, err := connect()
	if err != nil {
		return "", false, err
	}
	defer s.close()
	item, err := s.find(account)
	if err != nil || item == "" {
		return "", false, err
	}
	var v secret
	if err := s.conn.Object(secrets, item).Call(secretsAPI+".Item.GetSecret", 0, s.path).Store(&v); err != nil {
		return "", false, err
	}
	return string(v.Value), true, nil
}

func (secretService) Set(account, value string) error {
	s, err := connect()
	if err != nil {
		return err
	}
	defer s.close()
	v := secret{Session: s.path, Parameters: []byte{}, Value: []byte(value), ContentType: "text/plain"}
	item, err := s.find(account)
	if err != nil {
		return err
	}
	if item != "" {
		return s.conn.Object(secrets, item).Call(secretsAPI+".Item.SetSecret", 0, v).Err
	}
	collection := dbus.ObjectPath("/org/freedesktop/secrets/aliases/default")
	if err := s.unlock([]dbus.ObjectPath{collection}); err != nil {
		return err
	}
	props := map[string]dbus.Variant{
		secretsAPI + ".Item.Label":      dbus.MakeVariant("keyring:" + account + "@" + Service),
		secretsAPI + ".Item.Attributes": dbus.MakeVariant(attributes(account)),
	}
	var created, prompt dbus.ObjectPath
	if err := s.conn.Object(secrets, collection).
		Call(secretsAPI+".Collection.CreateItem", 0, props, v, true).Store(&created, &prompt); err != nil {
		return err
	}
	return s.prompt(prompt)
}

// KernelKey is a key the TypeScript engine left in the kernel keyring, where its keyring library
// goes when there is no Secret Service ("keyring:<user>@<service>"). The kernel keyring doesn't
// outlive a reboot, so this engine only reads it, to move the key into the data folder.
func KernelKey(account string) (string, bool) {
	id, err := unix.KeyctlSearch(unix.KEY_SPEC_SESSION_KEYRING, "user", "keyring:"+account+"@"+Service, 0)
	if err != nil {
		return "", false
	}
	buf := make([]byte, 4096)
	n, err := unix.KeyctlBuffer(unix.KEYCTL_READ, id, buf, 0)
	if err != nil || n > len(buf) {
		return "", false
	}
	return string(buf[:n]), true
}
