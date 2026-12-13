// Pega função nativa usada sem import (ex.: readdirSync sem estar no import de node:fs).
// Esse erro só aparecia em runtime, dentro de uma run real — caro de descobrir.
//   node ops/test-imports.mjs
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, extname } from 'node:path';

const RAIZES = ['apps', 'packages', 'ops'];
const NATIVAS = [
  'readdirSync', 'readFileSync', 'writeFileSync', 'appendFileSync', 'existsSync',
  'mkdirSync', 'rmSync', 'unlinkSync', 'renameSync', 'statSync', 'copyFileSync',
  'createReadStream', 'createWriteStream', 'openSync', 'closeSync', 'readSync',
  'readlinkSync', 'symlinkSync', 'chmodSync', 'utimesSync',
];

const problemas = [];
let arquivos = 0;

function walk(dir) {
  for (const e of readdirSync(dir, { withFileTypes: true })) {
    if (e.name === 'node_modules' || e.name.startsWith('.')) continue;
    const p = join(dir, e.name);
    if (e.isDirectory()) { if (!p.includes(join('ops', 'out')) && !p.includes(join('ops', 'tmp'))) walk(p); continue; }
    if (!['.ts', '.mjs', '.js'].includes(extname(e.name))) continue;

    const src = readFileSync(p, 'utf8');
    arquivos++;

    // nomes que este arquivo importa de qualquer módulo
    const importados = new Set();
    for (const m of src.matchAll(/import\s*\{([^}]+)\}\s*from/g)) {
      for (const parte of m[1].split(',')) {
        const nome = parte.trim().split(/\s+as\s+/).pop()?.trim();
        if (nome) importados.add(nome);
      }
    }
    // import default / namespace também contam como definidos
    for (const m of src.matchAll(/import\s+(\w+)\s*(?:,|from)/g)) importados.add(m[1]);

    // declarações locais (function nome, const nome =, let nome =, class nome)
    const locais = new Set();
    for (const m of src.matchAll(/(?:function|const|let|var|class)\s+(\w+)/g)) locais.add(m[1]);
    for (const m of src.matchAll(/(?:const|let|var)\s*\{([^}]+)\}/g)) {
      for (const parte of m[1].split(',')) {
        const nome = parte.trim().split(':').pop()?.trim().split('=')[0].trim();
        if (nome) locais.add(nome);
      }
    }

    for (const fn of NATIVAS) {
      // uso direto: `fn(` sem prefixo de objeto (`fs.fn(` é namespace, não conta)
      const usa = new RegExp(String.raw`(?<![.\w$])${fn}\s*\(`).test(src);
      if (!usa) continue;
      if (importados.has(fn) || locais.has(fn)) continue;
      problemas.push(`${p.replace(/\\/g, '/')} · usa ${fn} sem importar`);
    }
  }
}

for (const r of RAIZES) walk(r);

console.log(`arquivos analisados: ${arquivos}`);
if (!problemas.length) console.log('ok: nenhuma função nativa usada sem import');
else for (const p of problemas) console.log(`FALTA IMPORT ${p}`);

process.exit(problemas.length ? 1 : 0);
