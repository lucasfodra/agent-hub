// Instala o Antigravity CLI (agy) a partir do manifesto oficial, com verificação SHA-512.
// Replica a lógica do install.ps1 oficial sem executá-lo.
// Uso: node ops/install-agy.mjs [--dir <destino>]
import { createHash } from 'node:crypto';
import { chmodSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { spawnSync } from 'node:child_process';
import { get } from 'node:https';

const BASE = 'https://antigravity-cli-auto-updater-974169037036.us-central1.run.app';
const arch = process.arch === 'arm64' ? 'windows_arm64' : 'windows_amd64';

const dirArg = process.argv.indexOf('--dir');
const destDir = dirArg > -1 ? resolve(process.argv[dirArg + 1]) : resolve('tools/agy');
const dest = join(destDir, 'agy.exe');

function fetchBuffer(url, redirects = 0) {
  return new Promise((res, rej) => {
    get(url, { headers: { 'user-agent': 'hub-installer/1.0' } }, (r) => {
      if ([301, 302, 303, 307, 308].includes(r.statusCode) && r.headers.location) {
        if (redirects > 5) return rej(new Error('redirects demais'));
        r.resume();
        return fetchBuffer(new URL(r.headers.location, url).toString(), redirects + 1).then(res, rej);
      }
      if (r.statusCode !== 200) { r.resume(); return rej(new Error(`HTTP ${r.statusCode} em ${url}`)); }
      const chunks = [];
      r.on('data', (c) => chunks.push(c));
      r.on('end', () => res(Buffer.concat(chunks)));
    }).on('error', rej);
  });
}

console.log(`plataforma: ${arch}`);

const manifest = JSON.parse((await fetchBuffer(`${BASE}/manifests/${arch}.json`)).toString('utf8'));
console.log(`versao: ${manifest.version}`);

mkdirSync(destDir, { recursive: true });
const tmpFile = `${dest}.part`;

if (existsSync(dest)) {
  const v = spawnSync(dest, ['--version'], { encoding: 'utf8', windowsHide: true });
  console.log(`ja instalado: ${(v.stdout || v.stderr || '').trim().split('\n')[0]} em ${dest}`);
  process.exit(0);
}

const bin = await fetchBuffer(manifest.url);
console.log(`baixado: ${(bin.length / 1024 / 1024).toFixed(1)} MB`);

const hash = createHash('sha512').update(bin).digest('hex').toLowerCase();
if (hash !== String(manifest.sha512).toLowerCase()) {
  rmSync(tmpFile, { force: true });
  console.error(`FALHOU: checksum nao confere\n  esperado ${manifest.sha512}\n  obtido   ${hash}`);
  process.exit(1);
}
console.log('checksum: OK');

writeFileSync(tmpFile, bin);
try { chmodSync(tmpFile, 0o755); } catch { /* noop */ }
rmSync(dest, { force: true });
writeFileSync(dest, readFileSync(tmpFile));
rmSync(tmpFile, { force: true });

const v = spawnSync(dest, ['--version'], { encoding: 'utf8', windowsHide: true });
console.log(`instalado em: ${dest}`);
console.log(`versao: ${(v.stdout || v.stderr || '(sem saida)').trim().split('\n')[0]}`);
