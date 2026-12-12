// Package remote is remote access (ADR-0010): an HTTPS listener so clients on other computers
// can connect, off by default. Clients pin the engine's public key when they pair.
package remote

import (
	"crypto/ecdsa"
	"crypto/elliptic"
	"crypto/rand"
	"crypto/sha256"
	"crypto/tls"
	"crypto/x509"
	"crypto/x509/pkix"
	"encoding/base64"
	"encoding/pem"
	"errors"
	"math/big"
	"net"
	"os"
	"path/filepath"
	"time"
)

const (
	validDays       = 825
	renewBeforeDays = 30
)

// Identity is the engine's TLS identity for remote access.
type Identity struct {
	Certificate tls.Certificate
	// Fingerprint is what clients pin: "SHA256:" + base64 of the SHA-256 of the public key (SPKI).
	Fingerprint string
	NotAfter    time.Time
}

// Fingerprint pins the public key, not the certificate: renewing the certificate with the same key
// keeps every paired client working.
func Fingerprint(cert *x509.Certificate) string {
	sum := sha256.Sum256(cert.RawSubjectPublicKeyInfo)
	return "SHA256:" + base64.StdEncoding.EncodeToString(sum[:])
}

// LoadOrCreate loads <dataDir>/tls/{key,cert}.pem, the same files as the TypeScript engine:
// the key is made on first use, and the self-signed certificate (re)issued when it's missing,
// about to expire, or not for that key. Files are owner-only.
func LoadOrCreate(dataDir string, now time.Time, hostnames []string) (*Identity, error) {
	dir := filepath.Join(dataDir, "tls")
	if err := os.MkdirAll(dir, 0o700); err != nil {
		return nil, err
	}
	keyFile, certFile := filepath.Join(dir, "key.pem"), filepath.Join(dir, "cert.pem")
	if _, err := os.Stat(keyFile); errors.Is(err, os.ErrNotExist) {
		key, err := ecdsa.GenerateKey(elliptic.P256(), rand.Reader)
		if err != nil {
			return nil, err
		}
		der, err := x509.MarshalPKCS8PrivateKey(key)
		if err != nil {
			return nil, err
		}
		if err := os.WriteFile(keyFile, pem.EncodeToMemory(&pem.Block{Type: "PRIVATE KEY", Bytes: der}), 0o600); err != nil {
			return nil, err
		}
		_ = os.Remove(certFile)
	}
	keyPEM, err := os.ReadFile(keyFile)
	if err != nil {
		return nil, err
	}
	block, _ := pem.Decode(keyPEM)
	if block == nil {
		return nil, errors.New("the remote access key (tls/key.pem) isn't a PEM key")
	}
	parsed, err := x509.ParsePKCS8PrivateKey(block.Bytes)
	if err != nil {
		return nil, err
	}
	key, ok := parsed.(*ecdsa.PrivateKey)
	if !ok {
		return nil, errors.New("the remote access key (tls/key.pem) isn't an ECDSA key")
	}
	certPEM, _ := os.ReadFile(certFile)
	if !current(certPEM, key, now) {
		if certPEM, err = issue(key, now, hostnames); err != nil {
			return nil, err
		}
		if err := os.WriteFile(certFile, certPEM, 0o600); err != nil {
			return nil, err
		}
	}
	pair, err := tls.X509KeyPair(certPEM, keyPEM)
	if err != nil {
		return nil, err
	}
	leaf, _ := x509.ParseCertificate(pair.Certificate[0])
	pair.Leaf = leaf
	return &Identity{Certificate: pair, Fingerprint: Fingerprint(leaf), NotAfter: leaf.NotAfter}, nil
}

// current reports whether a certificate is for this key and good for more than 30 days.
func current(certPEM []byte, key *ecdsa.PrivateKey, now time.Time) bool {
	block, _ := pem.Decode(certPEM)
	if block == nil {
		return false
	}
	cert, err := x509.ParseCertificate(block.Bytes)
	if err != nil {
		return false
	}
	pub, ok := cert.PublicKey.(*ecdsa.PublicKey)
	return ok && pub.Equal(&key.PublicKey) && cert.NotAfter.Sub(now) >= renewBeforeDays*24*time.Hour
}

func issue(key *ecdsa.PrivateKey, now time.Time, hostnames []string) ([]byte, error) {
	serial := make([]byte, 16)
	if _, err := rand.Read(serial); err != nil {
		return nil, err
	}
	serial[0] &= 0x7f // positive, as the TypeScript engine's are
	names := []string{"localhost"}
	for _, h := range hostnames {
		seen := false
		for _, n := range names {
			seen = seen || n == h
		}
		if h != "" && !seen {
			names = append(names, h)
		}
	}
	template := &x509.Certificate{
		SerialNumber:          new(big.Int).SetBytes(serial),
		Subject:               pkix.Name{CommonName: "SelfHost Helper"},
		NotBefore:             now.Add(-time.Minute),
		NotAfter:              now.Add(validDays * 24 * time.Hour),
		KeyUsage:              x509.KeyUsageDigitalSignature,
		ExtKeyUsage:           []x509.ExtKeyUsage{x509.ExtKeyUsageServerAuth},
		BasicConstraintsValid: true,
		DNSNames:              names,
		IPAddresses:           []net.IP{net.ParseIP("127.0.0.1")},
	}
	der, err := x509.CreateCertificate(rand.Reader, template, template, &key.PublicKey, key)
	if err != nil {
		return nil, err
	}
	return pem.EncodeToMemory(&pem.Block{Type: "CERTIFICATE", Bytes: der}), nil
}
