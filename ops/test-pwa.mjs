// PWA: manifest válido e service worker ativo — o que o Edge/Chrome exige para
// oferecer "Instalar aplicativo".
//   node ops/test-pwa.mjs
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

  // service worker: `ready` resolve no primeiro worker, que pode estar em
  // "activating" — espera chegar em "activated" em vez de falhar por corrida
  const sw = await page.evaluate(async () => {
    if (!('serviceWorker' in navigator)) return { supported: false };
    const reg = await Promise.race([
      navigator.serviceWorker.ready,
      new Promise((r) => setTimeout(() => r(null), 8000)),
    ]);
    let state = reg?.active?.state ?? reg?.installing?.state ?? reg?.waiting?.state ?? null;
    for (let i = 0; i < 30 && state !== 'activated'; i++) {
      await new Promise((r) => setTimeout(r, 200));
      state = reg?.active?.state ?? reg?.installing?.state ?? reg?.waiting?.state ?? state;
    }
    return { supported: true, scope: reg?.scope ?? null, state };
  });
  note(sw.supported, 'navegador suporta service worker');
  note(sw.state === 'activated', `service worker ativo (${sw.state}) em ${sw.scope}`);

  // manifest pelo CDP: é o mesmo validador que o Chrome usa
  const client = await page.createCDPSession();
  const manifest = await client.send('Page.getAppManifest');
  const errs = (manifest.errors ?? []).filter((e) => e.critical);
  console.log('manifest url:', manifest.url);
  console.log('erros críticos:', JSON.stringify(errs));
  note(errs.length === 0, `manifest sem erro crítico (${errs.length})`);
  note(/HUB/.test(manifest.data ?? ''), 'manifest tem nome do app');

  // link no HTML
  const link = await page.$eval('link[rel="manifest"]', (el) => el.getAttribute('href')).catch(() => null);
  note(link === '/manifest.webmanifest', `link do manifest no HTML (${link})`);
  const theme = await page.$eval('meta[name="theme-color"]', (el) => el.content).catch(() => null);
  note(Boolean(theme), `theme-color definido (${theme})`);

  note(errors.length === 0, `sem erro de página (${errors.join(' · ') || 'nenhum'})`);
  await page.screenshot({ path: 'ops/out/ui-pwa.png' });
} finally {
  await browser.close();
}

console.log(problems.length ? `\n${problems.length} PROBLEMA(S):\n- ${problems.join('\n- ')}` : '\ntudo certo');
process.exit(problems.length ? 1 : 0);
