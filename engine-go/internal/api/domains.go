package api

import (
	"encoding/json"

	"github.com/DevRoots-Studio/SelfHost-Helper/engine-go/internal/contract"
	"github.com/DevRoots-Studio/SelfHost-Helper/engine-go/internal/domains"
)

func (s *Server) domainRoutes() []route {
	d := s.Domains
	return []route{
		{"GET", "/services/{id}/domains", perm(contract.ExposureView), func(r *Request) (any, error) {
			return d.List(r.Ctx, *r.Caller, str(r, "id"))
		}},
		{"POST", "/services/{id}/domains", perm(contract.ExposureManage), func(r *Request) (any, error) {
			host := str(r, "hostname")
			if n := utf16Len(host); n < 3 || n > 253 {
				return nil, invalid("hostname must be 3–253 characters")
			}
			return d.Add(r.Ctx, *r.Caller, str(r, "id"), host)
		}},
		{"DELETE", "/services/{id}/domains/{domainId}", perm(contract.ExposureManage), func(r *Request) (any, error) {
			domainID := str(r, "domainId")
			if n := len(domainID); n < 1 || n > 64 {
				return nil, invalid("domainId is required")
			}
			return d.Remove(r.Ctx, *r.Caller, str(r, "id"), domainID)
		}},
		{"GET", "/domains/settings", perm(contract.ManageWorkspace), func(r *Request) (any, error) { return d.State(r.Ctx) }},
		{"PUT", "/domains/settings", perm(contract.ManageWorkspace), func(r *Request) (any, error) {
			var in struct {
				HTTPPort  json.RawMessage `json:"httpPort"`
				HTTPSPort json.RawMessage `json:"httpsPort"`
				Email     json.RawMessage `json:"email"`
			}
			if err := r.Bind(&in); err != nil {
				return nil, err
			}
			var settings domains.Settings
			if json.Unmarshal(in.HTTPPort, &settings.HTTPPort) != nil || json.Unmarshal(in.HTTPSPort, &settings.HTTPSPort) != nil ||
				in.Email == nil || json.Unmarshal(in.Email, &settings.Email) != nil || !settings.Valid() {
				return nil, invalid("ports must be 1–65535, and email an email address or null")
			}
			return d.SetSettings(r.Ctx, settings)
		}},
	}
}
