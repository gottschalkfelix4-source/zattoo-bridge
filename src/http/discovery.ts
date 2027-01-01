import dgram from 'node:dgram';
import { crc32 } from 'node:zlib';
import type { Logger } from '../util/logger.js';

const TYPE_DISCOVER_REQUEST = 0x0002;
const TYPE_DISCOVER_REPLY = 0x0003;
const TAG_DEVICE_TYPE = 0x01;
const TAG_DEVICE_ID = 0x02;
const TAG_TUNER_COUNT = 0x10;
const TAG_BASE_URL = 0x2a;
const DEVICE_TYPE_TUNER = 0x00000001;
const WILDCARD = 0xffffffff;

export interface DiscoveryDeviceInfo {
  /** 8-stellige Hex-Device-ID aus der Konfiguration. */
  deviceId: string;
  tunerCount: number;
  /** Für Clients erreichbare Basis-URL, z. B. http://192.168.1.20:8300 */
  baseUrl: string;
}

interface ParsedRequest {
  deviceType: number;
  deviceId: number;
}

function appendTag(payload: Buffer[], tag: number, value: Buffer): void {
  payload.push(Buffer.from([tag]));
  if (value.length < 128) {
    payload.push(Buffer.from([value.length]));
  } else {
    payload.push(Buffer.from([(value.length & 0x7f) | 0x80, value.length >> 7]));
  }
  payload.push(value);
}

function uint32(value: number): Buffer {
  const buffer = Buffer.alloc(4);
  buffer.writeUInt32BE(value >>> 0);
  return buffer;
}

function wrapPacket(type: number, payload: Buffer): Buffer {
  const header = Buffer.alloc(4);
  header.writeUInt16BE(type, 0);
  header.writeUInt16BE(payload.length, 2);
  const body = Buffer.concat([header, payload]);
  const checksum = Buffer.alloc(4);
  // SiliconDust nutzt CRC32 (IEEE) über Header+Payload, little-endian angehängt.
  checksum.writeUInt32LE(crc32(body) >>> 0);
  return Buffer.concat([body, checksum]);
}

/** Parst ein Discovery-Request-Paket inklusive CRC32-Prüfung. */
export function parseDiscoveryRequest(packet: Buffer): ParsedRequest | null {
  if (packet.length < 8) return null;
  const type = packet.readUInt16BE(0);
  const length = packet.readUInt16BE(2);
  if (type !== TYPE_DISCOVER_REQUEST || packet.length !== 4 + length + 4) return null;
  const body = packet.subarray(0, 4 + length);
  const expected = packet.readUInt32LE(4 + length);
  if ((crc32(body) >>> 0) !== expected) return null;

  let deviceType = WILDCARD;
  let deviceId = WILDCARD;
  let offset = 4;
  const end = 4 + length;
  while (offset + 2 <= end) {
    const tag = packet[offset]!;
    let valueLength = packet[offset + 1]!;
    offset += 2;
    if (valueLength & 0x80) {
      if (offset >= end) return null;
      valueLength = (valueLength & 0x7f) | (packet[offset]! << 7);
      offset += 1;
    }
    if (offset + valueLength > end) return null;
    if (tag === TAG_DEVICE_TYPE && valueLength === 4) deviceType = packet.readUInt32BE(offset);
    else if (tag === TAG_DEVICE_ID && valueLength === 4) deviceId = packet.readUInt32BE(offset);
    offset += valueLength;
  }
  return { deviceType, deviceId };
}

/** Baut ein Discovery-Reply-Paket mit Device-Typ, Device-ID, Tuner-Anzahl und Basis-URL. */
export function buildDiscoveryReply(info: DiscoveryDeviceInfo): Buffer {
  const numericId = Number.parseInt(info.deviceId, 16) >>> 0;
  const tunerCount = Math.max(1, Math.min(255, Math.trunc(info.tunerCount)));
  const parts: Buffer[] = [];
  appendTag(parts, TAG_DEVICE_TYPE, uint32(DEVICE_TYPE_TUNER));
  appendTag(parts, TAG_DEVICE_ID, uint32(numericId));
  appendTag(parts, TAG_TUNER_COUNT, Buffer.from([tunerCount]));
  if (info.baseUrl) appendTag(parts, TAG_BASE_URL, Buffer.from(info.baseUrl, 'utf8'));
  return wrapPacket(TYPE_DISCOVER_REPLY, Buffer.concat(parts));
}

/** Beantwortet HDHomeRun-Discovery-Anfragen per UDP-Broadcast auf Port 65001. */
export class DiscoveryResponder {
  private socket: dgram.Socket | null = null;

  constructor(
    private readonly getDevice: () => DiscoveryDeviceInfo,
    private readonly logger: Logger,
  ) {}

  /** Tatsächlich gebundener UDP-Port (nützlich für Tests mit Port 0). */
  get boundPort(): number | null {
    try {
      return this.socket?.address().port ?? null;
    } catch {
      return null;
    }
  }

  start(port = 65001): void {
    if (this.socket) return;
    const socket = dgram.createSocket({ type: 'udp4', reuseAddr: true });
    this.socket = socket;
    socket.on('error', (error) => {
      this.logger.warn('discovery', `HDHomeRun-Discovery konnte nicht gestartet werden: ${error.message}`);
      this.stop();
    });
    socket.on('message', (message, remote) => {
      try {
        const request = parseDiscoveryRequest(message);
        if (!request) return;
        const info = this.getDevice();
        const ownId = Number.parseInt(info.deviceId, 16) >>> 0;
        if (request.deviceType !== DEVICE_TYPE_TUNER && request.deviceType !== WILDCARD) return;
        if (request.deviceId !== WILDCARD && request.deviceId !== ownId) return;
        const reply = buildDiscoveryReply(info);
        socket.send(reply, remote.port, remote.address);
      } catch (error) {
        this.logger.warn('discovery', `Discovery-Anfrage fehlgeschlagen: ${(error as Error).message}`);
      }
    });
    socket.bind(port, '0.0.0.0', () => {
      try {
        socket.setBroadcast(true);
      } catch {
        // optional
      }
      this.logger.info('discovery', `HDHomeRun-Discovery aktiv (UDP ${port}).`);
    });
  }

  stop(): void {
    if (!this.socket) return;
    try {
      this.socket.close();
    } catch {
      // bereits geschlossen
    }
    this.socket = null;
  }
}
