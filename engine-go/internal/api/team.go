package api

import (
	"encoding/json"
	"regexp"
	"strings"

	"github.com/DevRoots-Studio/SelfHost-Helper/engine-go/internal/contract"
	"github.com/DevRoots-Studio/SelfHost-Helper/engine-go/internal/onboarding"
	"github.com/DevRoots-Studio/SelfHost-Helper/engine-go/internal/team"
)

var (
	permissionBits = regexp.MustCompile(`^(0|[1-9][0-9]*)$`)
	roleColor      = regexp.MustCompile(`^#[0-9a-fA-F]{6}$`)
)

func (r *Request) teamCaller() team.Caller {
	return team.Caller{WorkspaceID: r.Caller.WorkspaceID, UserID: r.Caller.UserID, DeviceID: r.Caller.DeviceID,
		IsOwner: r.Member.IsOwner, Permissions: r.Member.Permissions}
}

// roleFields reads a role's fields; all are required unless partial.
func roleFields(r *Request, partial bool) (team.RoleFields, error) {
	var out team.RoleFields
	need := func(key string) (json.RawMessage, bool, error) {
		raw, ok := r.Input[key]
		if !ok && !partial {
			return nil, false, invalid(key + " is required")
		}
		return raw, ok, nil
	}
	if raw, ok, err := need("name"); err != nil {
		return out, err
	} else if ok {
		var v string
		if json.Unmarshal(raw, &v) != nil || utf16Len(contract.Trim(v)) < 1 || utf16Len(contract.Trim(v)) > 50 {
			return out, invalid("name must be 1–50 characters")
		}
		v = contract.Trim(v)
		out.Name = &v
	}
	if raw, ok, err := need("color"); err != nil {
		return out, err
	} else if ok {
		var v *string
		if json.Unmarshal(raw, &v) != nil || (v != nil && !roleColor.MatchString(*v)) {
			return out, invalid("color must be #rrggbb or null")
		}
		out.Color = &v
	}
	if raw, ok, err := need("position"); err != nil {
		return out, err
	} else if ok {
		var v int
		if json.Unmarshal(raw, &v) != nil || v < 0 || v > 1_000_000 {
			return out, invalid("position must be 0–1000000")
		}
		out.Position = &v
	}
	if raw, ok, err := need("permissions"); err != nil {
		return out, err
	} else if ok {
		var v string
		if json.Unmarshal(raw, &v) != nil || !permissionBits.MatchString(v) {
			return out, invalid("Invalid permission bitfield")
		}
		bits, _ := team.ParseBits(v)
		out.Permissions = &bits
	}
	return out, nil
}

func idList(r *Request, key string) ([]string, error) {
	var ids []string
	if err := json.Unmarshal(r.Input[key], &ids); err != nil || ids == nil || len(ids) > 50 {
		return nil, invalid(key + " must be a list of up to 50 ids")
	}
	for _, id := range ids {
		if id == "" || len(id) > 64 {
			return nil, invalid(key + " must be a list of ids")
		}
	}
	return ids, nil
}

func (s *Server) teamRoutes() []route {
	authed := Access{Kind: "authenticated"}
	return []route{
		{"GET", "/roles", authed, func(r *Request) (any, error) { return s.Team.ListRoles(r.Ctx, r.teamCaller()) }},
		{"POST", "/roles", perm(contract.ManageRoles), func(r *Request) (any, error) {
			in, err := roleFields(r, false)
			if err != nil {
				return nil, err
			}
			return s.Team.CreateRole(r.Ctx, r.teamCaller(), in)
		}},
		{"PATCH", "/roles/{id}", perm(contract.ManageRoles), func(r *Request) (any, error) {
			in, err := roleFields(r, true)
			if err != nil {
				return nil, err
			}
			return s.Team.UpdateRole(r.Ctx, r.teamCaller(), str(r, "id"), in)
		}},
		{"DELETE", "/roles/{id}", perm(contract.ManageRoles), func(r *Request) (any, error) {
			return s.Team.DeleteRole(r.Ctx, r.teamCaller(), str(r, "id"))
		}},
		{"GET", "/members", authed, func(r *Request) (any, error) { return s.Team.ListMembers(r.Ctx, r.teamCaller()) }},
		{"PUT", "/members/{userId}/roles", perm(contract.ManageMembers), func(r *Request) (any, error) {
			ids, err := idList(r, "roleIds")
			if err != nil {
				return nil, err
			}
			return s.Team.SetMemberRoles(r.Ctx, r.teamCaller(), str(r, "userId"), ids)
		}},
		{"DELETE", "/members/{userId}", perm(contract.ManageMembers), func(r *Request) (any, error) {
			return s.Team.RemoveMember(r.Ctx, r.teamCaller(), str(r, "userId"))
		}},
		{"POST", "/invites", perm(contract.ManageMembers), func(r *Request) (any, error) {
			ids, err := idList(r, "roleIds")
			if err != nil {
				return nil, err
			}
			hours := 72
			if raw, ok := r.Input["expiresInHours"]; ok {
				if json.Unmarshal(raw, &hours) != nil || hours < 1 || hours > 720 {
					return nil, invalid("expiresInHours must be 1–720")
				}
			}
			address := ""
			if _, ok := r.Input["address"]; ok {
				if address = contract.Trim(str(r, "address")); address == "" || utf16Len(address) > 300 {
					return nil, invalid("address must be 1–300 characters")
				}
			}
			invite, err := s.Team.CreateInvite(r.Ctx, r.teamCaller(), ids, hours)
			if err != nil || s.Remote == nil {
				return invite, err
			}
			// With remote access on, the link carries where to connect and the key to pin (ADR-0010).
			link, err := s.Remote.InviteLink(r.Ctx, invite.Code, address)
			if link != "" {
				invite.Link = &link
			}
			return invite, err
		}},
		{"GET", "/invites", perm(contract.ManageMembers), func(r *Request) (any, error) {
			return s.Team.ListInvites(r.Ctx, r.teamCaller())
		}},
		{"DELETE", "/invites/{id}", perm(contract.ManageMembers), func(r *Request) (any, error) {
			return s.Team.RevokeInvite(r.Ctx, r.teamCaller(), str(r, "id"))
		}},
		{"POST", "/invites/redeem", Access{Kind: "public", Guessable: true}, s.redeemInvite},
		{"GET", "/devices", authed, func(r *Request) (any, error) {
			all := false
			if raw, ok := r.Input["all"]; ok {
				switch strings.Trim(string(raw), `"`) {
				case "true":
					all = true
				case "false":
				default:
					return nil, invalid("all must be true or false")
				}
			}
			return s.Team.ListDevices(r.Ctx, r.teamCaller(), all)
		}},
		{"DELETE", "/devices/{id}", authed, func(r *Request) (any, error) {
			return s.Team.RevokeDevice(r.Ctx, r.teamCaller(), str(r, "id"))
		}},
		{"GET", "/audit", perm(contract.ViewAuditLog), func(r *Request) (any, error) {
			limit := intInput(r, "limit", 50)
			if limit < 1 || limit > 200 {
				return nil, invalid("limit must be 1–200")
			}
			before := ""
			if _, ok := r.Input["before"]; ok {
				before = str(r, "before")
				if before == "" || len(before) > 64 {
					return nil, invalid("before must be an id")
				}
			}
			return s.Team.ListAudit(r.Ctx, r.teamCaller(), limit, before)
		}},
	}
}

func (s *Server) redeemInvite(r *Request) (any, error) {
	var in struct {
		Code        string `json:"code"`
		DisplayName string `json:"displayName"`
		Device      struct {
			Name     string `json:"name"`
			Platform string `json:"platform"`
		} `json:"device"`
	}
	if err := r.Bind(&in); err != nil {
		return nil, err
	}
	code := strings.ToUpper(strings.TrimSpace(in.Code))
	name := contract.Trim(in.DisplayName)
	device, platform := contract.Trim(in.Device.Name), contract.Trim(in.Device.Platform)
	switch {
	case !setupCode.MatchString(code):
		return nil, invalid("Invalid setup code")
	case name == "" || utf16Len(name) > 100, device == "" || utf16Len(device) > 100, platform == "" || utf16Len(platform) > 40:
		return nil, invalid("displayName and device are required")
	}
	session, err := s.Auth.RedeemInvite(r.Ctx, code, name, device, platform)
	if err == nil && s.Events != nil {
		s.Events.Emit("team.changed", session.WorkspaceID, map[string]any{"change": "members"})
		s.Events.Emit("team.changed", session.WorkspaceID, map[string]any{"change": "invites"})
	}
	return session, err
}

func (s *Server) onboardingRoutes() []route {
	return []route{
		{"GET", "/onboarding", Access{Kind: "authenticated"}, func(r *Request) (any, error) {
			return s.Onboarding.Get(r.Ctx, r.Caller.UserID)
		}},
		{"POST", "/onboarding/start", perm(contract.ProjectCreate), func(r *Request) (any, error) {
			example := str(r, "example")
			if _, ok := onboarding.Examples[example]; !ok {
				return nil, invalid("example must be one of the guide's examples")
			}
			return s.Onboarding.Start(r.Ctx, *r.Caller, example)
		}},
		{"POST", "/onboarding/complete", Access{Kind: "authenticated"}, func(r *Request) (any, error) {
			return s.Onboarding.Complete(r.Ctx, r.Caller.UserID)
		}},
	}
}
