const MAX_RESPONSE_BYTES = 1_050_000;
const MAX_HEADER_BYTES = 32_768;

import { canonicalJobUrl } from './job-posting.js';

function parseIpv4(value: string): number[] | null {
  if (!/^\d{1,3}(?:\.\d{1,3}){3}$/.test(value)) return null;
  const parts = value.split('.').map(Number);
  return parts.every(part => part >= 0 && part <= 255) ? parts : null;
}

function parseIpv6(value: string): number[] | null {
  const address = value.toLowerCase().split('%')[0];
  if (!address.includes(':') || address.includes(':::')) return null;
  const halves = address.split('::');
  if (halves.length > 2) return null;
  const parseHalf = (half: string): number[] | null => {
    if (!half) return [];
    const groups: number[] = [];
    for (const group of half.split(':')) {
      if (group.includes('.')) {
        const ipv4 = parseIpv4(group);
        if (!ipv4) return null;
        groups.push((ipv4[0] << 8) | ipv4[1], (ipv4[2] << 8) | ipv4[3]);
      } else if (/^[\da-f]{1,4}$/.test(group)) groups.push(parseInt(group, 16));
      else return null;
    }
    return groups;
  };
  const left = parseHalf(halves[0]);
  const right = parseHalf(halves[1] || '');
  if (left === null || right === null) return null;
  if (halves.length === 1) return left.length === 8 ? left : null;
  const missing = 8 - left.length - right.length;
  if (missing < 1) return null;
  return [...left, ...Array(missing).fill(0), ...right];
}

export function isPublicIpAddress(value: string): boolean {
  const ipv4 = parseIpv4(value);
  if (ipv4) {
    const [a, b, c] = ipv4;
    if (a === 0 || a === 10 || a === 127 || a >= 224) return false;
    if (a === 100 && b >= 64 && b <= 127) return false;
    if (a === 169 && b === 254) return false;
    if (a === 172 && b >= 16 && b <= 31) return false;
    if (a === 192 && (b === 0 || b === 168 || (b === 88 && c === 99))) return false;
    if (a === 198 && (b === 18 || b === 19 || (b === 51 && c === 100))) return false;
    if (a === 203 && b === 0 && c === 113) return false;
    return true;
  }
  const ipv6 = parseIpv6(value);
  if (!ipv6) return false;
  const first = ipv6[0];
  const second = ipv6[1];
  if ((first & 0xe000) !== 0x2000) return false;
  if (first === 0x2001 && (second < 0x0200 || second === 0x0db8)) return false;
  if (first === 0x2002) return false;
  return true;
}

function beforeDeadline<T>(work: Promise<T>, deadline: number, message: string): Promise<T> {
  const remaining = deadline - Date.now();
  if (remaining <= 0) return Promise.reject(new Error(message));
  let timer: ReturnType<typeof setTimeout>;
  return Promise.race([work, new Promise<T>((_, reject) => { timer = setTimeout(() => reject(new Error(message)), remaining); })])
    .finally(() => clearTimeout(timer!));
}

async function resolvePublicAddresses(hostname: string, deadline: number): Promise<string[]> {
  const lookup = Promise.all([
    Deno.resolveDns(hostname, 'A').catch(() => [] as string[]),
    Deno.resolveDns(hostname, 'AAAA').catch(() => [] as string[]),
  ]);
  const [a, aaaa] = await beforeDeadline(lookup, deadline, 'The job page took too long to respond.');
  const addresses = [...new Set([...a, ...aaaa])];
  if (!addresses.length || addresses.some(address => !isPublicIpAddress(address))) {
    throw new Error('This job page is not available.');
  }
  return addresses;
}

function findHeaderEnd(bytes: Uint8Array): number {
  for (let i = 0; i <= bytes.length - 4; i++) {
    if (bytes[i] === 13 && bytes[i + 1] === 10 && bytes[i + 2] === 13 && bytes[i + 3] === 10) return i;
  }
  return -1;
}

function decodeChunked(bytes: Uint8Array): Uint8Array {
  const decoder = new TextDecoder();
  const chunks: Uint8Array[] = [];
  let total = 0;
  let offset = 0;
  while (offset < bytes.length) {
    let lineEnd = offset;
    while (lineEnd + 1 < bytes.length && !(bytes[lineEnd] === 13 && bytes[lineEnd + 1] === 10)) lineEnd++;
    if (lineEnd + 1 >= bytes.length) throw new Error('Invalid job page response.');
    const line = decoder.decode(bytes.subarray(offset, lineEnd)).split(';')[0].trim();
    const size = Number.parseInt(line, 16);
    if (!Number.isFinite(size) || size < 0 || size > MAX_RESPONSE_BYTES) throw new Error('Invalid job page response.');
    if (size === 0) break;
    const start = lineEnd + 2;
    const end = start + size;
    if (end + 1 >= bytes.length || bytes[end] !== 13 || bytes[end + 1] !== 10) throw new Error('Incomplete job page response.');
    total += size;
    if (total > MAX_RESPONSE_BYTES) throw new Error('This job page is too large to read.');
    chunks.push(bytes.subarray(start, end));
    offset = end + 2;
  }
  const result = new Uint8Array(total);
  let position = 0;
  for (const chunk of chunks) { result.set(chunk, position); position += chunk.length; }
  return result;
}

async function readResponse(conn: Deno.Conn): Promise<Response> {
  const chunks: Uint8Array[] = [];
  let total = 0;
  let headerEnd = -1;
  const buffer = new Uint8Array(16_384);
  while (total <= MAX_RESPONSE_BYTES + MAX_HEADER_BYTES) {
    const count = await conn.read(buffer);
    if (count === null) break;
    const chunk = buffer.slice(0, count);
    chunks.push(chunk);
    total += count;
    const combined = new Uint8Array(total);
    let position = 0;
    for (const part of chunks) { combined.set(part, position); position += part.length; }
    headerEnd = findHeaderEnd(combined);
    if (headerEnd < 0 && total > MAX_HEADER_BYTES) throw new Error('Invalid job page response.');
    if (headerEnd >= 0) {
      const headerText = new TextDecoder().decode(combined.subarray(0, headerEnd));
      const contentLength = Number(headerText.match(/(?:^|\r\n)content-length:\s*(\d+)/i)?.[1] || 0);
      if (contentLength > MAX_RESPONSE_BYTES) throw new Error('This job page is too large to read.');
      if (total - headerEnd - 4 > MAX_RESPONSE_BYTES) throw new Error('This job page is too large to read.');
    }
    if (total > MAX_RESPONSE_BYTES + MAX_HEADER_BYTES) throw new Error('This job page is too large to read.');
  }
  const bytes = new Uint8Array(total);
  let position = 0;
  for (const part of chunks) { bytes.set(part, position); position += part.length; }
  headerEnd = findHeaderEnd(bytes);
  if (headerEnd < 0) throw new Error('Invalid job page response.');
  const headerText = new TextDecoder().decode(bytes.subarray(0, headerEnd));
  const status = Number(headerText.match(/^HTTP\/1\.[01]\s+(\d{3})/i)?.[1] || 0);
  if (!status) throw new Error('Invalid job page response.');
  const headers = new Headers();
  for (const line of headerText.split('\r\n').slice(1)) {
    const colon = line.indexOf(':');
    if (colon > 0) headers.set(line.slice(0, colon).trim(), line.slice(colon + 1).trim());
  }
  let body = bytes.subarray(headerEnd + 4);
  if (/\bchunked\b/i.test(headers.get('transfer-encoding') || '')) body = decodeChunked(body);
  const expected = Number(headers.get('content-length') || 0);
  if (expected && body.length < expected) throw new Error('Incomplete job page response.');
  if (expected) body = body.subarray(0, expected);
  if (body.length > MAX_RESPONSE_BYTES) throw new Error('This job page is too large to read.');
  if (headers.has('content-encoding') && !/^identity$/i.test(headers.get('content-encoding') || '')) throw new Error('This job page could not be read.');
  return new Response(body, { status, headers });
}

async function requestPinnedAddress(address: string, target: URL, deadline: number): Promise<Response> {
  const hostname = address.includes(':') ? `[${address}]` : address;
  let socket: Deno.Conn | null = null;
  const timer = setTimeout(() => { try { socket?.close(); } catch { /* The request has ended. */ } }, Math.max(1, deadline - Date.now()));
  try {
    const connecting = Deno.connect({ hostname, port: 443 });
    connecting.then(connection => { if (Date.now() >= deadline) { try { connection.close(); } catch { /* Already closed. */ } } }).catch(() => {});
    socket = await beforeDeadline(connecting, deadline, 'The job page took too long to respond.');
    if (Date.now() >= deadline) throw new Error('The job page took too long to respond.');
    const tls = await Deno.startTls(socket, { hostname: target.hostname });
    socket = tls;
    const path = `${target.pathname || '/'}${target.search}`;
    const request = `GET ${path} HTTP/1.1\r\nHost: ${target.host}\r\nAccept: text/html,application/xhtml+xml\r\nAccept-Encoding: identity\r\nConnection: close\r\n\r\n`;
    const bytes = new TextEncoder().encode(request);
    let offset = 0;
    while (offset < bytes.length) offset += await tls.write(bytes.subarray(offset));
    return await readResponse(tls);
  } finally {
    clearTimeout(timer);
    try { socket?.close(); } catch { /* Already closed. */ }
  }
}

async function fetchOnePublicPage(target: URL, deadline: number): Promise<Response> {
  const addresses = await resolvePublicAddresses(target.hostname, deadline);
  let lastError: unknown;
  for (const address of addresses.slice(0, 4)) {
    if (Date.now() >= deadline) break;
    try { return await requestPinnedAddress(address, target, deadline); }
    catch (error) { lastError = error; }
  }
  throw lastError instanceof Error ? lastError : new Error('This job page could not be opened.');
}

export async function fetchPublicJobPage(rawUrl: string): Promise<{ response: Response; finalUrl: string }> {
  let current = new URL(rawUrl);
  const deadline = Date.now() + 7000;
  for (let redirects = 0; redirects <= 3; redirects++) {
    const response = await fetchOnePublicPage(current, deadline);
    if (![301, 302, 303, 307, 308].includes(response.status)) return { response, finalUrl: current.toString() };
    const location = response.headers.get('location');
    if (!location || redirects === 3) throw new Error('This job page could not be opened. Check the link and try again.');
    const next = new URL(location, current);
    const canonical = canonicalJobUrl(next.toString());
    if (!canonical) throw new Error('This job page could not be opened. Check the link and try again.');
    current = new URL(canonical);
  }
  throw new Error('This job page could not be opened. Check the link and try again.');
}
