import { lookup as dnsLookup } from 'node:dns/promises';
import { Agent, request as httpsRequest } from 'node:https';
import { BlockList, isIP } from 'node:net';
import { createHmac } from 'node:crypto';

const MESSAGES = Object.freeze({
  WEBHOOK_INVALID_URL: 'Informe uma URL HTTPS pública, sem credenciais, fragmento ou porta alternativa.',
  WEBHOOK_DESTINATION_BLOCKED: 'O destino do webhook não é um endereço público permitido.',
  WEBHOOK_DNS_FAILED: 'Não foi possível resolver o destino do webhook.',
  WEBHOOK_TIMEOUT: 'O destino do webhook não respondeu dentro do prazo.',
  WEBHOOK_CANCELLED: 'O envio do webhook foi cancelado.',
  WEBHOOK_RESPONSE_TOO_LARGE: 'A resposta do webhook excedeu o limite permitido.',
  WEBHOOK_DELIVERY_FAILED: 'Não foi possível concluir o envio do webhook.',
  WEBHOOK_INVALID_PAYLOAD: 'Os dados de envio do webhook são inválidos.',
});

export class WebhookTransportError extends Error {
  constructor(code) { super(MESSAGES[code] || MESSAGES.WEBHOOK_DELIVERY_FAILED); this.name = 'WebhookTransportError'; this.code = Object.hasOwn(MESSAGES, code) ? code : 'WEBHOOK_DELIVERY_FAILED'; }
}

// Conservative public-unicast policy. Special-purpose networks are not webhook
// targets, including translation/tunnelling ranges that could embed private IPs.
// Sources: IANA IPv4/IPv6 Special-Purpose Address Registries.
const forbidden = new BlockList();
for (const [address, prefix] of [
  ['0.0.0.0', 8], ['10.0.0.0', 8], ['100.64.0.0', 10], ['127.0.0.0', 8],
  ['169.254.0.0', 16], ['172.16.0.0', 12], ['192.0.0.0', 24],
  ['192.0.2.0', 24], ['192.88.99.0', 24], ['192.168.0.0', 16],
  ['198.18.0.0', 15], ['198.51.100.0', 24], ['203.0.113.0', 24],
  ['224.0.0.0', 4], ['240.0.0.0', 4],
]) forbidden.addSubnet(address, prefix, 'ipv4');
forbidden.addAddress('168.63.129.16', 'ipv4'); // Azure platform virtual address.
for (const [address, prefix] of [['2001::', 23], ['2001:db8::', 32], ['2002::', 16], ['3fff::', 20]]) forbidden.addSubnet(address, prefix, 'ipv6');
const publicV6 = new BlockList();
publicV6.addSubnet('2000::', 3, 'ipv6');

function publicAddress(address) {
  if (typeof address !== 'string' || address.includes('%')) return false;
  const family = isIP(address);
  if (family === 4) return !forbidden.check(address, 'ipv4');
  if (family === 6) return publicV6.check(address, 'ipv6') && !forbidden.check(address, 'ipv6');
  return false;
}

function hostnameOf(url) { return url.hostname.startsWith('[') ? url.hostname.slice(1, -1) : url.hostname; }

export function validateWebhookUrl(value) {
  if (typeof value !== 'string' || !value || value.length > 2048 || !/^https:\/\//i.test(value) || /[\u0000-\u0020\u007f\\]/.test(value) || value.includes('#') || /^https:\/\/[^/?#]*@/i.test(value)) throw new WebhookTransportError('WEBHOOK_INVALID_URL');
  let parsed;
  try { parsed = new URL(value); } catch { throw new WebhookTransportError('WEBHOOK_INVALID_URL'); }
  if (parsed.protocol !== 'https:' || parsed.username || parsed.password || parsed.hash || parsed.port && parsed.port !== '443') throw new WebhookTransportError('WEBHOOK_INVALID_URL');
  if (parsed.hostname.endsWith('.')) parsed.hostname = parsed.hostname.slice(0, -1);
  const host = hostnameOf(parsed);
  if (isIP(host)) {
    if (!publicAddress(host)) throw new WebhookTransportError('WEBHOOK_DESTINATION_BLOCKED');
  } else {
    const labels = host.split('.');
    if (host.length > 253 || labels.length < 2 || labels.some(label => !/^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/i.test(label))) throw new WebhookTransportError('WEBHOOK_INVALID_URL');
    if (/(?:^|\.)(?:localhost|local|internal|lan|home|test|invalid|example|onion|arpa)$/i.test(host)) throw new WebhookTransportError('WEBHOOK_DESTINATION_BLOCKED');
  }
  const canonical = parsed.toString();
  if (canonical.length > 2048) throw new WebhookTransportError('WEBHOOK_INVALID_URL');
  return canonical;
}

/** Dependency injection is for network-free tests; production uses Node HTTPS
 * directly, a dedicated non-reusing agent and one validated DNS resolution. */
export function createWebhookTransport({ lookup = dnsLookup, request = httpsRequest, now = Date.now, timeoutMs = 8000, maxResponseBytes = 8192, createAgent = () => new Agent({ keepAlive: false, maxSockets: 1, maxCachedSessions: 0 }) } = {}) {
  const timeout = Math.max(10, Math.min(Number(timeoutMs) || 8000, 8000));
  const responseLimit = Math.max(1, Math.min(Number(maxResponseBytes) || 8192, 8192));

  async function deliverWebhook({ url, body, secret, eventId, signal } = {}) {
    const parsed = new URL(validateWebhookUrl(url)), host = hostnameOf(parsed);
    if (typeof body !== 'string' || Buffer.byteLength(body) > 1024 * 1024 || typeof secret !== 'string' || !secret || secret.length > 4096 || typeof eventId !== 'string' || !/^[a-z0-9][a-z0-9._:-]{0,127}$/i.test(eventId) || signal && (typeof signal.addEventListener !== 'function' || typeof signal.removeEventListener !== 'function')) throw new WebhookTransportError('WEBHOOK_INVALID_PAYLOAD');
    const timestamp = Math.floor(Number(now()) / 1000);
    if (!Number.isSafeInteger(timestamp) || timestamp < 0) throw new WebhookTransportError('WEBHOOK_INVALID_PAYLOAD');
    const signature = createHmac('sha256', secret).update(`${timestamp}.${body}`, 'utf8').digest('hex');
    return new Promise((resolve, reject) => {
      let settled = false, req, response, socket, agent;
      const destroy = target => { try { target?.destroy?.(); } catch {} };
      const finish = (error, statusCode) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        signal?.removeEventListener('abort', abort);
        destroy(response); destroy(req); destroy(socket); destroy(agent);
        if (error) reject(error instanceof WebhookTransportError ? error : new WebhookTransportError('WEBHOOK_DELIVERY_FAILED'));
        else resolve({ statusCode });
      };
      const abort = () => finish(new WebhookTransportError('WEBHOOK_CANCELLED'));
      const timer = setTimeout(() => finish(new WebhookTransportError('WEBHOOK_TIMEOUT')), timeout);
      signal?.addEventListener('abort', abort, { once: true });
      if (signal?.aborted) { abort(); return; }
      void (async () => {
        let answers;
        try { answers = isIP(host) ? [{ address: host, family: isIP(host) }] : await lookup(host, { all: true, verbatim: true }); }
        catch { finish(new WebhookTransportError('WEBHOOK_DNS_FAILED')); return; }
        if (settled) return;
        if (!Array.isArray(answers) || !answers.length || answers.length > 64 || answers.some(answer => !answer || typeof answer.address !== 'string' || !isIP(answer.address) || isIP(answer.address) !== answer.family)) { finish(new WebhookTransportError('WEBHOOK_DNS_FAILED')); return; }
        if (answers.some(answer => !publicAddress(answer.address))) { finish(new WebhookTransportError('WEBHOOK_DESTINATION_BLOCKED')); return; }
        // Copy primitives: later DNS changes or resolver-object mutation cannot
        // change the address that this request is permitted to connect to.
        const selected = answers.find(answer => answer.family === 4) || answers[0];
        const pinned = Object.freeze({ address: selected.address, family: selected.family });
        const pinnedLookup = (name, options, callback) => {
          if (typeof options === 'function') { callback = options; options = {}; }
          if (settled || String(name).toLowerCase().replace(/\.$/, '') !== host) { callback(new WebhookTransportError('WEBHOOK_DELIVERY_FAILED')); return; }
          if (options?.all) callback(null, [{ ...pinned }]);
          else callback(null, pinned.address, pinned.family);
        };
        try {
          agent = createAgent();
          req = request({ protocol: 'https:', hostname: host, port: 443, path: `${parsed.pathname}${parsed.search}`, method: 'POST',
            agent, lookup: pinnedLookup, family: pinned.family, autoSelectFamily: false,
            ...(isIP(host) ? {} : { servername: host }), rejectUnauthorized: true, timeout, maxHeaderSize: 8192,
            headers: { 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(body), 'User-Agent': 'BazePayCRM', 'X-BazePay-Event-Id': eventId, 'X-BazePay-Timestamp': String(timestamp), 'X-BazePay-Signature': `sha256=${signature}` },
          }, incoming => {
            if (settled) { destroy(incoming); return; }
            response = incoming;
            const statusCode = incoming.statusCode;
            if (!Number.isInteger(statusCode) || statusCode < 100 || statusCode > 599) { finish(new WebhookTransportError('WEBHOOK_DELIVERY_FAILED')); return; }
            let size = 0, ended = false;
            incoming.once('error', () => finish(new WebhookTransportError('WEBHOOK_DELIVERY_FAILED')));
            incoming.once('aborted', () => finish(new WebhookTransportError('WEBHOOK_DELIVERY_FAILED')));
            incoming.once('close', () => { if (!ended) finish(new WebhookTransportError('WEBHOOK_DELIVERY_FAILED')); });
            incoming.on('data', chunk => {
              size += Buffer.isBuffer(chunk) ? chunk.length : Buffer.byteLength(chunk);
              if (size > responseLimit) finish(new WebhookTransportError('WEBHOOK_RESPONSE_TOO_LARGE'));
            });
            incoming.once('end', () => { ended = true; finish(null, statusCode); });
            const declared = incoming.headers?.['content-length'];
            if (declared !== undefined && /^\d+$/.test(String(declared)) && Number(declared) > responseLimit) finish(new WebhookTransportError('WEBHOOK_RESPONSE_TOO_LARGE'));
          });
          req.once('error', () => finish(new WebhookTransportError('WEBHOOK_DELIVERY_FAILED')));
          req.once('timeout', () => finish(new WebhookTransportError('WEBHOOK_TIMEOUT')));
          req.once('socket', active => { socket = active; if (settled) destroy(socket); });
          req.end(body);
        } catch { finish(new WebhookTransportError('WEBHOOK_DELIVERY_FAILED')); }
      })();
    });
  }
  return { validateWebhookUrl, deliverWebhook };
}

const transport = createWebhookTransport();
export const deliverWebhook = transport.deliverWebhook;
