import { networkInterfaces } from 'node:os';
import type { Request } from 'express';
import type { AppConfig } from '../config.js';

export function firstLanIPv4(): string | null {
  const interfaces = networkInterfaces();
  const candidates: string[] = [];
  for (const entries of Object.values(interfaces)) {
    for (const entry of entries ?? []) {
      if (entry.family !== 'IPv4' || entry.internal) continue;
      if (entry.address.startsWith('169.254.')) continue;
      candidates.push(entry.address);
    }
  }
  return candidates.find((address) => /^192\.168\./.test(address))
    ?? candidates.find((address) => /^10\./.test(address))
    ?? candidates.find((address) => /^172\.(1[6-9]|2\d|3[01])\./.test(address))
    ?? candidates[0]
    ?? null;
}

function isLoopbackHost(hostname: string): boolean {
  const normalized = hostname.replace(/^\[|\]$/g, '').toLowerCase();
  return normalized === 'localhost' || normalized === '127.0.0.1' || normalized === '::1' || normalized.endsWith('.localhost');
}

/**
 * Ermittelt die Basis-URL für erzeugte Links (HDHomeRun-Lineup, Weboberfläche).
 * Bei lokalem Zugriff wird die LAN-IPv4 eingesetzt, damit die angezeigten URLs
 * direkt vom Medienserver verwendet werden können.
 */
/** Optionaler Host-Allowlist-Check aus `TVPROXY_ALLOWED_HOSTS` (kommagetrennt, Host oder Host:Port). */
function isHostAllowed(hostHeader: string): boolean {
  const configured = process.env.TVPROXY_ALLOWED_HOSTS?.trim();
  if (!configured) return true;
  const entries = configured.split(',').map((entry) => entry.trim().toLowerCase()).filter(Boolean);
  if (entries.length === 0) return true;
  const lowerHost = hostHeader.toLowerCase();
  const hostname = lowerHost.replace(/:\d+$/, '');
  return entries.some((entry) => entry === lowerHost || entry === hostname);
}

export function getBaseUrl(req: Request, config: Readonly<AppConfig>): string {
  if (config.publicUrl) return config.publicUrl.replace(/\/+$/, '');

  const protocol = req.protocol || 'http';
  const hostHeader = req.get('host');
  const fallbackPort = req.socket.localPort ?? 8300;
  let url: URL;
  try {
    // Bei gesetzter Allowlist werden fremde Host-Header (z. B. Injection via
    // Reverse Proxy) nicht in Lineup-/EPG-URLs übernommen.
    const effectiveHost = hostHeader && isHostAllowed(hostHeader) ? hostHeader : `localhost:${fallbackPort}`;
    url = new URL(`${protocol}://${effectiveHost}`);
  } catch {
    url = new URL(`${protocol}://localhost:${fallbackPort}`);
  }

  // In Containern wäre die automatisch erkannte Container-IP für Medienserver
  // meist unbrauchbar. Dort bleibt die angefragte Adresse stehen; bei Bedarf
  // wird die öffentliche Basis-URL in den Einstellungen gesetzt.
  const autoLan = process.env.TVPROXY_DISABLE_LAN_AUTODETECT !== '1';
  if (autoLan && isLoopbackHost(url.hostname)) {
    const lan = firstLanIPv4();
    if (lan) url.hostname = lan;
  }
  return url.origin;
}

export function joinUrl(base: string, path: string): string {
  return `${base.replace(/\/+$/, '')}/${path.replace(/^\/+/, '')}`;
}
