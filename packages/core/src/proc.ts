// Execução de processos filhos com streaming de linhas, timeout e kill de árvore.
// Windows: child.kill() não mata netos — usamos taskkill /T /F.

import { spawn } from 'node:child_process';

export interface ProcOptions {
  bin: string;
  args: string[];
  cwd?: string;
  env?: Record<string, string>;
  timeoutMs?: number;
  onLine?: (line: string) => void;
  onStderr?: (chunk: string) => void;
}

export interface ProcOutcome {
  code: number;
  killed: boolean;
  timedOut: boolean;
  stderr: string;
  ms: number;
}

export interface ProcHandle {
  pid: number | undefined;
  done: Promise<ProcOutcome>;
  cancel(): void;
}

const MAX_STDERR = 16_000;

export function killTree(pid: number | undefined): void {
  if (!pid) return;
  if (process.platform === 'win32') {
    spawn('taskkill', ['/PID', String(pid), '/T', '/F'], { windowsHide: true, stdio: 'ignore' });
  } else {
    try { process.kill(pid, 'SIGTERM'); } catch { /* já morreu */ }
  }
}

export function runProcess(opts: ProcOptions): ProcHandle {
  const t0 = performance.now();
  let stderr = '';
  let killed = false;
  let timedOut = false;

  const child = spawn(opts.bin, opts.args, {
    cwd: opts.cwd,
    env: { ...process.env, ...opts.env },
    windowsHide: true,
    shell: false,
    stdio: ['ignore', 'pipe', 'pipe'],
  });

  let buf = '';
  let timer: NodeJS.Timeout | undefined;

  if (opts.timeoutMs && opts.timeoutMs > 0) {
    timer = setTimeout(() => {
      timedOut = true;
      killTree(child.pid);
    }, opts.timeoutMs);
  }

  child.stdout?.on('data', (chunk: Buffer) => {
    buf += chunk.toString('utf8');
    const lines = buf.split(/\r?\n/);
    buf = lines.pop() ?? '';
    for (const line of lines) if (line.trim()) opts.onLine?.(line);
  });

  child.stderr?.on('data', (chunk: Buffer) => {
    const s = chunk.toString('utf8');
    if (stderr.length < MAX_STDERR) stderr += s;
    opts.onStderr?.(s);
  });

  const done = new Promise<ProcOutcome>((resolve) => {
    const finish = (code: number) => {
      if (timer) clearTimeout(timer);
      if (buf.trim()) opts.onLine?.(buf);
      resolve({ code, killed, timedOut, stderr: stderr.trim(), ms: Math.round(performance.now() - t0) });
    };

    child.on('close', (code) => finish(code ?? -1));
    child.on('error', (err) => {
      stderr += `\n[spawn] ${err.message}`;
      finish(-1);
    });
  });

  return {
    pid: child.pid,
    done,
    cancel() { killed = true; killTree(child.pid); },
  };
}

/** Execução curta sem streaming (probe/versão). */
export async function execOnce(
  bin: string,
  args: string[],
  opts: { timeoutMs?: number; env?: Record<string, string>; cwd?: string } = {},
) {
  const out: string[] = [];
  const h = runProcess({ bin, args, cwd: opts.cwd, env: opts.env, timeoutMs: opts.timeoutMs ?? 20_000, onLine: (l) => out.push(l) });
  const r = await h.done;
  return { code: r.code, stdout: out.join('\n').trim(), stderr: r.stderr };
}
