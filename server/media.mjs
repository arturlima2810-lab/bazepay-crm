import { constants, mkdirSync, chmodSync, lstatSync, readdirSync, openSync, closeSync, fstatSync, writeFileSync, readFileSync } from 'node:fs';
import { resolve, join } from 'node:path';
import { createHash } from 'node:crypto';

export const MEDIA_TYPES = new Set(['image', 'audio', 'video', 'document', 'sticker']);
export const MAX_MEDIA_BYTES = 25 * 1024 * 1024;
export const MAX_MEDIA_BODY = Math.ceil(MAX_MEDIA_BYTES / 3) * 4 + 65536;
const DEFAULT_QUOTA = 500 * 1024 * 1024;
const MEDIA_KEY = /^[a-f0-9]{64}\.bin$/;
export class MediaError extends Error {
  constructor(status, code, message) { super(message); this.status = status; this.code = code; }
}
function reject(status, code, message) { throw new MediaError(status, code, message); }
export function mediaLimit(type) { return type === 'audio' ? 16 * 1024 * 1024 : type === 'sticker' ? 1024 * 1024 : MAX_MEDIA_BYTES; }
export function safeFileName(input, type = 'document') {
  const name = String(input || `${type}.bin`).replace(/[\\/]/g, '_').replace(/[\x00-\x1f\x7f]/g, '').replace(/^[.\s]+/, '').slice(0, 120);
  return name || `${type}.bin`;
}
function matchingBytes(buffer, mime) {
  const starts = value => buffer.subarray(0, value.length).equals(Buffer.from(value));
  const riff = format => starts('RIFF') && buffer.subarray(8, 12).toString() === format;
  const mp4 = buffer.subarray(4, 8).toString() === 'ftyp';
  const webm = buffer.subarray(0, 4).equals(Buffer.from([0x1a, 0x45, 0xdf, 0xa3]));
  switch (mime) {
    case 'image/jpeg': return buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff;
    case 'image/png': return starts([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
    case 'image/gif': return starts('GIF87a') || starts('GIF89a');
    case 'image/webp': return riff('WEBP');
    case 'audio/ogg': return starts('OggS');
    case 'audio/mpeg': return starts('ID3') || (buffer[0] === 0xff && (buffer[1] & 0xe0) === 0xe0);
    case 'audio/aac': return buffer[0] === 0xff && (buffer[1] & 0xf6) === 0xf0;
    case 'audio/wav': return riff('WAVE');
    case 'audio/amr': return starts('#!AMR');
    case 'audio/mp4': case 'video/mp4': case 'video/quicktime': return mp4;
    case 'audio/webm': case 'video/webm': return webm;
    default: return false;
  }
}
export function validateMedia({ type, buffer, mimeType, fileName, seconds, ptt }) {
  if (!MEDIA_TYPES.has(type)) reject(400, 'INVALID_MEDIA_TYPE', 'Tipo de mídia não suportado.');
  if (!Buffer.isBuffer(buffer) || !buffer.length) reject(400, 'INVALID_MEDIA', 'Arquivo de mídia vazio ou inválido.');
  if (buffer.length > mediaLimit(type)) reject(413, 'MEDIA_TOO_LARGE', type === 'audio' ? 'O áudio deve ter até 16 MiB.' : type === 'sticker' ? 'A figurinha deve ter até 1 MiB.' : 'O arquivo deve ter até 25 MiB.');
  let mime = typeof mimeType === 'string' ? mimeType.split(';')[0].trim().toLowerCase() : '';
  mime = ({ 'audio/x-wav': 'audio/wav', 'audio/mp3': 'audio/mpeg', 'image/jpg': 'image/jpeg' })[mime] || mime;
  if (!/^[a-z0-9][a-z0-9!#$&^_.+-]*\/[a-z0-9][a-z0-9!#$&^_.+-]*$/.test(mime) || mime.length > 120) reject(400, 'INVALID_MEDIA_MIME', 'Formato de arquivo inválido.');
  const allowed = type === 'image' ? ['image/jpeg', 'image/png', 'image/gif', 'image/webp'] : type === 'sticker' ? ['image/webp'] : type === 'audio' ? ['audio/ogg', 'audio/mpeg', 'audio/mp4', 'audio/aac', 'audio/wav', 'audio/webm', 'audio/amr'] : type === 'video' ? ['video/mp4', 'video/webm', 'video/quicktime'] : null;
  if (allowed && (!allowed.includes(mime) || !matchingBytes(buffer, mime))) reject(400, 'INVALID_MEDIA_MIME', 'O conteúdo não corresponde ao formato de mídia informado.');
  if (type === 'audio' && ptt === true && (mime !== 'audio/ogg' || !buffer.subarray(0, 512).includes(Buffer.from('OpusHead')))) reject(400, 'INVALID_MEDIA_MIME', 'Mensagem de voz requer áudio Ogg Opus. Envie este arquivo como áudio comum.');
  return { type, buffer, mimeType: mime, fileName: safeFileName(fileName, type), ...(typeof seconds === 'number' && Number.isFinite(seconds) && seconds >= 0 && seconds <= 86400 ? { seconds } : {}), ...(type === 'audio' ? { ptt: ptt === true } : {}) };
}
export function decodeMedia(body) {
  if (typeof body.data === 'string' && body.data.length > Math.ceil(MAX_MEDIA_BYTES / 3) * 4) reject(413, 'MEDIA_TOO_LARGE', 'O arquivo deve ter até 25 MiB.');
  if (typeof body.data !== 'string' || !body.data.length || body.data.length % 4 !== 0 || !/^[A-Za-z0-9+/]*={0,2}$/.test(body.data)) reject(400, 'INVALID_MEDIA_DATA', 'Envie o arquivo em base64 válido.');
  const buffer = Buffer.from(body.data, 'base64');
  if (buffer.toString('base64') !== body.data) reject(400, 'INVALID_MEDIA_DATA', 'Envie o arquivo em base64 válido.');
  return validateMedia({ ...body, buffer });
}

export function createMediaStore({ directory, quotaBytes = DEFAULT_QUOTA }) {
  const root = resolve(directory);
  const quota = Number.isSafeInteger(Number(quotaBytes)) && Number(quotaBytes) > 0 ? Number(quotaBytes) : DEFAULT_QUOTA;
  function ensureRoot() {
    try {
      mkdirSync(root, { recursive: true, mode: 0o700 });
      const stat = lstatSync(root);
      if (!stat.isDirectory() || stat.isSymbolicLink()) reject(500, 'MEDIA_STORAGE_UNAVAILABLE', 'Armazenamento de mídias indisponível.');
      chmodSync(root, 0o700);
    } catch (error) { if (error instanceof MediaError) throw error; reject(500, 'MEDIA_STORAGE_UNAVAILABLE', 'Armazenamento de mídias indisponível.'); }
  }
  function open(key, expectedSize) {
    if (!MEDIA_KEY.test(key || '')) reject(404, 'MEDIA_NOT_FOUND', 'Arquivo de mídia não encontrado.');
    ensureRoot();
    let fd;
    try {
      fd = openSync(join(root, key), constants.O_RDONLY | constants.O_NOFOLLOW);
      const stat = fstatSync(fd);
      if (!stat.isFile() || stat.size !== expectedSize || stat.size > MAX_MEDIA_BYTES) throw new Error('INVALID_FILE');
      return { fd, size: stat.size };
    } catch { if (fd !== undefined) closeSync(fd); reject(404, 'MEDIA_NOT_FOUND', 'Arquivo de mídia não encontrado.'); }
  }
  function save(input) {
    const media = validateMedia(input);
    ensureRoot();
    const digest = createHash('sha256').update(media.buffer).digest('hex');
    const key = `${digest}.bin`, path = join(root, key);
    try {
      const stat = lstatSync(path);
      if (!stat.isFile() || stat.isSymbolicLink() || stat.size !== media.buffer.length) reject(500, 'MEDIA_STORAGE_UNAVAILABLE', 'Armazenamento de mídias indisponível.');
      const existing = open(key, media.buffer.length);
      try { if (createHash('sha256').update(readFileSync(existing.fd)).digest('hex') !== digest) reject(500, 'MEDIA_STORAGE_UNAVAILABLE', 'Armazenamento de mídias indisponível.'); } finally { closeSync(existing.fd); }
      return { ...media, key, size: media.buffer.length };
    } catch (error) { if (error instanceof MediaError) throw error; if (error.code !== 'ENOENT') reject(500, 'MEDIA_STORAGE_UNAVAILABLE', 'Armazenamento de mídias indisponível.'); }
    let used = 0;
    for (const name of readdirSync(root)) {
      const stat = lstatSync(join(root, name));
      if (stat.isFile()) used += stat.size;
    }
    if (used + media.buffer.length > quota) reject(507, 'MEDIA_QUOTA_EXCEEDED', 'O armazenamento de mídias está cheio. Os arquivos existentes foram preservados.');
    let fd;
    try { fd = openSync(path, constants.O_WRONLY | constants.O_CREAT | constants.O_EXCL | constants.O_NOFOLLOW, 0o600); writeFileSync(fd, media.buffer); }
    catch { reject(500, 'MEDIA_STORAGE_UNAVAILABLE', 'Não foi possível armazenar esta mídia.'); }
    finally { if (fd !== undefined) closeSync(fd); }
    return { ...media, key, size: media.buffer.length };
  }
  return { save, open };
}
