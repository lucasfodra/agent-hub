// Ponta a ponta pela UI: manda uma mensagem no DeepSeek e confere o aviso de fim
// (título da aba) e o título automático da conversa.
//   node ops/test-notify.mjs
// Custa centavos (1 run DeepSeek) e apaga a conversa no fim.
import { createRequire } from 'node:module';
import { existsSync } from 'node:fs';

const require = createRequire(import.meta.url);
const puppeteer = require('puppeteer');
const EDGE = 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe';
const BASE = process.env.HUB_URL ?? 'http://127.0.0.1:4310';
const PROMPT = 'Responda apenas: ok';

const problems = [];
const note = (ok, msg) => { if (!ok) problems.push(msg); console.log(`${ok ? 'ok  ' : 'FALHA'} ${msg}`); };

const browser = await puppeteer.launch({
  headless: 'new', executablePath: existsSync(EDGE) ? EDGE : undefined,
  args: ['--no-sandbox', '--disable-gpu'],
});

let threadId = null;
try {
  const context = browser.defaultBrowserContext();
  await context.overridePermissions(new URL(BASE).origin, ['notifications']);

  const page = await browser.newPage();
  await page.setViewport({ width: 1440, height: 900 });
  await page.goto(BASE, { waitUntil: 'networkidle2' });
  await new Promise((r) => setTimeout(r, 700));

  await page.click('#newThread');
  await new Promise((r) => setTimeout(r, 700));
  threadId = (await (await fetch(`${BASE}/api/state`)).json()).thread.id;

  await page.select('#agentSel', 'deepseek');
  await new Promise((r) => setTimeout(r, 200));
  await page.click('#prompt');
  await page.type('#prompt', PROMPT);
  await page.keyboard.press('Enter');

  const started = Date.now();
  let title = '';
  while (Date.now() - started < 90_000) {
    title = await page.title();
    if (title.startsWith('✓') || title.startsWith('⚠')) break;
    await new Promise((r) => setTimeout(r, 500));
  }
  console.log(`título da aba: "${title}" (${Math.round((Date.now() - started) / 1000)}s)`);
  note(title.startsWith('✓'), 'fim da run troca o título da aba');

  // headless não dispara focus de verdade ao trazer para frente: o evento é o contrato
  const afterFocus = await page.evaluate(() => {
    window.dispatchEvent(new Event('focus'));
    return document.title;
  });
  note(afterFocus === 'HUB', `foco na aba restaura o título (${afterFocus})`);

  const t = await (await fetch(`${BASE}/api/threads/${threadId}`)).json();
  note(t.title === PROMPT, `título da conversa veio do prompt (${t.title})`);
  note((t.messages?.length ?? 0) >= 2, `conversa tem pergunta e resposta (${t.messages?.length})`);

  await page.screenshot({ path: 'ops/out/ui-notify.png' });
} finally {
  await browser.close();
  if (threadId) await fetch(`${BASE}/api/threads/${threadId}`, { method: 'DELETE' });
}

console.log(problems.length ? `\n${problems.length} PROBLEMA(S):\n- ${problems.join('\n- ')}` : '\ntudo certo');
process.exit(problems.length ? 1 : 0);
