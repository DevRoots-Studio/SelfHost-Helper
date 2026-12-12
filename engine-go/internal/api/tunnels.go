package api

import (
	"regexp"
	"strings"

	"github.com/DevRoots-Studio/SelfHost-Helper/engine-go/internal/contract"
	"github.com/DevRoots-Studio/SelfHost-Helper/engine-go/internal/tunnels"
)

var tunnelHost = regexp.MustCompile(`^([a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$`)

func (s *Server) tunnelRoutes() []route {
	tn := s.Tunnels
	view, manage := perm(contract.ExposureView), perm(contract.ExposureManage)
	return []route{
		{"GET", "/services/{id}/tunnel", view, func(r *Request) (any, error) { return tn.Get(r.Ctx, *r.Caller, str(r, "id")) }},
		{"POST", "/services/{id}/tunnel", manage, func(r *Request) (any, error) {
			var in struct {
				Kind      string  `json:"kind"`
				Token     *string `json:"token"`
				Hostname  *string `json:"hostname"`
				AutoStart *bool   `json:"autoStart"`
			}
			if err := r.Bind(&in); err != nil {
				return nil, err
			}
			if in.Kind != "quick" && in.Kind != "token" {
				return nil, invalid("kind must be quick or token")
			}
			start := tunnels.StartInput{Kind: in.Kind, AutoStart: in.AutoStart != nil && *in.AutoStart}
			if in.Token != nil {
				start.Token = contract.Trim(*in.Token)
				if n := utf16Len(start.Token); n < 20 || n > 4000 {
					return nil, invalid("token must be 20–4000 characters")
				}
			}
			if in.Hostname != nil {
				start.Hostname = strings.ToLower(contract.Trim(*in.Hostname))
				if len(start.Hostname) > 253 || !tunnelHost.MatchString(start.Hostname) {
					return nil, invalid("Enter a hostname like app.example.com")
				}
			}
			return tn.Start(r.Ctx, *r.Caller, str(r, "id"), start)
		}},
		{"POST", "/services/{id}/tunnel/stop", manage, func(r *Request) (any, error) { return tn.Stop(r.Ctx, *r.Caller, str(r, "id")) }},
		{"DELETE", "/services/{id}/tunnel", manage, func(r *Request) (any, error) { return tn.Remove(r.Ctx, *r.Caller, str(r, "id")) }},
	}
}
