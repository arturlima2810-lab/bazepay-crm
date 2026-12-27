import { createServer } from 'node:http';
import { dirname, resolve, join } from 'node:path';
import { createApp } from './app.mjs';

const port = Number(process.env.PORT || 3000);
const origin = process.env.APP_ORIGIN || process.env.RENDER_EXTERNAL_URL || `http://localhost:${port}`;
const dbPath = process.env.CRM_DB_PATH || 'var/crm.sqlite';
const { createWhatsappWeb } = await import('./whatsapp-web.mjs');
const whatsapp = createWhatsappWeb({ authDir: process.env.WA_AUTH_DIR || join(dirname(resolve(dbPath)), 'whatsapp') });
const app = createApp({ dbPath, origin, whatsapp });
whatsapp.setHandlers({ onMessage: app.ingestMessage, onReaction: app.onReaction, onStatus: app.ingestStatus, onChat: app.onChat, onHistory: app.onHistory, onConnection: app.onConnection, hasMessageMedia: app.hasMessageMedia });
const server = createServer(app.handler);
server.requestTimeout = 45000;
server.headersTimeout = 15000;
server.maxHeadersCount = 50;
server.listen(port, '0.0.0.0', () => console.log(`BazePay CRM disponível na porta ${port}.`));
await whatsapp.restore(app.getChannelIds());
let closing = false;
async function shutdown() {
  if (closing) return;
  closing = true;
  const drained = new Promise(resolve => server.close(resolve));
  app.closeEventStreams();
  server.closeIdleConnections?.();
  const deadline = setTimeout(() => server.closeAllConnections?.(), 40000);
  deadline.unref();
  await drained;
  clearTimeout(deadline);
  await app.close();
}
process.on('SIGTERM', shutdown);
process.on('SIGINT', shutdown);
