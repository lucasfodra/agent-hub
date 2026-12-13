// Git pela API: status, stage, unstage, commit e log — no projeto demo.
//   node ops/test-git.mjs
// Cria um arquivo temporário, commita e desfaz tudo no fim (reset --soft + rm).
import { execFileSync } from 'node:child_process';
import { writeFileSync, rmSync, existsSync } from 'node:fs';
import { join } from 'node:path';

const BASE = process.env.HUB_URL ?? 'http://127.0.0.1:4310';
const ROOT = join('sandbox', 'demo-project');
const NAME = 'teste-git.txt';

const problems = [];
const note = (ok, msg) => { if (!ok) problems.push(msg); console.log(`${ok ? 'ok  ' : 'FALHA'} ${msg}`); };
const api = async (path, body) => {
  const r = await fetch(`${BASE}${path}`, body === undefined ? undefined : {
    method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body),
  });
  return { status: r.status, ...(await r.json()) };
};

const git = (...args) => execFileSync('git', args, { cwd: ROOT, encoding: 'utf8' }).trim();
const headBefore = git('rev-parse', 'HEAD');

writeFileSync(join(ROOT, NAME), 'teste git\n', 'utf8');

try {
  let s = await api('/api/git/status?projectId=demo');
  note(s.repo === true, 'status reconhece repositório');
  note(s.files?.some((f) => f.path === NAME && f.untracked), `arquivo novo aparece (${s.files?.length} arquivos)`);

  const staged = await api('/api/git/stage', { projectId: 'demo', paths: [NAME] });
  note(staged.ok === true, `stage ok (${staged.detail || 'sem saída'})`);

  s = await api('/api/git/status?projectId=demo');
  const file = s.files?.find((f) => f.path === NAME);
  note(file?.staged === true, 'arquivo marcado como staged');

  const un = await api('/api/git/unstage', { projectId: 'demo', paths: [NAME] });
  note(un.ok === true, 'unstage ok');

  const commit = await api('/api/git/commit', { projectId: 'demo', message: 'teste: commit pela UI do hub' });
  note(commit.ok === true, `commit ok (${(commit.stdout || commit.error || '').split('\n')[0]})`);

  const log = await api('/api/git/log?projectId=demo');
  note((log.log ?? []).some((l) => /teste: commit pela UI/.test(l)), 'log mostra o commit');

  const after = await api('/api/git/status?projectId=demo');
  note(after.clean === true || !after.files?.some((f) => f.path === NAME), 'arquivo saiu da lista de pendentes');
} finally {
  // desfaz: volta para o commit anterior e remove o arquivo
  try {
    execFileSync('git', ['reset', '--soft', headBefore], { cwd: ROOT, stdio: 'ignore' });
    execFileSync('git', ['restore', '--staged', '.'], { cwd: ROOT, stdio: 'ignore' });
  } catch { /* já limpo */ }
  if (existsSync(join(ROOT, NAME))) rmSync(join(ROOT, NAME), { force: true });
  console.log(`\ndemo-project de volta em ${git('rev-parse', '--short', 'HEAD')}`);
}

console.log(problems.length ? `\n${problems.length} PROBLEMA(S):\n- ${problems.join('\n- ')}` : '\ntudo certo');
process.exit(problems.length ? 1 : 0);
