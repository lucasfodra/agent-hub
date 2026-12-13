// Baixa uma URL usando o stack TLS do Node (curl/PowerShell estao bloqueados neste ambiente).
// Uso: node ops/fetch.mjs <url> <destino>
import { createWriteStream, mkdirSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { pipeline } from 'node:stream/promises';
import { Readable } from 'node:stream';
import { get } from 'node:https';

const [, , url, dest] = process.argv;
if (!url || !dest) {
  console.error('uso: node ops/fetch.mjs <url> <destino>');
  process.exit(2);
}

const out = resolve(dest);
mkdirSync(dirname(out), { recursive: true });

function download(u, redirects = 0) {
  return new Promise((res, rej) => {
    get(u, { headers: { 'user-agent': 'hub-p0/1.0' } }, (r) => {
      if ([301, 302, 303, 307, 308].includes(r.statusCode) && r.headers.location) {
        if (redirects > 5) return rej(new Error('redirects demais'));
        r.resume();
        return download(new URL(r.headers.location, u).toString(), redirects + 1).then(res, rej);
      }
      if (r.statusCode !== 200) {
        r.resume();
        return rej(new Error(`HTTP ${r.statusCode}`));
      }
      pipeline(r, createWriteStream(out))
        .then(() => res({ status: r.statusCode, bytes: Number(r.headers['content-length'] ?? 0) }))
        .catch(rej);
    }).on('error', rej);
  });
}

try {
  const info = await download(url);
  console.log(`OK ${info.status} -> ${out}`);
} catch (e) {
  console.error(`FALHOU: ${e.message}`);
  process.exit(1);
}
