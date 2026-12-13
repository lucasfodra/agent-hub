// Autenticação do acesso remoto.
//
// Regra do hub: escutar fora do loopback é opt-in (HUB_HOST) e, quando ligado,
// token é obrigatório. Token vem de HUB_TOKEN ou é gerado uma vez em
// state/token.txt. Nada de senha em prompt, log de UI ou arquivo versionado.
import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { networkInterfaces } from 'node:os';

export const COOKIE = 'hub_token';
const COOKIE_MAX_AGE = 60 * 60 * 24 * 30; // 30 dias: celular não digita token todo dia

export function isLoopback(addr?: string | null): boolean {
  if (!addr) return false;
  const a = addr.startsWith('::ffff:') ? addr.slice(7) : addr;
  return a === '::1' || a === 'localhost' || a === '127.0.0.1' || a.startsWith('127.');
}

export function loadOrCreateToken(file: string): string {
  const fromEnv = process.env.HUB_TOKEN?.trim();
  if (fromEnv && fromEnv.length >= 8) return fromEnv;
  if (existsSync(file)) {
    const saved = readFileSync(file, 'utf8').trim();
    if (saved.length >= 8) return saved;
  }
  const token = randomBytes(18).toString('base64url');
  writeFileSync(file, `${token}\n`, { encoding: 'utf8', mode: 0o600 });
  return token;
}

/** Compara tokens em tempo constante (hash antes, para não vazar tamanho). */
export function sameToken(a: string, b: string): boolean {
  if (!a || !b) return false;
  const ha = createHash('sha256').update(a).digest();
  const hb = createHash('sha256').update(b).digest();
  return timingSafeEqual(ha, hb);
}

export function parseCookies(header?: string): Record<string, string> {
  const out: Record<string, string> = {};
  for (const part of (header ?? '').split(';')) {
    const i = part.indexOf('=');
    if (i < 0) continue;
    const key = part.slice(0, i).trim();
    const value = part.slice(i + 1).trim();
    try { out[key] = decodeURIComponent(value); } catch { out[key] = value; }
  }
  return out;
}

export function cookieHeader(token: string): string {
  return `${COOKIE}=${encodeURIComponent(token)}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${COOKIE_MAX_AGE}`;
}

/** IPv4 da máquina na rede local (sem loopback, sem link-local). */
export function lanInterfaces(): { name: string; address: string }[] {
  const out: { name: string; address: string }[] = [];
  for (const [name, list] of Object.entries(networkInterfaces())) {
    for (const net of list ?? []) {
      if (net.family !== 'IPv4' || net.internal || net.address.startsWith('169.254.')) continue;
      out.push({ name, address: net.address });
    }
  }
  return out;
}

export function lanAddresses(): string[] {
  return [...new Set(lanInterfaces().map((i) => i.address))];
}

// Ordem importa: é o primeiro endereço que vira o "link direto" do celular.
// Wi-Fi/ethernet antes de adaptador virtual; Tailscale serve, mas não primeiro.
function ifaceScore(name: string, address: string): number {
  let score = 0;
  if (address.startsWith('192.168.')) score += 100;
  else if (address.startsWith('10.')) score += 60;
  else if (/^172\.(1[6-9]|2\d|3[01])\./.test(address)) score += 20;
  if (/vEthernet|WSL|Loopback|VirtualBox|VMware|Hyper-V|Docker|Default Switch/i.test(name)) score -= 80;
  if (/^tailscale/i.test(name)) score -= 30;
  return score;
}

export function orderedLan(): { name: string; address: string; score: number }[] {
  return lanInterfaces()
    .map((i) => ({ ...i, score: ifaceScore(i.name, i.address) }))
    .sort((a, b) => b.score - a.score);
}
