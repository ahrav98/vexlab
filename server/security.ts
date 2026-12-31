import type { IncomingMessage, ServerResponse } from 'node:http';
import { createHash } from 'node:crypto';
import { isIP } from 'node:net';

/**
 * Security helpers shared by the production server and the API handlers.
 * They keep keys and accounts safe and add browser security headers.
 */

/** True when a request reached the server over HTTPS, directly or at a proxy. */
export function isHttpsRequest(req: IncomingMessage): boolean {
  const proto = String(req.headers['x-forwarded-proto'] || '')
    .split(',')[0]
    .trim()
    .toLowerCase();
  return proto === 'https' || Boolean((req.socket as { encrypted?: boolean }).encrypted);
}

/** An IP address from a header, or empty text when it is missing or not an IP. */
function cleanIp(value: unknown): string {
  if (typeof value !== 'string') return '';
  const first = value.split(',')[0].trim();
  return first.length > 0 && first.length <= 64 && isIP(first) ? first : '';
}

/**
 * Address used for rate limits.
 * 1. CF-Connecting-IP: Cloudflare sets it to the visitor address (Render runs behind Cloudflare).
 * 2. Otherwise the last X-Forwarded-For entry, which the nearest proxy adds.
 * 3. Otherwise the socket address.
 * A forged first X-Forwarded-For entry is not used.
 */
export function clientAddress(req: IncomingMessage): string {
  const cfHeader = req.headers['cf-connecting-ip'];
  const cloudflare = cleanIp(Array.isArray(cfHeader) ? cfHeader[0] : cfHeader);
  if (cloudflare) return cloudflare;
  const forwarded = req.headers['x-forwarded-for'];
  const raw = Array.isArray(forwarded) ? forwarded.join(',') : typeof forwarded === 'string' ? forwarded : '';
  const parts = raw
    .split(',')
    .map((part) => part.trim())
    .filter(Boolean);
  for (let i = parts.length - 1; i >= 0; i -= 1) {
    if (parts[i].length <= 64) return parts[i];
  }
  return req.socket.remoteAddress || 'unknown';
}

/**
 * True when a state-changing request comes from another site.
 * Checks Sec-Fetch-Site and the Origin header (a browser sends Origin on POST). No Origin
 * (curl, server to server) is allowed unless Sec-Fetch-Site says cross-site.
 */
export function isCrossSiteRequest(req: IncomingMessage): boolean {
  const site = String(req.headers['sec-fetch-site'] || '').toLowerCase();
  if (site === 'cross-site') return true;
  const origin = typeof req.headers.origin === 'string' ? req.headers.origin.trim() : '';
  if (!origin) return false;
  try {
    const originHost = new URL(origin).host.toLowerCase();
    // Compare with Host only. A client can send its own X-Forwarded-Host, so do not trust it.
    const host = String(req.headers.host || '').trim().toLowerCase();
    return !host || originHost !== host;
  } catch {
    // "null" and other origins that are not URLs are never trusted.
    return true;
  }
}

/** Content hashes for inline script blocks in an HTML page, for the CSP script-src list. */
export function cspScriptHashes(html: string): string[] {
  const hashes: string[] = [];
  const re = /<script(?![^>]*\bsrc=)[^>]*>([\s\S]*?)<\/script>/gi;
  let match: RegExpExecArray | null;
  while ((match = re.exec(html)) !== null) {
    if (!match[1].trim()) continue;
    const hash = createHash('sha256').update(match[1]).digest('base64');
    const value = `'sha256-${hash}'`;
    if (!hashes.includes(value)) hashes.push(value);
  }
  return hashes;
}

/** HTTP response headers that harden the app for browsers. */
export function securityHeaders(opts: { scriptHashes?: string[]; https?: boolean } = {}): Record<string, string> {
  const scriptHashes = opts.scriptHashes ?? [];
  const scriptSrc = scriptHashes.length > 0 ? `'self' ${scriptHashes.join(' ')}` : "'self' 'unsafe-inline'";
  const csp = [
    "default-src 'self'",
    `script-src ${scriptSrc}`,
    "style-src 'self' 'unsafe-inline'",
    "img-src 'self' data: blob:",
    "media-src 'self' blob:",
    "font-src 'self'",
    "connect-src 'self'",
    "worker-src 'self' blob:",
    "manifest-src 'self'",
    "frame-src 'none'",
    "object-src 'none'",
    "base-uri 'self'",
    "form-action 'self'",
    "frame-ancestors 'none'",
  ].join('; ');
  return {
    'content-security-policy': csp,
    'x-content-type-options': 'nosniff',
    'x-frame-options': 'DENY',
    'referrer-policy': 'strict-origin-when-cross-origin',
    'permissions-policy': 'camera=(), microphone=(), geolocation=(), payment=(), usb=()',
    'cross-origin-opener-policy': 'same-origin',
    'cross-origin-resource-policy': 'same-origin',
    ...(opts.https ? { 'strict-transport-security': 'max-age=31536000' } : {}),
  };
}

/** Add the security headers to a response unless that header is already set. */
export function applySecurityHeaders(req: IncomingMessage, res: ServerResponse, scriptHashes: string[]): void {
  const headers = securityHeaders({ scriptHashes, https: isHttpsRequest(req) });
  for (const [name, value] of Object.entries(headers)) {
    if (!res.hasHeader(name)) res.setHeader(name, value);
  }
}
