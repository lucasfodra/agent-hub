// UI do HUB — DOM puro + SSE. Sem framework, sem build.

const $ = (s) => document.querySelector(s);
const els = {
  agents: $('#agents'), qring: $('#qring'), threadScroll: $('#thread'), thread: $('#threadInner'),
  prompt: $('#prompt'), mentions: $('#mentions'), send: $('#send'), cancel: $('#cancel'),
  agentSel: $('#agentSel'), modelSel: $('#modelSel'), effortSel: $('#effortSel'),
  accessSel: $('#accessSel'), kindSel: $('#kindSel'),
  conn: $('#conn'), port: $('#port'), title: $('#title'), routeTag: $('#routeTag'),
  refresh: $('#refresh'), stats: $('#stats'), eta: $('#eta'), queue: $('#queue'),
  attachBtn: $('#attachBtn'), fileInput: $('#fileInput'), attachmentsBox: $('#attachments'),
  threads: $('#threads'), newThread: $('#newThread'), archivedBar: $('#archivedBar'),
  threadFind: $('#threadFind'), threadFilterBox: $('#threadFilterBox'), threadFilter: $('#threadFilter'),
  projName: $('#projName'), projBranch: $('#projBranch'), projectSel: $('#projectSel'),
  policyBtn: $('#policyBtn'), policyModal: $('#policyModal'), policyMode: $('#policyMode'),
  policyRows: $('#policyRows'), policyAdd: $('#policyAdd'), policyHint: $('#policyHint'),
  policySave: $('#policySave'), policyClose: $('#policyClose'),
  newProjectBtn: $('#newProjectBtn'), projectModal: $('#projectModal'), projectName: $('#projectName'),
  projectRoot: $('#projectRoot'), projectCreate: $('#projectCreate'), projectClose: $('#projectClose'),
  maestroAgent: $('#maestroAgent'), maestroModel: $('#maestroModel'), maestroEffort: $('#maestroEffort'),
  maestroTeam: $('#maestroTeam'), maestroModels: $('#maestroModels'), maestroSave: $('#maestroSave'),
  maestroStatus: $('#maestroStatus'),
  helpBtn: $('#helpBtn'), helpModal: $('#helpModal'), helpClose: $('#helpClose'),
  taskList: $('#taskList'), taskCount: $('#taskCount'), repoNote: $('#repoNote'),
  filesBtn: $('#filesBtn'), filesModal: $('#filesModal'), filesPath: $('#filesPath'),
  fileList: $('#fileList'), filePreview: $('#filePreview'), filesClose: $('#filesClose'),
  fileEdit: $('#fileEdit'), fileEditor: $('#fileEditor'), fileDirty: $('#fileDirty'),
  gitBtn: $('#gitBtn'), gitModal: $('#gitModal'), gitClose: $('#gitClose'), gitFiles: $('#gitFiles'),
  gitBranch: $('#gitBranch'), gitMsg: $('#gitMsg'), gitCommit: $('#gitCommit'), gitPush: $('#gitPush'),
  gitRefresh: $('#gitRefresh'), gitStageAll: $('#gitStageAll'), gitLog: $('#gitLog'), gitNote: $('#gitNote'),
  ghRepo: $('#ghRepo'), ghList: $('#ghList'), ghPrs: $('#ghPrs'), ghIssues: $('#ghIssues'),
  ghTitle: $('#ghTitle'), ghCreate: $('#ghCreate'),
  watchOn: $('#watchOn'), watchAgent: $('#watchAgent'), watchTick: $('#watchTick'), watchInfo: $('#watchInfo'),
  watchProjects: $('#watchProjects'),
  searchModal: $('#searchModal'), searchInput: $('#searchInput'), searchResults: $('#searchResults'),
  searchScope: $('#searchScope'), searchAgent: $('#searchAgent'), searchDays: $('#searchDays'),
  searchMsgs: $('#searchMsgs'), searchFiles: $('#searchFiles'), searchIssues: $('#searchIssues'),
  searchCount: $('#searchCount'), searchClose: $('#searchClose'),
  prModal: $('#prModal'), prTitle: $('#prTitle'), prMeta: $('#prMeta'), prFiles: $('#prFiles'),
  prPatch: $('#prPatch'), prComment: $('#prComment'), prNote: $('#prNote'),
  prCommentBtn: $('#prCommentBtn'), prApproveBtn: $('#prApproveBtn'),
  prCheckoutBtn: $('#prCheckoutBtn'), prCleanupBtn: $('#prCleanupBtn'),
  prCloseBtn: $('#prCloseBtn'), prOpenTab: $('#prOpenTab'),
  prAgent: $('#prAgent'), prPost: $('#prPost'), prAskBtn: $('#prAskBtn'), prReviewOut: $('#prReviewOut'),
  prMergeState: $('#prMergeState'), prMethod: $('#prMethod'), prMergeBtn: $('#prMergeBtn'),
  diagModal: $('#diagModal'), diagClose: $('#diagClose'), diagCopy: $('#diagCopy'),
  diagSummary: $('#diagSummary'), diagPieces: $('#diagPieces'), diagCounters: $('#diagCounters'),
  diagList: $('#diagList'), errBar: $('#errBar'), moreBtn: $('#moreBtn'),
  palette: $('#palette'), paletteInput: $('#paletteInput'), paletteList: $('#paletteList'),
  shellBtn: $('#shellBtn'), shellModal: $('#shellModal'), shellOut: $('#shellOut'), shellInput: $('#shellInput'),
  shellClose: $('#shellClose'), shellStop: $('#shellStop'), shellCwd: $('#shellCwd'), shellSession: $('#shellSession'),
  compareBtn: $('#compareBtn'), compareModal: $('#compareModal'), comparePrompt: $('#comparePrompt'),
  compareWho: $('#compareWho'), compareResults: $('#compareResults'), compareRun: $('#compareRun'),
  compareClose: $('#compareClose'),
  replayModal: $('#replayModal'), replayBody: $('#replayBody'), replayTitle: $('#replayTitle'), replayClose: $('#replayClose'),
  spendBtn: $('#spendBtn'), spendModal: $('#spendModal'), spendBody: $('#spendBody'),
  spendRange: $('#spendRange'), spendClose: $('#spendClose'),
  catalogBtn: $('#catalogBtn'), catalogModal: $('#catalogModal'), catalogBody: $('#catalogBody'),
  catalogClose: $('#catalogClose'), catalogRefresh: $('#catalogRefresh'),
  quotaModal: $('#quotaModal'), quotaBody: $('#quotaBody'), quotaClose: $('#quotaClose'), quotaProbe: $('#quotaProbe'),
  modal: $('#modal'), diffText: $('#diffText'), modalTitle: $('#modalTitle'), modalClose: $('#modalClose'),
  zoomIn: $('#zoomIn'), zoomOut: $('#zoomOut'), zoomReset: $('#zoomReset'),
  netBtn: $('#netBtn'), netModal: $('#netModal'), netBody: $('#netBody'), netClose: $('#netClose'),
  rail: $('#rail'), railBtn: $('#railBtn'), railBack: $('#railBack'),
  exportBtn: $('#exportBtn'),
};

const state = {
  agents: [], tasks: [], threads: [], threadId: null,
  projects: [], projectId: null, policy: { mode: 'auto', sequence: [] },
  attachments: [],
  running: false, active: null, activeRunId: null, kind: 'auto', lastAssistantId: null,
  repoMode: true, stats: { runs: 0, out: 0, cost: 0 },
  queue: [], eta: {}, etaTimer: null, etaEnd: 0,
  threadFilter: '', showArchived: false,
  filePath: null, fileContent: '', editingFile: false,
  palItems: [], palIndex: 0, shellId: null, shellHistory: [], shellPos: -1,
  shellSessionId: null,
  palHits: [], palSeq: 0, palTimer: null,
  budget: 0, comparePicks: [],
  remote: { bound: false, readOnly: false, isRemote: false },
};

const KIND_LABEL = { auto: 'auto', plan: 'plano', implement: 'código', review: 'revisão', ui: 'interface', bulk: 'volume' };
const TASK_LABEL = { running: 'rodando', done: 'pronto', failed: 'falhou', limit: 'limite', applied: 'aplicada', discarded: 'descartada' };

const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const kfmt = (n) => (n >= 1000 ? `${(n / 1000).toFixed(1)}k` : String(n ?? 0));
const money = (n) => `$${(n ?? 0).toFixed(4)}`;

// ---------------------------------------------------------------- escala da UI
// Zoom do <body> (--ui). Os poucos vh do layout são divididos por --ui para não
// estourar a janela quando a escala passa de 100%.
const UI_STEPS = [0.8, 0.9, 1, 1.1, 1.2, 1.3, 1.4, 1.5];

function uiNow() {
  const raw = Number(getComputedStyle(document.documentElement).getPropertyValue('--ui'));
  return Number.isFinite(raw) && raw > 0 ? raw : 1;
}

function uiNearest(v) {
  let best = 1;
  for (const s of UI_STEPS) if (Math.abs(s - v) < Math.abs(best - v)) best = s;
  return best;
}

function syncThreadScroll() {
  if (!els.threads) return;
  els.threads.classList.toggle('more', els.threads.scrollHeight > els.threads.clientHeight + 1);
}

// Com zoom o viewport em CSS px continua 1440, mas a largura útil cai — o mesmo
// que o zoom do navegador faz com as media queries. Reproduzimos isso na mão.
function applyCompact(v) {
  const effective = window.innerWidth / v;
  // abaixo de 820 a media query já resolve o layout de celular (gaveta); o
  // compacto só cobre "tela de PC com escala alta"
  document.documentElement.classList.toggle('ui-compact', effective < 1180 && effective > 820);
}

function setUi(value) {
  const v = uiNearest(value);
  document.documentElement.style.setProperty('--ui', String(v));
  try { localStorage.setItem('hub.ui', String(v)); } catch { /* janela privada */ }
  const pct = `${Math.round(v * 100)}%`;
  if (els.zoomReset) {
    els.zoomReset.textContent = pct;
    els.zoomReset.title = `escala ${pct} — clique para voltar a 100%`;
  }
  applyCompact(v);
  syncThreadScroll();
}

function nudgeUi(dir) {
  const i = UI_STEPS.indexOf(uiNearest(uiNow()));
  setUi(UI_STEPS[Math.max(0, Math.min(UI_STEPS.length - 1, i + dir))]);
}

// rail como gaveta no celular (no desktop é só uma classe inerte)
function toggleRail(on) {
  const open = on ?? !els.rail.classList.contains('open');
  els.rail.classList.toggle('open', open);
  els.railBack.classList.toggle('on', open);
}

function toggleThreadFilter(on) {
  const open = on ?? els.threadFilterBox.hidden;
  els.threadFilterBox.hidden = !open;
  if (open) {
    els.threadFilter.focus();
    els.threadFilter.select();
  }
}

// ---------------------------------------------------------------- aviso de fim
// A run pode levar minutos: se a aba não está na frente, avisa no sistema e no
// título. Sem permissão de notificação, o título ainda funciona.
function askNotifyPermission() {
  if (!('Notification' in window)) return;
  if (Notification.permission === 'default') Notification.requestPermission().catch(() => {});
}

function notifyRunEnd(e) {
  const title = els.title.textContent || 'HUB';
  const ok = e.ok !== false;
  document.title = `${ok ? '✓' : '⚠'} ${title} — HUB`;

  if (!document.hidden) return;
  if (!('Notification' in window) || Notification.permission !== 'granted') return;
  try {
    const n = new Notification(ok ? 'resposta pronta' : 'a run falhou', {
      body: `${title} · ${e.agentId ?? ''}${e.costUsd ? ` · US$ ${e.costUsd.toFixed(4)}` : ''}`.trim(),
      tag: 'hub-run',
      silent: false,
    });
    n.onclick = () => { window.focus(); n.close(); };
  } catch { /* alguns navegadores bloqueiam sem gesto */ }
}

async function copyText(text) {
  if (!text) return;
  try { await navigator.clipboard.writeText(text); return; } catch { /* http na rede não é contexto seguro */ }
  const ta = document.createElement('textarea');
  ta.value = text;
  ta.style.position = 'fixed';
  ta.style.opacity = '0';
  document.body.append(ta);
  ta.select();
  try { document.execCommand('copy'); } finally { ta.remove(); }
}

// ---------------------------------------------------------------- ícones
// Traçados oficiais (simple-icons), embutidos — zero dependência de rede.
const ICON_PATHS = {
  claude: '<path d="m4.7144 15.9555 4.7174-2.6471.079-.2307-.079-.1275h-.2307l-.7893-.0486-2.6956-.0729-2.3375-.0971-2.2646-.1214-.5707-.1215-.5343-.7042.0546-.3522.4797-.3218.686.0608 1.5179.1032 2.2767.1578 1.6514.0972 2.4468.255h.3886l.0546-.1579-.1336-.0971-.1032-.0972L6.973 9.8356l-2.55-1.6879-1.3356-.9714-.7225-.4918-.3643-.4614-.1578-1.0078.6557-.7225.8803.0607.2246.0607.8925.686 1.9064 1.4754 2.4893 1.8336.3643.3035.1457-.1032.0182-.0728-.164-.2733-1.3539-2.4467-1.445-2.4893-.6435-1.032-.17-.6194c-.0607-.255-.1032-.4674-.1032-.7285L6.287.1335 6.6997 0l.9957.1336.419.3642.6192 1.4147 1.0018 2.2282 1.5543 3.0296.4553.8985.2429.8318.091.255h.1579v-.1457l.1275-1.706.2368-2.0947.2307-2.6957.0789-.7589.3764-.9107.7468-.4918.5828.2793.4797.686-.0668.4433-.2853 1.8517-.5586 2.9021-.3643 1.9429h.2125l.2429-.2429.9835-1.3053 1.6514-2.0643.7286-.8196.85-.9046.5464-.4311h1.0321l.759 1.1293-.34 1.1657-1.0625 1.3478-.8804 1.1414-1.2628 1.7-.7893 1.36.0729.1093.1882-.0183 2.8535-.607 1.5421-.2794 1.8396-.3157.8318.3886.091.3946-.3278.8075-1.967.4857-2.3072.4614-3.4364.8136-.0425.0304.0486.0607 1.5482.1457.6618.0364h1.621l3.0175.2247.7892.522.4736.6376-.079.4857-1.2142.6193-1.6393-.3886-3.825-.9107-1.3113-.3279h-.1822v.1093l1.0929 1.0686 2.0035 1.8092 2.5075 2.3314.1275.5768-.3218.4554-.34-.0486-2.2039-1.6575-.85-.7468-1.9246-1.621h-.1275v.17l.4432.6496 2.3436 3.5214.1214 1.0807-.17.3521-.6071.2125-.6679-.1214-1.3721-1.9246L14.38 17.959l-1.1414-1.9428-.1397.079-.674 7.2552-.3156.3703-.7286.2793-.6071-.4614-.3218-.7468.3218-1.4753.3886-1.9246.3157-1.53.2853-1.9004.17-.6314-.0121-.0425-.1397.0182-1.4328 1.9672-2.1796 2.9446-1.7243 1.8456-.4128.164-.7164-.3704.0667-.6618.4008-.5889 2.386-3.0357 1.4389-1.882.929-1.0868-.0062-.1579h-.0546l-6.3385 4.1164-1.1293.1457-.4857-.4554.0608-.7467.2307-.2429 1.9064-1.3114Z"/>',
  codex: '<path d="M22.2819 9.8211a5.9847 5.9847 0 0 0-.5157-4.9108 6.0462 6.0462 0 0 0-6.5098-2.9A6.0651 6.0651 0 0 0 4.9807 4.1818a5.9847 5.9847 0 0 0-3.9977 2.9 6.0462 6.0462 0 0 0 .7427 7.0966 5.98 5.98 0 0 0 .511 4.9107 6.051 6.051 0 0 0 6.5146 2.9001A5.9847 5.9847 0 0 0 13.2599 24a6.0557 6.0557 0 0 0 5.7718-4.2058 5.9894 5.9894 0 0 0 3.9977-2.9001 6.0557 6.0557 0 0 0-.7475-7.0729zm-9.022 12.6081a4.4755 4.4755 0 0 1-2.8764-1.0408l.1419-.0804 4.7783-2.7582a.7948.7948 0 0 0 .3927-.6813v-6.7369l2.02 1.1686a.071.071 0 0 1 .038.052v5.5826a4.504 4.504 0 0 1-4.4945 4.4944zm-9.6607-4.1254a4.4708 4.4708 0 0 1-.5346-3.0137l.142.0852 4.783 2.7582a.7712.7712 0 0 0 .7806 0l5.8428-3.3685v2.3324a.0804.0804 0 0 1-.0332.0615L9.74 19.9502a4.4992 4.4992 0 0 1-6.1408-1.6464zM2.3408 7.8956a4.485 4.485 0 0 1 2.3655-1.9728V11.6a.7664.7664 0 0 0 .3879.6765l5.8144 3.3543-2.0201 1.1685a.0757.0757 0 0 1-.071 0l-4.8303-2.7865A4.504 4.504 0 0 1 2.3408 7.872zm16.5963 3.8558L13.1038 8.364 15.1192 7.2a.0757.0757 0 0 1 .071 0l4.8303 2.7913a4.4944 4.4944 0 0 1-.6765 8.1042v-5.6772a.79.79 0 0 0-.407-.667zm2.0107-3.0231l-.142-.0852-4.7735-2.7818a.7759.7759 0 0 0-.7854 0L9.409 9.2297V6.8974a.0662.0662 0 0 1 .0284-.0615l4.8303-2.7866a4.4992 4.4992 0 0 1 6.6802 4.66zM8.3065 12.863l-2.02-1.1638a.0804.0804 0 0 1-.038-.0567V6.0742a4.4992 4.4992 0 0 1 7.3757-3.4537l-.142.0805L8.704 5.459a.7948.7948 0 0 0-.3927.6813zm1.0976-2.3654l2.602-1.4998 2.6069 1.4998v2.9994l-2.5974 1.4997-2.6067-1.4997Z"/>',
  antigravity: '<path d="M11.04 19.32Q12 21.51 12 24q0-2.49.93-4.68.96-2.19 2.58-3.81t3.81-2.55Q21.51 12 24 12q-2.49 0-4.68-.93a12.3 12.3 0 0 1-3.81-2.58 12.3 12.3 0 0 1-2.58-3.81Q12 2.49 12 0q0 2.49-.96 4.68-.93 2.19-2.55 3.81a12.3 12.3 0 0 1-3.81 2.58Q2.49 12 0 12q2.49 0 4.68.96 2.19.93 3.81 2.55t2.55 3.81"/>',
  deepseek: '<path d="M23.748 4.651c-.254-.124-.364.113-.512.233-.051.04-.094.09-.137.137-.372.397-.806.657-1.373.626-.829-.046-1.537.214-2.163.848-.133-.782-.575-1.248-1.247-1.548-.352-.155-.708-.311-.955-.65-.172-.24-.219-.509-.305-.774-.055-.16-.11-.323-.293-.35-.2-.031-.278.136-.356.276-.313.572-.434 1.202-.422 1.84.027 1.436.633 2.58 1.838 3.393.137.094.172.187.129.323-.082.28-.18.553-.266.833-.055.179-.137.218-.328.14a5.5 5.5 0 0 1-1.737-1.179c-.857-.828-1.631-1.743-2.597-2.46a12 12 0 0 0-.689-.47c-.985-.957.13-1.743.387-1.836.27-.098.094-.433-.778-.428-.872.003-1.67.295-2.687.685a3 3 0 0 1-.465.136 9.6 9.6 0 0 0-2.883-.101c-1.885.21-3.39 1.1-4.497 2.622C.082 8.776-.231 10.854.152 13.02c.403 2.284 1.568 4.175 3.36 5.653 1.857 1.533 3.997 2.284 6.438 2.14 1.482-.085 3.132-.284 4.994-1.86.47.234.962.328 1.78.398.629.058 1.235-.031 1.705-.129.735-.155.684-.836.418-.961-2.155-1.004-1.682-.595-2.112-.926 1.095-1.295 2.768-3.598 3.284-6.733.05-.346.115-.834.108-1.114-.004-.171.035-.238.23-.257a4.2 4.2 0 0 0 1.545-.475c1.397-.763 1.96-2.016 2.093-3.517.02-.23-.004-.467-.247-.588M11.58 18.168c-2.088-1.642-3.101-2.183-3.52-2.16-.39.024-.32.472-.234.763.09.288.207.487.371.74.114.167.192.416-.113.603-.673.416-1.842-.14-1.897-.168-1.361-.801-2.5-1.86-3.301-3.306-.775-1.393-1.225-2.888-1.299-4.482-.02-.385.094-.522.477-.592a4.7 4.7 0 0 1 1.53-.038c2.131.311 3.946 1.264 5.467 2.774.868.86 1.525 1.887 2.202 2.89.72 1.066 1.494 2.082 2.48 2.915.348.291.626.513.892.677-.802.09-2.14.109-3.055-.615zm1.001-6.44a.306.306 0 0 1 .415-.287.3.3 0 0 1 .113.074.3.3 0 0 1 .086.214c0 .17-.136.307-.308.307a.303.303 0 0 1-.306-.307m3.11 1.596c-.2.081-.4.151-.591.16a1.25 1.25 0 0 1-.798-.254c-.274-.23-.47-.358-.551-.758a1.7 1.7 0 0 1 .015-.588c.07-.327-.007-.537-.238-.727-.188-.156-.426-.199-.689-.199a.6.6 0 0 1-.254-.078.253.253 0 0 1-.114-.358 1 1 0 0 1 .192-.21c.356-.202.767-.136 1.146.016.352.144.618.408 1.001.782.392.451.462.576.685.915.176.264.336.536.446.848.066.194-.02.353-.25.45"/>',
};

function iconHTML(kind, extra = '') {
  const path = ICON_PATHS[kind];
  if (!path) return '';
  return `<span class="pico ${kind} ${extra}"><svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">${path}</svg></span>`;
}

function avatarHTML(agentId) {
  const a = state.agents.find((x) => x.id === agentId);
  const kind = a?.kind ?? 'hub';
  if (ICON_PATHS[kind]) return iconHTML(kind, 'pico-msg');

  const label = a?.label ?? agentId ?? 'hub';
  const initials = label.replace(/[^A-Za-z0-9 ]/g, ' ').split(/\s+/).filter(Boolean)
    .map((w) => w[0]).join('').slice(0, 2).toUpperCase() || 'HB';
  return `<div class="av" title="${esc(label)}">${esc(initials)}</div>`;
}

// ---------------------------------------------------------------- agentes

function pctOf(a) {
  if (a.pools?.length) return Math.min(...a.pools.map((p) => p.remainingPct));
  return a.state === 'ready' ? 100 : 0;
}

function fmtTok(n) {
  const v = Number(n ?? 0);
  if (v >= 1e9) return `${(v / 1e9).toFixed(1)}B`;
  if (v >= 1e6) return `${(v / 1e6).toFixed(1)}M`;
  if (v >= 1e3) return `${Math.round(v / 1e3)}k`;
  return String(v);
}

function agentMeta(a) {
  if (a.state === 'busy') return 'rodando…';
  if (a.until) return `volta ${humanUntil(a.until)}`;
  if (a.blocked && Object.keys(a.blocked).length) return `${Object.keys(a.blocked).length} modelo bloq.`;

  // dado real > estimativa
  if (a.balanceUsd != null) return `US$ ${a.balanceUsd.toFixed(2)}`;

  if (a.pools?.length) {
    const usable = a.pools.filter((p) => p.remainingPct > 0).sort((x, y) => x.remainingPct - y.remainingPct);
    if (!usable.length) return 'esgotado';
    const tight = usable[0];
    return `${tight.pool} ${Math.round(tight.remainingPct)}%`;
  }

  if (a.tokens5h != null) return `${a.plan ?? 'codex'} · ${fmtTok(a.tokens5h)} tok/5h`;
  if (a.kind === 'codex') return 'sem dados de cota';
  const c = a.consumption;
  if (c?.h5Tokens) return `${kfmt(c.h5Tokens)} tok/5h`;
  return a.model || a.kind;
}

function humanUntil(ts) {
  const ms = (ts ?? 0) - Date.now();
  if (ms <= 0) return 'agora';
  const h = Math.floor(ms / 3_600_000);
  const m = Math.floor((ms % 3_600_000) / 60_000);
  return h > 0 ? `${h}h${String(m).padStart(2, '0')}` : `${m}min`;
}

function renderAgents() {
  els.agents.innerHTML = '';
  for (const a of state.agents) {
    const el = document.createElement('div');
    el.className = 'agent' + (els.agentSel.value === a.id ? ' active' : '');
    el.dataset.kind = a.kind;   // cor de identidade por agente (CSS --agent)
    const ident = a.email ?? a.keyPrefix;
    const meta = agentMeta(a);
    el.innerHTML = `${iconHTML(a.kind)}
      <span class="nm"><b>${esc(a.label)}</b>
        ${ident ? `<small>${esc(ident)}</small><small class="meta2">${esc(meta)}</small>`
                : `<small>${esc(meta)}</small>`}
      </span>
      <span class="st-dot ${a.state}"></span>`;
    el.onclick = () => {
      els.agentSel.value = a.id;
      els.agentSel._sync?.();   // o <select> é a fonte da verdade; o botão é desenho
      syncModelOptions();
      renderAgents();           // atualiza o destaque da linha
    };
    els.agents.append(el);
  }
}

// ---------------------------------------------------------------- conversas

function relTime(ts) {
  const ms = Date.now() - (ts ?? Date.now());
  if (ms < 60_000) return 'agora';
  const m = Math.floor(ms / 60_000);
  if (m < 60) return `${m}min`;
  const h = Math.floor(m / 60);
  if (h < 24) return `${h}h`;
  const d = Math.floor(h / 24);
  if (d < 7) return `${d}d`;
  return `${Math.floor(d / 7)}sem`;
}

function renderThreads() {
  els.threads.innerHTML = '';

  const dayKey = (ts, pinned) => {
    if (pinned) return 'fixadas';
    const d = new Date(ts ?? Date.now());
    const now = new Date();
    const startToday = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
    if (d.getTime() >= startToday) return 'hoje';
    if (d.getTime() >= startToday - 86_400_000) return 'ontem';
    return 'anteriores';
  };

  const q = (state.threadFilter ?? '').trim().toLowerCase();
  const match = (t) => !q || t.title.toLowerCase().includes(q);
  const active = state.threads.filter((t) => !t.archived && match(t));
  const archived = state.threads.filter((t) => t.archived && match(t));

  if (q && !active.length && !archived.length) {
    const empty = document.createElement('div');
    empty.className = 'thread-item';
    empty.style.color = '#5d6476';
    empty.style.cursor = 'default';
    empty.textContent = `nada com "${q}"`;
    els.threads.append(empty);
  }

  const groups = new Map([['fixadas', []], ['hoje', []], ['ontem', []], ['anteriores', []]]);
  for (const t of active) groups.get(dayKey(t.lastActivity ?? t.createdAt, t.pinned)).push(t);

  for (const [label, list] of groups) {
    if (!list.length) continue;
    const head = document.createElement('div');
    head.className = 'tgroup';
    head.textContent = label;
    els.threads.append(head);
    for (const t of list) els.threads.append(threadRow(t));
  }

  // arquivadas: barra fixa embaixo da lista (não some no scroll) e grupo no fim
  els.archivedBar.hidden = archived.length === 0;
  if (archived.length) {
    els.archivedBar.textContent = `${state.showArchived ? '▾' : '▸'} ${archived.length} arquivada${archived.length > 1 ? 's' : ''}`;
    els.archivedBar.onclick = () => { state.showArchived = !state.showArchived; renderThreads(); };
  }
  if (archived.length && state.showArchived) {
    const head = document.createElement('div');
    head.className = 'tgroup';
    head.textContent = 'arquivadas';
    els.threads.append(head);
    for (const t of archived) els.threads.append(threadRow(t));
  }

  syncThreadScroll();
}

// linha da conversa (usada na lista normal e no grupo de arquivadas)
function threadRow(t) {
  const el = document.createElement('div');
  el.className = 'thread-item'
    + (t.id === state.threadId ? ' active' : '')
    + (t.pinned ? ' pinned' : '')
    + (t.archived ? ' archived' : '');
  el.innerHTML = `${t.pinned ? '<span class="pin">◆</span>' : ''}<span class="tt">${esc(t.title)}</span><span class="age">${esc(relTime(t.lastActivity ?? t.createdAt))}</span>`;
  el.title = `${t.title}\n(duplo clique ou ✎ para renomear · ⇪ fixa · ▣ arquiva)`;
  el.onclick = () => loadThread(t.id);
  el.ondblclick = (ev) => { ev.preventDefault(); ev.stopPropagation(); renameThread(el, t); };

  const tools = document.createElement('div');
  tools.className = 'thread-tools';

  const patch = async (body, errMsg) => {
    const r = await fetch(`/api/threads/${t.id}`, {
      method: 'PATCH', headers: { 'content-type': 'application/json' },
      body: JSON.stringify(body),
    });
    if (!r.ok) return sysLine(errMsg, true);
    const s = await fetch(`/api/state?projectId=${encodeURIComponent(state.projectId)}`).then((x) => x.json());
    applyState(s);
  };

  const pin = document.createElement('button');
  pin.textContent = '⇪';
  pin.title = t.pinned ? 'desafixar' : 'fixar no topo';
  pin.onclick = (ev) => { ev.stopPropagation(); patch({ pinned: !t.pinned }, 'não consegui fixar'); };

  const pen = document.createElement('button');
  pen.textContent = '✎';
  pen.title = 'renomear';
  pen.onclick = (ev) => { ev.stopPropagation(); renameThread(el, t); };

  const arc = document.createElement('button');
  arc.textContent = '▣';
  arc.title = t.archived ? 'desarquivar' : 'arquivar (sai da lista)';
  arc.onclick = (ev) => { ev.stopPropagation(); patch({ archived: !t.archived }, 'não consegui arquivar'); };

  const del = document.createElement('button');
  del.className = 'del';
  del.textContent = '×';
  del.title = 'apagar conversa';
  del.onclick = async (ev) => {
    ev.stopPropagation();
    if (!confirm(`Apagar "${t.title}"?`)) return;
    const r = await fetch(`/api/threads/${t.id}`, { method: 'DELETE' });
    if (!r.ok) return sysLine('não consegui apagar', true);
    state.threads = state.threads.filter((x) => x.id !== t.id);
    if (state.threadId === t.id) {
      const s = await fetch(`/api/state?projectId=${encodeURIComponent(state.projectId)}`).then((x) => x.json());
      applyState(s);
    } else renderThreads();
  };

  tools.append(pin, pen, arc, del);
  el.append(tools);
  return el;
}

// renomear no lugar: duplo clique no item, Enter salva, Esc cancela
function renameThread(el, t) {
  const tt = el.querySelector('.tt');
  if (!tt || el.querySelector('.thread-rename')) return;
  const input = document.createElement('input');
  input.className = 'thread-rename';
  input.value = t.title;
  input.spellcheck = false;
  tt.replaceWith(input);
  input.focus();
  input.select();

  let done = false;
  const finish = async (save) => {
    if (done) return;
    done = true;
    const name = input.value.trim().replace(/\s+/g, ' ').slice(0, 80);
    input.replaceWith(tt);
    if (!save || !name || name === t.title) return;
    t.title = name;
    tt.textContent = name;
    el.title = `${name}\n(duplo clique ou ✎ para renomear)`;
    if (state.threadId === t.id) els.title.textContent = name;
    const r = await fetch(`/api/threads/${t.id}`, {
      method: 'PATCH', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ title: name }),
    });
    if (!r.ok) sysLine('não consegui renomear', true);
  };

  input.onblur = () => finish(true);
  input.onclick = (ev) => ev.stopPropagation();
  input.onkeydown = (e) => {
    e.stopPropagation();
    if (e.key === 'Enter') { e.preventDefault(); finish(true); }
    if (e.key === 'Escape') { e.preventDefault(); finish(false); }
  };
}

function upsertThread(t) {
  const i = state.threads.findIndex((x) => x.id === t.id);
  if (i >= 0) state.threads[i] = { ...state.threads[i], ...t };
  else state.threads.unshift(t);
  renderThreads();
}

async function loadThread(id) {
  const t = await fetch(`/api/threads/${id}`).then((r) => r.json());
  if (t.error) return;
  state.threadId = t.id;
  els.title.textContent = t.title;
  state.stats = computeStats(t);
  renderStats();
  els.thread.innerHTML = '';
  for (const m of t.messages) addMessage(m);
  scroll(true);
  renderThreads();
  toggleRail(false);
}

async function newThread() {
  const t = await fetch('/api/threads', {
    method: 'POST', headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ projectId: state.projectId }),
  }).then((r) => r.json());
  state.threadId = t.id;
  els.title.textContent = t.title;
  state.stats = { runs: 0, out: 0, cost: 0 };
  renderStats();
  els.thread.innerHTML = '<div class="empty">Conversa nova. Escolha o modelo e mande a primeira mensagem.</div>';
  upsertThread({ id: t.id, title: t.title, count: 0 });
  toggleRail(false);
}

// ---------------------------------------------------------------- mensagens

function scroll(force) {
  const el = els.threadScroll;
  const near = el.scrollHeight - el.scrollTop - el.clientHeight < 160;
  if (force || near) el.scrollTop = el.scrollHeight;
}

function addMessage(m, live = false) {
  if (els.thread.querySelector('.empty')) els.thread.innerHTML = '';
  const isUser = m.role === 'user';

  const wrap = document.createElement('div');
  wrap.className = 'msg ' + (isUser ? 'user' : '');
  wrap.dataset.mid = m.id;

  const body = document.createElement('div');
  body.className = 'body';

  if (isUser) {
    const bubble = document.createElement('div');
    bubble.className = 'bubble';
    bubble.textContent = m.text ?? '';
    body.append(bubble);
    wrap.append(body);
    els.thread.append(wrap);
    scroll();
    return wrap;
  }

  const agent = state.agents.find((a) => a.id === m.agentId);
  const head = document.createElement('div');
  head.className = 'head';
  head.innerHTML = `<b>${esc(agent?.label ?? m.agentId ?? 'hub')}</b><span class="mdl">${esc(agent?.model ?? '')}</span>`;
  body.append(head);

  const act = document.createElement('div');
  act.className = 'activity';
  act.dataset.act = '1';
  act.style.display = 'none';
  body.append(act);

  const bubble = document.createElement('div');
  bubble.className = 'bubble';

  if (m.text) {
    bubble.textContent = m.text;
  } else if (live) {
    bubble.classList.add('ghost');
    bubble.innerHTML = 'aguardando o modelo<span class="dots"><i></i><i></i><i></i></span>';
  } else {
    // histórico: nunca fingir carregamento
    bubble.classList.add('ghost', 'muted');
    bubble.textContent = m.reason === 'limit' ? '— limite de cota' : '— sem resposta';
  }
  body.append(bubble);

  if (!m.text && !live && (m.usage || m.costUsd != null)) {
    const meta = document.createElement('div');
    meta.className = 'meta';
    meta.textContent = metaLine({ ok: false, reason: m.reason, usage: m.usage, costUsd: m.costUsd });
    body.append(meta);
  }

  // histórico: reconstrói os passos que o agente executou
  wrap.insertAdjacentHTML('beforeend', avatarHTML(m.agentId));
  wrap.append(body);
  els.thread.append(wrap);

  // ações da mensagem
  if (!live) {
    const actions = document.createElement('div');
    actions.className = 'msg-actions';
    const regen = document.createElement('button');
    regen.textContent = 'regenerar';
    regen.title = 'gerar de novo com o agente/modelo/esforço escolhidos no composer';
    regen.onclick = () => regenerate(m.id);
    actions.append(regen);

    if (Array.isArray(m.tools) && m.tools.length) {
      const replay = document.createElement('button');
      replay.textContent = 'replay';
      replay.title = 'ver a linha do tempo desta execução';
      replay.onclick = () => openReplay(m);
      actions.append(replay);
    }
    body.append(actions);
  }

  if (!live && Array.isArray(m.tools) && m.tools.length) {
    for (const t of m.tools.slice(0, 12)) {
      const { label, detail } = toolParts(t.name, t.input);
      addStep(wrap, label, detail, 'done');
    }
  }

  scroll();
  return wrap;
}

// ------------------------------------------------------------- atividade

const TOOL_LABEL = {
  // Claude / genéricos (PascalCase)
  Write: 'escrevendo arquivo', Edit: 'editando arquivo', Read: 'lendo arquivo',
  Bash: 'executando comando', PowerShell: 'executando comando',
  Glob: 'procurando arquivos', Grep: 'buscando no código',
  WebFetch: 'abrindo URL', WebSearch: 'pesquisando na web',
  Task: 'subagente', NotebookEdit: 'editando notebook',
  // Antigravity (snake_case)
  read_file: 'lendo arquivo', write_to_file: 'escrevendo arquivo',
  replace_file_content: 'editando arquivo', run_command: 'executando comando',
  list_directory: 'listando pasta', grep_search: 'buscando no código',
  codebase_search: 'pesquisando no projeto', view_file: 'lendo arquivo',
  // Codex
  shell: 'executando comando',
};

function shortPath(p) {
  const parts = String(p).split(/[\\/]+/).filter(Boolean);
  if (parts.length <= 2) return String(p);
  return `…\\${parts.slice(-2).join('\\')}`;
}

function pickDetail(input) {
  if (!input) return '';
  if (typeof input === 'string') return input.replace(/\s+/g, ' ').slice(0, 70);
  const p = input;
  const rawPath = p.file_path ?? p.Path ?? p.path ?? p.TargetFile;
  if (rawPath) return shortPath(rawPath);
  return String(
    p.CommandLine ?? p.command ?? p.Pattern ?? p.pattern ?? p.Query ?? p.query ?? p.url ?? p.Url ?? p.prompt ?? '',
  ).replace(/\s+/g, ' ').slice(0, 70);
}

function toolParts(name, input) {
  if (name?.startsWith('mcp__')) {
    const [, srv, tool] = name.split('__');
    return { label: `ferramenta ${srv}:${tool}`, detail: '' };
  }
  return { label: TOOL_LABEL[name] ?? name ?? 'ferramenta', detail: pickDetail(input) };
}

function byMid(id) { return document.querySelector(`[data-mid="${id}"]`); }

function setStepState(row, state) {
  if (!row) return;
  row.classList.remove('running', 'done', 'bad');
  row.classList.add(state);
}

function addStep(wrap, label, detail = '', state = 'running', output = '') {
  if (!wrap) return null;
  const act = wrap.querySelector('[data-act]');
  if (!act) return null;
  act.style.display = 'flex';

  const running = act.querySelector('.step.running');
  if (running) setStepState(running, 'done');

  // agrupa passos iguais consecutivos: "lendo arquivo ×3"
  const lastGrp = act.lastElementChild;
  const lastStep = lastGrp?.querySelector?.('.step');
  if (lastStep && (lastStep.dataset.label ?? '') === label) {
    const n = Number(lastStep.dataset.count ?? 1) + 1;
    lastStep.dataset.count = String(n);
    const lbl = lastStep.querySelector('.lbl');
    if (lbl) lbl.textContent = `${label} ×${n}`;
    const det = lastStep.querySelector('.det');
    if (det && detail) det.textContent = detail;
    if (output) {
      let pre = lastGrp.querySelector('.tool-out');
      if (!pre) {
        pre = document.createElement('pre');
        pre.className = 'tool-out';
        lastGrp.append(pre);
      }
      pre.textContent = output;
    }
    setStepState(lastStep, state);
    return lastStep;
  }

  const grp = document.createElement('div');
  grp.className = 'step-grp';

  const row = document.createElement('div');
  row.className = `step ${state}`;
  row.dataset.label = label;
  row.dataset.count = '1';
  row.innerHTML = `<span class="ico"></span><span class="lbl">${esc(label)}</span>${detail ? `<span class="det">${esc(detail)}</span>` : ''}`;

  grp.append(row);

  if (output) {
    const pre = document.createElement('pre');
    pre.className = 'tool-out';
    pre.textContent = output;
    row.onclick = () => grp.classList.toggle('expanded');
  }

  act.append(grp);
  scroll();
  return row;
}

function beginLive(wrap, agentId) {
  if (!wrap) return;
  const head = wrap.querySelector('.head');
  if (head && !head.querySelector('.live')) {
    const live = document.createElement('span');
    live.className = 'live';
    live.dataset.since = String(Date.now());
    live.textContent = 'trabalhando';
    head.append(live);
    startTicker();
  }
  addStep(wrap, 'analisando o pedido');
}

let ticker = null;
function startTicker() {
  if (ticker) return;
  ticker = setInterval(() => {
    const lives = document.querySelectorAll('.live');
    if (!lives.length) { clearInterval(ticker); ticker = null; return; }
    for (const el of lives) {
      const since = Number(el.dataset.since ?? Date.now());
      const s = Math.max(0, Math.round((Date.now() - since) / 1000));
      el.textContent = `trabalhando há ${s}s`;
    }
  }, 500);
}

function endLive(wrap) {
  if (!wrap) return;
  wrap.querySelector('.live')?.remove();
  for (const row of wrap.querySelectorAll('.step.running')) setStepState(row, 'done');
  const act = wrap.querySelector('[data-act]');
  if (act && !act.children.length) act.style.display = 'none';
}

function sysLine(text, bad = false) {
  const el = document.createElement('div');
  el.className = 'sys' + (bad ? ' bad' : '');
  el.textContent = text;
  els.thread.append(el);
  scroll();
}

function computeStats(thread) {
  let runs = 0, out = 0, cost = 0;
  for (const m of thread?.messages ?? []) {
    if (m.role !== 'assistant') continue;
    runs++; out += m.usage?.output ?? 0; cost += m.costUsd ?? 0;
  }
  return { runs, out, cost };
}

function renderStats() {
  const s = state.stats;
  const parts = [];
  if (s.runs) parts.push(`${s.runs} run${s.runs > 1 ? 's' : ''}`);
  if (s.out) parts.push(`${kfmt(s.out)} out`);
  if (s.cost) parts.push(money(s.cost));
  els.stats.textContent = parts.join(' · ');
}

// ---------------------------------------------------------------- ETA

function startEta(agentId, kind) {
  const ms = state.eta[`${agentId}|${kind}`];
  if (!ms) { els.eta.textContent = ''; return; }
  state.etaEnd = Date.now() + ms;
  clearInterval(state.etaTimer);
  const tick = () => {
    const left = state.etaEnd - Date.now();
    els.eta.textContent = left > 0 ? `~${Math.ceil(left / 1000)}s` : '~alguns segundos';
  };
  tick();
  state.etaTimer = setInterval(tick, 500);
}

function stopEta() {
  clearInterval(state.etaTimer);
  state.etaTimer = null;
  els.eta.textContent = '';
}

// ---------------------------------------------------------------- fila

function renderQueue() {
  els.queue.textContent = state.queue.length ? `fila ${state.queue.length}` : '';
}

function buildBody(prompt) {
  return {
    prompt,
    agentId: els.agentSel.value,
    model: els.modelSel.value || undefined,
    effort: els.effortSel.value || undefined,
    access: els.accessSel.value,
    kind: els.kindSel.value,
    threadId: state.threadId,
    projectId: state.projectId,
    attachments: state.attachments.map((a) => a.path),
  };
}

// ---------------------------------------------------------------- anexos

function renderAttachments() {
  els.attachmentsBox.innerHTML = '';
  state.attachments.forEach((a, i) => {
    const el = document.createElement('span');
    el.className = 'att';
    el.innerHTML = `<b>${esc(a.name)}</b>`;
    const x = document.createElement('button');
    x.textContent = '×';
    x.onclick = () => { state.attachments.splice(i, 1); renderAttachments(); };
    el.append(x);
    els.attachmentsBox.append(el);
  });
}

async function uploadFiles(files) {
  for (const f of files) {
    try {
      const res = await fetch(`/api/upload?name=${encodeURIComponent(f.name)}&threadId=${encodeURIComponent(state.threadId ?? 'geral')}`, {
        method: 'POST',
        headers: { 'content-type': 'application/octet-stream' },
        body: f,
      });
      const j = await res.json();
      if (j.ok) state.attachments.push({ name: j.name, path: j.path, size: j.size });
      else sysLine(`falha ao anexar ${f.name}: ${j.error ?? res.status}`, true);
    } catch (e) {
      sysLine(`falha ao anexar ${f.name}: ${e.message}`, true);
    }
  }
  renderAttachments();
}

async function regenerate(messageId) {
  if (state.running) return;
  if (!confirm('Regenerar esta resposta com o agente/modelo/esforço selecionados no composer?')) return;
  setRunning(true);
  const r = await fetch('/api/regenerate', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({
      threadId: state.threadId,
      messageId,
      agentId: els.agentSel.value,
      model: els.modelSel.value || undefined,
      effort: els.effortSel.value || undefined,
      kind: els.kindSel.value,
    }),
  });
  if (!r.ok) {
    const j = await r.json().catch(() => ({}));
    sysLine(`regenerar falhou: ${j.error ?? r.status}`, true);
    setRunning(false);
  }
}

async function postRun(body) {
  setRunning(true);
  state.active = body.agentId === 'auto' ? null : body.agentId;
  renderAgents();
  const r = await fetch('/api/run', {
    method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body),
  });
  if (!r.ok) {
    const err = await r.json().catch(() => ({}));
    sysLine(`falha ao enviar: ${err.error ?? r.status}`, true);
    setRunning(false);
    drainQueue();
  }
}

async function submit() {
  const prompt = els.prompt.value.trim();
  if (!prompt) return;
  askNotifyPermission(); // gesto do usuário: é aqui que o navegador deixa pedir

  // confirma ANTES de enfileirar, senão a fila burlaria o aviso de acesso total
  if (els.accessSel.value === 'full' && !confirm('Acesso total: o agente poderá rodar qualquer comando nesta máquina, inclusive fora do projeto. Continuar?')) return;

  if (state.running) {
    state.queue.push(buildBody(prompt));
    els.prompt.value = '';
    els.prompt.style.height = 'auto';
    renderQueue();
    return;
  }

  const body = buildBody(prompt);
  els.prompt.value = '';
  els.prompt.style.height = 'auto';
  state.attachments = [];
  renderAttachments();
  await postRun(body);
}

function drainQueue() {
  renderQueue();
  if (state.running || !state.queue.length) return;
  const next = state.queue.shift();
  renderQueue();
  void postRun(next);
}

function setRunning(on) {
  state.running = on;
  els.send.disabled = on;
  els.cancel.style.display = on ? 'inline-block' : 'none';
  els.send.style.display = on ? 'none' : 'grid';
  if (!on) { state.active = null; state.activeRunId = null; stopEta(); renderAgents(); }
}

async function cancelRun() {
  if (!state.activeRunId) return;
  await fetch(`/api/runs/${state.activeRunId}/cancel`, { method: 'POST' }).catch(() => {});
}

// ---------------------------------------------------------------- seletores

function currentAgent() {
  return state.agents.find((a) => a.id === els.agentSel.value);
}

function syncModelOptions() {
  const a = currentAgent();
  // catálogo medido manda: é o que a conta realmente aceita hoje (fable, opus 5.5…)
  const doCatalogo = (state.catalog ?? []).find((c) => c.agent === a?.id)?.models ?? [];
  const modelos = doCatalogo.length
    ? doCatalogo
    : (a?.models ?? []).map((id) => ({ id, label: id, source: 'declarado' }));

  els.modelSel.innerHTML = '<option value="">padrão</option>';
  for (const m of modelos) {
    const o = document.createElement('option');
    o.value = m.id;
    const selo = m.source === 'conta' ? ' · conta' : m.source === 'cli' ? '' : ' · declarado';
    o.textContent = `${m.label ?? m.id}${selo}`;
    o.title = `fonte: ${m.source ?? 'declarado'}${m.contextK ? ` · ${m.contextK}k` : ''}${m.available === false ? ' · indisponível agora' : ''}`;
    if (m.available === false) o.disabled = true;
    els.modelSel.append(o);
  }
  els.modelSel.disabled = !a || !modelos.length;

  // agy carrega o esforço no próprio id: o seletor de esforço não se aplica
  const escolhido = doCatalogo.find((m) => m.id === els.modelSel.value);
  const esforcoNoId = Boolean(escolhido?.effortInSlug);
  els.effortSel.disabled = esforcoNoId;
  els.effortSel.title = esforcoNoId ? 'este modelo carrega o esforço no nome' : '';

  els.agentSel.classList.toggle('hot', els.agentSel.value === 'auto');
}

function fillSelects(agents, kinds) {
  els.agentSel.innerHTML = '<option value="auto">auto (roteador)</option>';
  for (const a of agents) {
    const o = document.createElement('option');
    o.value = a.id;
    // conta visível na escolha: duas contas do mesmo agente não são a mesma cota
    const conta = a.email ?? a.keyPrefix;
    o.textContent = conta ? `${a.label} · ${conta}` : a.label;
    els.agentSel.append(o);
  }

  els.effortSel.innerHTML = '<option value="">esforço padrão</option>';
  for (const e of ['low', 'medium', 'high', 'max']) {
    const o = document.createElement('option');
    o.value = e;
    o.textContent = e;
    els.effortSel.append(o);
  }

  els.accessSel.innerHTML = '';
  for (const [v, t] of [['sandbox', 'sandbox'], ['workspace', 'workspace'], ['full', 'acesso total']]) {
    const o = document.createElement('option');
    o.value = v;
    o.textContent = t;
    els.accessSel.append(o);
  }

  els.kindSel.innerHTML = '';
  for (const k of kinds) {
    const o = document.createElement('option');
    o.value = k;
    o.textContent = KIND_LABEL[k] ?? k;
    els.kindSel.append(o);
  }
  els.kindSel.value = 'auto';

  syncModelOptions();
}

// ---------------------------------------------------------------- tarefas

function renderTasks() {
  els.taskList.innerHTML = '';
  els.taskCount.textContent = String(state.tasks.length);

  if (!state.tasks.length) {
    const p = document.createElement('div');
    p.className = 'repo-note';
    p.textContent = state.repoMode
      ? 'Nenhuma task ainda. Pedido de código cria um worktree isolado.'
      : 'Projeto sem git: execução em linha, sem diff.';
    els.taskList.append(p);
    return;
  }

  for (const t of state.tasks) {
    const card = document.createElement('div');
    card.className = 'task-card';

    const top = document.createElement('div');
    top.className = 'task-top';
    top.innerHTML = `<span class="ag">${esc(t.agentId)}</span><span>${esc(t.kind)}</span>
                     <span class="badge ${t.state}">${TASK_LABEL[t.state] ?? t.state}</span>`;

    const prompt = document.createElement('div');
    prompt.className = 'task-prompt';
    prompt.textContent = t.prompt;
    card.append(top, prompt);

    if (t.diff?.files) {
      const d = document.createElement('div');
      d.className = 'task-diff';
      d.innerHTML = `<span>${t.diff.files} arq.</span><span class="add">+${t.diff.insertions}</span><span class="del">−${t.diff.deletions}</span>`;
      card.append(d);

      // lista por arquivo (vem do diffStat da task: sem rodar git de novo)
      const paths = Array.isArray(t.diff.paths) ? t.diff.paths : [];
      if (paths.length) {
        const list = document.createElement('div');
        list.className = 'task-files';
        for (const p of paths.slice(0, 4)) {
          const row = document.createElement('button');
          row.className = 'task-file';
          row.innerHTML = `<span class="ico">·</span><span class="p">${esc(p)}</span>`;
          row.title = `ver o patch de ${p}`;
          row.onclick = () => showTaskFile(t, p);
          list.append(row);
        }
        if (paths.length > 4) {
          const more = document.createElement('div');
          more.className = 'task-file more';
          more.textContent = `+${paths.length - 4} arquivo(s)`;
          list.append(more);
        }
        card.append(list);
      }
    }

    // PR vinculado a esta task (sincronizado com o GitHub)
    if (t.prNumber) {
      const badge = document.createElement('div');
      const ready = t.prReady && t.prState === 'OPEN';
      badge.className = `pr-badge ${ready ? 'ready' : String(t.prState ?? '').toLowerCase()}`;
      badge.textContent = t.quarantine
        ? `quarentena · PR #${t.prNumber}`
        : ready
          ? `PR #${t.prNumber} · pronto`
          : `PR #${t.prNumber} · ${t.prState ?? '?'}`;
      badge.title = t.quarantine
        ? 'correção proposta para o CI deste PR — aprove para enviar'
        : ready ? 'CI e revisão ok — dá para mergear' : 'abrir a revisão do PR';
      badge.onclick = () => openPr(t.prNumber);
      card.append(badge);
    }

    const actions = document.createElement('div');
    actions.className = 'task-actions';

    const view = document.createElement('button');
    view.textContent = 'ver diff';
    view.onclick = () => showDiff(t);

    const pr = document.createElement('button');
    pr.textContent = 'PR';
    pr.title = 'abrir pull request da branch do worktree (push + gh pr create)';
    pr.disabled = !t.diff?.files || t.state === 'discarded';
    pr.onclick = () => createPr(t);

    const apply = document.createElement('button');
    apply.className = 'primary';
    apply.textContent = t.quarantine ? 'enviar ao PR' : 'aplicar';
    apply.title = t.quarantine ? `empurra a correção para ${t.prHead ?? 'a branch do PR'}` : 'aplicar no projeto';
    apply.disabled = !t.diff?.files || t.state === 'applied' || t.state === 'discarded';
    apply.onclick = () => act(t, 'apply');

    const reject = document.createElement('button');
    reject.textContent = '×';
    reject.title = 'descartar worktree';
    reject.disabled = t.state === 'applied' || t.state === 'discarded';
    reject.onclick = () => act(t, 'reject');

    // retomar: a task interrompida/falha volta com o mesmo contexto de sessão
    if (t.state === 'failed' || t.state === 'limit' || t.interrompida) {
      const retry = document.createElement('button');
      retry.textContent = 'retomar';
      retry.title = 'continua a sessão do agente em vez de começar do zero';
      retry.onclick = () => retryTask(t);
      actions.append(retry);
    }

    // saída ao vivo: o que o agente está escrevendo agora
    if (t.threadId && (t.state === 'running' || liveByThread.has(t.threadId))) {
      const live = document.createElement('div');
      live.className = 'task-live';
      live.dataset.live = t.threadId;
      renderLiveInto(live, t.threadId);
      card.append(live);
    }

    // ponto de atenção: terminou, tem diff e ninguém decidiu
    const precisaVoce = t.diff?.files > 0 && (t.state === 'done' || t.state === 'failed' || t.state === 'limit');
    if (precisaVoce) {
      const dot = document.createElement('span');
      dot.className = 'att-dot';
      dot.title = 'esperando sua decisão';
      card.querySelector('.task-top')?.append(dot);
    }

    actions.append(view, pr, apply, reject);
    card.append(actions);
    els.taskList.append(card);
  }
}

// PR da branch do worktree: commita o que está solto, empurra e abre o PR
async function createPr(task) {
  const suggestion = (task.prompt ?? '').replace(/\s+/g, ' ').slice(0, 80);
  const title = prompt('título do pull request', suggestion);
  if (title === null) return;
  if (!confirm(`Criar PR da branch ${task.branch}?\n\nIsso faz push para o GitHub e abre o pull request.`)) return;

  sysLine('abrindo PR…');
  const r = await fetch(`/api/tasks/${task.id}/pr`, {
    method: 'POST', headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ title }),
  });
  const j = await r.json().catch(() => ({}));
  if (!j.ok) return sysLine(`PR falhou: ${j.error ?? r.status}`, true);
  sysLine(`PR ${j.existing ? 'já existia' : 'criado'}: ${j.url}`);
}

function upsertTask(task) {
  const i = state.tasks.findIndex((t) => t.id === task.id);
  if (i >= 0) state.tasks[i] = task;
  else state.tasks.unshift(task);
  renderTasks();
}

async function act(task, action) {
  // pré-voo do landing: conflito com a base é recusado antes de tentar o merge
  if (action === 'apply') {
    const pre = await fetch(`/api/tasks/${task.id}/landing`).then((r) => r.json()).catch(() => null);
    if (pre && (pre.conflitos?.length || pre.naoCommitado)) {
      const motivo = pre.conflitos?.length
        ? `conflito com ${pre.base} em ${pre.conflitos.length} arquivo(s): ${pre.conflitos.slice(0, 3).join(', ')}`
        : `o projeto tem mudança não commitada — commite ou guarde antes de aplicar`;
      sysLine(`aplicar ${task.id}: ${motivo}`, true);
      return;
    }
  }
  const r = await fetch(`/api/tasks/${task.id}/${action}`, { method: 'POST' });
  const j = await r.json().catch(() => ({ ok: false, message: `HTTP ${r.status}` }));
  sysLine(`${action === 'apply' ? 'aplicar' : 'descartar'} ${task.id}: ${j.message ?? (j.ok ? 'ok' : 'falhou')}`, !j.ok);
}

/** Retoma a mesma sessão do agente (reusa o sessionKey da task). */
async function retryTask(task) {
  const r = await fetch(`/api/tasks/${task.id}/retry`, { method: 'POST' });
  const j = await r.json().catch(() => ({ ok: false, error: `HTTP ${r.status}` }));
  sysLine(`retomar ${task.id}: ${j.ok ? 'sessão retomada' : (j.error ?? 'falhou')}`, !j.ok);
}

async function showDiff(task) {
  const patch = await fetch(`/api/tasks/${task.id}/diff`).then((r) => r.text());
  els.modalTitle.textContent = `${task.id} · ${task.agentId} · ${task.diff ? `+${task.diff.insertions} −${task.diff.deletions}` : ''}`;
  els.diffText.innerHTML = patch.split('\n').map((line) => {
    const cls = line.startsWith('+') ? 'add' : line.startsWith('-') ? 'del' : line.startsWith('@@') ? 'hunk' : '';
    return cls ? `<span class="${cls}">${esc(line)}</span>` : esc(line);
  }).join('\n');
  els.modal.classList.add('on');
}

// patch de um arquivo só, a partir da lista do card
async function showTaskFile(task, path) {
  const patch = await fetch(`/api/tasks/${task.id}/files?path=${encodeURIComponent(path)}`).then((r) => r.text());
  els.modalTitle.textContent = `${task.agentId} · ${path}`;
  els.diffText.innerHTML = patch.split('\n').map((line) => {
    const cls = line.startsWith('+') ? 'add' : line.startsWith('-') ? 'del' : line.startsWith('@@') ? 'hunk' : '';
    return cls ? `<span class="${cls}">${esc(line)}</span>` : esc(line);
  }).join('\n');
  els.modal.classList.add('on');
}

// ---------------------------------------------------------------- arquivos

const joinPath = (a, b) => (a ? `${a}/${b}` : b);
const parentPath = (p) => {
  const i = p.lastIndexOf('/');
  return i < 0 ? '.' : (p.slice(0, i) || '.');
};

async function openFiles() {
  els.filesModal.classList.add('on');
  await loadDir('.');
}

async function loadDir(path) {
  const j = await fetch(`/api/files?path=${encodeURIComponent(path)}`).then((r) => r.json());
  if (j.error) { els.filePreview.textContent = j.error; return; }

  const dir = path === '.' ? '' : path;
  els.filesPath.textContent = `/${dir}`;
  els.fileList.innerHTML = '';

  if (dir) {
    const up = document.createElement('div');
    up.className = 'file-item dir';
    up.innerHTML = '<span class="ico">←</span> ..';
    up.onclick = () => loadDir(parentPath(dir));
    els.fileList.append(up);
  }

  for (const e of j.entries) {
    const el = document.createElement('div');
    el.className = 'file-item' + (e.dir ? ' dir' : '');
    el.innerHTML = `<span class="ico">${e.dir ? '▸' : '·'}</span>${esc(e.name)}`;
    el.onclick = () => (e.dir ? loadDir(joinPath(dir, e.name)) : openFileAt(joinPath(dir, e.name)));
    els.fileList.append(el);
  }
}

async function openFileAt(path) {
  const j = await fetch(`/api/file?path=${encodeURIComponent(path)}`).then((r) => r.json());
  els.filePreview.textContent = j.error ? `erro: ${j.error}` : (j.content || '(vazio)');
  els.filesPath.textContent = `/${path}`;
  state.filePath = j.error ? null : path;
  state.fileContent = j.error ? '' : (j.content ?? '');
  state.editingFile = false;
  els.fileEdit.disabled = Boolean(j.error);
  els.fileEdit.textContent = 'editar';
  els.fileEditor.hidden = true;
  els.filePreview.hidden = false;
  els.fileDirty.textContent = '';
}

function setEditingFile(on) {
  if (!state.filePath) return;
  state.editingFile = on;
  els.fileEditor.hidden = !on;
  els.filePreview.hidden = on;
  els.fileEdit.textContent = on ? 'salvar' : 'editar';
  els.fileDirty.textContent = '';
  if (on) {
    els.fileEditor.value = state.fileContent;
    els.fileEditor.focus();
  }
}

// LCS só compensa em arquivo pequeno; acima disso cai na contagem por conjunto
// de linhas (aproximada, e o rótulo diz isso).
function diffStat(before, after) {
  const A = before.split('\n');
  const B = after.split('\n');
  if (A.length > 1500 || B.length > 1500) {
    const sa = new Set(A);
    const sb = new Set(B);
    return { add: B.filter((l) => !sa.has(l)).length, del: A.filter((l) => !sb.has(l)).length, exact: false };
  }
  const m = A.length;
  const n = B.length;
  const dp = Array.from({ length: m + 1 }, () => new Uint16Array(n + 1));
  for (let i = m - 1; i >= 0; i--) {
    for (let j = n - 1; j >= 0; j--) {
      dp[i][j] = A[i] === B[j] ? dp[i + 1][j + 1] + 1 : Math.max(dp[i + 1][j], dp[i][j + 1]);
    }
  }
  const lcs = dp[0][0];
  return { add: n - lcs, del: m - lcs, exact: true };
}

async function saveFile() {
  if (!state.filePath) return;
  const content = els.fileEditor.value;
  if (content === state.fileContent) {
    sysLine('nada mudou');
    return;
  }
  const d = diffStat(state.fileContent, content);
  const label = `${state.filePath}: +${d.add} −${d.del}${d.exact ? '' : ' (aprox.)'}`;
  if (!confirm(`Gravar ${label}?`)) return;

  const r = await fetch('/api/file', {
    method: 'PUT', headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ path: state.filePath, projectId: state.projectId, content }),
  });
  const j = await r.json().catch(() => ({}));
  if (!r.ok) return sysLine(`salvar falhou: ${j.error ?? r.status}`, true);
  state.fileContent = content;
  els.filePreview.textContent = content || '(vazio)';
  setEditingFile(false);
  sysLine(`salvo ${state.filePath} (${j.bytes} bytes)`);
}

// ---------------------------------------------------------------- git

const gitQuery = () => `projectId=${encodeURIComponent(state.projectId)}`;

async function openGit() {
  els.gitModal.classList.add('on');
  els.gitNote.textContent = '';
  await refreshGit();
}

async function gitAction(path, body) {
  const r = await fetch(path, {
    method: 'POST', headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ projectId: state.projectId, ...body }),
  });
  const j = await r.json().catch(() => ({}));
  if (!r.ok || j.ok === false) {
    els.gitNote.textContent = `falhou: ${j.error ?? j.detail ?? r.status}`;
    els.gitNote.style.color = 'var(--bad)';
  } else {
    els.gitNote.textContent = (j.stdout || j.detail || 'ok').split('\n')[0];
    els.gitNote.style.color = 'var(--ok)';
  }
  await refreshGit();
  return j;
}

async function refreshGit() {
  const s = await fetch(`/api/git/status?${gitQuery()}`).then((r) => r.json());
  if (!s.repo) {
    els.gitBranch.textContent = 'sem repositório';
    els.gitFiles.innerHTML = '<p class="hint">esta pasta não é um repositório git. Rode <code>git init</code> nela.</p>';
    els.gitLog.textContent = '';
    return;
  }
  els.gitBranch.textContent = `${s.branch}${s.ahead ? ` ↑${s.ahead}` : ''}${s.behind ? ` ↓${s.behind}` : ''}`;
  els.gitFiles.innerHTML = '';

  if (!s.files.length) {
    els.gitFiles.innerHTML = '<p class="hint" style="padding:6px">nada para commitar — árvore limpa</p>';
  }

  for (const f of s.files) {
    const row = document.createElement('div');
    row.className = `git-file${f.staged ? ' staged' : ''}`;
    const mark = f.untracked ? 'novo' : f.index === 'D' || f.work === 'D' ? 'apagado' : f.index === 'M' || f.work === 'M' ? 'mod' : '—';
    row.innerHTML = `<span class="box">${f.staged ? '✓' : ''}</span>
      <span class="st ${f.untracked ? 'new' : /apagado/.test(mark) ? 'del' : ''}">${mark.slice(0, 3)}</span>
      <span>${esc(f.path)}</span>`;
    row.title = f.staged ? 'clique para tirar do stage' : 'clique para pôr no stage';
    row.onclick = () => gitAction(f.staged ? '/api/git/unstage' : '/api/git/stage', { paths: [f.path] });
    els.gitFiles.append(row);
  }

  const log = await fetch(`/api/git/log?${gitQuery()}`).then((r) => r.json()).catch(() => ({ log: [] }));
  els.gitLog.textContent = (log.log ?? []).join('\n') || '(sem commits)';

  // antes de listar, atualiza o estado dos PRs que o hub abriu
  await fetch('/api/github/prs/refresh', {
    method: 'POST', headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ projectId: state.projectId }),
  }).catch(() => {});
  const st = await fetch(`/api/state?projectId=${encodeURIComponent(state.projectId)}`).then((r) => r.json()).catch(() => null);
  if (st?.tasks) { state.tasks = st.tasks; renderTasks(); }

  await loadGithub(state.ghKind ?? 'pr');
  await loadWatch();
}

// ---------------------------------------------------------------- github

async function loadWatch() {
  const w = await fetch('/api/watch').then((r) => r.json()).catch(() => null);
  if (!w) { els.watchInfo.textContent = 'não consegui ler o watcher'; return; }

  // um chip por projeto — ligar/desligar é por repositório
  els.watchProjects.innerHTML = '';
  for (const p of w.projects ?? []) {
    const b = document.createElement('button');
    b.className = `watch-chip${p.enabled ? ' on' : ''}`;
    b.textContent = p.name;
    b.title = `${p.id} · ${p.enabled ? 'ligado' : 'desligado'} · ${p.commentedLastHour}/${p.maxPerHour} comentários nesta hora · a cada ${p.intervalSec}s`;
    b.onclick = async () => {
      b.disabled = true;
      await fetch('/api/watch', {
        method: 'POST', headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ projectId: p.id, enabled: !p.enabled }),
      }).catch(() => {});
      await loadWatch();
    };
    els.watchProjects.append(b);
  }

  const cur = (w.projects ?? []).find((p) => p.id === state.projectId);
  els.watchAgent.innerHTML = '<option value="">agente automático</option>';
  for (const a of state.agents) {
    const o = document.createElement('option');
    o.value = a.id;
    o.textContent = a.id;
    els.watchAgent.append(o);
  }
  els.watchAgent.value = cur?.agentId || '';

  els.watchInfo.textContent = cur
    ? `${cur.name}: ${cur.enabled ? 'ligado' : 'desligado'} · ${cur.commentedLastHour}/${cur.maxPerHour} comentários nesta hora · a cada ${cur.intervalSec}s`
    : 'projeto sem watcher';
  els.watchInfo.style.color = cur?.enabled ? 'var(--ok)' : '#5d6476';
}

async function saveWatch() {
  const body = { projectId: state.projectId, agentId: els.watchAgent.value || undefined };
  const r = await fetch('/api/watch', {
    method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body),
  });
  if (!r.ok) return sysLine('não consegui salvar o watcher', true);
  await loadWatch();
}

async function loadGithub(kind) {
  state.ghKind = kind;
  els.ghPrs.classList.toggle('on', kind === 'pr');
  els.ghIssues.classList.toggle('on', kind === 'issue');
  els.ghList.innerHTML = '<p class="hint">lendo…</p>';

  const status = await fetch(`/api/github/status?${gitQuery()}`).then((r) => r.json()).catch(() => ({}));
  if (!status.ok) {
    els.ghRepo.textContent = 'sem repositório';
    els.ghList.innerHTML = `<p class="hint">${esc(status.error ?? 'este projeto não tem remote do GitHub')}</p>`;
    els.ghCreate.disabled = true;
    return;
  }
  els.ghRepo.textContent = status.repo;
  els.ghCreate.disabled = false;

  const list = await fetch(`/api/github/list?kind=${kind}&limit=15&${gitQuery()}`)
    .then((r) => r.json()).catch(() => ({ ok: false, items: [] }));

  if (!list.ok) {
    els.ghList.innerHTML = `<p class="hint">${esc(list.error ?? 'não consegui listar')}</p>`;
    return;
  }
  if (!list.items?.length) {
    els.ghList.innerHTML = `<p class="hint">nenhum ${kind === 'pr' ? 'PR' : 'issue'} aberto</p>`;
    return;
  }

  els.ghList.innerHTML = '';
  for (const it of list.items) {
    const a = document.createElement('a');
    a.className = 'gh-item';
    a.href = it.url;
    a.target = '_blank';
    a.rel = 'noreferrer';
    const ci = it.ci && it.ci !== 'none'
      ? `<span class="ci ${it.ci}">${it.ci === 'success' ? '✓' : it.ci === 'failure' ? '✕' : '•'}</span>`
      : '';
    a.innerHTML = `<span class="n">#${it.number}</span><span class="t">${esc(it.title)}</span>${ci}
      <span class="a">${esc(it.author ?? '')}</span>`;
    if (it.changedFiles != null) {
      a.title = `${it.changedFiles} arquivo(s) · +${it.additions ?? 0} −${it.deletions ?? 0} · ci: ${it.ci ?? '—'}`;
    }
    if (kind === 'pr') {
      // PR abre a revisão aqui dentro; ctrl/clique do meio ainda vai ao GitHub
      a.onclick = (ev) => {
        if (ev.ctrlKey || ev.metaKey || ev.button === 1) return;
        ev.preventDefault();
        openPr(it.number);
      };
    }
    els.ghList.append(a);
  }
}

// ---------------------------------------------------------------- paleta

function palEntries() {
  const cmds = [
    ['nova conversa', 'n', () => newThread()],
    ['cotas', '', () => openQuota(true)],
    ['catálogo de modelos', '', () => openCatalog(false)],
    ['arquivos', '', () => openFiles()],
    ['git', '', () => openGit()],
    ['gastos', '', () => openSpend()],
    ['política', '', () => openPolicy()],
    ['acesso remoto', '', () => openNet()],
    ['shell', 'ctrl+`', () => openShell()],
    ['comparar agentes', '', () => openCompare()],
    ['busca avançada', 'ctrl+shift+f', () => openSearch()],
    ['diagnóstico', '', () => openDiag()],
    ['exportar conversa', '', () => els.exportBtn.click()],
    ['escala 100%', '', () => setUi(1)],
    ['escala maior', '', () => nudgeUi(1)],
    ['escala menor', '', () => nudgeUi(-1)],
  ].map(([t, s, run]) => ({ kind: 'ação', t, s, run }));

  const projects = state.projects.map((p) => ({
    kind: 'projeto', t: p.name, s: p.id === state.projectId ? 'atual' : '', run: () => switchProject(p.id),
  }));

  const threads = state.threads.slice(0, 40).map((t) => ({
    kind: 'conversa', t: t.title, s: relTime(t.lastActivity ?? t.createdAt), run: () => loadThread(t.id),
  }));

  return [...cmds, ...projects, ...threads];
}

function renderPalette() {
  const q = els.paletteInput.value.trim();
  const needle = q.toLowerCase();
  const all = [...palEntries(), ...state.palHits];
  const hits = (needle ? all.filter((e) => `${e.t} ${e.s ?? ''}`.toLowerCase().includes(needle)) : palEntries())
    .slice(0, 12);
  state.palItems = hits;
  if (state.palIndex >= hits.length) state.palIndex = 0;

  els.paletteList.innerHTML = hits.length ? '' : '<div class="pal-empty">nada encontrado</div>';
  hits.forEach((e, i) => {
    const row = document.createElement('div');
    row.className = `pal-item${i === state.palIndex ? ' sel' : ''}`;
    row.innerHTML = `<span class="k">${esc(e.kind)}</span><span class="t">${esc(e.t)}</span><span class="s">${esc(e.s ?? '')}</span>`;
    row.title = e.hint ?? e.t;
    row.onmouseenter = () => { state.palIndex = i; renderPalette(); };
    row.onclick = () => runPalette(i);
    els.paletteList.append(row);
  });

  // busca no conteúdo das mensagens (debounce + descarta resposta atrasada)
  clearTimeout(state.palTimer);
  if (needle.length < 2) {
    state.palHits = [];
    return;
  }
  const seq = ++state.palSeq;
  state.palTimer = setTimeout(async () => {
    const projectId = encodeURIComponent(state.projectId);
    const [msgs, files] = await Promise.all([
      fetch(`/api/search?q=${encodeURIComponent(q)}&projectId=${projectId}`)
        .then((r) => r.json()).catch(() => ({ hits: [] })),
      fetch(`/api/search/files?q=${encodeURIComponent(q)}&projectId=${projectId}`)
        .then((r) => r.json()).catch(() => ({ hits: [] })),
    ]);
    if (seq !== state.palSeq) return;

    state.palHits = [
      ...(msgs.hits ?? []).map((h) => ({
        kind: 'mensagem',
        t: h.snippet.slice(0, 76),
        s: h.title.length > 20 ? `${h.title.slice(0, 20)}…` : h.title,
        hint: h.snippet,
        run: () => openThreadMessage(h.threadId, h.messageId),
      })),
      ...(files.hits ?? []).map((h) => ({
        kind: 'arquivo',
        t: h.path,
        s: h.line ? `linha ${h.line}` : 'nome',
        hint: h.text ?? h.path,
        run: () => openFileFromPalette(h.path),
      })),
    ];
    renderPalette();
  }, 220);
}

// abre o arquivo achado na paleta, já no modal de arquivos
async function openFileFromPalette(path) {
  els.filesModal.classList.add('on');
  await loadDir(path.includes('/') ? path.slice(0, path.lastIndexOf('/')) : '.');
  await openFileAt(path);
}

async function openThreadMessage(threadId, messageId) {
  await loadThread(threadId);
  const el = document.querySelector(`[data-mid="${messageId}"]`);
  if (!el) return;
  el.scrollIntoView({ block: 'center' });
  el.classList.add('flash');
  setTimeout(() => el.classList.remove('flash'), 1400);
}

function openPalette() {
  els.palette.classList.add('on');
  els.paletteInput.value = '';
  state.palIndex = 0;
  state.palHits = [];
  renderPalette();
  els.paletteInput.focus();
}

function closePalette() {
  els.palette.classList.remove('on');
}

function runPalette(i) {
  const item = state.palItems[i];
  closePalette();
  if (item) setTimeout(() => item.run(), 0);
}

// ---------------------------------------------------------------- shell

function shellWrite(text, cls, isHtml = false) {
  const span = document.createElement('span');
  if (cls) span.className = cls;
  // saída do shell já vem escapada pelo ansiToHtml; o resto é sempre texto puro
  if (isHtml) span.innerHTML = text;
  else span.textContent = text;
  els.shellOut.append(span);
  els.shellOut.scrollTop = els.shellOut.scrollHeight;
}

/** Converte os códigos SGR básicos em spans coloridos (o resto é descartado). */
const ANSI_COLORS = {
  30: '#5d6476', 31: '#f0736f', 32: '#3fd68c', 33: '#f5b544', 34: '#6aa6ff',
  35: '#c39bff', 36: '#4cd6e8', 37: '#c3c9d8',
  90: '#5d6476', 91: '#f0736f', 92: '#3fd68c', 93: '#f5b544', 94: '#6aa6ff',
  95: '#c39bff', 96: '#4cd6e8', 97: '#eef0f6',
};

function ansiToHtml(line) {
  const esc = (s) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
  if (!line.includes('\x1b[')) return esc(line);

  let out = '';
  let open = false;
  const re = /\x1b\[([0-9;]*)m/g;
  let last = 0;
  let m;
  while ((m = re.exec(line))) {
    out += esc(line.slice(last, m.index));
    last = m.index + m[0].length;
    const codes = (m[1] || '0').split(';').map(Number);
    for (const c of codes) {
      if (c === 0) { if (open) { out += '</span>'; open = false; } }
      else if (c === 1) { if (open) { out += '</span>'; open = false; } out += '<span style="font-weight:700">'; open = true; }
      else if (ANSI_COLORS[c]) {
        if (open) { out += '</span>'; open = false; }
        out += `<span style="color:${ANSI_COLORS[c]}">`;
        open = true;
      }
    }
  }
  out += esc(line.slice(last));
  if (open) out += '</span>';
  return out;
}

async function openShell() {
  els.shellModal.classList.add('on');
  const p = state.projects.find((x) => x.id === state.projectId);
  els.shellCwd.textContent = p?.root ?? state.projectId ?? '.';
  els.shellInput.focus();
}

async function interruptShell() {
  shellWrite('\n^C\n', 'shell-end');
  const r = await fetch('/api/shell/interrupt', { method: 'POST' }).then((x) => x.json()).catch(() => ({}));
  if (r.ok) {
    state.shellSessionId = r.id;
    els.shellCwd.textContent = r.cwd;
  } else {
    shellWrite(`[não interrompi: ${r.error ?? 'sem sessão'}]\n`, 'shell-end');
  }
}

async function runShell(cmd) {  if (!cmd.trim()) return;
  state.shellHistory.push(cmd);
  state.shellPos = state.shellHistory.length;
  shellWrite(`\n${cmd}\n`, 'shell-cmd');
  els.shellInput.value = '';

  const useSession = Boolean(els.shellSession?.checked);
  let confirmed = false;

  for (let attempt = 0; attempt < 3; attempt++) {
    // sessão: sobe o processo na primeira vez e reaproveita depois
    if (useSession && !state.shellSessionId) {
      const s = await fetch('/api/shell/session/start', {
        method: 'POST', headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ projectId: state.projectId }),
      }).then((r) => r.json()).catch(() => ({}));
      if (!s.id) { shellWrite(`erro: ${s.error ?? 'não consegui abrir a sessão'}\n`, 'shell-err'); return; }
      state.shellSessionId = s.id;
      state.shellId = s.id;
      shellWrite(`[sessão ${s.id} em ${s.cwd}]\n`, 'shell-end');
      shellWrite(ansiToHtml(`\x1b[90mPS ${s.cwd}>\x1b[0m `), 'shell-prompt', true);
    }

    const r = await fetch(useSession ? '/api/shell/stdin' : '/api/shell', {
      method: 'POST', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ cmd, projectId: state.projectId, confirm: confirmed }),
    });
    const j = await r.json().catch(() => ({}));

    if (r.status === 428 && !confirmed) {
      if (!confirm(`Comando destrutivo — ${j.risk}.\n\n${cmd}\n\nRodar mesmo assim?`)) {
        shellWrite('cancelado\n', 'shell-end');
        return;
      }
      confirmed = true;
      continue;
    }
    if (r.status === 409 && useSession) { // sessão morreu: recria no próximo laço
      state.shellSessionId = null;
      continue;
    }
    if (!r.ok) {
      shellWrite(`erro: ${j.error ?? r.status}\n`, 'shell-err');
      return;
    }
    state.shellId = j.id;
    return;
  }
}

// ---------------------------------------------------------------- comparar

function openCompare() {
  if (!state.comparePicks.length) {
    // barato primeiro: comparar não deve custar cota do Claude sem querer
    const pref = ['deepseek', 'agy', 'codex', 'claude-2', 'claude-1'];
    state.comparePicks = pref.filter((id) => state.agents.some((a) => a.id === id)).slice(0, 2);
  }
  els.compareModal.classList.add('on');
  renderCompareWho();
}

function renderCompareWho() {
  els.compareWho.innerHTML = '';
  for (const a of state.agents) {
    const on = state.comparePicks.includes(a.id);
    const lab = document.createElement('label');
    lab.className = on ? 'on' : '';
    lab.innerHTML = `<input type="checkbox" ${on ? 'checked' : ''} />${esc(a.id)}`;
    lab.onclick = (ev) => {
      ev.preventDefault();
      state.comparePicks = on
        ? state.comparePicks.filter((x) => x !== a.id)
        : [...state.comparePicks, a.id];
      renderCompareWho();
    };
    els.compareWho.append(lab);
  }
}

async function runCompare() {
  const prompt = els.comparePrompt.value.trim();
  if (!prompt) return sysLine('escreva o prompt', true);
  if (!state.comparePicks.length) return sysLine('escolha pelo menos um agente', true);

  els.compareRun.disabled = true;
  els.compareRun.textContent = 'rodando…';
  els.compareResults.innerHTML = '<p class="hint">rodando em paralelo — cada agente usa a própria cota…</p>';

  const r = await fetch('/api/compare', {
    method: 'POST', headers: { 'content-type': 'application/json' },
    body: JSON.stringify({
      prompt, projectId: state.projectId,
      agents: state.comparePicks.map((agentId) => ({ agentId })),
    }),
  });
  const j = await r.json().catch(() => ({}));
  els.compareRun.disabled = false;
  els.compareRun.textContent = 'comparar';

  if (!r.ok) {
    els.compareResults.innerHTML = `<p class="hint">falhou: ${esc(j.error ?? r.status)}</p>`;
    return;
  }

  els.compareResults.innerHTML = j.results.map((x) => `
    <div class="compare-card${x.ok ? '' : ' err'}">
      <div class="h"><b>${esc(x.agent)}</b><span>${esc(x.model ?? '')}</span>
        <span style="margin-left:auto">${x.ms}ms · ${x.costKnown === false ? 'n/d' : money(x.costUsd ?? 0)}</span></div>
      <div class="t">${esc(x.ok ? (x.text || '(sem texto)') : (x.error || x.reason || 'falhou'))}</div>
    </div>`).join('');
}

// ---------------------------------------------------------------- revisão de PR

async function openPr(number) {
  els.prModal.classList.add('on');
  els.prTitle.textContent = `PR #${number}`;
  els.prMeta.textContent = 'lendo…';
  els.prFiles.innerHTML = '';
  els.prPatch.textContent = '';
  els.prNote.textContent = '';
  state.prNumber = number;

  const j = await fetch(`/api/github/pr/${number}?projectId=${encodeURIComponent(state.projectId)}`)
    .then((r) => r.json()).catch(() => ({}));
  if (!j.ok) {
    els.prMeta.textContent = j.error ?? 'não consegui ler o PR';
    return;
  }

  const p = j.pr;
  els.prTitle.textContent = `PR #${p.number}`;
  els.prOpenTab.onclick = () => window.open(p.url, '_blank', 'noreferrer');
  els.prMeta.innerHTML = `
    <span><b>${esc(p.title)}</b></span>
    <span class="state ${String(p.state).toLowerCase()}">${esc(p.state)}${p.reviewDecision ? ` · ${esc(p.reviewDecision)}` : ''}</span>
    <span>${esc(p.author ?? '?')}</span>
    <span>${esc(p.head)} → ${esc(p.base)}</span>
    <span class="add">+${p.additions ?? 0}</span><span class="del">−${p.deletions ?? 0}</span>`;

  state.prPatch = j.patch ?? '';
  state.prFiles = j.files ?? [];
  paintPrFiles();

  els.prPatch.innerHTML = renderPatch(state.prPatch);
  els.prPatch.scrollTop = 0;

  // seletor de agente para revisar (só quem está disponível)
  els.prAgent.innerHTML = '';
  for (const a of state.agents) {
    if (a.state && a.state !== 'ready') continue;
    const o = document.createElement('option');
    o.value = a.id;
    o.textContent = `${a.id}${a.label ? ` · ${a.label}` : ''}`;
    els.prAgent.append(o);
  }
  els.prReviewOut.hidden = true;
  els.prReviewOut.textContent = '';
  els.prAskBtn.disabled = false;
  els.prAskBtn.textContent = 'revisar';

  // merge: só habilita quando o GitHub diz CLEAN
  const ready = Boolean(p.ready);
  els.prMergeState.textContent = ready
    ? 'pronto — CI e revisão ok'
    : `bloqueado: ${p.mergeStateStatus ?? 'desconhecido'}${p.isDraft ? ' · rascunho' : ''}`;
  els.prMergeState.style.color = ready ? 'var(--ok)' : 'var(--warn)';
  els.prMergeBtn.disabled = !ready;
  els.prMergeState.title = `mergeable: ${p.mergeable ?? '—'} · estado: ${p.mergeStateStatus ?? '—'}`;
}

function paintPrFiles() {
  els.prFiles.innerHTML = '';
  const all = document.createElement('button');
  all.className = `pr-file${state.prFileFilter ? '' : ' on'}`;
  all.textContent = `todos (${state.prFiles.length})`;
  all.onclick = () => { state.prFileFilter = null; paintPrFiles(); els.prPatch.innerHTML = renderPatch(state.prPatch); };
  els.prFiles.append(all);

  for (const f of state.prFiles) {
    const b = document.createElement('button');
    b.className = `pr-file${state.prFileFilter === f.path ? ' on' : ''}`;
    b.innerHTML = `${esc(f.path)} <span class="add">+${f.add}</span> <span class="del">−${f.del}</span>`;
    b.onclick = () => {
      state.prFileFilter = f.path;
      paintPrFiles();
      els.prPatch.innerHTML = renderPatch(state.prPatch, f.path);
    };
    els.prFiles.append(b);
  }
}

function renderPatch(patch, only) {
  const chunks = (patch ?? '').split(/^diff --git /m);
  const head = chunks.shift() ?? '';
  let text = '';
  for (const c of chunks) {
    const first = c.split('\n')[0] ?? '';
    if (only && !first.includes(only)) continue;
    text += `diff --git ${c}`;
  }
  if (!text) text = head;
  return text.split('\n').map((line) => {
    const cls = line.startsWith('+') && !line.startsWith('+++') ? 'add'
      : line.startsWith('-') && !line.startsWith('---') ? 'del'
        : line.startsWith('@@') ? 'hunk' : '';
    return cls ? `<span class="${cls}">${esc(line)}</span>` : esc(line);
  }).join('\n');
}

async function prAction(path, body, okMsg) {
  els.prNote.textContent = 'enviando…';
  els.prNote.style.color = '#8d94a6';
  const r = await fetch(`/api/github/pr/${state.prNumber}/${path}`, {
    method: 'POST', headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ projectId: state.projectId, ...body }),
  });
  const j = await r.json().catch(() => ({}));
  els.prNote.textContent = j.ok
    ? (okMsg + (j.detail ? ` — ${String(j.detail).split('\n')[0]}` : '') + (j.dir ? ` — ${j.dir}` : ''))
    : `falhou: ${j.error ?? j.detail ?? r.status}`;
  els.prNote.style.color = j.ok ? 'var(--ok)' : 'var(--bad)';
  return j;
}

// ---------------------------------------------------------- saída ao vivo
// Cada card de task em execução mostra o que o agente está escrevendo agora.
const liveByThread = new Map();

function liveSet(threadId, chunk, prefix) {
  const cur = liveByThread.get(threadId) ?? { text: '', tool: '' };
  if (prefix) cur.tool = prefix;
  else cur.text = (cur.text + chunk).slice(-600);
  liveByThread.set(threadId, cur);

  const linha = (cur.tool ? `${cur.tool} ` : '') + cur.text.replace(/\s+/g, ' ').slice(-160);
  for (const el of document.querySelectorAll(`[data-live="${CSS.escape(threadId)}"]`)) {
    el.textContent = linha;
    el.classList.add('on');
  }
}

function renderLiveInto(el, threadId) {
  const cur = liveByThread.get(threadId);
  if (!cur) return;
  el.textContent = (cur.tool ? `${cur.tool} ` : '') + cur.text.replace(/\s+/g, ' ').slice(-160);
  el.classList.add('on');
}

// ---------------------------------------------------------- anel de cota
// Menor pool de 5 h entre os agentes: o número que decide se dá para continuar.
function quotaRing() {
  let pior = 100;
  let quem = '';
  let janela = '';
  let reset;
  for (const a of state.agents ?? []) {
    for (const pool of a.pools ?? []) {
      if (typeof pool.remainingPct !== 'number') continue;
      // menor cota entre todas as janelas: é o que decide se dá para continuar
      if (pool.remainingPct < pior) {
        pior = pool.remainingPct; quem = a.id; janela = pool.window ?? ''; reset = pool.resetsAt;
      }
    }
  }
  return { pct: Math.round(pior), agent: quem, janela, reset };
}

function paintQuotaRing() {
  if (!els.qring) return;
  const { pct, agent, janela, reset } = quotaRing();
  els.qring.style.setProperty('--pct', String(pct));
  // o tooltip diz quando volta: 0% sem hora de reset é inútil
  const volta = reset ? ` · volta ${fmtReset(reset)}` : '';
  els.qring.title = agent
    ? `menor cota: ${pct}% (${agent}${janela ? ` · ${janela}` : ''})${volta}`
    : 'sem sondagem de cota';
  els.qring.classList.toggle('low', pct <= 20);
  els.qring.classList.toggle('empty', pct <= 0);
  els.qring.dataset.label = `${pct}%`;
  els.qring.textContent = '';
}

// ------------------------------------------------------- maestro do projeto
// O cabeça pensa e delega; o time é quem ele pode recrutar. Tudo por projeto.

async function loadMaestro() {
  const team = await fetch(`/api/team?projectId=${encodeURIComponent(state.projectId ?? '')}`)
    .then((r) => r.json()).catch(() => null);
  if (!team?.ok) return;

  const todos = [...(team.team ?? []), ...(team.fora ?? []).map((id) => ({ id }))];
  const atual = new Set((team.team ?? []).map((a) => a.id));

  els.maestroAgent.innerHTML = '<option value="">— sem maestro (auto) —</option>';
  for (const a of todos) {
    const o = document.createElement('option');
    o.value = a.id;
    o.textContent = a.label ? `${a.id} · ${a.label}` : a.id;
    els.maestroAgent.append(o);
  }
  els.maestroAgent.value = team.orchestrator?.agentId ?? '';
  els.maestroModel.value = team.orchestrator?.model ?? '';
  els.maestroEffort.value = team.orchestrator?.effort ?? '';

  // modelos do cabeça escolhido (datalist)
  const modelos = new Set();
  for (const a of team.team ?? []) for (const m of a.models ?? []) modelos.add(m);
  els.maestroModels.innerHTML = '';
  for (const m of modelos) {
    const o = document.createElement('option');
    o.value = m;
    els.maestroModels.append(o);
  }

  els.maestroTeam.innerHTML = '';
  for (const a of todos) {
    const l = document.createElement('label');
    const cb = document.createElement('input');
    cb.type = 'checkbox';
    cb.value = a.id;
    cb.checked = atual.has(a.id);
    l.append(cb, document.createTextNode(a.id));
    els.maestroTeam.append(l);
  }
  els.maestroStatus.textContent = '';
}

async function saveMaestro() {
  const team = [...els.maestroTeam.querySelectorAll('input:checked')].map((i) => i.value);
  const r = await fetch('/api/project/maestro', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({
      projectId: state.projectId,
      agentId: els.maestroAgent.value || undefined,
      model: els.maestroModel.value.trim() || undefined,
      effort: els.maestroEffort.value || undefined,
      team,
    }),
  }).then((x) => x.json()).catch((e) => ({ ok: false, error: e.message }));

  els.maestroStatus.textContent = r.ok
    ? `salvo: ${r.orchestrator?.agentId ?? 'sem maestro'}${r.orchestrator?.model ? `/${r.orchestrator.model}` : ''} · ${r.team?.length ?? 0} no time`
    : `falhou: ${r.error ?? 'erro'}`;
}

// ---------------------------------------------------------- menções (@)
// Digitar @ no composer abre a lista de agentes e papéis; escolher insere o token.
const mentionState = { aberta: false, itens: [], idx: 0 };

function mentionItens() {
  const agentes = (state.agents ?? []).map((a) => ({ token: `@${a.id}`, tipo: 'agente', cor: a.kind }));
  const papeis = (state.roles ?? []).map((r) => ({ token: `@${r.id}`, tipo: 'papel', cor: 'role' }));
  return [...agentes, ...papeis];
}

function fecharMentions() {
  mentionState.aberta = false;
  els.mentions.classList.remove('on');
}

function abrirMentions(filtro) {
  const alvo = (filtro ?? '').toLowerCase();
  const itens = mentionItens().filter((i) => i.token.slice(1).toLowerCase().startsWith(alvo));
  if (!itens.length) return fecharMentions();

  mentionState.itens = itens;
  mentionState.idx = 0;
  mentionState.aberta = true;
  els.mentions.innerHTML = '';
  itens.forEach((i, n) => {
    const b = document.createElement('button');
    b.type = 'button';
    b.className = n === 0 ? 'sel' : '';
    b.innerHTML = `<span>${esc(i.token)}</span><small>${esc(i.tipo)}</small>`;
    b.onmousedown = (ev) => { ev.preventDefault(); aplicarMention(i.token); };
    els.mentions.append(b);
  });
  els.mentions.classList.add('on');
}

/** Substitui o trecho "@xxx" em digitação pelo token escolhido. */
function aplicarMention(token) {
  const el = els.prompt;
  const pos = el.selectionStart ?? el.value.length;
  const antes = el.value.slice(0, pos);
  const m = antes.match(/@[\w-]*$/);
  const ini = m ? pos - m[0].length : pos;
  el.value = `${el.value.slice(0, ini)}${token} ${el.value.slice(pos)}`;
  el.selectionStart = el.selectionEnd = ini + token.length + 1;
  el.focus();
  fecharMentions();
}

function mentionsTeclado(ev) {
  if (!mentionState.aberta) return false;
  if (ev.key === 'Escape') { fecharMentions(); return true; }
  if (ev.key === 'ArrowDown' || ev.key === 'ArrowUp') {
    ev.preventDefault();
    const n = mentionState.itens.length;
    mentionState.idx = (mentionState.idx + (ev.key === 'ArrowDown' ? 1 : n - 1)) % n;
    [...els.mentions.children].forEach((c, i) => c.classList.toggle('sel', i === mentionState.idx));
    return true;
  }
  if (ev.key === 'Enter' || ev.key === 'Tab') {
    ev.preventDefault();
    aplicarMention(mentionState.itens[mentionState.idx].token);
    return true;
  }
  return false;
}

// ---------------------------------------------------------------- diagnóstico

let diagSnapshot = null;

function openDiag() {
  els.diagModal.classList.add('on');
  void loadDiag();
}

async function loadDiag() {
  els.diagSummary.textContent = 'lendo…';
  const d = await fetch('/api/diagnostics').then((r) => r.json()).catch(() => null);
  if (!d) {
    els.diagSummary.textContent = 'não consegui ler o diagnóstico';
    return;
  }
  diagSnapshot = d;

  const up = d.uptimeSec >= 3600
    ? `${Math.floor(d.uptimeSec / 3600)}h ${Math.floor((d.uptimeSec % 3600) / 60)}min`
    : `${Math.floor(d.uptimeSec / 60)}min`;
  els.diagSummary.innerHTML = `
    <span>no ar <b>${esc(up)}</b></span>
    <span>node <b>${esc(d.node)}</b></span>
    <span>memória <b>${d.memoria.rssMb} MB</b> (heap ${d.memoria.heapMb})</span>
    <span>erros na última hora <b>${d.erros.ultimaHora}</b></span>
    <span>log <b>${d.erros.arquivoLinhas}</b> linhas · ${Math.round(d.erros.arquivoBytes / 1024)} KB / ${Math.round(d.erros.rotMaxBytes / 1024)} KB</span>`;

  const p = d.pecas ?? {};
  const pieces = [
    { t: `sse ${p.sse ?? 0}`, cls: (p.sse ?? 0) > 0 ? 'ok' : 'off' },
    { t: `shell ${p.shell ? 'vivo' : 'parado'}`, cls: p.shell ? 'ok' : 'off' },
    { t: `tasks ${p.tasks?.rodando ?? 0} rodando / ${p.tasks?.total ?? 0}`, cls: (p.tasks?.rodando ?? 0) > 0 ? 'warn' : '' },
    ...(p.watcher ?? []).map((w) => ({ t: `watcher ${w.id} ${w.enabled ? 'ligado' : 'off'}`, cls: w.enabled ? 'ok' : 'off' })),
    { t: `orçamento US$ ${(p.orcamento?.spent ?? 0).toFixed(2)} / ${(p.orcamento?.limit ?? 0).toFixed(2)}${p.orcamento?.over ? ' · estourado' : ''}`, cls: p.orcamento?.over ? 'warn' : '' },
    { t: `debug ${p.debug ? 'on' : 'off'}`, cls: 'off' },
  ];
  els.diagPieces.innerHTML = pieces.map((x) => `<span class="diag-piece ${x.cls}">${esc(x.t)}</span>`).join('');

  els.diagCounters.innerHTML = (d.contadores ?? []).length
    ? d.contadores.map((c) => `<div class="diag-counter"><span class="n">${c.n}×</span>
        <span class="sig">${esc(c.sig)}</span></div>`).join('')
    : '<p class="hint">nenhum erro agregado</p>';

  els.diagList.innerHTML = (d.recentes ?? []).length
    ? d.recentes.map((e) => `<div class="diag-item">
        <div class="diag-top"><span class="o diag-top-o">${esc(e.origem)}</span>
          <span>${new Date(e.ts).toLocaleString('pt-BR')}</span>
          ${e.rota ? `<span>${esc(e.rota)}</span>` : ''}</div>
        <div class="diag-msg">${esc(e.mensagem)}</div>
        ${e.stack ? `<div class="stk">${esc(e.stack)}</div>` : ''}
      </div>`).join('')
    : '<p class="hint">nenhum erro registrado</p>';
}

// erro do navegador vai para o servidor (no máximo 1 por minuto por assinatura)
const clientErrSent = new Map();
function reportClientError(mensagem, rota, stack) {
  const msg = String(mensagem ?? 'erro').slice(0, 300);
  const sig = `${rota}|${msg.slice(0, 80)}`;
  const now = Date.now();
  if ((clientErrSent.get(sig) ?? 0) > now - 60_000) return;
  clientErrSent.set(sig, now);
  fetch('/api/diagnostics/client', {
    method: 'POST', headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ mensagem: msg, rota: String(rota ?? location.pathname), stack: stack ? String(stack).slice(0, 800) : undefined }),
  }).catch(() => {});
}

window.addEventListener('error', (e) => reportClientError(e.message, location.pathname, e.error?.stack));
window.addEventListener('unhandledrejection', (e) => {
  const r = e.reason;
  reportClientError(r?.message ?? String(r), location.pathname, r?.stack);
});

// faixa discreta quando houve erro recente
async function checkErrBar() {
  const d = await fetch('/api/diagnostics').then((r) => r.json()).catch(() => null);
  if (!d) return;
  const n = d.erros?.ultimaHora ?? 0;
  els.errBar.classList.toggle('on', n > 0);
  if (n > 0) {
    els.errBar.textContent = `⚠ ${n} erro(s) na última hora — clique para ver o diagnóstico`;
    els.errBar.onclick = () => openDiag();
  }
}

// ---------------------------------------------------------------- busca avançada

function openSearch() {
  els.searchModal.classList.add('on');
  els.searchAgent.innerHTML = '<option value="">qualquer agente</option>';
  for (const a of state.agents) {
    const o = document.createElement('option');
    o.value = a.id;
    o.textContent = a.id;
    els.searchAgent.append(o);
  }
  els.searchInput.focus();
  els.searchInput.select();
  void runSearch();
}

function searchQuery() {
  const scope = els.searchScope.value === 'all' ? 'all' : encodeURIComponent(state.projectId);
  return {
    scope,
    agent: els.searchAgent.value,
    days: els.searchDays.value,
  };
}

function paintSearch(sections) {
  els.searchResults.innerHTML = '';
  let total = 0;

  for (const s of sections) {
    total += s.items.length;
    const group = document.createElement('div');
    group.className = 'sr-group';
    const head = document.createElement('div');
    head.className = 'sr-head';
    head.innerHTML = `${esc(s.title)} <b>${s.items.length}</b>${s.note ? ` · ${esc(s.note)}` : ''}`;
    group.append(head);

    if (!s.items.length) {
      const empty = document.createElement('div');
      empty.className = 'sr-item';
      empty.style.color = '#5d6476';
      empty.style.cursor = 'default';
      empty.textContent = s.empty ?? 'nada aqui';
      group.append(empty);
    }

    for (const it of s.items) {
      const row = document.createElement('div');
      row.className = 'sr-item';
      row.innerHTML = `<span class="meta">${esc(it.meta ?? '')}</span><span class="txt">${esc(it.text)}</span>`;
      row.title = it.text;
      row.onclick = () => { closeSearch(); it.run(); };
      group.append(row);
    }
    els.searchResults.append(group);
  }

  els.searchCount.textContent = total ? `${total} resultado(s)` : '';
  if (!total) {
    els.searchResults.innerHTML = '<p class="hint">nada encontrado com esses filtros</p>';
  }
}

function closeSearch() {
  els.searchModal.classList.remove('on');
}

async function runSearch() {
  const q = els.searchInput.value.trim();
  if (q.length < 2) {
    els.searchResults.innerHTML = '<p class="hint">digite ao menos 2 letras</p>';
    els.searchCount.textContent = '';
    return;
  }

  const { scope, agent, days } = searchQuery();
  const sources = [];
  if (els.searchMsgs.checked) sources.push('msgs');
  if (els.searchFiles.checked) sources.push('files');
  if (els.searchIssues.checked) sources.push('issues');

  els.searchResults.innerHTML = '<p class="hint">buscando…</p>';

  const [msgs, files, issues] = await Promise.all([
    sources.includes('msgs')
      ? fetch(`/api/search?q=${encodeURIComponent(q)}&projectId=${scope}&agent=${encodeURIComponent(agent)}&days=${days}`)
        .then((r) => r.json()).catch(() => ({ hits: [], total: 0 }))
      : Promise.resolve(null),
    sources.includes('files')
      ? fetch(`/api/search/files?q=${encodeURIComponent(q)}&projectId=${scope}`)
        .then((r) => r.json()).catch(() => ({ hits: [] }))
      : Promise.resolve(null),
    sources.includes('issues')
      ? fetch(`/api/github/search?q=${encodeURIComponent(q)}&projectId=${encodeURIComponent(state.projectId)}`)
        .then((r) => r.json()).catch(() => ({ ok: false, items: [] }))
      : Promise.resolve(null),
  ]);

  const sections = [];

  if (msgs) {
    sections.push({
      title: 'mensagens',
      note: msgs.total > msgs.hits.length ? `mostrando ${msgs.hits.length} de ${msgs.total}` : '',
      items: (msgs.hits ?? []).map((h) => ({
        meta: `${h.role === 'user' ? 'você' : h.agentId ?? 'agente'} · ${relTime(h.ts)}`,
        text: h.snippet,
        run: () => openThreadMessage(h.threadId, h.messageId),
      })),
    });
  }

  if (files) {
    sections.push({
      title: 'arquivos',
      items: (files.hits ?? []).map((h) => ({
        meta: h.line ? `linha ${h.line}` : 'nome',
        text: h.path,
        run: () => openFileFromPalette(h.path),
      })),
    });
  }

  if (issues) {
    sections.push({
      title: 'issues',
      note: issues.ok ? '' : (issues.error ?? 'sem repositório do GitHub'),
      items: (issues.items ?? []).map((i) => ({
        meta: `#${i.number} ${i.state.toLowerCase()}`,
        text: i.title,
        run: () => window.open(i.url, '_blank', 'noreferrer'),
      })),
    });
  }

  paintSearch(sections);
}

// ---------------------------------------------------------------- replay

function openReplay(m) {
  const tools = Array.isArray(m.tools) ? m.tools : [];
  const t0 = m.ts;
  const timed = tools.filter((t) => typeof t.ts === 'number');

  const rows = tools.map((t, i) => {
    const { label, detail } = toolParts(t.name, t.input);
    const abs = typeof t.ts === 'number' ? (t.ts - t0) / 1000 : null;
    const delta = typeof t.ts === 'number' && typeof tools[i - 1]?.ts === 'number' ? t.ts - tools[i - 1].ts : null;
    const firstOut = String(t.output ?? '').split('\n').find((l) => l.trim())?.slice(0, 70) ?? '';
    return `<tr>
      <td class="num">${i + 1}</td>
      <td class="num">${abs != null ? `${abs.toFixed(1)}s` : '—'}</td>
      <td class="num">${delta != null ? `+${delta}ms` : ''}</td>
      <td>${esc(label)}</td>
      <td class="detail">${esc(detail)}</td>
      <td class="detail">${firstOut ? esc(firstOut) : '—'}</td>
    </tr>`;
  }).join('');

  // duração: a do fim da run quando existe; senão, do primeiro ao último passo
  const total = m.ms ? `${(m.ms / 1000).toFixed(1)}s`
    : (timed.length >= 2 ? `${((timed.at(-1).ts - t0) / 1000).toFixed(1)}s` : null);
  const tokens = m.usage ? ` · ${kfmt(m.usage.input)} in / ${kfmt(m.usage.output)} out` : '';
  const cost = m.costUsd ? ` · ${money(m.costUsd)}` : '';

  els.replayTitle.textContent = `replay · ${m.agentId ?? '?'} · ${new Date(t0).toLocaleString('pt-BR')}`;
  els.replayBody.innerHTML = `
    <div class="spend-total">
      <span>passos <b>${tools.length}</b></span>
      <span>tempo <b>${total ?? 'n/d'}</b></span>
      <span>texto <b>${m.text ? `${m.text.length} chars` : 'vazio'}</b>${tokens}${cost}</span>
    </div>
    ${timed.length < tools.length ? '<p class="hint">run antiga: os passos não têm horário gravado — a ordem e a saída continuam válidas.</p>' : ''}
    <table class="spend-table">
      <thead><tr><th>#</th><th>tempo</th><th>delta</th><th>passo</th><th>entrada</th><th>saída</th></tr></thead>
      <tbody>${rows || '<tr><td colspan="6">esta resposta não executou ferramentas</td></tr>'}</tbody>
    </table>`;
  els.replayModal.classList.add('on');
}

// ---------------------------------------------------------------- catálogo

async function openCatalog(refresh = false) {
  els.catalogModal.classList.add('on');
  els.catalogBody.innerHTML = '<div class="spend-total">carregando catálogo…</div>';

  const j = await fetch(`/api/models${refresh ? '?refresh=1' : ''}`).then((r) => r.json());
  // o seletor do composer usa a mesma fonte: uma verdade só
  state.catalog = j.catalog ?? [];
  syncModelOptions();
  const groups = (j.catalog ?? []).map((entry) => {
    const rows = (entry.models ?? []).map((m) => `<tr>
        <td>${esc(m.id)}</td>
        <td>${esc(m.label ?? '')}</td>
        <td>${(m.skills ?? []).join(', ')}</td>
        <td class="num">${m.contextK ? `${m.contextK}k` : '—'}</td>
        <td class="num">${m.costTier ?? '-'}</td>
        <td class="num">${(m.efforts ?? []).join('/') || '-'}</td>
        <td class="num">${m.available === false ? '—' : 'ok'}</td>
      </tr>`).join('');

    return `<div style="margin-bottom:18px">
      <div class="spend-total">${iconHTML(entry.kind)}<b>${esc(entry.agent)}</b><span>${esc(entry.kind)}</span><span>estado: ${esc(entry.state)}</span></div>
      <table class="spend-table">
        <thead><tr><th>modelo</th><th>nome</th><th>habilidades</th><th>ctx</th><th>custo</th><th>esforços</th><th>disp.</th></tr></thead>
        <tbody>${rows || '<tr><td colspan="7">sem modelos</td></tr>'}</tbody>
      </table>
    </div>`;
  }).join('');

  els.catalogBody.innerHTML = groups || '<div class="spend-total">catálogo vazio</div>';
}

// ---------------------------------------------------------------- cotas

function fmtReset(ts) {
  if (!ts) return '—';
  const ms = ts - Date.now();
  if (ms <= 0) return 'agora';
  const d = Math.floor(ms / 86_400_000);
  const h = Math.floor((ms % 86_400_000) / 3_600_000);
  const m = Math.floor((ms % 3_600_000) / 60_000);
  if (d > 0) return `${d}d ${h}h`;
  if (h > 0) return `${h}h ${String(m).padStart(2, '0')}m`;
  return `${m}min`;
}

function fmtAbsolute(ts) {
  if (!ts) return '';
  return new Date(ts).toLocaleString('pt-BR', {
    day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit',
  });
}

function renderQuota() {
  const cards = state.agents.map((a) => {
    const rows = [];

    if (a.balanceUsd != null) {
      rows.push(`<div class="qrow">
        <span>saldo da conta</span>
        <div class="qbar"><i style="width:100%"></i></div>
        <b>US$ ${a.balanceUsd.toFixed(2)}</b>
        <span class="reset">—</span>
      </div>`);
    }

    for (const p of a.pools ?? []) {
      const pct = Math.round(p.remainingPct);
      const cls = pct <= 5 ? 'bad' : pct < 25 ? 'warn' : '';
      rows.push(`<div class="qrow">
        <span>${esc(p.pool)}</span>
        <div class="qbar"><i class="${cls}" style="width:${Math.max(2, pct)}%"></i></div>
        <b>${pct}%</b>
        <span class="reset" title="${esc(fmtAbsolute(p.resetsAt))} · reset">${esc(fmtReset(p.resetsAt))}</span>
      </div>`);
    }

    if (a.tokens5h != null) {
      rows.push(`<div class="qrow">
        <span>tokens · 5h</span>
        <div class="qbar"><i style="width:100%"></i></div>
        <b>${fmtTok(a.tokens5h)}</b>
        <span class="reset">${esc(a.plan ?? '—')}</span>
      </div>`);
      rows.push(`<div class="qrow">
        <span>tokens · 7d</span>
        <div class="qbar"><i style="width:100%"></i></div>
        <b>${fmtTok(a.tokens7d ?? 0)}</b>
        <span class="reset">—</span>
      </div>`);
    }

    if (!rows.length) {
      rows.push(`<div class="qrow"><span>sem fonte de cota</span>
        <div class="qbar"><i style="width:0%"></i></div><b>—</b>
        <span class="reset">ao bater limite</span></div>`);
    }

    const loginBtn = a.kind === 'deepseek' ? '' : `<button data-login="${esc(a.id)}">login</button>`;
    const logoutBtn = a.kind === 'deepseek' ? '' : `<button data-logout="${esc(a.id)}">sair</button>`;

    return `<div class="qcard">
      <div class="qhead">${iconHTML(a.kind)}<b>${esc(a.label)}</b>
        <span class="acc">${esc(a.email ?? a.keyPrefix ?? a.kind)}</span>
        <span class="badge ${a.state}">${a.state}</span>
        ${loginBtn}${logoutBtn}
      </div>
      ${rows.join('')}
    </div>`;
  });

  els.quotaBody.innerHTML = cards.join('') || '<div class="spend-total">nada sondado ainda</div>';
  for (const btn of els.quotaBody.querySelectorAll('[data-login]')) {
    btn.onclick = () => loginAccount(btn.dataset.login);
  }
  for (const btn of els.quotaBody.querySelectorAll('[data-logout]')) {
    btn.onclick = () => logoutAccount(btn.dataset.logout);
  }
}

async function logoutAccount(id) {
  if (!confirm(`Deslogar ${id}? Você vai precisar logar de novo depois.`)) return;
  const r = await fetch(`/api/accounts/${id}/logout`, { method: 'POST' });
  const j = await r.json().catch(() => ({}));
  sysLine(j.ok ? `deslogado: ${id}` : `logout falhou: ${j.error ?? j.output ?? r.status}`, !j.ok);
  if (j.ok) void probeQuotas();
}

async function loginAccount(id) {
  const r = await fetch(`/api/accounts/${id}/login`, { method: 'POST' });
  const j = await r.json().catch(() => ({}));
  if (j.ok) sysLine(`janela de login aberta para ${id} — conclua no navegador`);
  else sysLine(`login falhou: ${j.error ?? r.status}`, true);
}

async function openQuota(probe = false) {
  els.quotaModal.classList.add('on');
  renderQuota();
  if (probe) await probeQuotas();
}

async function probeQuotas() {
  els.quotaProbe.disabled = true;
  els.quotaProbe.textContent = 'sondando…';
  try {
    const j = await fetch('/api/quota', { method: 'POST' }).then((r) => r.json());
    if (j.results) {
      const s = await fetch('/api/state').then((r) => r.json());
      state.agents = s.agents;
      renderAgents();
      renderQuota();
      const falhas = j.results.filter((x) => !x.ok);
      if (falhas.length) sysLine(`sem cota: ${falhas.map((f) => `${f.agent} (${f.detail})`).join(', ')}`);
    }
  } catch (e) {
    sysLine(`sondagem falhou: ${e.message}`, true);
  } finally {
    els.quotaProbe.disabled = false;
    els.quotaProbe.textContent = 'sondar agora';
  }
}

// ---------------------------------------------------------------- acesso remoto

function wireCopy(root) {
  for (const b of root.querySelectorAll('[data-copy]')) {
    b.onclick = async () => {
      await copyText(b.dataset.copy);
      const old = b.textContent;
      b.textContent = 'copiado';
      setTimeout(() => { b.textContent = old; }, 1200);
    };
  }
}

function ifaceLabel(name) {
  if (!name) return 'endereço';
  const short = name.replace(/^vEthernet \((.+)\)$/i, '$1').replace(/\s+\d+$/, '').trim();
  return short.length > 13 ? `${short.slice(0, 12)}…` : short;
}

async function openNet() {
  els.netModal.classList.add('on');
  els.netBody.innerHTML = '<p class="hint">lendo…</p>';
  const info = await fetch('/api/net').then((r) => r.json()).catch(() => null);
  if (!info) {
    els.netBody.innerHTML = '<p class="hint net-warn">não consegui ler a configuração de rede</p>';
    return;
  }

  const ro = Boolean(info.readOnly);
  const modeRow = `
    <div class="net-row"><span class="k">modo</span>
      <span class="v ${ro ? 'on' : 'off'}">${ro ? 'somente leitura' : 'acesso completo'}</span>
      <button class="copy" id="netRo">${ro ? 'liberar escrita' : 'travar escrita'}</button></div>`;

  if (!info.remote) {
    els.netBody.innerHTML = `
      <div class="net-row"><span class="k">estado</span><span class="v off">só esta máquina</span><span></span></div>
      <div class="net-row"><span class="k">endereço</span><span class="v">http://127.0.0.1:${info.port}</span>
        <button class="copy" data-copy="http://127.0.0.1:${info.port}">copiar</button></div>
      ${modeRow}
      <p class="net-note">Para abrir no celular, suba o hub escutando na rede — ele exige <b>token</b>
      e imprime o link pronto no terminal:</p>
      <code class="net-cmd">cd hub-agentes
$env:HUB_HOST="0.0.0.0"; node apps/hubd/src/server.ts</code>
      <p class="net-note">O modo <b>somente leitura</b> vale lá: o celular vê conversas, cota e
      tarefas, mas não manda, não roda shell e não commita.</p>`;
    wireCopy(els.netBody);
    wireRemoteMode(ro);
    return;
  }

  const urls = (info.urls ?? []).map((u) => (typeof u === 'string' ? { url: u, name: '' } : u));
  const token = info.token ?? '';
  const pair = urls[0]?.url && token ? `${urls[0].url}/?t=${token}` : '';
  const rows = urls.map((u) => `
    <div class="net-row"><span class="k">${esc(ifaceLabel(u.name))}</span><span class="v">${esc(u.url)}</span>
      <button class="copy" data-copy="${esc(u.url)}">copiar</button></div>`).join('');

  els.netBody.innerHTML = `
    <div class="net-row"><span class="k">estado</span><span class="v on">aberto na rede</span>
      <span class="net-badge">token ativo</span></div>
    <div class="net-row"><span class="k">escuta</span><span class="v">${esc(info.host)}:${info.port}</span><span></span></div>
    ${rows}
    ${modeRow}
    <div class="net-row"><span class="k">token</span>
      <span class="v">${token ? esc(token) : '•••••• (veja state/token.txt)'}</span>
      ${token ? `<button class="copy" data-copy="${esc(token)}">copiar</button>` : '<span></span>'}</div>
    ${pair ? `<div class="net-row"><span class="k">link direto</span><span class="v">${esc(pair)}</span>
      <button class="copy" data-copy="${esc(pair)}">copiar</button></div>` : ''}
    <p class="net-note net-warn">Quem tiver este link entra no hub — e o hub executa comandos nesta máquina.
    Use só em <b>rede confiável</b> e feche (Ctrl+C) quando não precisar.</p>
    <p class="net-note">No celular, abra o <b>link direto</b> uma vez: o hub guarda um cookie por 30 dias e
    você não digita o token de novo. O endereço IP pode mudar quando o roteador reinicia.</p>`;
  wireCopy(els.netBody);
  wireRemoteMode(ro);
}

function wireRemoteMode(current) {
  const btn = document.getElementById('netRo');
  if (!btn) return;
  btn.onclick = async () => {
    const r = await fetch('/api/remote-mode', {
      method: 'POST', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ readOnly: !current }),
    });
    if (!r.ok) return sysLine('não consegui mudar o modo', true);
    await openNet();
    const s = await fetch(`/api/state?projectId=${encodeURIComponent(state.projectId)}`).then((x) => x.json());
    applyState(s);
  };
}

// ---------------------------------------------------------------- gastos

async function openSpend() {
  els.spendModal.classList.add('on');
  await loadSpend(els.spendRange.value);
}

async function loadSpend(range) {
  const [u, m] = await Promise.all([
    fetch(`/api/usage?range=${range}`).then((r) => r.json()),
    fetch(`/api/metrics?range=${range}`).then((r) => r.json()).catch(() => null),
  ]);
  state.eta = { ...state.eta, ...(u.eta ?? {}) };

  const kindOf = (id) => state.agents.find((a) => a.id === id)?.kind;
  const costCell = (a) => {
    if (a.unknownCost >= a.runs) return 'n/d';
    // DeepSeek não devolve USD: o número vem de tabela de preço do adapter
    const mark = kindOf(a.agent) === 'deepseek' ? '†' : '';
    return `${mark}${money(a.costUsd)}${a.unknownCost ? ' *' : ''}`;
  };

  const rows = (u.byAgent ?? []).map((a) => `<tr>
      <td>${esc(a.agent)}</td><td class="num">${a.runs}</td><td class="num">${a.input}</td>
      <td class="num">${a.output}</td><td class="num">${costCell(a)}${
        a.estimatedUsd > 0 && a.unknownCost >= a.runs ? ` <span class="hint">(${money(a.estimatedUsd)}†)</span>` : ''
      }</td><td class="num">${a.errors}</td>
    </tr>`).join('');

  const anyUnknown = (u.byAgent ?? []).some((a) => a.unknownCost > 0);
  const anyEstimated = (u.byAgent ?? []).some((a) => kindOf(a.agent) === 'deepseek' && a.unknownCost < a.runs);

  // desempenho
  const perfRows = (m?.byAgent ?? []).map((a) => `<tr>
      <td>${esc(a.agent)}</td><td class="num">${a.runs}</td>
      <td class="num">${a.p50}ms</td><td class="num">${a.p95}ms</td>
      <td class="num">${a.errors}${a.runs ? ` (${Math.round((a.errors / a.runs) * 100)}%)` : ''}</td>
    </tr>`).join('');

  const daily = m?.daily ?? [];
  const maxRuns = Math.max(1, ...daily.map((d) => d.runs));
  const bars = daily.map((d) => {
    const h = Math.max(2, Math.round((d.runs / maxRuns) * 100));
    const label = `${d.day} · ${d.runs} runs · ${money(d.costUsd)}${d.errors ? ` · ${d.errors} erro(s)` : ''}`;
    return `<i style="height:${h}%" title="${esc(label)}" class="${d.errors ? 'bad' : ''}${d.runs ? '' : ' zero'}"></i>`;
  }).join('');

  const today = daily.at(-1)?.costUsd ?? 0;
  const budget = state.budget ?? 0;
  const pct = budget > 0 ? Math.min(100, Math.round((today / budget) * 100)) : 0;

  els.spendBody.innerHTML = `
    <div class="spend-total">
      <span>runs <b>${u.total.runs}</b></span>
      <span>in <b>${u.total.input}</b></span>
      <span>out <b>${u.total.output}</b></span>
      <span>medido <b>${money(u.total.costUsd)}</b></span>
      ${u.total.estimatedUsd > 0 ? `<span>estimado <b>${money(u.total.estimatedUsd)}†</b></span>` : ''}
      <span>erros <b>${u.total.errors}</b></span>
    </div>
    <table class="spend-table">
      <thead><tr><th>agente</th><th>runs</th><th>in</th><th>out</th><th>custo</th><th>erros</th></tr></thead>
      <tbody>${rows || '<tr><td colspan="6">sem dados no período</td></tr>'}</tbody>
    </table>
    ${(anyUnknown || anyEstimated) ? '<p class="hint" style="margin:8px 0 0">n/d = o provedor não informa custo (Codex e agy). '
      + 'Quando só parte das runs não informa, o valor aparece com <b>*</b>. '
      + '<b>†</b> = estimado por tabela de preço (DeepSeek); Claude devolve USD direto.</p>' : ''}

    <div class="budget-row">
      <span>orçamento diário</span>
      <input id="budgetInput" type="number" min="0" step="0.5" value="${budget || 0}" />
      <button class="btn-mini" id="budgetSave">salvar</button>
      <span class="hint">hoje: <b>${money(today)}</b>${budget ? ` de ${money(budget)} (${pct}%)` : ' — sem teto'}</span>
    </div>

    <div class="spend-total" style="margin:18px 0 10px">
      <span>p50 <b>${m?.total?.p50 ?? 0}ms</b></span>
      <span>p95 <b>${m?.total?.p95 ?? 0}ms</b></span>
      <span>erros <b>${m?.total?.errors ?? 0}/${m?.total?.runs ?? 0}</b></span>
    </div>
    <table class="spend-table">
      <thead><tr><th>agente</th><th>runs</th><th>p50</th><th>p95</th><th>erros</th></tr></thead>
      <tbody>${perfRows || '<tr><td colspan="5">sem runs no período</td></tr>'}</tbody>
    </table>
    <div class="spark">${bars}</div>
    <p class="hint" style="margin:6px 0 0">últimos 14 dias · runs por dia</p>`;

  const save = async () => {
    const value = Number(document.getElementById('budgetInput').value) || 0;
    const r = await fetch('/api/budget', {
      method: 'POST', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ dailyUsd: value }),
    });
    if (!r.ok) return sysLine('não consegui salvar o orçamento', true);
    state.budget = value;
    await loadSpend(range);
  };
  document.getElementById('budgetSave').onclick = save;
  document.getElementById('budgetInput').onkeydown = (e) => { if (e.key === 'Enter') save(); };
}

// ---------------------------------------------------------------- somente leitura
// Celular em modo somente leitura: some a possibilidade de escrever, em vez de
// deixar o usuário tomar 403 depois de digitar.
// O service worker é o que torna o HUB instalável como app (Edge/Chrome).
// Falha calada: modo privado ou origem sem contexto seguro não registram.
function registerServiceWorker() {
  if (!('serviceWorker' in navigator)) return;
  navigator.serviceWorker.register('/sw.js').catch(() => {});
}

function applyRemoteLock() {
  const locked = Boolean(state.remote?.isRemote && state.remote?.readOnly);
  state.locked = locked;
  els.prompt.disabled = locked;
  els.send.disabled = locked;
  els.attachBtn.disabled = locked;
  els.prompt.placeholder = locked
    ? 'somente leitura neste dispositivo'
    : 'Pergunte, delegue, peça código… (cole um caminho de pasta)';
  for (const b of [els.shellBtn, els.gitBtn, els.compareBtn, els.refresh, els.newThread, els.policyBtn, els.newProjectBtn]) {
    if (b) b.disabled = locked;
  }
}

// ---------------------------------------------------------------- eventos

function onEvent(e) {
  switch (e.type) {
    case 'agents':
      state.agents = e.agents;
      renderAgents();
      break;

    case 'tasks':
      state.tasks = e.tasks;
      renderTasks();
      break;

    case 'task.created':
    case 'task.updated':
      upsertTask(e.task);
      break;

    case 'message':
      if (e.threadId && state.threadId && e.threadId !== state.threadId) { state.threadId = e.threadId; els.thread.innerHTML = ''; }
      if (e.thread) { state.threadId = e.thread.id; els.title.textContent = e.thread.title; }
      addMessage(e.message, true);
      if (e.message?.role === 'assistant') state.lastAssistantId = e.message.id;
      {
        const known = state.threads.find((x) => x.id === e.threadId);
        if (known) { known.count = (known.count ?? 0) + 1; renderThreads(); }
        else if (e.thread) upsertThread({ ...e.thread, count: 1 });
      }
      break;

    case 'thread.reload':
      if (e.thread) {
        state.threadId = e.thread.id;
        els.thread.innerHTML = '';
        for (const m of e.thread.messages) addMessage(m);
        scroll(true);
      }
      break;

    case 'shell.out':
      if (e.id === state.shellId) {
        // PTY manda pedaços crus (o shell ecoa e desenha o prompt); pipe manda linha
        const texto = ansiToHtml(e.line);
        shellWrite(e.raw ? texto : `${texto}\n`, e.err ? 'shell-err' : '', true);
      }
      break;

    case 'shell.prompt':
      if (e.id === state.shellSessionId || e.id === state.shellId) {
        els.shellCwd.textContent = e.cwd;
        // com PTY o próprio shell já desenha o prompt: não duplica
        if (!e.pty) shellWrite(ansiToHtml(`\x1b[90mPS ${e.cwd}>\x1b[0m `), 'shell-prompt', true);
      }
      break;

    case 'shell.end':
      if (e.id === state.shellId) {
        shellWrite(`\n${e.timedOut ? '[timeout]' : `[saiu ${e.code}]`} · ${e.ms}ms\n`, 'shell-end');
        state.shellId = null;
      }
      if (e.session && e.id === state.shellSessionId) state.shellSessionId = null;
      break;

    case 'thread.deleted':
      state.threads = state.threads.filter((t) => t.id !== e.threadId);
      renderThreads();
      break;

    case 'thread.updated': {
      const t = state.threads.find((x) => x.id === e.threadId);
      if (t) {
        if (e.title) t.title = e.title;
        if (typeof e.pinned === 'boolean') t.pinned = e.pinned;
        if (typeof e.archived === 'boolean') t.archived = e.archived;
      }
      if (state.threadId === e.threadId && e.title) els.title.textContent = e.title;
      renderThreads();
      break;
    }

    case 'thread.created':
      upsertThread(e.thread);
      break;

    case 'delta': {
      // saída ao vivo no card da task (o card mostra o que o agente está escrevendo)
      if (e.threadId) liveSet(e.threadId, e.text);
      const wrap = byMid(e.messageId);
      const node = wrap?.querySelector('.bubble');
      if (node) {
        if (node.classList.contains('ghost')) {
          node.classList.remove('ghost');
          node.textContent = '';
          const run = wrap.querySelector('.step.running');
          if (run) setStepState(run, 'done');
        }
        node.textContent += e.text;
        scroll();
      }
      break;
    }

    case 'tool': {
      if (e.threadId) liveSet(e.threadId, '', `▸ ${e.name}`);
      const wrap = byMid(e.messageId);
      const { label, detail } = toolParts(e.name, e.input);
      addStep(wrap, label, detail, 'running', e.output);
      break;
    }

    case 'thought': {
      const wrap = byMid(e.messageId ?? state.lastAssistantId);
      const lbl = wrap?.querySelector('.step.running .lbl');
      if (lbl && lbl.textContent !== 'pensando…') lbl.textContent = 'pensando…';
      break;
    }

    case 'run.start':
      setRunning(true);
      state.active = e.agentId;
      state.activeRunId = e.runId;
      renderAgents();
      els.routeTag.textContent = e.modelLabel ?? e.model ?? e.agentId;
      {
        const wrap = byMid(e.messageId ?? state.lastAssistantId);
        const mdl = wrap?.querySelector('.head .mdl');
        if (mdl && (e.modelLabel || e.model)) mdl.textContent = e.modelLabel ?? e.model;
      }
      beginLive(byMid(e.messageId ?? state.lastAssistantId), e.agentId);
      startEta(e.agentId, els.kindSel.value);
      break;

    case 'run.end': {
      const wrap = byMid(e.messageId ?? state.lastAssistantId) ?? [...document.querySelectorAll('.msg')].at(-1);
      if (wrap && !wrap.classList.contains('user')) {
        if (!e.ok) wrap.classList.add('err');
        endLive(wrap);

        const bubble = wrap.querySelector('.bubble');
        if (bubble && bubble.classList.contains('ghost')) {
          bubble.classList.remove('ghost');
          bubble.textContent = e.ok ? '' : (e.text || `sem resposta (${e.reason ?? 'erro'})`);
          if (!e.ok) bubble.classList.add('ghost');
        }

        const body = wrap.querySelector('.body') ?? wrap;
        const meta = document.createElement('div');
        meta.className = 'meta';
        meta.textContent = metaLine(e);
        body.append(meta);
      }
      state.stats.cost += e.costUsd ?? 0;
      state.stats.out += e.usage?.output ?? 0;
      state.stats.runs += 1;
      renderStats();
      setRunning(false);
      drainQueue();
      notifyRunEnd(e);
      break;
    }

    case 'failover':
      sysLine(`limite em ${e.from} — trocando para ${e.to}${e.resetAt ? ` (volta ${new Date(e.resetAt).toLocaleString('pt-BR')})` : ''}`);
      break;

    case 'no-agents': {
      const when = e.recoveryAt ? new Date(e.recoveryAt).toLocaleString('pt-BR') : 'quando a cota voltar';
      const detail = (e.agents ?? []).map((a) => `${a.id}: ${a.state}${a.until ? ` (${humanUntil(a.until)})` : ''}`).join(' · ');
      sysLine(`nenhum agente disponível — próxima recuperação ${when}. ${detail}`, true);
      setRunning(false);
      drainQueue();
      break;
    }

    case 'warn':
      sysLine(`${e.kind}: ${e.message}`);
      break;

    default:
      break;
  }
}

function metaLine(e) {
  const parts = [];
  if (e.ms != null) parts.push(e.ms < 60_000 ? `${(e.ms / 1000).toFixed(1)}s` : `${(e.ms / 60_000).toFixed(1)}min`);
  if (e.usage?.output) parts.push(`out ${e.usage.output}`);
  if (e.usage?.input) parts.push(`in ${e.usage.input}`);
  if (e.costUsd != null) parts.push(money(e.costUsd));
  if (!e.ok) parts.push(e.reason ?? 'erro');
  return parts.join('  ·  ');
}

function connect() {
  const es = new EventSource('/api/stream');
  es.onopen = () => { els.conn.textContent = 'online'; els.conn.className = 'conn on'; };
  es.onerror = () => { els.conn.textContent = 'offline'; els.conn.className = 'conn off'; };
  es.onmessage = (ev) => { try { onEvent(JSON.parse(ev.data)); } catch { /* ignora */ } };
}

// ---------------------------------------------------------------- dropdown próprio
// O <select> nativo abre com popup branco no Windows e ignora o tema. Este
// componente esconde o select real (fonte da verdade) e desenha o menu.

function enhanceSelect(sel, dir = 'up') {
  if (!sel || sel.dataset.enhanced) return;

  const wrap = document.createElement('div');
  wrap.className = `cs${dir === 'down' ? ' down' : ''}`;

  const btn = document.createElement('button');
  btn.type = 'button';
  btn.className = 'cs-btn';

  const menu = document.createElement('div');
  menu.className = 'cs-menu';

  sel.parentNode.insertBefore(wrap, sel);
  wrap.append(btn, menu, sel);
  sel.classList.add('native-hidden');
  sel.dataset.enhanced = '1';

  const sync = () => {
    const opt = sel.selectedOptions[0];
    btn.textContent = opt?.textContent ?? '—';
    btn.disabled = sel.disabled;
    btn.classList.toggle('hot', sel.classList.contains('hot'));
    btn.title = opt?.textContent ?? '';
  };

  const close = () => wrap.classList.remove('open');

  const open = () => {
    menu.innerHTML = '';
    for (const o of sel.options) {
      const item = document.createElement('button');
      item.type = 'button';
      item.className = `cs-item${o.value === sel.value ? ' active' : ''}`;
      item.textContent = o.textContent;
      item.onclick = (ev) => {
        ev.stopPropagation();
        sel.value = o.value;
        sel.dispatchEvent(new Event('change', { bubbles: true }));
        sync();
        close();
      };
      menu.append(item);
    }
    wrap.classList.add('open');
  };

  btn.onclick = (e) => {
    e.stopPropagation();
    if (sel.disabled) return;
    if (wrap.classList.contains('open')) close();
    else open();
  };

  document.addEventListener('click', (e) => { if (!wrap.contains(e.target)) close(); });
  document.addEventListener('keydown', (e) => { if (e.key === 'Escape') close(); });

  new MutationObserver(sync).observe(sel, {
    childList: true, subtree: true, attributes: true, attributeFilter: ['disabled', 'class'],
  });

  sel._sync = sync;
  sync();
}

// ---------------------------------------------------------------- boot

function applyState(s) {
  state.agents = s.agents;
  state.tasks = s.tasks ?? [];
  state.threads = s.threads ?? [];
  state.projects = s.projects ?? [];
  state.policy = s.policy ?? state.policy;
  state.budget = Number(s.budget ?? 0);
  state.remote = s.remote ?? state.remote;
  state.projectId = s.project?.id ?? state.projectId;
  state.threadId = s.thread?.id ?? null;
  state.repoMode = Boolean(s.project?.repoMode);
  state.stats = computeStats(s.thread);

  els.title.textContent = s.thread?.title ?? 'Nova conversa';
  paintQuotaRing();
  // papéis do projeto alimentam as menções (@revisor) do composer
  fetch(`/api/roles?projectId=${encodeURIComponent(state.projectId ?? '')}`)
    .then((r) => r.json())
    .then((j) => { state.roles = j.roles ?? []; })
    .catch(() => { state.roles = []; });
  els.projBranch.textContent = s.project?.repoMode ? (s.project.baseBranch ?? 'main') : 'sem git';
  els.repoNote.textContent = s.project?.repoMode ? 'worktree por task' : 'sem git';

  els.projectSel.innerHTML = '';
  for (const p of state.projects) {
    const o = document.createElement('option');
    o.value = p.id;
    o.textContent = p.name;
    els.projectSel.append(o);
  }
  if (state.projectId) els.projectSel.value = state.projectId;
  els.projectSel._sync?.();

  fillSelects(s.agents, Object.keys(KIND_LABEL));
  for (const sel of [els.agentSel, els.modelSel, els.effortSel, els.accessSel, els.kindSel]) sel._sync?.();
  applyRemoteLock();
  renderAgents();
  renderTasks();
  renderThreads();
  renderStats();
  renderQuota();

  els.thread.innerHTML = '';
  if (s.thread?.messages?.length) {
    for (const m of s.thread.messages) addMessage(m);
    scroll(true);
  } else {
    els.thread.innerHTML = '<div class="empty"><div class="big">Um projeto, cinco agentes.</div>Escolha modelo e esforço ali embaixo.<br>Pedido de código roda em <b>worktree isolado</b>.</div>';
  }
}

async function switchProject(id) {
  const s = await fetch(`/api/state?projectId=${encodeURIComponent(id)}`).then((r) => r.json());
  applyState(s);
  toggleRail(false);
}

// ---------------------------------------------------------------- política (builder)

const EFFORTS = [['', 'esforço padrão'], ['low', 'low'], ['medium', 'medium'], ['high', 'high'], ['max', 'max']];

function policySelect(options, value) {
  const s = document.createElement('select');
  s.className = 'chip';
  for (const [v, label] of options) {
    const o = document.createElement('option');
    o.value = v;
    o.textContent = label;
    s.append(o);
  }
  s.value = value ?? options[0]?.[0] ?? '';
  return s;
}

function renumberPolicy() {
  [...els.policyRows.children].forEach((row, i) => {
    const idx = row.querySelector('.idx');
    if (idx) idx.textContent = String(i + 1);
  });
}

function addPolicyRow(step = {}) {
  const row = document.createElement('div');
  row.className = 'policy-row';

  const idx = document.createElement('span');
  idx.className = 'idx';

  const agentSel = policySelect(state.agents.map((a) => [a.id, a.label]), step.agent);
  const modelSel = document.createElement('select');
  modelSel.className = 'chip';
  const effortSel = policySelect(EFFORTS, step.effort ?? '');

  const fillModels = () => {
    const agent = state.agents.find((a) => a.id === agentSel.value);
    const list = agent?.models?.length ? agent.models : (agent?.model ? [agent.model] : []);
    modelSel.innerHTML = '';
    const d = document.createElement('option');
    d.value = '';
    d.textContent = 'modelo padrão';
    modelSel.append(d);
    for (const m of list) {
      const o = document.createElement('option');
      o.value = m;
      o.textContent = m;
      modelSel.append(o);
    }
    modelSel.value = step.model ?? '';
    modelSel._sync?.();
  };
  fillModels();
  agentSel.addEventListener('change', fillModels);

  const actions = document.createElement('div');
  actions.className = 'move';
  const up = document.createElement('button');
  up.className = 'mv'; up.type = 'button'; up.textContent = '↑'; up.title = 'subir';
  const down = document.createElement('button');
  down.className = 'mv'; down.type = 'button'; down.textContent = '↓'; down.title = 'descer';
  const rm = document.createElement('button');
  rm.className = 'rm'; rm.type = 'button'; rm.textContent = '✕'; rm.title = 'remover';
  actions.append(up, down, rm);

  up.onclick = () => {
    const prev = row.previousElementSibling;
    if (prev) { els.policyRows.insertBefore(row, prev); renumberPolicy(); }
  };
  down.onclick = () => {
    const next = row.nextElementSibling;
    if (next) { els.policyRows.insertBefore(next, row); renumberPolicy(); }
  };
  rm.onclick = () => { row.remove(); renumberPolicy(); };

  row.append(idx, agentSel, modelSel, effortSel, actions);
  els.policyRows.append(row);

  enhanceSelect(agentSel, 'down');
  enhanceSelect(modelSel, 'down');
  enhanceSelect(effortSel, 'down');
  renumberPolicy();
  return row;
}

function renderPolicy(sequence) {
  els.policyRows.innerHTML = '';
  const list = sequence?.length ? sequence : [];
  for (const step of list) addPolicyRow(step);
  if (!list.length) addPolicyRow({});
  els.policyHint.textContent = els.policyMode.value === 'sequence'
    ? 'o hub tenta na ordem acima, pulando quem estiver sem cota'
    : 'o hub escolhe sozinho por habilidade e custo';
}

function openPolicy() {
  els.policyModal.classList.add('on');
  els.policyMode.value = state.policy?.mode ?? 'auto';
  els.policyMode._sync?.();
  renderPolicy(state.policy?.sequence ?? []);
}

async function savePolicy() {
  const sequence = [...els.policyRows.children].map((row) => {
    const sels = row.querySelectorAll('select');
    const agent = sels[0]?.value;
    const model = sels[1]?.value;
    const effort = sels[2]?.value;
    return agent ? { agent, model: model || undefined, effort: effort || undefined } : null;
  }).filter(Boolean);

  const r = await fetch('/api/policy', {
    method: 'PUT',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ mode: els.policyMode.value, sequence }),
  });
  const j = await r.json().catch(() => ({}));
  if (j.ok) {
    state.policy = j.policy;
    sysLine(`política salva: ${j.policy.mode}${j.policy.sequence?.length ? ` · ${j.policy.sequence.length} passos` : ''}`);
    els.policyModal.classList.remove('on');
  } else {
    sysLine(`falha ao salvar: ${j.error ?? r.status}`, true);
  }
}

async function createProject() {
  const name = els.projectName.value.trim();
  if (!name) return sysLine('dê um nome ao projeto', true);
  const r = await fetch('/api/projects', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ name, root: els.projectRoot.value.trim() || undefined }),
  });
  const j = await r.json().catch(() => ({}));
  if (!j.ok) return sysLine(`criar projeto falhou: ${j.error ?? r.status}`, true);

  sysLine(`projeto criado: ${j.project.name} (${j.project.repoMode ? 'git' : 'sem git'})`);
  els.projectModal.classList.remove('on');
  els.projectName.value = '';
  els.projectRoot.value = '';
  await switchProject(j.project.id);
}

async function boot() {  setUi(uiNow());
  registerServiceWorker();
  const s = await fetch('/api/state').then((r) => r.json());
  els.port.textContent = `:${s.port}`;
  applyState(s);
  void checkErrBar();

  // ETA histórico (não bloqueia a UI)
  fetch('/api/usage?range=all').then((r) => r.json()).then((u) => { state.eta = u.eta ?? {}; }).catch(() => {});

  // catálogo medido: o seletor de modelo reflete o que a conta aceita hoje
  fetch('/api/models').then((r) => r.json())
    .then((j) => { state.catalog = j.catalog ?? []; syncModelOptions(); })
    .catch(() => {});

  connect();
}

els.send.onclick = submit;
els.prompt.addEventListener('keydown', (e) => {
  if (mentionsTeclado(e)) return;
  if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); submit(); }
});
els.prompt.addEventListener('input', () => {
  els.prompt.style.height = 'auto';
  els.prompt.style.height = `${Math.min(els.prompt.scrollHeight, 170)}px`;

  // @ abre a lista de agentes e papéis
  const pos = els.prompt.selectionStart ?? 0;
  const antes = els.prompt.value.slice(0, pos);
  const m = antes.match(/@([\w-]*)$/);
  if (m) abrirMentions(m[1]); else fecharMentions();
});
els.prompt.addEventListener('blur', () => setTimeout(fecharMentions, 120));
els.agentSel.onchange = syncModelOptions;
els.cancel.onclick = cancelRun;
els.refresh.onclick = () => openQuota(true);
els.quotaClose.onclick = () => els.quotaModal.classList.remove('on');
els.qring.onclick = () => openQuota(true);
els.quotaProbe.onclick = () => probeQuotas();
els.newThread.onclick = newThread;
els.filesBtn.onclick = openFiles;
els.filesClose.onclick = () => {
  if (state.editingFile && els.fileEditor.value !== state.fileContent
      && !confirm('Descartar as alterações não salvas?')) return;
  setEditingFile(false);
  els.filesModal.classList.remove('on');
};
els.fileEdit.onclick = () => (state.editingFile ? saveFile() : setEditingFile(true));
els.gitBtn.onclick = openGit;
els.gitClose.onclick = () => els.gitModal.classList.remove('on');
els.gitRefresh.onclick = () => refreshGit();
els.ghPrs.onclick = () => loadGithub('pr');
els.ghIssues.onclick = () => loadGithub('issue');
els.watchAgent.onchange = saveWatch;
els.watchTick.onclick = async () => {
  els.watchTick.disabled = true;
  els.watchInfo.textContent = 'verificando PRs…';
  els.watchInfo.style.color = '#8d94a6';
  const r = await fetch('/api/watch/tick', { method: 'POST' }).then((x) => x.json()).catch(() => ({}));
  els.watchTick.disabled = false;
  if (!r.ok) { els.watchInfo.textContent = r.error ?? 'falhou'; els.watchInfo.style.color = 'var(--bad)'; return; }
  els.watchInfo.textContent = `${r.scanned} PR(s) · ${r.commented} comentário(s)` +
    (r.notes?.length ? ` · ${r.notes.join(' · ')}` : '');
  els.watchInfo.style.color = r.commented ? 'var(--ok)' : '#8d94a6';
};
els.ghCreate.onclick = async () => {
  const title = els.ghTitle.value.trim();
  if (!title) { els.gitNote.textContent = 'escreva o título da issue'; els.gitNote.style.color = 'var(--warn)'; return; }
  els.gitNote.textContent = 'criando issue…';
  els.gitNote.style.color = '#8d94a6';
  const r = await fetch('/api/github/issue', {
    method: 'POST', headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ title, projectId: state.projectId }),
  });
  const j = await r.json().catch(() => ({}));
  if (!j.ok) {
    els.gitNote.textContent = `falhou: ${j.error ?? r.status}`;
    els.gitNote.style.color = 'var(--bad)';
    return;
  }
  els.gitNote.textContent = `issue criada: ${j.url}`;
  els.gitNote.style.color = 'var(--ok)';
  els.ghTitle.value = '';
  await loadGithub('issue');
};
els.gitStageAll.onclick = () => gitAction('/api/git/stage', {});
els.gitCommit.onclick = async () => {
  const message = els.gitMsg.value.trim();
  if (!message) { els.gitNote.textContent = 'escreva a mensagem do commit'; els.gitNote.style.color = 'var(--warn)'; return; }
  const staged = [...document.querySelectorAll('.git-file.staged')].length;
  if (!staged && !confirm('Nada no stage — commitar tudo que mudou?')) return;
  els.gitNote.textContent = 'commitando…';
  els.gitNote.style.color = '#8d94a6';
  const j = await gitAction('/api/git/commit', { message });
  if (j.ok) els.gitMsg.value = '';
};
els.gitPush.onclick = async () => {
  if (!confirm('Empurrar os commits para o remote?')) return;
  els.gitNote.textContent = 'empurrando…';
  els.gitNote.style.color = '#8d94a6';
  await gitAction('/api/git/push', {});
};
els.shellBtn.onclick = openShell;
els.shellClose.onclick = () => els.shellModal.classList.remove('on');
els.shellStop.onclick = async () => {
  if (state.shellSessionId) {
    await fetch('/api/shell/session/stop', { method: 'POST' });
    state.shellId = null;
    state.shellSessionId = null;
    shellWrite('[sessão encerrada]\n', 'shell-end');
    return;
  }
  if (!state.shellId) return;
  await fetch(`/api/shell/${state.shellId}/cancel`, { method: 'POST' });
};
els.shellInput.onkeydown = (e) => {
  if (e.key === 'Enter') {
    e.preventDefault();
    runShell(els.shellInput.value);
  } else if (e.key === 'c' && e.ctrlKey) {
    // Ctrl+C: sem TTY é reiniciar a sessão no mesmo diretório
    e.preventDefault();
    void interruptShell();
  } else if (e.key === 'ArrowUp') {
    e.preventDefault();
    if (!state.shellHistory.length) return;
    state.shellPos = Math.max(0, state.shellPos - 1);
    els.shellInput.value = state.shellHistory[state.shellPos] ?? '';
  } else if (e.key === 'ArrowDown') {
    e.preventDefault();
    state.shellPos = Math.min(state.shellHistory.length, state.shellPos + 1);
    els.shellInput.value = state.shellHistory[state.shellPos] ?? '';
  }
};
els.paletteInput.oninput = () => { state.palIndex = 0; renderPalette(); };
els.paletteInput.onkeydown = (e) => {
  if (e.key === 'ArrowDown') {
    e.preventDefault();
    state.palIndex = Math.min(state.palItems.length - 1, state.palIndex + 1);
    renderPalette();
  } else if (e.key === 'ArrowUp') {
    e.preventDefault();
    state.palIndex = Math.max(0, state.palIndex - 1);
    renderPalette();
  } else if (e.key === 'Enter') {
    e.preventDefault();
    runPalette(state.palIndex);
  } else if (e.key === 'Escape') {
    e.preventDefault();
    closePalette();
  }
};
els.palette.onclick = (e) => { if (e.target === els.palette) closePalette(); };
els.compareBtn.onclick = openCompare;
els.compareClose.onclick = () => els.compareModal.classList.remove('on');
els.compareRun.onclick = runCompare;
els.replayClose.onclick = () => els.replayModal.classList.remove('on');
els.searchClose.onclick = closeSearch;
els.prCloseBtn.onclick = () => els.prModal.classList.remove('on');
els.prCommentBtn.onclick = async () => {
  const body = els.prComment.value.trim();
  if (!body) { els.prNote.textContent = 'escreva o comentário primeiro'; els.prNote.style.color = 'var(--warn)'; return; }
  const j = await prAction('comment', { body }, 'comentado');
  if (j.ok) els.prComment.value = '';
};
els.prApproveBtn.onclick = async () => {
  if (!confirm('Aprovar este PR?\n\nO GitHub recusa aprovação no próprio PR — use "comentar" nesse caso.')) return;
  await prAction('review', { event: 'approve', body: els.prComment.value.trim() }, 'aprovado');
};
els.prCheckoutBtn.onclick = () => prAction('checkout', {}, 'checkout em');
els.prCleanupBtn.onclick = () => prAction('cleanup', {}, 'checkout removido');
els.prMergeBtn.onclick = async () => {
  const method = els.prMethod.value;
  if (!confirm(`Mergear o PR #${state.prNumber} com ${method}?\n\nIsso altera a branch base no GitHub e apaga a branch do PR.`)) return;
  els.prMergeBtn.disabled = true;
  els.prNote.textContent = 'mergeando…';
  els.prNote.style.color = '#8d94a6';
  const r = await fetch(`/api/github/pr/${state.prNumber}/merge`, {
    method: 'POST', headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ projectId: state.projectId, method, deleteBranch: true }),
  });
  const j = await r.json().catch(() => ({}));
  if (!j.ok) {
    els.prNote.textContent = `merge recusado: ${j.error ?? r.status}`;
    els.prNote.style.color = 'var(--bad)';
    els.prMergeBtn.disabled = false;
    return;
  }
  els.prNote.textContent = `merge feito (${j.method}) — ${j.url}`;
  els.prNote.style.color = 'var(--ok)';
  await openPr(state.prNumber);
};
els.prAskBtn.onclick = async () => {
  const agentId = els.prAgent.value;
  if (!agentId) { els.prNote.textContent = 'nenhum agente disponível'; els.prNote.style.color = 'var(--warn)'; return; }
  const post = els.prPost.checked;
  if (post && !confirm(`Pedir revisão ao ${agentId} e POSTAR o parecer como comentário no PR #${state.prNumber}?`)) return;

  els.prAskBtn.disabled = true;
  els.prAskBtn.textContent = 'revisando…';
  els.prNote.textContent = `${agentId} está lendo o diff… (pode levar um minuto)`;
  els.prNote.style.color = '#8d94a6';

  const r = await fetch(`/api/github/pr/${state.prNumber}/ask-agent`, {
    method: 'POST', headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ projectId: state.projectId, agentId, post }),
  });
  const j = await r.json().catch(() => ({}));

  els.prAskBtn.disabled = false;
  els.prAskBtn.textContent = 'revisar';

  if (!j.ok) {
    els.prNote.textContent = `revisão falhou: ${j.error ?? r.status}`;
    els.prNote.style.color = 'var(--bad)';
    return;
  }
  els.prReviewOut.hidden = false;
  els.prReviewOut.textContent = j.text;
  const cost = j.costKnown === false ? 'n/d' : money(j.costUsd ?? 0);
  els.prNote.textContent = `${j.agent} · ${(j.ms / 1000).toFixed(1)}s · ${cost}${j.posted ? ' · comentário publicado' : ''}`;
  els.prNote.style.color = 'var(--ok)';
};
let searchTimer = null;
const scheduleSearch = () => {
  clearTimeout(searchTimer);
  searchTimer = setTimeout(() => { void runSearch(); }, 250);
};
els.searchInput.oninput = scheduleSearch;
for (const el of [els.searchScope, els.searchAgent, els.searchDays, els.searchMsgs, els.searchFiles, els.searchIssues]) {
  el.onchange = scheduleSearch;
}els.fileEditor.oninput = () => {
  els.fileDirty.textContent = els.fileEditor.value === state.fileContent ? '' : '• alterado';
};
els.fileEditor.onkeydown = (e) => {
  if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 's') {
    e.preventDefault();
    saveFile();
  }
  if (e.key === 'Escape') {
    e.preventDefault();
    setEditingFile(false);
  }
};
els.spendBtn.onclick = openSpend;
els.spendClose.onclick = () => els.spendModal.classList.remove('on');
els.spendRange.onchange = () => loadSpend(els.spendRange.value);
els.catalogBtn.onclick = () => openCatalog(false);
els.catalogRefresh.onclick = () => openCatalog(true);
els.catalogClose.onclick = () => els.catalogModal.classList.remove('on');
els.modalClose.onclick = () => els.modal.classList.remove('on');
els.attachBtn.onclick = () => els.fileInput.click();
els.fileInput.onchange = async () => {
  const files = [...els.fileInput.files];
  els.fileInput.value = '';
  if (files.length) await uploadFiles(files);
};
els.projectSel.onchange = () => switchProject(els.projectSel.value);
enhanceSelect(els.projectSel, 'down');
for (const s of [els.agentSel, els.modelSel, els.effortSel, els.accessSel, els.kindSel, els.spendRange, els.policyMode]) {
  enhanceSelect(s, 'up');
}
els.policyBtn.onclick = openPolicy;
els.policySave.onclick = savePolicy;
els.policyClose.onclick = () => els.policyModal.classList.remove('on');
els.policyAdd.onclick = () => addPolicyRow({});
els.policyMode.onchange = () => renderPolicy([...els.policyRows.children].map((row) => {
  const sels = row.querySelectorAll('select');
  return { agent: sels[0]?.value, model: sels[1]?.value || undefined, effort: sels[2]?.value || undefined };
}));
els.newProjectBtn.onclick = () => { els.projectModal.classList.add('on'); loadMaestro(); };
els.projectCreate.onclick = createProject;
els.projectClose.onclick = () => els.projectModal.classList.remove('on');
els.maestroSave.onclick = saveMaestro;
els.helpBtn.onclick = () => els.helpModal.classList.add('on');
els.helpClose.onclick = () => els.helpModal.classList.remove('on');
els.zoomIn.onclick = () => nudgeUi(1);
els.zoomOut.onclick = () => nudgeUi(-1);
els.zoomReset.onclick = () => setUi(1);
els.netBtn.onclick = openNet;
els.netClose.onclick = () => els.netModal.classList.remove('on');
els.railBtn.onclick = () => toggleRail();
els.railBack.onclick = () => toggleRail(false);
els.threadFind.onclick = () => toggleThreadFilter();els.exportBtn.onclick = () => {
  if (!state.threadId) return sysLine('nenhuma conversa aberta', true);
  window.location.href = `/api/threads/${state.threadId}/export`;
};
els.threadFilter.oninput = () => { state.threadFilter = els.threadFilter.value; renderThreads(); };
els.threadFilter.onkeydown = (e) => {
  if (e.key === 'Escape') {
    e.preventDefault();
    els.threadFilter.value = '';
    state.threadFilter = '';
    toggleThreadFilter(false);
    renderThreads();
  }
};
document.addEventListener('keydown', (e) => {
  const tag = (e.target?.tagName ?? '').toLowerCase();
  const typing = tag === 'input' || tag === 'textarea' || e.target?.isContentEditable;

  if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') {
    e.preventDefault();
    openPalette();
    return;
  }
  if ((e.ctrlKey || e.metaKey) && e.key === '`') {
    e.preventDefault();
    openShell();
    return;
  }
  if ((e.ctrlKey || e.metaKey) && e.shiftKey && e.key.toLowerCase() === 'f') {
    e.preventDefault();
    openSearch();
    return;
  }

  if (e.key === '/' && !typing) {
    e.preventDefault();
    toggleThreadFilter(true);
  }
  if (e.key === 'Escape') {
    if (els.palette.classList.contains('on')) {
      e.preventDefault();
      closePalette();
      return;
    }
    const open = [...document.querySelectorAll('.modal.on')];
    if (open.length) {
      e.preventDefault();
      open.at(-1).classList.remove('on');
      return;
    }
    if (!els.threadFilterBox.hidden) return; // o próprio filtro trata o Esc
    toggleRail(false);
  }
  if ((e.key === 'n' || e.key === 'N') && !typing && !e.ctrlKey && !e.metaKey && !e.altKey) {
    e.preventDefault();
    newThread();
  }
});

window.addEventListener('focus', () => { document.title = 'HUB'; });
document.addEventListener('visibilitychange', () => { if (!document.hidden) document.title = 'HUB'; });
window.addEventListener('resize', () => {
  applyCompact(uiNow());
  syncThreadScroll();
});
for (const m of [els.modal, els.filesModal, els.spendModal, els.catalogModal, els.quotaModal, els.policyModal, els.projectModal, els.helpModal, els.netModal, els.gitModal, els.compareModal, els.replayModal, els.searchModal, els.prModal, els.diagModal]) {
  m.addEventListener('click', (e) => { if (e.target === m) m.classList.remove('on'); });
}
els.diagClose.onclick = () => els.diagModal.classList.remove('on');
els.moreBtn.onclick = () => document.body.classList.toggle('menu-open');
els.diagCopy.onclick = async () => {
  const payload = { gerado: new Date().toISOString(), url: location.href, diagnostico: diagSnapshot };
  try {
    await navigator.clipboard.writeText(JSON.stringify(payload, null, 2));
    els.diagCopy.textContent = 'copiado';
  } catch {
    els.diagCopy.textContent = 'sem permissão';
  }
  setTimeout(() => { els.diagCopy.textContent = 'copiar'; }, 1500);
};

boot();

