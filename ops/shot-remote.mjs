// Prova visual do acesso remoto: tela de token, pareamento e painel "remoto".
//   node ops/shot-remote.mjs [ip-da-rede]
import { createRequire } from 'node:module';
import { existsSync, readFileSync } from 'node:fs';

const require = createRequire(import.meta.url);
const puppeteer = require('puppeteer');
const EDGE = 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe';
const PORT = Number(process.env.HUB_PORT ?? 4310);
const LAN = process.argv[2] ?? '192.168.1.216';
const TOKEN = readFileSync(new URL('../state/token.txt', import.meta.url), 'utf8').trim();

const browser = await puppeteer.launch({
  headless: 'new', executablePath: existsSync(EDGE) ? EDGE : undefined,
  args: ['--no-sandbox', '--disable-gpu'],
});

try {
  // 1. celular novo, sem token: cai na tela de acesso
  const phone = await browser.newPage();
  await phone.setViewport({ width: 390, height: 844, deviceScaleFactor: 2, isMobile: true });
  await phone.goto(`http://${LAN}:${PORT}/`, { waitUntil: 'domcontentloaded' });
  await new Promise((r) => setTimeout(r, 400));
  console.log('sem token:', await phone.title(), '|', (await phone.$eval('h1', (e) => e.textContent)));
  await phone.screenshot({ path: 'ops/out/remote-login.png' });

  // 2. mesmo celular abrindo o link direto: entra e fica logado
  await phone.goto(`http://${LAN}:${PORT}/?t=${TOKEN}`, { waitUntil: 'networkidle2' });
  await new Promise((r) => setTimeout(r, 1200));
  const logged = await phone.evaluate(() => ({
    title: document.querySelector('#title')?.textContent,
    agents: document.querySelectorAll('.agent').length,
    conn: document.querySelector('#conn')?.textContent,
    url: location.href,
  }));
  console.log('pareado:', JSON.stringify(logged));
  await phone.screenshot({ path: 'ops/out/remote-phone.png' });

  // 3. recarregar sem o ?t= : o cookie tem que segurar
  await phone.goto(`http://${LAN}:${PORT}/`, { waitUntil: 'networkidle2' });
  await new Promise((r) => setTimeout(r, 800));
  const again = await phone.evaluate(() => document.querySelectorAll('.agent').length);
  console.log('depois de recarregar sem token, agentes:', again);

  // 3b. gaveta do rail no celular
  const overlap = await phone.evaluate(() => ({
    topbar: document.querySelector('.topbar').scrollWidth - document.querySelector('.topbar').clientWidth,
    doc: document.documentElement.scrollWidth - document.documentElement.clientWidth,
  }));
  console.log('overflow no celular:', JSON.stringify(overlap));
  await phone.click('#railBtn');
  await new Promise((r) => setTimeout(r, 400));
  await phone.screenshot({ path: 'ops/out/remote-phone-rail.png' });
  await phone.mouse.click(370, 300); // toque fora da gaveta (o centro cai dentro dela)
  await new Promise((r) => setTimeout(r, 300));
  const closed = await phone.$eval('#rail', (el) => el.classList.contains('open'));
  console.log('gaveta fechou:', !closed);

  // 4. painel "remoto" visto do PC
  const pc = await browser.newPage();
  await pc.setViewport({ width: 1440, height: 900 });
  await pc.goto(`http://127.0.0.1:${PORT}`, { waitUntil: 'networkidle2' });
  await new Promise((r) => setTimeout(r, 800));
  await pc.click('#netBtn');
  await new Promise((r) => setTimeout(r, 900));
  console.log('painel:', (await pc.$eval('#netBody', (e) => e.innerText)).replace(/\n/g, ' | ').slice(0, 300));
  await pc.screenshot({ path: 'ops/out/remote-panel.png' });
} finally {
  await browser.close();
}
