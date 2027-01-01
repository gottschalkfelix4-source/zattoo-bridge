import { describe, expect, it } from 'vitest';
import dgram from 'node:dgram';
import { crc32 } from 'node:zlib';
import { buildDiscoveryReply, DiscoveryResponder, parseDiscoveryRequest } from '../src/http/discovery.js';
import { Logger } from '../src/util/logger.js';

// Original-Jellyfin-Discovery-Request (20 Bytes).
const JELLYFIN_REQUEST = Buffer.from([0, 2, 0, 12, 1, 4, 255, 255, 255, 255, 2, 4, 255, 255, 255, 255, 115, 204, 125, 143]);

function readTags(packet: Buffer): Record<number, Buffer> {
  const length = packet.readUInt16BE(2);
  const tags: Record<number, Buffer> = {};
  let offset = 4;
  const end = 4 + length;
  while (offset + 2 <= end) {
    const tag = packet[offset]!;
    let valueLength = packet[offset + 1]!;
    offset += 2;
    if (valueLength & 0x80) {
      valueLength = (valueLength & 0x7f) | (packet[offset]! << 7);
      offset += 1;
    }
    tags[tag] = packet.subarray(offset, offset + valueLength);
    offset += valueLength;
  }
  return tags;
}

describe('HDHomeRun Discovery', () => {
  it('parst den Jellyfin-Request inklusive CRC', () => {
    expect(parseDiscoveryRequest(JELLYFIN_REQUEST)).toEqual({ deviceType: 0xffffffff, deviceId: 0xffffffff });
    const corrupted = Buffer.from(JELLYFIN_REQUEST);
    corrupted[5] = 2;
    expect(parseDiscoveryRequest(corrupted)).toBeNull();
  });

  it('baut einen gültigen Reply mit Device-ID, Tunern und Basis-URL', () => {
    const reply = buildDiscoveryReply({ deviceId: '1A2B3C4D', tunerCount: 3, baseUrl: 'http://media.local:8300' });
    expect(reply.readUInt16BE(0)).toBe(3);
    const length = reply.readUInt16BE(2);
    expect(reply.readUInt32LE(4 + length)).toBe(crc32(reply.subarray(0, 4 + length)) >>> 0);
    const tags = readTags(reply);
    expect(tags[0x01]?.readUInt32BE(0)).toBe(1);
    expect(tags[0x02]?.readUInt32BE(0)).toBe(0x1a2b3c4d);
    expect(tags[0x10]?.[0]).toBe(3);
    expect(tags[0x2a]?.toString('utf8')).toBe('http://media.local:8300');
  });

  it('antwortet per UDP auf eine Discovery-Anfrage', async () => {
    const responder = new DiscoveryResponder(
      () => ({ deviceId: 'AABBCCDD', tunerCount: 2, baseUrl: 'http://127.0.0.1:8300' }),
      new Logger(10, 'error'),
    );
    responder.start(0);
    try {
      const deadline = Date.now() + 3000;
      while (responder.boundPort === null && Date.now() < deadline) {
        await new Promise((resolve) => setTimeout(resolve, 20));
      }
      const port = responder.boundPort;
      expect(port).toBeTypeOf('number');

      const client = dgram.createSocket('udp4');
      const reply = await new Promise<Buffer>((resolve, reject) => {
        const timer = setTimeout(() => reject(new Error('Keine Discovery-Antwort erhalten')), 3000);
        client.on('message', (message) => {
          clearTimeout(timer);
          resolve(message);
        });
        client.send(JELLYFIN_REQUEST, port!, '127.0.0.1');
      });
      client.close();
      expect(reply.readUInt16BE(0)).toBe(3);
      const tags = readTags(reply);
      expect(tags[0x02]?.readUInt32BE(0)).toBe(0xaabbccdd);
      expect(tags[0x10]?.[0]).toBe(2);
    } finally {
      responder.stop();
    }
  });
});
