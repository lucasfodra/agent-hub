// Varre o repositório atrás de mojibake (UTF-8 lido/gravado como cp1252) e BOM.
//   node ops/scan-encoding.mjs
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, extname } from 'node:path';

const SKIP = new Set(['.git', 'node_modules', 'state', 'backup', 'sandbox', 'out', 'tmp', '.specify']);
const EXTS = new Set(['.ts', '.js', '.mjs', '.json', '.md', '.html', '.css', '.yml', '.yaml', '.txt']);
const MOJI = /\u00c3[\u00a7\u00a3\u00a1\u00b3\u00a9\u00aa\u00ad\u00a2\u00b5]|\u00c2[\u00b7\u00a9\u00ae]|\u00e2[\u0080-\u009f]/g;

let arquivos = 0;
const problemas = [];

function walk(dir) {
  for (const e of readdirSync(dir, { withFileTypes: true })) {
    if (SKIP.has(e.name) || e.name.startsWith('.git')) continue;
    const p = join(dir, e.name);
    if (e.isDirectory()) { if (!p.includes('ops\\out') && !p.includes('ops/out')) walk(p); continue; }
    if (!EXTS.has(extname(e.name))) continue;
    const s = readFileSync(p, 'utf8');
    arquivos++;
    const m = s.match(MOJI);
    const bom = s.charCodeAt(0) === 0xfeff;
    if (m || bom) problemas.push({ arquivo: p.replace(/\\/g, '/'), mojibake: m?.length ?? 0, bom });
  }
}

walk('.');
console.log(`arquivos lidos: ${arquivos}`);
if (!problemas.length) console.log('limpo: nenhum mojibake, nenhum BOM');
else {
  for (const p of problemas) console.log(`DANIFICADO ${p.arquivo} · mojibake:${p.mojibake} bom:${p.bom}`);
}
process.exit(problemas.length ? 1 : 0);
