// Camada de workspace: um git worktree por task.
//
// Dois agentes no mesmo diretório = código corrompido. Cada task nasce num
// worktree próprio (branch `hub/<id>`), o agente trabalha isolado, e o merge
// só acontece quando você manda.

import { execFile } from 'node:child_process';
import { mkdirSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { promisify } from 'node:util';

const exec = promisify(execFile);

export interface ProjectConfig {
  root: string;
  worktreesDir: string;
  baseBranch?: string;
}

export interface DiffStat {
  files: number;
  insertions: number;
  deletions: number;
  paths: string[];
}

export interface TaskWorktree {
  dir: string;
  branch: string;
  base: string;
}

async function git(args: string[], cwd: string): Promise<string> {
  const { stdout } = await exec('git', ['-C', cwd, ...args], {
    windowsHide: true,
    maxBuffer: 32 * 1024 * 1024,
  });
  return stdout.trim();
}

export class Workspace {
  private cfg: ProjectConfig;

  constructor(cfg: ProjectConfig) {
    this.cfg = { ...cfg, root: resolve(cfg.root), worktreesDir: resolve(cfg.worktreesDir) };
  }

  get root(): string { return this.cfg.root; }
  get worktreesDir(): string { return this.cfg.worktreesDir; }

  async isRepo(): Promise<boolean> {
    try {
      return (await git(['rev-parse', '--is-inside-work-tree'], this.cfg.root)) === 'true';
    } catch {
      return false;
    }
  }

  async currentBranch(): Promise<string> {
    try {
      const b = await git(['rev-parse', '--abbrev-ref', 'HEAD'], this.cfg.root);
      return b === 'HEAD' ? (this.cfg.baseBranch ?? 'main') : b;
    } catch {
      return this.cfg.baseBranch ?? 'main';
    }
  }

  /** Cria worktree + branch para a task. */
  async createTask(id: string): Promise<TaskWorktree> {
    const base = this.cfg.baseBranch ?? await this.currentBranch();
    const branch = `hub/${id}`;
    const dir = join(this.cfg.worktreesDir, id);
    mkdirSync(dirname(dir), { recursive: true });
    await git(['worktree', 'add', '-b', branch, dir, base], this.cfg.root);
    return { dir, branch, base };
  }

  /** `git add -A` + numstat contra a base. Inclui arquivos novos. */
  async diffStat(dir: string, base: string): Promise<DiffStat> {
    await git(['add', '-A'], dir);
    const numstat = await git(['diff', '--cached', '--numstat', base], dir);
    let insertions = 0;
    let deletions = 0;
    const paths: string[] = [];
    for (const line of numstat.split(/\r?\n/)) {
      if (!line.trim()) continue;
      const [ins, del, path] = line.split('\t');
      insertions += Number(ins) || 0;
      deletions += Number(del) || 0;
      if (path) paths.push(path);
    }
    return { files: paths.length, insertions, deletions, paths };
  }

  /** Patch completo (staged contra a base). */
  async diffText(dir: string, base: string): Promise<string> {
    await git(['add', '-A'], dir);
    return git(['diff', '--cached', base], dir);
  }

  /** Commita o trabalho no branch da task (necessário para merge). */
  async commitTask(dir: string, message: string): Promise<boolean> {
    await git(['add', '-A'], dir);
    const staged = await git(['diff', '--cached', '--name-only'], dir);
    if (!staged.trim()) return false;
    await git(['-c', 'user.name=HUB', '-c', 'user.email=hub@local', 'commit', '-m', message], dir);
    return true;
  }

  /** Merge do branch da task no branch atual do projeto. */
  async applyTask(branch: string, message: string): Promise<{ ok: boolean; message: string }> {
    try {
      const out = await git(['-c', 'user.name=HUB', '-c', 'user.email=hub@local', 'merge', '--no-ff', branch, '-m', message], this.cfg.root);
      return { ok: true, message: out || 'merge concluído' };
    } catch (e) {
      const err = e as { stderr?: string; message?: string };
      const detail = err.stderr || err.message || 'falha no merge';
      // deixa o projeto limpo para a próxima tentativa
      try { await git(['merge', '--abort'], this.cfg.root); } catch { /* nada a abortar */ }
      return { ok: false, message: detail };
    }
  }

  /** Remove worktree e branch da task. */
  async discardTask(dir: string, branch: string): Promise<void> {
    try { await git(['worktree', 'remove', '--force', dir], this.cfg.root); } catch { /* já foi */ }
    try { await git(['branch', '-D', branch], this.cfg.root); } catch { /* já foi */ }
  }

  /** Remove só o diretório do worktree, preservando o branch (pós-merge). */
  async removeWorktree(dir: string): Promise<void> {
    try { await git(['worktree', 'remove', '--force', dir], this.cfg.root); } catch { /* já foi */ }
  }

  async listWorktrees(): Promise<{ path: string; branch: string }[]> {
    const out = await git(['worktree', 'list', '--porcelain'], this.cfg.root);
    const rows: { path: string; branch: string }[] = [];
    let path = '';
    for (const line of out.split(/\r?\n/)) {
      if (line.startsWith('worktree ')) path = line.slice(9);
      else if (line.startsWith('branch ')) rows.push({ path, branch: line.slice(7).replace('refs/heads/', '') });
    }
    return rows;
  }
}
