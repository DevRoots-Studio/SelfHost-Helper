import { Controller, Inject } from "@nestjs/common";
import { Implement, implement } from "@orpc/nest";
import { contract, formatInviteLink, formatWebInviteLink } from "@selfhost/contracts";
import { AuthService } from "../../auth/auth.service.js";
import { requireCaller } from "../../../gateway/context.js";
import { RemoteAccessService } from "../../remote-access/remote-access.service.js";
import { TeamService } from "../team.service.js";

const HAS_EXPLICIT_PORT = /:\d{1,5}$/;

function normalizedHttpsOrigin(address: string): string | undefined {
  try {
    return new URL(`https://${address.trim()}`).origin.toLowerCase();
  } catch {
    return undefined;
  }
}

@Controller()
export class InvitesController {
  constructor(
    @Inject(TeamService) private readonly team: TeamService,
    @Inject(AuthService) private readonly auth: AuthService,
    @Inject(RemoteAccessService) private readonly remote: RemoteAccessService,
  ) {}

  @Implement(contract.invites.create)
  create() {
    return implement(contract.invites.create).handler(async ({ context, input }) => {
      const { address, ...rest } = input;
      const invite = await this.team.createInvite(requireCaller(context), rest);
      const target = await this.remote.inviteTarget();
      if (!target) {
        return { ...invite, link: null, webLink: null, transport: null };
      }

      if (target.transport === "tunnel") {
        const matchesTunnelOrigin =
          address !== undefined &&
          normalizedHttpsOrigin(address) === normalizedHttpsOrigin(target.address);
        // Explicit `host:port` override targeting a non-tunnel endpoint uses pinned direct TLS;
        // bare hostnames or overrides matching the tunnel origin (e.g. `:443`) stay CA-verified.
        if (address && HAS_EXPLICIT_PORT.test(address) && !matchesTunnelOrigin) {
          const fingerprint = await this.remote.directFingerprint();
          const link = formatInviteLink({ code: invite.code, address, fingerprint });
          return { ...invite, link, webLink: null, transport: "direct" as const };
        }
        const effectiveAddress = matchesTunnelOrigin ? target.address : (address ?? target.address);
        const payload = { code: invite.code, address: effectiveAddress };
        const link = formatInviteLink(payload);
        // The join page only vouches for this engine's own address, so another one gets no page.
        const webLink =
          target.joinOrigin && effectiveAddress === target.address
            ? formatWebInviteLink(target.joinOrigin, payload)
            : null;
        return { ...invite, link, webLink, transport: "tunnel" as const };
      }

      const link = formatInviteLink({
        code: invite.code,
        address: address ?? target.address,
        fingerprint: target.fingerprint,
      });
      return { ...invite, link, webLink: null, transport: "direct" as const };
    });
  }

  @Implement(contract.invites.list)
  list() {
    return implement(contract.invites.list).handler(({ context }) =>
      this.team.listInvites(requireCaller(context)),
    );
  }

  @Implement(contract.invites.revoke)
  revoke() {
    return implement(contract.invites.revoke).handler(({ context, input }) =>
      this.team.revokeInvite(requireCaller(context), input.id),
    );
  }

  @Implement(contract.invites.redeem)
  redeem() {
    return implement(contract.invites.redeem).handler(({ input }) => this.auth.redeemInvite(input));
  }
}
