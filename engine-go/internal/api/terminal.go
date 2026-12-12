package api

import (
	"encoding/json"

	"github.com/DevRoots-Studio/SelfHost-Helper/engine-go/internal/contract"
)

// terminalRoutes are the app console's (TERMINAL_OPEN).
func (s *Server) terminalRoutes() []route {
	access := perm(contract.TerminalOpen)
	t := s.Terminal
	return []route{
		{"POST", "/services/{id}/terminal", access, func(r *Request) (any, error) {
			command := contract.Trim(str(r, "command"))
			if n := utf16Len(command); n < 1 || n > 4000 {
				return nil, invalid("command must be 1–4000 characters")
			}
			return t.Run(r.Ctx, *r.Caller, str(r, "id"), command)
		}},
		{"GET", "/services/{id}/terminal", access, func(r *Request) (any, error) {
			cursor := 0
			if _, ok := r.Input["cursor"]; ok {
				if cursor = intInput(r, "cursor", 0); cursor < 0 {
					return nil, invalid("cursor must be a whole number from 0")
				}
			}
			return t.Feed(r.Ctx, *r.Caller, str(r, "id"), int64(cursor))
		}},
		{"POST", "/terminal/{sessionId}/input", access, func(r *Request) (any, error) {
			var data string
			if err := json.Unmarshal(r.Input["data"], &data); err != nil {
				return nil, invalid("data must be text")
			}
			if utf16Len(data) > 4000 {
				return nil, invalid("data must be at most 4000 characters")
			}
			return t.Input(r.Ctx, *r.Caller, str(r, "sessionId"), data)
		}},
		{"POST", "/terminal/{sessionId}/kill", access, func(r *Request) (any, error) {
			return t.Kill(r.Ctx, *r.Caller, str(r, "sessionId"))
		}},
		{"DELETE", "/services/{id}/terminal", access, func(r *Request) (any, error) {
			n, err := t.Clear(r.Ctx, *r.Caller, str(r, "id"))
			return map[string]int{"cleared": n}, err
		}},
	}
}
