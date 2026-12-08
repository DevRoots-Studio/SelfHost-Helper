package api

import (
	"fmt"
	"testing"

	"github.com/DevRoots-Studio/SelfHost-Helper/engine-go/internal/contract"
)

func TestTeamHierarchyInvitesAndDevices(t *testing.T) {
	s := newServer(t)
	local, h := s.Handler(Local), s.Handler(Network)
	boss := owner(t, local)

	roles := do(t, h, "GET", "/roles", "", boss).list
	if len(roles) != 4 || roles[0].(map[string]any)["name"] != "Admin" {
		t.Fatal(roles)
	}
	// A "Lead" who manages roles and members, ranked between Developer (30) and Admin (40).
	leadBits := contract.ViewWorkspace | contract.ManageRoles | contract.ManageMembers | contract.ProjectView
	lead := do(t, h, "POST", "/roles", fmt.Sprintf(`{"name":" Lead ","color":"#aabbcc","position":35,"permissions":"%d"}`, leadBits), boss)
	if lead.status != 200 || lead.body["name"] != "Lead" {
		t.Fatal(lead)
	}
	if c := do(t, h, "POST", "/roles", `{"name":"lead","color":null,"position":1,"permissions":"0"}`, boss); c.status != 409 {
		t.Fatal(c)
	}
	if c := do(t, h, "POST", "/roles", `{"name":"x","color":null,"position":1,"permissions":"01"}`, boss); c.status != 400 {
		t.Fatal(c)
	}

	invite := do(t, h, "POST", "/invites", `{"roleIds":["`+lead.body["id"].(string)+`"]}`, boss)
	code, _ := invite.body["code"].(string)
	if code == "" || invite.body["link"] != nil || invite.body["expiresAt"].(float64)-invite.body["createdAt"].(float64) != 72*3600_000 {
		t.Fatal(invite)
	}
	if c := do(t, h, "GET", "/invites", "", boss); len(c.list) != 1 {
		t.Fatal(c)
	}
	joined := do(t, h, "POST", "/invites/redeem", `{"code":"`+code+`","displayName":"Sam","device":{"name":"laptop","platform":"darwin"}}`, "")
	sam, _ := joined.body["accessToken"].(string)
	if sam == "" {
		t.Fatal(joined)
	}
	if c := do(t, h, "POST", "/invites/redeem", `{"code":"`+code+`","displayName":"Eve","device":{"name":"x","platform":"y"}}`, ""); c.status != 401 {
		t.Fatal(c)
	}
	members := do(t, h, "GET", "/members", "", sam).list
	if len(members) != 2 || members[1].(map[string]any)["displayName"] != "Sam" || members[0].(map[string]any)["isOwner"] != true {
		t.Fatal(members)
	}

	// Sam manages only what's below them, and grants only what they hold.
	if c := do(t, h, "POST", "/roles", `{"name":"Boss","color":null,"position":36,"permissions":"0"}`, sam); c.status != 403 || c.body["data"].(map[string]any)["reason"] != "ROLE_NOT_BELOW_ACTOR" {
		t.Fatal(c)
	}
	if c := do(t, h, "POST", "/roles", fmt.Sprintf(`{"name":"Deployer","color":null,"position":5,"permissions":"%d"}`, contract.ServiceDeploy), sam); c.status != 403 || c.body["data"].(map[string]any)["reason"] != "CANNOT_GRANT_UNHELD_PERMISSIONS" {
		t.Fatal(c)
	}
	if c := do(t, h, "POST", "/roles", `{"name":"Deployer","color":null,"position":5,"permissions":"18446744073709551616"}`, sam); c.status != 403 {
		t.Fatal(c)
	}
	helper := do(t, h, "POST", "/roles", fmt.Sprintf(`{"name":"Helper","color":null,"position":5,"permissions":"%d"}`, contract.ProjectView), sam)
	if helper.status != 200 {
		t.Fatal(helper)
	}
	samID := joined.body["userId"].(string)
	if c := do(t, h, "PUT", "/members/"+samID+"/roles", `{"roleIds":[]}`, sam); c.body["data"].(map[string]any)["reason"] != "CANNOT_MANAGE_SELF" {
		t.Fatal(c)
	}
	ownerID := do(t, h, "GET", "/auth/me", "", boss).body["userId"].(string)
	if c := do(t, h, "DELETE", "/members/"+ownerID, "", sam); c.body["data"].(map[string]any)["reason"] != "CANNOT_MANAGE_OWNER" {
		t.Fatal(c)
	}
	if c := do(t, h, "PATCH", "/roles/"+helper.body["id"].(string), `{"name":"Helpers","position":6}`, sam); c.body["name"] != "Helpers" || c.body["position"] != 6.0 || c.body["permissions"] != helper.body["permissions"] {
		t.Fatal(c)
	}

	// Devices: your own, or everyone's with MANAGE_MEMBERS; revoking one ends its session now.
	if c := do(t, h, "GET", "/devices", "", sam); len(c.list) != 1 || c.list[0].(map[string]any)["current"] != true {
		t.Fatal(c)
	}
	if c := do(t, h, "GET", "/devices?all=true", "", boss); len(c.list) != 2 {
		t.Fatal(c)
	}
	if c := do(t, h, "DELETE", "/devices/"+joined.body["deviceId"].(string), "", boss); c.status != 200 {
		t.Fatal(c)
	}
	if c := do(t, h, "GET", "/members", "", sam); c.status != 401 {
		t.Fatal(c)
	}

	// The audit log pages back from the newest.
	page := do(t, h, "GET", "/audit?limit=2", "", boss).list
	if len(page) != 2 || page[0].(map[string]any)["action"] != "device.revoked" {
		t.Fatal(page)
	}
	older := do(t, h, "GET", "/audit?limit=2&before="+page[1].(map[string]any)["id"].(string), "", boss).list
	if len(older) != 2 || older[0].(map[string]any)["id"].(string) >= page[1].(map[string]any)["id"].(string) {
		t.Fatal(older)
	}
	if c := do(t, h, "DELETE", "/members/"+samID, "", boss); c.status != 200 {
		t.Fatal(c)
	}
	if c := do(t, h, "GET", "/members", "", boss); len(c.list) != 1 {
		t.Fatal(c)
	}
}

func TestWrongCodesAreTurnedAway(t *testing.T) {
	s := newServer(t)
	h := s.Handler(Network)
	for i := 0; i < 10; i++ {
		if c := do(t, h, "POST", "/invites/redeem", `{"code":"AAAA-BBBB-CCCC","displayName":"x","device":{"name":"x","platform":"y"}}`, ""); c.status != 401 {
			t.Fatal(i, c)
		}
	}
	c := do(t, h, "POST", "/auth/setup/redeem", `{"code":"AAAA-BBBB-CCCC","displayName":"x","device":{"name":"x","platform":"y"}}`, "")
	if c.status != 429 || c.body["data"].(map[string]any)["retryAfterSeconds"] == nil {
		t.Fatal(c)
	}
	// The local pipe is never limited.
	if c := do(t, s.Handler(Local), "POST", "/invites/redeem", `{"code":"AAAA-BBBB-CCCC","displayName":"x","device":{"name":"x","platform":"y"}}`, ""); c.status != 401 {
		t.Fatal(c)
	}
}
