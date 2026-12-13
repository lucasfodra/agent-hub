// Shell em sessão: o estado (cd) precisa valer entre comandos.
//   node ops/test-shell-session.mjs
import { createRequire } from 'node:module';
import { existsSync } from 'node:fs';

const require = createRequire(import.meta.url);
const puppeteer = require('puppeteer');
const EDGE = 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe';
const BASE = process.env.HUB_URL ?? 'http://127.0.0.1:4310';

const problems = [];
const note = (ok, msg) => { if (!ok) problems.push(msg); console.log(`${ok ? 'ok  ' : 'FALHA'} ${msg}`); };

const browser = await puppeteer.launch({
  headless: 'new', executablePath: existsSync(EDGE) ? EDGE : undefined,
  args: ['--no-sandbox', '--disable-gpu'],
});

try {
  const page = await browser.newPage();
  await page.setViewport({ width: 1440, height: 900 });
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await page.goto(BASE, { waitUntil: 'networkidle2' });
  await new Promise((r) => setTimeout(r, 700));

  await page.click('#shellBtn');
  await new Promise((r) => setTimeout(r, 300));
  await page.click('#shellSession');
  await new Promise((r) => setTimeout(r, 200));

  const run = async (cmd) => {
    await page.click('#shellInput');
    await page.type('#shellInput', cmd);
    await page.keyboard.press('Enter');
    await new Promise((r) => setTimeout(r, 2500));
  };

  await run('cd ..');
  await run('pwd');
  const out = await page.$eval('#shellOut', (el) => el.innerText);
  console.log('--- saída ---\n' + out.split('\n').slice(-12).join('\n'));

  note(/sessão [0-9a-f]{8}/i.test(out), 'sessão abriu (id na saída)');
  note(/sandbox/i.test(out), 'pwd depois do cd .. aponta para a pasta pai');
  note(!/demo-project\s*$/m.test(out.split('pwd').pop() ?? ''), 'não voltou para a pasta original (estado persistiu)');

  await run('echo marca-da-sessao');
  const out2 = await page.$eval('#shellOut', (el) => el.innerText);
  note(/marca-da-sessao/.test(out2), 'comando seguinte roda na mesma sessão');

  await page.screenshot({ path: 'ops/out/ui-shell-sessao.png' });

  await page.click('#shellStop');
  await new Promise((r) => setTimeout(r, 800));
  const out3 = await page.$eval('#shellOut', (el) => el.innerText);
  note(/sessão encerrada/i.test(out3), 'parar fecha a sessão');

  note(errors.length === 0, `sem erro de página (${errors.join(' · ') || 'nenhum'})`);
} finally {
  await browser.close();
  await fetch(`${BASE}/api/shell/session/stop`, { method: 'POST' }).catch(() => {});
}

console.log(problems.length ? `\n${problems.length} PROBLEMA(S):\n- ${problems.join('\n- ')}` : '\ntudo certo');
process.exit(problems.length ? 1 : 0);
