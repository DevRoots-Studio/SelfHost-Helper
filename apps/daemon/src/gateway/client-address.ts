import net from "node:net";

/** An IPv6 address's /64: one connection usually has a whole one to pick addresses from. */
function network64(address: string): string {
  const [head = "", tail] = address.toLowerCase().split("::");
  const left = head ? head.split(":") : [];
  const right = tail ? tail.split(":") : [];
  const zeros = tail === undefined ? 0 : Math.max(0, 8 - left.length - right.length);
  const groups = [...left, ...Array.from({ length: zeros }, () => "0"), ...right];
  return `${groups
    .slice(0, 4)
    .map((g) => g.replace(/^0+(?=.)/, ""))
    .join(":")}::/64`;
}

/**
 * Who a network request comes from, for limiting wrong codes and signatures.
 *
 * It's the socket's address, except through the engine's own Cloudflare Tunnel: there every
 * request comes from cloudflared on this computer, so one stranger's wrong guesses would lock out
 * everybody. Cloudflare says who is behind it in `CF-Connecting-IP`, which it sets itself, over
 * whatever the caller sent. The header is only believed when `viaTunnel` says the request came
 * that way: anyone who reaches the engine directly could make one up.
 */
export function clientAddress(input: {
  socketAddress: string | undefined;
  viaTunnel: boolean;
  connectingIp: string | string[] | undefined;
}): string | undefined {
  const { socketAddress, viaTunnel, connectingIp } = input;
  if (!viaTunnel || typeof connectingIp !== "string") return socketAddress;
  const address = connectingIp.trim();
  const family = net.isIP(address);
  if (family === 4) return address;
  if (family === 6) return network64(address);
  return socketAddress;
}

/** Whether a socket's peer is a program on this computer. */
export function isLoopback(address: string | undefined): boolean {
  return (
    address === "::1" || address?.startsWith("127.") || address?.startsWith("::ffff:127.") || false
  );
}
