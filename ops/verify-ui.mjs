// Verificação de UI: escala A−/A+ (com persistência e sem estouro), lista de
// conversas sem corte e modal de acesso remoto. Gera PNGs em ops/out/.
import { createRequire } from 'node:module';
import { existsSync } from 'node:fs';

const require = createRequire(import.meta.url);
const puppeteer = require('puppeteer');
const EDGE = 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe';
const BASE = process.env.HUB_URL ?? 'http://127.0.0.1:4310';

const browser = await puppeteer.launch({
  headless: 'new', executablePath: existsSync(EDGE) ? EDGE : undefined,
  args: ['--no-sandbox', '--disable-gpu'],
});

const problems = [];
const note = (ok, msg) => { if (!ok) problems.push(msg); console.log(`${ok ? 'ok  ' : 'FALHA'} ${msg}`); };

try {
  const page = await browser.newPage();
  await page.setViewport({ width: 1440, height: 900 });
  const errors = [];
  page.on('pageerror', (e) => errors.push(`pageerror: ${e.message}`));
  page.on('console', (m) => { if (m.type() === 'error') errors.push(`console: ${m.text()}`); });
  page.on('requestfailed', (r) => errors.push(`requestfailed: ${r.url()}`));

  const measure = () => page.evaluate(() => {
    const de = document.documentElement;
    const threads = document.getElementById('threads');
    return {
      ui: getComputedStyle(de).getPropertyValue('--ui').trim(),
      label: document.getElementById('zoomReset').textContent,
      overflowX: de.scrollWidth - de.clientWidth,
      overflowY: de.scrollHeight - de.clientHeight,
      appH: Math.round(document.getElementById('threads') ? document.querySelector('.app').getBoundingClientRect().height : 0),
      threads: { scroll: threads.scrollHeight, client: threads.clientHeight, more: threads.classList.contains('more') },
      toggle: getComputedStyle(document.getElementById('railBtn')).display,
    };
  });

  await page.goto(BASE, { waitUntil: 'networkidle2' });
  await new Promise((r) => setTimeout(r, 900));
  const m100 = await measure();
  console.log('100%:', JSON.stringify(m100));
  note(m100.ui === '1' && m100.label === '100%', 'escala inicial em 100%');
  note(m100.overflowX <= 0 && m100.overflowY <= 0, 'sem estouro em 100%');
  note(Math.abs(m100.appH - 900) <= 1, 'grade ocupa a janela em 100%');
  note(m100.toggle === 'none', 'menu hambúrguer escondido no desktop');
  await page.screenshot({ path: 'ops/out/ui-scale-100.png' });

  // lista de conversas: sem linha cortada no meio
  const rows = await page.evaluate(() => {
    const box = document.getElementById('threads');
    const r = box.getBoundingClientRect();
    const items = [...box.querySelectorAll('.thread-item')].map((el) => {
      const b = el.getBoundingClientRect();
      return { top: Math.round(b.top), bottom: Math.round(b.bottom), fully: b.bottom <= r.bottom + 0.5 };
    });
    return { boxBottom: Math.round(r.bottom), items };
  });
  const cut = rows.items.filter((i) => !i.fully && i.top < rows.boxBottom && rows.boxBottom - i.top > 28);
  console.log('threads:', JSON.stringify(rows));
  note(cut.length === 0, `nenhuma conversa cortada fora do fade (${cut.length})`);

  await page.click('#zoomIn');
  await page.click('#zoomIn');
  await page.click('#zoomIn');
  await new Promise((r) => setTimeout(r, 400));
  const m130 = await measure();
  console.log('130%:', JSON.stringify(m130));
  note(m130.ui === '1.3' && m130.label === '130%', 'A+ chega a 130%');
  note(m130.overflowX <= 0 && m130.overflowY <= 0, 'sem estouro em 130%');
  note(Math.abs(m130.appH - 900) <= 1, 'grade ocupa a janela em 130%');
  await page.screenshot({ path: 'ops/out/ui-scale-130.png' });

  // modal com escala alta não pode vazar
  await page.click('#policyBtn');
  await new Promise((r) => setTimeout(r, 350));
  const modal = await page.evaluate(() => {
    const b = document.querySelector('#policyModal .modal-box').getBoundingClientRect();
    return { top: Math.round(b.top), bottom: Math.round(b.bottom), h: Math.round(b.height), vh: innerHeight };
  });
  console.log('modal 130%:', JSON.stringify(modal));
  note(modal.top >= 0 && modal.bottom <= modal.vh, 'modal cabe na janela em 130%');
  await page.screenshot({ path: 'ops/out/ui-modal-130.png' });
  await page.click('#policyClose');

  // persistência
  await page.reload({ waitUntil: 'networkidle2' });
  await new Promise((r) => setTimeout(r, 700));
  const mReload = await measure();
  note(mReload.ui === '1.3', `escala persiste ao recarregar (${mReload.ui})`);
  // volta a 100% pelo número
  await page.click('#zoomReset');
  await new Promise((r) => setTimeout(r, 300));
  const mBack = await measure();
  note(mBack.ui === '1' && Math.abs(mBack.appH - 900) <= 1, 'clique no número volta a 100%');

  // topo da escala: 150% não pode estourar a janela
  for (let i = 0; i < 5; i++) await page.click('#zoomIn');
  await new Promise((r) => setTimeout(r, 350));
  const m150 = await measure();
  console.log('150%:', JSON.stringify(m150));
  note(m150.ui === '1.5' && m150.overflowX <= 0 && m150.overflowY <= 0 && Math.abs(m150.appH - 900) <= 1,
    `150% sem estouro (${m150.ui}, overflow ${m150.overflowX}x${m150.overflowY})`);
  const wide = await page.evaluate(() => {
    const r = document.querySelector('.top-actions').getBoundingClientRect();
    const t = document.querySelector('.tasks');
    return { right: Math.round(r.right), vw: innerWidth, tasks: t ? getComputedStyle(t).display : 'ausente' };
  });
  note(wide.right <= wide.vw + 1, `topbar cabe em 150% (${wide.right} <= ${wide.vw}; tarefas: ${wide.tasks})`);
  await page.screenshot({ path: 'ops/out/ui-scale-150.png' });
  await page.click('#zoomReset');
  await new Promise((r) => setTimeout(r, 300));

  // acesso remoto (modo local: deve explicar como ligar)
  await page.click('#netBtn');
  await new Promise((r) => setTimeout(r, 600));
  const netTxt = await page.$eval('#netBody', (el) => el.innerText);
  console.log('net:', netTxt.slice(0, 160).replace(/\n/g, ' | '));
  const netRemote = /aberto na rede/i.test(netTxt);
  note(netRemote ? /link direto/i.test(netTxt) && /token/i.test(netTxt) : /HUB_HOST/.test(netTxt),
    `modal remoto coerente com o modo (${netRemote ? 'remoto' : 'local'})`);
  await page.screenshot({ path: 'ops/out/ui-remoto-local.png' });
  await page.click('#netClose');

  // 1024 de largura: rail e composer continuam utilizáveis
  await page.setViewport({ width: 1024, height: 768 });
  await new Promise((r) => setTimeout(r, 400));
  await page.screenshot({ path: 'ops/out/ui-1024.png' });
  const narrow = await page.evaluate(() => ({ x: document.documentElement.scrollWidth - document.documentElement.clientWidth }));
  note(narrow.x <= 0, 'sem rolagem horizontal em 1024px');

  // celular: menu presente, nada estourando, composer inteiro
  await page.setViewport({ width: 390, height: 844, isMobile: true });
  await new Promise((r) => setTimeout(r, 500));
  const mob = await page.evaluate(() => {
    const ta = document.querySelector('#prompt');
    const box = document.querySelector('.composer-box').getBoundingClientRect();
    return {
      toggle: getComputedStyle(document.getElementById('railBtn')).display,
      overflow: document.documentElement.scrollWidth - document.documentElement.clientWidth,
      textareaFits: ta.scrollHeight <= ta.clientHeight + 1,
      boxRight: Math.round(box.right), vw: innerWidth,
    };
  });
  console.log('celular:', JSON.stringify(mob));
  note(mob.toggle !== 'none', 'menu visível no celular');
  note(mob.overflow <= 0, 'sem estouro horizontal no celular');
  note(mob.textareaFits, 'placeholder do composer cabe no celular');
  note(mob.boxRight <= mob.vw, 'composer dentro da tela');
  await page.screenshot({ path: 'ops/out/ui-mobile.png' });

  note(errors.length === 0, `sem erros de console/rede (${errors.join(' · ') || 'nenhum'})`);
} finally {
  await browser.close();
}

console.log(problems.length ? `\n${problems.length} PROBLEMA(S):\n- ${problems.join('\n- ')}` : '\ntudo certo');
process.exit(problems.length ? 1 : 0);
