// Servidor MCP do HUB (stdio, JSON-RPC 2.0, sem SDK).
//
// É o que permite um agente chamar outro: o Claude/Codex recebe este servidor
// via --mcp-config e ganha ferramentas para delegar, acompanhar e ver cota.
//
// Protocolo: uma mensagem JSON por linha em stdin/stdout. NUNCA escrever log em
// stdout — só em stderr, senão o cliente MCP quebra.

const HUB = process.env.HUB_URL ?? 'http://127.0.0.1:4310';
const SELF = process.env.HUB_AGENT ?? 'agente';
const PROJECT = process.env.HUB_PROJECT ?? '';

const log = (...a: unknown[]) => console.error('[mcp-hub]', ...a);

type Tool = {
  name: string;
  description: string;
  inputSchema: Record<string, unknown>;
};

const TOOLS: Tool[] = [
  {
    name: 'hub_list_agents',
    description: 'Lista os agentes disponíveis no HUB, com estado de cota e modelo. Use antes de delegar para escolher bem.',
    inputSchema: { type: 'object', properties: {}, additionalProperties: false },
  },
  {
    name: 'hub_delegate',
    description:
      'Delega uma tarefa para outro agente (ou deixa o roteador escolher) e espera o resultado. ' +
      'Use para paralelizar: peça a implementação a um agente enquanto você planeja ou revisa. ' +
      'Retorna o texto final, o estado e o diff da task isolada.',
    inputSchema: {
      type: 'object',
      properties: {
        prompt: { type: 'string', description: 'Instrução completa e autocontida para o outro agente.' },
        kind: {
          type: 'string',
          enum: ['auto', 'plan', 'implement', 'review', 'ui', 'bulk'],
          description: 'Tipo da tarefa; define a rota (ex.: implement vai para quem escreve código).',
        },
        agent: { type: 'string', description: 'Id do agente (ex.: claude-2). Omita para o roteador escolher.' },
        model: { type: 'string', description: 'Id do modelo no catálogo (ex.: gemini-3.8-flash-high, deepseek-v4-pro).' },
        effort: { type: 'string', enum: ['low', 'medium', 'high', 'max'], description: 'Esforço de raciocínio.' },
        wait_seconds: { type: 'number', description: 'Tempo máximo de espera. Default 180, máximo 600.' },
      },
      required: ['prompt'],
      additionalProperties: false,
    },
  },
  {
    name: 'hub_list_models',
    description:
      'Catálogo de modelos disponíveis em cada agente: habilidades, contexto, custo e esforços aceitos. ' +
      'Consulte ANTES de delegar para escolher modelo e esforço com critério (ex.: barato para volume, forte para arquitetura).',
    inputSchema: {
      type: 'object',
      properties: {
        skill: { type: 'string', description: 'filtra por habilidade: code, plan, review, ui, reasoning, fast, cheap, bulk, vision, long-context' },
        provider: { type: 'string', description: 'filtra por runtime: claude, codex, antigravity, deepseek' },
      },
      additionalProperties: false,
    },
  },
  {
    name: 'hub_project_context',
    description:
      'Puxa o contexto de OUTRO projeto do HUB: CONTEXT.md/README, decisões, tasks recentes e títulos de conversas. ' +
      'Use quando o usuário disser "pega contexto no projeto X" ou quando precisar de conhecimento de outro repositório.',
    inputSchema: {
      type: 'object',
      properties: { project: { type: 'string', description: 'id do projeto (veja hub_list_agents)' } },
      required: ['project'],
      additionalProperties: false,
    },
  },
  {
    name: 'hub_status',
    description: 'Consulta o estado de uma delegação pelo request_id retornado por hub_delegate.',
    inputSchema: {
      type: 'object',
      properties: { request_id: { type: 'string' } },
      required: ['request_id'],
      additionalProperties: false,
    },
  },
  {
    name: 'hub_quota',
    description: 'Mostra a cota de cada agente: estado, modelos bloqueados e pools (5h/semanal).',
    inputSchema: { type: 'object', properties: {}, additionalProperties: false },
  },
  {
    name: 'hub_github',
    description:
      'GitHub do projeto atual: lista issues ou pull requests abertos, ou cria uma issue. ' +
      'Use para ler o backlog antes de trabalhar e para registrar o que precisa ser feito. ' +
      'Passa pelo `gh` já autenticado na máquina — nenhum token circula pelo hub.',
    inputSchema: {
      type: 'object',
      properties: {
        action: {
          type: 'string',
          enum: ['issues', 'prs', 'issue_create'],
          description: 'issues/prs listam; issue_create cria uma issue.',
        },
        title: { type: 'string', description: 'título da issue (issue_create).' },
        body: { type: 'string', description: 'descrição da issue (issue_create).' },
        limit: { type: 'number', description: 'quantos itens listar (default 15, máximo 50).' },
      },
      required: ['action'],
      additionalProperties: false,
    },
  },
  {
    name: 'hub_list_roles',
    description:
      'Lista os papéis deste projeto (arquivos roles/<id>/ROLE.md). Use antes de recrutar para escolher o papel certo.',
    inputSchema: { type: 'object', properties: {}, additionalProperties: false },
  },
  {
    name: 'hub_recruit',
    description:
      'Recruta outro agente para a tarefa, com um papel e um teto de custo. Só um maestro ' +
      '(agente com canRecruit) pode chamar. Devolve o request_id para acompanhar com hub_status. ' +
      'Use para paralelizar: recrute um revisor enquanto você implementa.',
    inputSchema: {
      type: 'object',
      properties: {
        prompt: { type: 'string', description: 'instrução completa e autocontida para o recruta' },
        role: { type: 'string', description: 'id do papel em roles/ (ex.: reviewer)' },
        agent: { type: 'string', description: 'id do agente (opcional; vazio = roteador escolhe)' },
        model: { type: 'string', description: 'modelo do catálogo (opcional)' },
        budgetMax: { type: 'number', description: 'teto em USD para a árvore de trabalho' },
        kind: { type: 'string', enum: ['auto', 'plan', 'implement', 'review', 'ui', 'bulk'] },
      },
      required: ['prompt'],
      additionalProperties: false,
    },
  },
  {
    name: 'hub_team',
    description:
      'Capacidades medidas agora do time: modelos, contexto, cota restante, custo 7d e taxa de falha. ' +
      'Use antes de decidir quem faz o quê. `fresh: true` força nova sondagem de cota.',
    inputSchema: {
      type: 'object',
      properties: { fresh: { type: 'boolean', description: 'sondar a cota agora (mais lento)' } },
      additionalProperties: false,
    },
  },
  {
    name: 'hub_diff',
    description: 'Diff de uma task (arquivos e números) para você conferir antes de aprovar.',
    inputSchema: {
      type: 'object',
      properties: { taskId: { type: 'string' } },
      required: ['taskId'],
      additionalProperties: false,
    },
  },
  {
    name: 'hub_approve',
    description: 'Aprova o trabalho de um recruta: aplica o diff no projeto. Confira com hub_diff antes.',
    inputSchema: {
      type: 'object',
      properties: { taskId: { type: 'string' } },
      required: ['taskId'],
      additionalProperties: false,
    },
  },
  {
    name: 'hub_reject',
    description: 'Recusa o trabalho de um recruta e descarta o worktree. Diga o motivo no texto.',
    inputSchema: {
      type: 'object',
      properties: { taskId: { type: 'string' }, motivo: { type: 'string' } },
      required: ['taskId'],
      additionalProperties: false,
    },
  },
  {
    name: 'hub_ask',
    description:
      'Pergunta ao dono do projeto quando a decisão não é sua (gasto, merge, produto). ' +
      'A task acende o ponto de atenção e você não deve insistir sozinho.',
    inputSchema: {
      type: 'object',
      properties: { pergunta: { type: 'string' } },
      required: ['pergunta'],
      additionalProperties: false,
    },
  },
  {
    name: 'hub_say',
    description:
      'Escreve no SHARED.md da task: o canal entre agentes. Use para passar contexto, ' +
      'pedir revisão a um par ou registrar decisão. Todos os agentes da task leem.',
    inputSchema: {
      type: 'object',
      properties: { taskId: { type: 'string' }, texto: { type: 'string' } },
      required: ['texto'],
      additionalProperties: false,
    },
  },
];

async function toolRoles(): Promise<string> {
  const q = PROJECT ? `?projectId=${encodeURIComponent(PROJECT)}` : '';
  const j = await fetch(`${HUB}/api/roles${q}`).then((r) => r.json()).catch(() => ({}));
  if (!j.roles?.length) return '(nenhum papel em roles/<id>/ROLE.md)';
  return j.roles.map((r: any) => `- ${r.id}${r.nome ? ` — ${r.nome}` : ''}${r.descricao ? `: ${r.descricao}` : ''}`).join('\n');
}

async function toolRecruit(args: any): Promise<string> {
  const prompt = String(args?.prompt ?? '').trim();
  if (!prompt) return 'prompt obrigatório';

  // o recruta nasce dentro da árvore do pedido atual
  const parent = process.env.HUB_REQUEST_ID || undefined;
  if (!parent) return 'sem pedido pai (HUB_REQUEST_ID ausente): recrutamento só funciona dentro de uma run';

  const r = await fetch(`${HUB}/api/run`, {
    method: 'POST', headers: { 'content-type': 'application/json' },
    body: JSON.stringify({
      prompt, recruit: true, parentRequestId: parent,
      role: args?.role, agentId: args?.agent, model: args?.model,
      budgetMax: Number(args?.budgetMax) || undefined,
      kind: args?.kind, projectId: PROJECT || undefined,
    }),
  });
  const j = await r.json().catch(() => ({}));
  if (!r.ok) return `recusado (${r.status}): ${j.error ?? 'erro'}`;
  return `recrutado · request ${j.requestId} (profundidade ${j.depth})`;
}

async function toolTeam(args: any): Promise<string> {
  const q = new URLSearchParams();
  if (PROJECT) q.set('projectId', PROJECT);
  if (args?.fresh) q.set('fresh', '1');
  const j = await fetch(`${HUB}/api/capabilities?${q}`).then((r) => r.json()).catch(() => ({}));
  if (!j.agents?.length) return '(time vazio)';
  return j.agents.map((a: any) => {
    const cota = a.cota ? `${a.cota.pct}% ${a.cota.janela}` : 'sem cota';
    const ctx = a.contextoK ? `${a.contextoK}k` : '?';
    return `- ${a.id}: ${a.modelos.join('/')} · ctx ${ctx} · ${cota} · ${a.custo7d.runs} runs · ${a.custo7d.erroPct}% falha · ${a.estado}`;
  }).join('\n');
}

async function toolDiff(args: any): Promise<string> {
  const id = String(args?.taskId ?? '');
  if (!id) return 'taskId obrigatório';
  const st = await fetch(`${HUB}/api/state`).then((r) => r.json()).catch(() => ({}));
  const t = (st.tasks ?? []).find((x: any) => x.id === id);
  if (!t) return `task ${id} não encontrada`;
  const d = t.diff ?? {};
  const arquivos = (d.files ? (Array.isArray(d.files) ? d.files : []) : []).map((f: any) => `  ${f.path ?? f}`);
  return [`${id} · ${t.state} · +${d.additions ?? 0} −${d.deletions ?? 0} em ${d.files?.length ?? 0} arquivo(s)`, ...arquivos].join('\n');
}

async function toolTaskAction(id: string, acao: 'apply' | 'reject', motivo?: string): Promise<string> {
  if (!id) return 'taskId obrigatório';
  if (acao === 'reject' && motivo) await toolSay({ taskId: id, texto: `recusado: ${motivo}` }).catch(() => '');
  const r = await fetch(`${HUB}/api/tasks/${encodeURIComponent(id)}/${acao}`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{}' });
  const j = await r.json().catch(() => ({}));
  return r.ok ? `ok: ${j.message ?? acao}` : `falhou (${r.status}): ${j.message ?? j.error ?? 'erro'}`;
}

async function toolAsk(args: any): Promise<string> {
  const pergunta = String(args?.pergunta ?? '').trim();
  if (!pergunta) return 'pergunta obrigatória';
  const r = await fetch(`${HUB}/api/ask`, {
    method: 'POST', headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ pergunta, requestId: process.env.HUB_REQUEST_ID || undefined }),
  });
  const j = await r.json().catch(() => ({}));
  return r.ok ? 'pergunta registrada: o dono vê no ponto de atenção' : `falhou (${r.status}): ${j.error ?? 'erro'}`;
}

async function toolSay(args: any): Promise<string> {
  const texto = String(args?.texto ?? '').trim();
  const taskId = String(args?.taskId ?? '').trim();
  if (!texto) return 'texto obrigatório';
  if (!taskId) return 'taskId obrigatório (veja em hub_status)';
  const r = await fetch(`${HUB}/api/tasks/${encodeURIComponent(taskId)}/say`, {
    method: 'POST', headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ texto, de: process.env.HUB_AGENT || 'agente' }),
  });
  const j = await r.json().catch(() => ({}));
  return r.ok ? 'escrito em SHARED.md' : `falhou (${r.status}): ${j.error ?? 'erro'}`;
}

function send(obj: unknown): void {
  process.stdout.write(`${JSON.stringify(obj)}\n`);
}

function reply(id: unknown, result: unknown): void {
  send({ jsonrpc: '2.0', id, result });
}

function fail(id: unknown, code: number, message: string): void {
  send({ jsonrpc: '2.0', id, error: { code, message } });
}

async function getState(): Promise<any> {
  const r = await fetch(`${HUB}/api/state`);
  if (!r.ok) throw new Error(`hubd respondeu ${r.status}`);
  return r.json();
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

async function toolListAgents(): Promise<string> {
  const s = await getState();
  const policy = s.policy
    ? (s.policy.mode === 'sequence'
      ? `sequência: ${s.policy.sequence.map((x: any, i: number) => `${i + 1}) ${x.agent}${x.model ? `/${x.model}` : ''}${x.effort ? `@${x.effort}` : ''}`).join(' → ')}`
      : 'automática por habilidade')
    : '-';

  const lines = s.agents.map((a: any) => {
    const pools = a.pools?.length ? ` pools: ${a.pools.map((p: any) => `${p.pool} ${p.remainingPct}%`).join(', ')}` : '';
    const blocked = a.blocked && Object.keys(a.blocked).length ? ` bloqueado: ${Object.keys(a.blocked).join(',')}` : '';
    const account = a.email ?? a.keyPrefix ?? '-';
    return `- ${a.id} (${a.kind}) conta=${account} estado=${a.state} modelo=${a.model ?? '-'}${blocked}${pools} tags=${(a.tags ?? []).join('/') || '-'}`;
  });

  return `Agentes no HUB (você é "${SELF}"):\n${lines.join('\n')}\n\nProjetos: ${(s.projects ?? []).map((p: any) => `${p.id}=${p.name}`).join(', ') || '-'}\nPolítica de prioridade: ${policy}`;
}

async function toolQuota(): Promise<string> {
  const s = await getState();
  return s.agents.map((a: any) => {
    const pools = (a.pools ?? []).map((p: any) => `${p.pool}[${p.window}]=${p.remainingPct}%`).join(' ') || 'sem sondagem';
    const until = a.until ? ` até ${new Date(a.until).toLocaleString('pt-BR')}` : '';
    return `${a.id}: ${a.state}${until} · ${pools}`;
  }).join('\n');
}

async function toolGithub(args: any): Promise<string> {
  const action = String(args?.action ?? 'issues');
  const q = PROJECT ? `&projectId=${encodeURIComponent(PROJECT)}` : '';

  if (action === 'issue_create') {
    const title = String(args?.title ?? '').trim();
    if (!title) return 'título obrigatório para criar issue';
    const r = await fetch(`${HUB}/api/github/issue`, {
      method: 'POST', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ title, body: args?.body, projectId: PROJECT }),
    });
    const j = await r.json().catch(() => ({}));
    return j.ok ? `issue criada: ${j.url}` : `não consegui criar: ${j.error ?? r.status}`;
  }

  const kind = action === 'prs' ? 'pr' : 'issue';
  const limit = Math.min(50, Math.max(1, Number(args?.limit) || 15));
  const j = await fetch(`${HUB}/api/github/list?kind=${kind}&limit=${limit}${q}`).then((r) => r.json());
  if (!j.ok) return `não consegui listar ${kind === 'pr' ? 'PRs' : 'issues'}: ${j.error ?? 'erro'}`;
  if (!j.items?.length) return `(nenhum ${kind === 'pr' ? 'PR' : 'issue'} aberto)`;
  return j.items
    .map((i: any) => `#${i.number} [${i.state}] ${i.title}${i.author ? ` · ${i.author}` : ''}\n  ${i.url}`)
    .join('\n');
}

async function toolListModels(args: any): Promise<string> {
  const cat = await fetch(`${HUB}/api/models`).then((r) => r.json());
  const wantSkill = args?.skill ? String(args.skill) : undefined;
  const wantProvider = args?.provider ? String(args.provider) : undefined;
  const lines: string[] = [];

  for (const entry of cat.catalog ?? []) {
    if (wantProvider && entry.kind !== wantProvider) continue;
    for (const m of entry.models ?? []) {
      if (wantSkill && !m.skills?.includes(wantSkill)) continue;
      const efforts = m.efforts?.length ? m.efforts.join('/') : '-';
      lines.push(
        `- ${entry.agent} · ${m.id} (${m.label}) · skills=${(m.skills ?? []).join(',')} · ctx=${m.contextK}k · custo=${m.costTier} · esforços=${efforts}${m.available === false ? ' · INDISPONÍVEL' : ''}`,
      );
    }
  }
  return lines.length ? lines.join('\n') : 'nenhum modelo corresponde ao filtro';
}

async function toolDelegate(args: any): Promise<string> {
  const prompt = String(args?.prompt ?? '').trim();
  if (!prompt) return 'ERRO: prompt vazio';

  const waitSeconds = Math.min(Math.max(Number(args?.wait_seconds ?? 180), 10), 600);
  const body: Record<string, unknown> = { prompt, kind: args?.kind ?? 'auto' };
  if (args?.agent) body.agentId = args.agent;
  if (args?.model) body.model = args.model;
  if (args?.effort) body.effort = args.effort;

  // sem agente explícito, resolve pelo catálogo: quem serve esse modelo?
  if (!body.agentId && args?.model) {
    try {
      const cat = await fetch(`${HUB}/api/models`).then((r) => r.json());
      const hit = (cat.catalog ?? []).find((c: any) => c.models?.some((m: any) => m.id === args.model && m.available !== false));
      if (hit) body.agentId = hit.agent;
      else return `modelo "${args.model}" não está disponível agora. Use hub_list_models para ver as opções.`;
    } catch { /* segue com auto */ }
  }
  // linhagem: o hub usa isso para aplicar profundidade e fanout
  const parent = process.env.HUB_REQUEST_ID;
  if (parent) body.parentRequestId = parent;

  const r = await fetch(`${HUB}/api/run`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
  });
  if (!r.ok) {
    const txt = await r.text().catch(() => '');
    try {
      const j = JSON.parse(txt);
      if (j.error) return `delegação recusada${j.code ? ` (${j.code})` : ''}: ${j.error}`;
    } catch { /* corpo não-JSON */ }
    return `ERRO ao delegar: HTTP ${r.status} ${txt}`;
  }

  const { requestId } = await r.json() as { requestId: string };
  log(`delegate de ${SELF}: ${requestId}`);

  const deadline = Date.now() + waitSeconds * 1000;
  while (Date.now() < deadline) {
    await sleep(1500);
    const st = await fetch(`${HUB}/api/requests/${requestId}`).then((x) => x.json());
    if (st.state === 'done') {
      const task = st.task ? `\ntask: ${st.task.id} (${st.task.state})${st.task.diff ? ` +${st.task.diff.insertions}/-${st.task.diff.deletions} em ${st.task.diff.files} arq.` : ''}` : '';
      return [
        `delegação ${requestId} concluída por ${st.agentId ?? '?'} (${st.ok ? 'ok' : st.reason ?? 'falhou'})${task}`,
        '',
        st.text || '(sem texto de resposta)',
      ].join('\n');
    }
  }

  return `delegação ${requestId} ainda em andamento após ${waitSeconds}s. Use hub_status({"request_id":"${requestId}"}) para acompanhar.`;
}

async function toolProjectContext(args: any): Promise<string> {
  const id = String(args?.project ?? '').trim();
  if (!id) return 'ERRO: informe o projeto. Use hub_list_agents para ver os ids.';
  const r = await fetch(`${HUB}/api/projects/${encodeURIComponent(id)}/context`);
  if (!r.ok) return `ERRO ao ler projeto ${id}: HTTP ${r.status}`;
  const j: any = await r.json();
  return [
    `Projeto ${j.project?.name} (${j.project?.id}) em ${j.project?.root}`,
    j.context ? `\n--- contexto ---\n${String(j.context).slice(0, 3000)}` : '',
    j.decisions ? `\n--- decisões ---\n${String(j.decisions).slice(0, 1500)}` : '',
    j.tasks?.length ? `\n--- tasks recentes ---\n${j.tasks.map((t: any) => `- [${t.state}] ${t.prompt}`).join('\n')}` : '',
    j.threads?.length ? `\n--- conversas ---\n${j.threads.map((t: string) => `- ${t}`).join('\n')}` : '',
  ].filter(Boolean).join('\n');
}

async function toolStatus(args: any): Promise<string> {
  const id = String(args?.request_id ?? '').trim();
  if (!id) return 'ERRO: request_id vazio';
  const st = await fetch(`${HUB}/api/requests/${id}`).then((x) => x.json());
  if (st.error) return `ERRO: ${st.error}`;
  return JSON.stringify(st, null, 2);
}

async function callTool(name: string, args: any): Promise<{ text: string; isError?: boolean }> {
  try {
    switch (name) {
      case 'hub_list_agents': return { text: await toolListAgents() };
      case 'hub_list_models': return { text: await toolListModels(args) };
      case 'hub_project_context': return { text: await toolProjectContext(args) };
      case 'hub_delegate': return { text: await toolDelegate(args) };
      case 'hub_status': return { text: await toolStatus(args) };
      case 'hub_quota': return { text: await toolQuota() };
      case 'hub_github': return { text: await toolGithub(args) };
      case 'hub_list_roles': return { text: await toolRoles() };
      case 'hub_recruit': return { text: await toolRecruit(args) };
      case 'hub_team': return { text: await toolTeam(args) };
      case 'hub_diff': return { text: await toolDiff(args) };
      case 'hub_approve': return { text: await toolTaskAction(String(args?.taskId ?? ''), 'apply') };
      case 'hub_reject': return { text: await toolTaskAction(String(args?.taskId ?? ''), 'reject', String(args?.motivo ?? '')) };
      case 'hub_ask': return { text: await toolAsk(args) };
      case 'hub_say': return { text: await toolSay(args) };
      default: return { text: `ferramenta desconhecida: ${name}`, isError: true };
    }
  } catch (e) {
    return { text: `falha em ${name}: ${(e as Error).message}`, isError: true };
  }
}

async function handle(msg: any): Promise<void> {
  const { id, method, params } = msg ?? {};

  // notificação (sem id) — nada a responder
  if (id === undefined || id === null) {
    if (method === 'notifications/initialized') log('cliente inicializado');
    return;
  }

  switch (method) {
    case 'initialize':
      return reply(id, {
        protocolVersion: params?.protocolVersion ?? '2024-11-05',
        capabilities: { tools: {} },
        serverInfo: { name: 'hub', version: '0.2.0' },
      });

    case 'ping':
      return reply(id, {});

    case 'tools/list':
      return reply(id, { tools: TOOLS });

    case 'tools/call': {
      const name = params?.name;
      const out = await callTool(name, params?.arguments ?? {});
      return reply(id, {
        content: [{ type: 'text', text: out.text }],
        ...(out.isError ? { isError: true } : {}),
      });
    }

    default:
      return fail(id, -32601, `método não suportado: ${method}`);
  }
}

let buffer = '';
process.stdin.setEncoding('utf8');
process.stdin.on('data', (chunk: string) => {
  buffer += chunk;
  const lines = buffer.split('\n');
  buffer = lines.pop() ?? '';
  for (const line of lines) {
    const trimmed = line.trim();
    if (!trimmed) continue;
    let msg: any;
    try { msg = JSON.parse(trimmed); } catch { log('json invalido'); continue; }
    void handle(msg);
  }
});

process.stdin.on('end', () => process.exit(0));
log(`pronto · hub=${HUB} · agente=${SELF}`);
