import { createReadStream } from 'node:fs';
import fs from 'node:fs/promises';
import path from 'node:path';
import { Readable } from 'node:stream';

const SRC = path.join(import.meta.dirname, '..');
const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml', '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.gif': 'image/gif', '.mp4': 'video/mp4', '.mov': 'video/mp4', '.webm': 'video/webm', '.m4a': 'audio/mp4', '.mp3': 'audio/mpeg', '.wav': 'audio/wav', '.ogg': 'audio/ogg', '.opus': 'audio/ogg', '.flac': 'audio/flac' };
const CSP = "default-src 'none'; script-src 'self'; style-src 'self'; img-src 'self' blob: data:; media-src 'self'; connect-src 'self'";

/** cubakosc://app/<ui|shared>/... are the app's pages; media, thumb, strip and mic resolve library names. */
export function createHandler({ library }) {
  return async (request) => {
    const [, kind, ...rest] = new URL(request.url).pathname.split('/').map(decodeURIComponent);
    const name = rest.join('/');
    try {
      const clean = /^clean-(\d)-(off|light|medium|strong)-([01])$/.exec(kind);
      if (clean) return await sendFile(await library().cleaned(name, Number(clean[1]), { clean: clean[2], enhance: clean[3] === '1' }), request);
      switch (kind) {
        case 'media': return await sendFile(library().file(name), request);
        case 'play': return await sendFile(await library().playable(name), request);
        case 'thumb': return await sendFile(await library().thumb(name), request);
        case 'strip': return await sendFile(await library().strip(name), request);
        case 'wave-pc': return await sendFile(await library().wave(name, 'pc'), request);
        case 'wave-mic': return await sendFile(await library().wave(name, 'mic'), request);
        case 'mic': return await sendFile(await library().micTrack(name), request);
        case 'ui': case 'shared': {
          const file = path.resolve(SRC, kind, name);
          if (!file.startsWith(path.join(SRC, kind) + path.sep)) break;
          return await sendFile(file, request);
        }
      }
    } catch (e) {
      if (e.code !== 'ENOENT') console.error(request.url, e.message);
    }
    return new Response('Not found', { status: 404 });
  };
}

/** Range support is what makes seeking in the video player work. */
async function sendFile(file, request) {
  const { size } = await fs.stat(file);
  const type = TYPES[path.extname(file).toLowerCase()] ?? 'application/octet-stream';
  const headers = { 'Content-Type': type, 'Accept-Ranges': 'bytes', 'Cache-Control': 'no-cache' };
  if (type === 'text/html') headers['Content-Security-Policy'] = CSP;
  const m = /^bytes=(\d+)-(\d*)$/.exec(request.headers.get('range') ?? '');
  const start = m ? Number(m[1]) : 0;
  const end = m && m[2] ? Math.min(Number(m[2]), size - 1) : size - 1;
  if (m && start >= size) return new Response(null, { status: 416, headers: { 'Content-Range': `bytes */${size}` } });
  headers['Content-Length'] = String(Math.max(0, end - start + 1));
  if (m) headers['Content-Range'] = `bytes ${start}-${end}/${size}`;
  const body = size ? Readable.toWeb(createReadStream(file, { start, end })) : null;
  return new Response(body, { status: m ? 206 : 200, headers });
}
