import test from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { PassThrough } from 'node:stream';
import { createHmac } from 'node:crypto';
import { createWebhookTransport, validateWebhookUrl, WebhookTransportError } from '../server/integration-webhooks.mjs';

const payload = { url: 'https://hooks.example.com/events?source=crm', body: '{"event":"synthetic","name":"Teste ç"}', secret: 'synthetic-hook-secret', eventId: '51378055-f5e2-4dc8-87b1-4b7be31294b3' };
const publicAnswers = [{ address: '8.8.8.8', family: 4 }, { address: '2606:4700:4700::1111', family: 6 }];

function fixture({ lookup, response, timeoutMs = 100, maxResponseBytes, requestError } = {}) {
  const dns = [], requests = [], agents = [], sockets = [], responses = [];
  const transport = createWebhookTransport({
    timeoutMs, maxResponseBytes, now: () => 1700000000123,
    lookup: async (host, options) => { dns.push({ host, options }); return lookup ? lookup(host, options) : publicAnswers; },
    createAgent() { const agent = { destroyed: false, destroy() { agent.destroyed = true; } }; agents.push(agent); return agent; },
    request(options, callback) {
      if (requestError) throw new Error(requestError);
      const req = new EventEmitter();
      const socket = { destroyed: false, destroy() { socket.destroyed = true; } }; sockets.push(socket);
      Object.assign(req, { destroyed: false, destroy() { req.destroyed = true; }, end(body) {
        req.body = body;
        queueMicrotask(() => {
          req.emit('socket', socket);
          if (req.destroyed) return;
          const reply = ({ statusCode = 204, headers = {}, chunks = [], statusMessage = 'Private status text', end = true } = {}) => {
            const res = new PassThrough(); responses.push(res);
            Object.assign(res, { statusCode, headers, statusMessage });
            callback(res);
            for (const chunk of chunks) if (!res.destroyed) res.write(chunk);
            if (end && !res.destroyed) res.end();
            return res;
          };
          if (response) response({ options, req, socket, reply }); else reply();
        });
      } });
      requests.push({ options, req }); return req;
    },
  });
  return { ...transport, dns, requests, agents, sockets, responses };
}

test('URL validation canonicalizes HTTPS 443 and rejects credentials, fragments, exotic ports and malformed hosts', () => {
  assert.equal(validateWebhookUrl('HTTPS://Hooks.Example.com:443/path?x=1'), 'https://hooks.example.com/path?x=1');
  assert.equal(validateWebhookUrl('https://hooks.example.com./'), 'https://hooks.example.com/');
  assert.equal(validateWebhookUrl('https://8.8.8.8/'), 'https://8.8.8.8/');
  assert.equal(validateWebhookUrl('https://[2606:4700:4700::1111]/'), 'https://[2606:4700:4700::1111]/');
  for (const value of [null, {}, '', 'http://hooks.example.com/', 'ftp://hooks.example.com/', 'https:hooks.example.com', 'https://user:password@hooks.example.com/', 'https://@hooks.example.com/', 'https://hooks.example.com/#fragment', 'https://hooks.example.com/#', 'https://hooks.example.com:444/', 'https://hooks.example.com/a\r\nb', 'https://hooks.example.com\\evil', `https://hooks.example.com/${'x'.repeat(2048)}`, 'https://-bad.example.com/', 'https://singlelabel/']) assert.throws(() => validateWebhookUrl(value), WebhookTransportError);
});

test('reserved/public-platform targets and alternate IP spellings are rejected before DNS or HTTP', () => {
  const addresses = ['0.0.0.0', '10.1.2.3', '100.64.0.1', '100.127.255.254', '127.0.0.1', '169.254.169.254', '172.16.0.1', '172.31.255.255', '192.0.0.1', '192.0.2.1', '192.168.1.1', '192.88.99.1', '198.18.0.1', '198.51.100.1', '203.0.113.1', '224.0.0.1', '239.255.255.255', '240.0.0.1', '255.255.255.255', '168.63.129.16'];
  for (const ip of addresses) assert.throws(() => validateWebhookUrl(`https://${ip}/`), { code: 'WEBHOOK_DESTINATION_BLOCKED' }, ip);
  for (const ip of ['::', '::1', '::ffff:127.0.0.1', '::ffff:8.8.8.8', '64:ff9b::a00:1', '64:ff9b:1::1', '100::1', '2001::1', '2001:db8::1', '2002:a00:1::1', '3fff::1', '5f00::1', 'fc00::1', 'fd00:ec2::254', 'fe80::1', 'fec0::1', 'ff02::1']) assert.throws(() => validateWebhookUrl(`https://[${ip}]/`), { code: 'WEBHOOK_DESTINATION_BLOCKED' }, ip);
  for (const value of ['https://127.1/', 'https://2130706433/', 'https://0x7f000001/', 'https://0177.0.0.1/', 'https://a.localhost/', 'https://metadata.google.internal/', 'https://printer.local/', 'https://service.lan/']) assert.throws(() => validateWebhookUrl(value), WebhookTransportError, value);
});

test('delivery signs the exact timestamp/body and pins the public address while preserving TLS hostname verification', async () => {
  const answers = publicAnswers.map(answer => ({ ...answer }));
  const f = fixture({ lookup: async () => answers, response({ options, reply }) {
    answers[0].address = '127.0.0.1';
    options.lookup('hooks.example.com', {}, (error, address, family) => { assert.equal(error, null); assert.equal(address, '8.8.8.8'); assert.equal(family, 4); });
    options.lookup('hooks.example.com', { all: true }, (error, addresses) => { assert.equal(error, null); assert.deepEqual(addresses, [{ address: '8.8.8.8', family: 4 }]); });
    options.lookup('other.example.com', {}, error => assert.equal(error.code, 'WEBHOOK_DELIVERY_FAILED'));
    reply({ statusCode: 202, chunks: [Buffer.from('Discarded response')] });
  } });
  assert.deepEqual(await f.deliverWebhook(payload), { statusCode: 202 });
  assert.deepEqual(f.dns, [{ host: 'hooks.example.com', options: { all: true, verbatim: true } }]);
  const { options, req } = f.requests[0];
  assert.equal(options.hostname, 'hooks.example.com'); assert.equal(options.servername, 'hooks.example.com'); assert.equal(options.port, 443);
  assert.equal(options.rejectUnauthorized, true); assert.equal(options.autoSelectFamily, false); assert.equal(options.family, 4);
  assert.equal(options.path, '/events?source=crm'); assert.equal(options.method, 'POST'); assert.equal(req.body, payload.body);
  assert.equal(options.headers['Content-Length'], Buffer.byteLength(payload.body)); assert.equal(options.headers['Content-Type'], 'application/json'); assert.equal(options.headers['User-Agent'], 'BazePayCRM');
  assert.equal(options.headers['X-BazePay-Event-Id'], payload.eventId); assert.equal(options.headers['X-BazePay-Timestamp'], '1700000000');
  assert.equal(options.headers['X-BazePay-Signature'], `sha256=${createHmac('sha256', payload.secret).update('1700000000.').update(payload.body).digest('hex')}`);
  assert.ok(f.agents.every(agent => agent.destroyed)); assert.ok(f.sockets.every(socket => socket.destroyed)); assert.ok(f.requests.every(request => request.req.destroyed));
});

test('every DNS answer must be public, including mixed-family and IPv4-mapped results', async () => {
  for (const blocked of [{ address: '10.0.0.1', family: 4 }, { address: '169.254.169.254', family: 4 }, { address: '100.100.100.200', family: 4 }, { address: '::ffff:127.0.0.1', family: 6 }, { address: 'fc00::1', family: 6 }, { address: '2001:db8::1', family: 6 }]) {
    const f = fixture({ lookup: async () => [publicAnswers[0], blocked] });
    await assert.rejects(f.deliverWebhook(payload), { code: 'WEBHOOK_DESTINATION_BLOCKED' });
    assert.equal(f.requests.length, 0); assert.equal(f.agents.length, 0);
  }
  for (const result of [[], null, [{ address: 'not-an-ip', family: 4 }], [{ address: 123, family: 4 }], [{ address: '8.8.8.8', family: 6 }]]) {
    const f = fixture({ lookup: async () => result });
    await assert.rejects(f.deliverWebhook(payload), { code: 'WEBHOOK_DNS_FAILED' }); assert.equal(f.requests.length, 0);
  }
});

test('public IPv6-only destinations are pinned and IP literals bypass DNS without bypassing validation', async () => {
  const f = fixture({ lookup: async () => [publicAnswers[1]], response({ options, reply }) {
    assert.equal(options.family, 6); options.lookup('hooks.example.com', {}, (error, address, family) => { assert.equal(error, null); assert.equal(address, publicAnswers[1].address); assert.equal(family, 6); }); reply();
  } });
  assert.deepEqual(await f.deliverWebhook(payload), { statusCode: 204 });
  const literal = fixture(); await literal.deliverWebhook({ ...payload, url: 'https://8.8.8.8/' });
  assert.equal(literal.dns.length, 0); assert.equal(literal.requests[0].options.hostname, '8.8.8.8'); assert.equal(literal.requests[0].options.rejectUnauthorized, true);
});

test('redirects and HTTP error statuses are returned without following Location or returning response details', async () => {
  for (const statusCode of [200, 204, 301, 302, 307, 400, 401, 429, 500, 503]) {
    const f = fixture({ response({ reply }) { reply({ statusCode, headers: { location: 'http://169.254.169.254/private' }, chunks: [Buffer.from('private response body')], statusMessage: 'private status text' }); } });
    const result = await f.deliverWebhook(payload); assert.deepEqual(result, { statusCode }); assert.equal(f.requests.length, 1); assert.equal(f.dns.length, 1);
    assert.doesNotMatch(JSON.stringify(result), /private|Location|body|url|secret/i);
  }
});

test('response limits reject both declared and streamed oversize data and close all resources', async () => {
  for (const response of [({ reply }) => reply({ headers: { 'content-length': '8193' }, end: false }), ({ reply }) => reply({ chunks: [Buffer.alloc(8192), Buffer.alloc(1)] })]) {
    const f = fixture({ response });
    await assert.rejects(f.deliverWebhook(payload), { code: 'WEBHOOK_RESPONSE_TOO_LARGE' });
    assert.ok(f.responses.every(res => res.destroyed)); assert.ok(f.agents.every(agent => agent.destroyed)); assert.ok(f.sockets.every(socket => socket.destroyed));
  }
  const exact = fixture({ response: ({ reply }) => reply({ chunks: [Buffer.alloc(8192)] }) });
  assert.deepEqual(await exact.deliverWebhook(payload), { statusCode: 204 });
});

test('the deadline includes unresolved DNS and an idle HTTP response and closes active sockets', async () => {
  const dns = fixture({ timeoutMs: 15, lookup: () => new Promise(() => {}) });
  await assert.rejects(dns.deliverWebhook(payload), { code: 'WEBHOOK_TIMEOUT' }); assert.equal(dns.requests.length, 0);
  const idle = fixture({ timeoutMs: 15, response() {} });
  await assert.rejects(idle.deliverWebhook(payload), { code: 'WEBHOOK_TIMEOUT' });
  assert.ok(idle.requests.every(item => item.req.destroyed)); assert.ok(idle.agents.every(agent => agent.destroyed)); assert.ok(idle.sockets.every(socket => socket.destroyed));
});

test('cancellation before DNS, during DNS and during response does not start a later request or keep resources', async () => {
  const early = new AbortController(); early.abort(new Error('private abort details'));
  const a = fixture(); await assert.rejects(a.deliverWebhook({ ...payload, signal: early.signal }), { code: 'WEBHOOK_CANCELLED' }); assert.equal(a.dns.length, 0);
  let resolveDns; const duringDns = new AbortController(), b = fixture({ lookup: () => new Promise(resolve => { resolveDns = resolve; }) });
  const pending = b.deliverWebhook({ ...payload, signal: duringDns.signal }); duringDns.abort();
  await assert.rejects(pending, { code: 'WEBHOOK_CANCELLED' }); resolveDns(publicAnswers); await new Promise(resolve => setImmediate(resolve)); assert.equal(b.requests.length, 0);
  const duringResponse = new AbortController(), c = fixture({ response({ reply }) { reply({ end: false }); duringResponse.abort(); } });
  await assert.rejects(c.deliverWebhook({ ...payload, signal: duringResponse.signal }), { code: 'WEBHOOK_CANCELLED' });
  assert.ok(c.responses.every(res => res.destroyed)); assert.ok(c.agents.every(agent => agent.destroyed)); assert.ok(c.sockets.every(socket => socket.destroyed));
});

test('DNS, request and incomplete-response failures expose only fixed errors without provider URLs/secrets', async () => {
  const sensitive = 'private provider error https://private.example.com?token=secret';
  const cases = [fixture({ lookup: async () => { throw new Error(sensitive); } }), fixture({ requestError: sensitive }), fixture({ response({ req }) { req.emit('error', new Error(sensitive)); } }), fixture({ response({ reply }) { reply({ end: false }).destroy(); } })];
  for (const f of cases) await assert.rejects(f.deliverWebhook(payload), error => { assert.ok(error instanceof WebhookTransportError); assert.doesNotMatch(String(error), /private|token|secret|https:|provider error/); return true; });
  for (const change of [{ body: null }, { secret: '' }, { eventId: 'injection\r\nHeader: value' }, { body: 'x'.repeat(1024 * 1024 + 1) }]) {
    const f = fixture(); await assert.rejects(f.deliverWebhook({ ...payload, ...change }), { code: 'WEBHOOK_INVALID_PAYLOAD' }); assert.equal(f.dns.length, 0); assert.equal(f.requests.length, 0);
  }
});
