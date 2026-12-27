// A STUN server on loopback. Any packet that reaches it left the browser without a proxy.
import { createSocket } from 'node:dgram';

const MAGIC_COOKIE = 0x2112a442;

export interface StunServer {
  /** Number of packets received since the last reset. */
  packets: number;
  close(): Promise<void>;
}

export async function startStun(port: number): Promise<StunServer> {
  const socket = createSocket('udp4');
  const server: StunServer = {
    packets: 0,
    close: () => new Promise((resolve) => socket.close(() => resolve())),
  };
  socket.on('message', (request, sender) => {
    server.packets++;
    if (request.length < 20 || request.readUInt16BE(0) !== 0x0001) return;
    // Answer a binding request with XOR-MAPPED-ADDRESS, so a leak also shows up as a candidate in the page.
    const reply = Buffer.alloc(32);
    reply.writeUInt16BE(0x0101, 0);
    reply.writeUInt16BE(12, 2);
    request.copy(reply, 4, 4, 20);
    reply.writeUInt16BE(0x0020, 20);
    reply.writeUInt16BE(8, 22);
    reply.writeUInt8(0x01, 25);
    reply.writeUInt16BE(sender.port ^ (MAGIC_COOKIE >>> 16), 26);
    const address = sender.address.split('.').reduce((sum, part) => sum * 256 + Number(part), 0);
    reply.writeUInt32BE((address ^ MAGIC_COOKIE) >>> 0, 28);
    socket.send(reply, sender.port, sender.address);
  });
  // Windows reports an ICMP error from a closed peer as a socket error.
  socket.on('error', () => undefined);
  await new Promise<void>((resolve, reject) => {
    socket.once('error', reject);
    socket.bind(port, '127.0.0.1', () => {
      socket.off('error', reject);
      resolve();
    });
  });
  return server;
}

/** Run in a page. Return every candidate that the page can read, including the address behind a NAT. */
export const GATHER_CANDIDATES = `(async (port) => {
  const peer = new RTCPeerConnection({ iceServers: [{ urls: 'stun:127.0.0.1:' + port }] });
  const candidates = [];
  peer.onicecandidate = ({ candidate }) => candidate?.candidate && candidates.push(candidate.candidate);
  peer.createDataChannel('probe');
  await peer.setLocalDescription(await peer.createOffer());
  await new Promise((resolve) => {
    const done = () => peer.iceGatheringState === 'complete' && resolve();
    peer.addEventListener('icegatheringstatechange', done);
    done();
    setTimeout(resolve, 3000);
  });
  peer.close();
  return candidates;
})`;
