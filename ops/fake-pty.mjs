// PTY falso para testar o caminho de node-pty sem instalar dependência nativa.
// Implementa só o que o hub usa: spawn/onData/onExit/write/kill/resize.
export function spawn(_cmd, _args, opts = {}) {
  let onData = () => {};
  let onExit = () => {};
  let buffered = '';

  const emit = (s) => onData(s);

  setTimeout(() => emit(`\u001b[32mfake-pty\u001b[0m pronto em ${opts.cwd}\r\nPS> `), 50);

  return {
    pid: process.pid,
    cols: opts.cols ?? 80,
    rows: opts.rows ?? 24,
    onData(cb) { onData = cb; },
    onExit(cb) { onExit = cb; },
    write(s) {
      if (s === '\x03') { emit('^C\r\nPS> '); return; }
      buffered += s;
      // ecoa o comando e responde como um terminal faria
      const cmd = s.replace(/\r|\n/g, '');
      setTimeout(() => {
        emit(`${cmd}\r\n`);
        emit(`saida de: ${cmd}\r\n`);
        emit('PS> ');
      }, 20);
    },
    resize(c, r) { this.cols = c; this.rows = r; },
    kill() { setTimeout(() => onExit({ exitCode: 0 }), 10); },
  };
}
