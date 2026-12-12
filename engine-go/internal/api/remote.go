package api

import (
	"encoding/json"

	"github.com/DevRoots-Studio/SelfHost-Helper/engine-go/internal/contract"
)

func (s *Server) remoteRoutes() []route {
	manage := perm(contract.ManageWorkspace)
	return []route{
		{"GET", "/remote-access", manage, func(r *Request) (any, error) { return s.Remote.Get(r.Ctx) }},
		{"PATCH", "/remote-access", manage, func(r *Request) (any, error) {
			var in struct {
				Enabled *bool        `json:"enabled"`
				Host    *string      `json:"host"`
				Port    *json.Number `json:"port"`
			}
			if err := r.Bind(&in); err != nil {
				return nil, err
			}
			if in.Enabled == nil {
				return nil, invalid("enabled is required")
			}
			if in.Host != nil {
				if n := utf16Len(*in.Host); n < 1 || n > 255 {
					return nil, invalid("host must be 1–255 characters")
				}
			}
			var port *int
			if in.Port != nil {
				p, err := in.Port.Int64()
				if err != nil || p < 1 || p > 65535 {
					return nil, invalid("port must be 1–65535")
				}
				n := int(p)
				port = &n
			}
			return s.Remote.Update(r.Ctx, r.Member.IsOwner, *in.Enabled, in.Host, port)
		}},
	}
}
