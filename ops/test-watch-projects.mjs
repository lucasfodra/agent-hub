// Watcher por projeto: ligar um repositório sem ligar o outro, agente e teto por
// projeto, e o que fica gravado no hub.config.json.
//   node ops/test-watch-projects.mjs
import { readFileSync } from 'node:fs';

const BASE = process.env.HUB_URL ?? 'http://127.0.0.1:4310';
const problems = [];
const note = (ok, msg) => { if (!ok) problems.push(msg); console.log(`${ok ? 'ok  ' : 'FALHA'} ${msg}`); };

const api = async (path, body) => {
  const r = await fetch(`${BASE}${path}`, body === undefined ? {} : {
    method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body),
  });
  return { status: r.status, ...(await r.json().catch(() => ({}))) };
};

const configWatch = (projectId) => {
  const cfg = JSON.parse(readFileSync('hub.config.json', 'utf8').replace(/^\uFEFF/, ''));
  if (!projectId) return cfg.watch;
  return (cfg.projects ?? []).find((p) => p.id === projectId)?.watch;
};

try {
  const before = await api('/api/watch');
  note(Array.isArray(before.projects) && before.projects.length >= 2, `lista projetos (${before.projects?.map((p) => p.id).join(',')})`);
  note(before.projects.every((p) => typeof p.enabled === 'boolean'), 'cada projeto tem enabled');
  note(before.projects.every((p) => 'own' in p), 'campo "own" (config própria) presente');

  // liga só o hub
  const on = await api('/api/watch', { projectId: 'hub', enabled: true, agentId: 'deepseek', maxPerHour: 1 });
  note(on.ok === true && on.enabled === true && on.agentId === 'deepseek', `liga só o hub (${JSON.stringify(on).slice(0, 90)})`);

  const after = await api('/api/watch');
  const hub = after.projects.find((p) => p.id === 'hub');
  const demo = after.projects.find((p) => p.id === 'demo');
  note(hub.enabled === true && hub.own === true, 'hub ligado e com config própria');
  note(demo.enabled === false, 'demo segue desligado');
  note(hub.agentId === 'deepseek' && hub.maxPerHour === 1, `agente e teto do hub (${hub.agentId}, ${hub.maxPerHour}/h)`);
  note((demo.agentId ?? '') === '', 'demo sem agente próprio (herda o global)');

  const saved = configWatch('hub');
  note(saved?.enabled === true && saved?.agentId === 'deepseek', `gravado no hub.config.json (${JSON.stringify(saved)})`);
  note(configWatch('demo') === undefined, 'demo não ganhou bloco watch no arquivo');

  // tick não deve reclamar de projeto desligado
  const tick = await api('/api/watch/tick', {});
  note(tick.ok === true, `tick roda só com projeto ligado (${JSON.stringify(tick.notes ?? [])})`);

  // desliga
  const off = await api('/api/watch', { projectId: 'hub', enabled: false });
  note(off.ok === true && off.enabled === false, 'desliga o hub');
  note(configWatch('hub')?.enabled === false, 'desligado também no arquivo');

  // projeto inexistente
  const bad = await api('/api/watch', { projectId: 'naoexiste', enabled: true });
  note(bad.status === 404, `projeto inexistente recusado (${bad.status})`);
} finally {
  await api('/api/watch', { projectId: 'hub', enabled: false }).catch(() => {});
}

console.log(problems.length ? `\n${problems.length} PROBLEMA(S):\n- ${problems.join('\n- ')}` : '\ntudo certo');
process.exit(problems.length ? 1 : 0);
