import { createStack, type NetworkStack, type TapInterface } from "tcpip";
import { createDhcp, type DhcpServer } from "@tcpip/dhcp";
import { ContainerInspectorClient } from "./container-inspector-client.ts";

const HOST_IP = "10.0.2.2";
const HOST_MAC = "02:00:00:00:00:02";
const LEASE_START = "10.0.2.100";
const LEASE_END = "10.0.2.200";
const NETMASK = "255.255.255.0";

export interface ContainerNetworkBridgeOptions {
  hostIp?: string;
  hostMac?: string;
  leaseStart?: string;
  leaseEnd?: string;
  netmask?: string;
}

interface GuestNetworkStreams {
  readable: ReadableStream<Uint8Array>;
  writable: WritableStream<Uint8Array>;
}

/**
 * Browser-side virtual network for one c2w VM.
 *
 * The stack owns a TAP interface with a private IPv4 address and a tiny DHCP
 * server, so the guest can configure its NIC without any host networking.
 */
export class ContainerNetworkBridge {
  readonly stack: NetworkStack;
  readonly hostIp: string;
  private readonly tap: TapInterface;
  private readonly dhcp: DhcpServer;
  private readonly pumps: Array<Promise<void>> = [];
  private readonly listeners: Array<{ [Symbol.asyncIterator](): AsyncIterator<unknown> }> = [];
  private closed = false;

  private constructor(
    stack: NetworkStack,
    tap: TapInterface,
    dhcp: DhcpServer,
    hostIp: string,
  ) {
    this.stack = stack;
    this.tap = tap;
    this.dhcp = dhcp;
    this.hostIp = hostIp;
  }

  static async open(options: ContainerNetworkBridgeOptions = {}): Promise<ContainerNetworkBridge> {
    const hostIp = options.hostIp ?? HOST_IP;
    const netmask = options.netmask ?? NETMASK;
    const stack = await createStack();
    const tap = await stack.interfaces.createTap({
      mac: (options.hostMac ?? HOST_MAC) as never,
      ip: `${hostIp}/24` as never,
    });
    const dhcp = await createDhcp(stack.udp);
    const server = await dhcp.serve({
      leaseRange: {
        start: options.leaseStart ?? LEASE_START,
        end: options.leaseEnd ?? LEASE_END,
      },
      serverIdentifier: hostIp,
      netmask,
      router: hostIp,
      dnsServers: [hostIp],
      hostname: "cq",
    });
    return new ContainerNetworkBridge(stack, tap, server, hostIp);
  }

  attach(guest: GuestNetworkStreams): void {
    if (this.closed) throw new Error("container network bridge is closed");
    this.pumps.push(
      guest.readable.pipeTo(this.tap.writable).catch((error) => {
        if (!this.closed) console.warn("c2w net -> tap failed", error);
      }),
      this.tap.readable.pipeTo(guest.writable).catch((error) => {
        if (!this.closed) console.warn("tap -> c2w net failed", error);
      }),
    );
  }

  /** DHCP lease address of the guest, once the guest configures its NIC. */
  async waitForGuest(timeoutMs = 60_000): Promise<string> {
    const deadline = Date.now() + timeoutMs;
    while (Date.now() < deadline) {
      const lease = [...this.dhcp.leases.values()][0];
      if (lease?.ip) return lease.ip;
      await new Promise((resolve) => setTimeout(resolve, 1000));
    }
    throw new Error(`c2w guest did not obtain a DHCP lease within ${timeoutMs}ms`);
  }

  /**
   * Serve a tiny in-memory HTTP payload from the host side of the virtual NIC.
   * Used to bootstrap the inspector agent without exceeding the c2w entrypoint
   * argument limit.
   */
  async serveText(port: number, body: string): Promise<void> {
    await this.serveBytes(port, new TextEncoder().encode(body), "text/plain; charset=utf-8");
  }

  async serveBytes(port: number, body: Uint8Array, contentType = "application/octet-stream"): Promise<void> {
    const listener = await this.stack.tcp.listen({ host: this.hostIp, port });
    this.listeners.push(listener as unknown as { [Symbol.asyncIterator](): AsyncIterator<unknown> });
    void (async () => {
      try {
        for await (const connection of listener) {
          const reader = connection.readable.getReader();
          try { await reader.read(); } catch { /* request may already be closed */ }
          const writer = connection.writable.getWriter();
          const headers = new TextEncoder().encode([
            "HTTP/1.1 200 OK",
            `Content-Type: ${contentType}`,
            `Content-Length: ${body.byteLength}`,
            "Connection: close",
            "",
            "",
          ].join("\r\n"));
          try {
            await writer.write(headers);
            for (let offset = 0; offset < body.byteLength; offset += 64 * 1024) {
              await writer.write(body.subarray(offset, offset + 64 * 1024));
            }
            await writer.close();
          } catch { /* client may have gone away */ }
          try { reader.releaseLock(); } catch { /* already released */ }
        }
      } catch (error) {
        if (!this.closed) console.warn("c2w host HTTP listener stopped", error);
      }
    })();
  }

  inspector(port: number, token: string, guestIp: string): ContainerInspectorClient {
    return new ContainerInspectorClient({ stack: this.stack, host: guestIp, port, token });
  }

  async close(): Promise<void> {
    if (this.closed) return;
    this.closed = true;
    await Promise.allSettled(this.pumps);
    try { await this.stack.interfaces.remove(this.tap); } catch { /* stack may already be closing */ }
  }
}
