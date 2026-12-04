import { buildPlan } from './planner.js';
import { sanitize, plainToHtml, toMarkdown } from './richtext.js';

const $ = (id) => document.getElementById(id);
const FIELDS = ['text', 'hours', 'minutes', 'countdown', 'cpm', 'typos', 'formatting', 'toEnd'];
const PILL = { countdown: 'Odpočet', running: 'Píše se', paused: 'Pozastaveno', done: 'Hotovo' };
let isDocs = false;

const getField = (k) => (k === 'text' ? $(k).innerHTML : $(k).type === 'checkbox' ? $(k).checked : $(k).value);
function setField(k, value) {
  // Older versions stored plain text from a textarea.
  if (k === 'text') $(k).innerHTML = /^\s*</.test(value) ? sanitize(value) : plainToHtml(value);
  else if ($(k).type === 'checkbox') $(k).checked = value;
  else $(k).value = value;
}

function fmt(ms) {
  const s = Math.max(0, Math.round(ms / 1000));
  if (s < 60) return `${s} s`;
  const m = Math.round(s / 60);
  if (m < 60) return `${m} min`;
  const h = Math.floor(m / 60), r = m % 60;
  return r ? `${h} h ${r} min` : `${h} h`;
}

function readForm() {
  const h = Number($('hours').value) || 0;
  const m = Number($('minutes').value) || 0;
  return {
    text: toMarkdown($('text'), isDocs && $('formatting').checked),
    durationMs: (h * 60 + m) * 60000,
    cpm: Number($('cpm').value),
    typoRate: Number($('typos').value) / 100,
    formatting: isDocs && $('formatting').checked,
    toEnd: isDocs && $('toEnd').checked,
    countdown: Math.max(0, Math.round(Number($('countdown').value) || 0)),
  };
}

function show(el, text) {
  el.textContent = text || '';
  el.hidden = !text;
}

// --- form ---

let previewTimer;
function onFormChange() {
  const form = Object.fromEntries(FIELDS.map((k) => [k, getField(k)]));
  chrome.storage.local.set({ form });
  updateLabels();
  clearTimeout(previewTimer);
  previewTimer = setTimeout(updatePreview, 200);
}

const clock = (ms) => new Date(ms).toLocaleTimeString('cs-CZ', { hour: '2-digit', minute: '2-digit' });

function markPreset() {
  const total = (Number($('hours').value) || 0) * 60 + (Number($('minutes').value) || 0);
  for (const b of document.querySelectorAll('#presets button')) b.setAttribute('aria-pressed', String(+b.dataset.min === total));
}

function updateLabels() {
  const cpm = Number($('cpm').value);
  $('cpmLabel').textContent = `${cpm} zn./min · ~${Math.round(cpm / 6)} slov/min`;
  markPreset();
  const t = Number($('typos').value);
  $('typosLabel').textContent = t ? `asi ${t} % slov` : 'vypnuto';
}

// Plan preview: when it types and when it rests, plus what makes it look human.
function drawTimeline(p, startAt) {
  const N = 60, counts = new Array(N).fill(0);
  for (const [t, ch] of p.actions) if (!ch.startsWith('cmd:')) counts[Math.min(N - 1, Math.floor((t / p.totalMs) * N))]++;
  const max = Math.max(...counts, 1);
  $('timeline').replaceChildren(...counts.map((c) => {
    const bar = document.createElement('i');
    bar.style.height = c ? `${Math.max(12, (c / max) * 100)}%` : '0';
    return bar;
  }));
  $('tlStart').textContent = clock(startAt);
  $('tlEnd').textContent = clock(startAt + p.totalMs);
}

function fact(text) {
  const li = document.createElement('li');
  li.textContent = text;
  return li;
}

function updatePreview() {
  const f = readForm();
  show($('error'), '');
  markPreset();
  const ok = f.text && f.durationMs >= 60000;
  $('preview').hidden = !ok;
  $('endAt').textContent = '';
  if (!f.text) return show($('warn'), '');
  if (!ok) return show($('warn'), 'Nastav dobu psaní aspoň na 1 minutu.');

  const p = buildPlan(f.text, f);
  const startAt = Date.now() + f.countdown * 1000;
  $('endAt').textContent = `hotovo kolem ${clock(startAt + p.totalMs)}`;
  $('stats').textContent = `${p.words.toLocaleString('cs-CZ')} slov · ${p.paragraphGaps + 1} odst.`;
  drawTimeline(p, startAt);
  $('facts').replaceChildren(
    fact(`Samotné psaní zabere ~${fmt(p.typingMs)}, zbytek jsou pauzy.`),
    fact(`Rychlost se mění podle vět: ~${Math.round(p.cpm * 0.35)}–${Math.round(p.cpm * 1.8)} zn./min.`),
    fact(p.paragraphGaps
      ? `Nejdelší pauzy po odstavcích (${p.paragraphGaps}×), kratší po větách.`
      : 'Text má jeden odstavec, pauzy budou po větách.'),
    fact(p.breaks ? `Přestávky mezi větami: ${p.breaks}×.` : 'Na přestávky mezi větami je text krátký.'),
    ...(p.typos ? [fact(`Překlepy s opravou: ${p.typos}×.`)] : []),
  );
  show($('warn'), p.tooFast
    ? `Na tuhle dobu je text dlouhý, psát se bude rychleji (~${Math.round(p.cpm)} zn./min).` +
      (p.cpm > 900 ? ' To už nebude vypadat přirozeně, prodluž dobu.' : '')
    : '');
}

async function startTyping() {
  const f = readForm();
  if (!f.text) return show($('error'), 'Nejdřív vlož text.');
  if (f.durationMs < 60000) return show($('error'), 'Doba psaní musí být aspoň 1 minuta.');
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  if (!tab) return show($('error'), 'Nenašel jsem aktivní záložku.');
  const res = await chrome.runtime.sendMessage({ cmd: 'start', ...f, tabId: tab.id });
  if (res?.error) return show($('error'), res.error);
  render(res);
}

// --- running state ---

function render(st) {
  if (!st || st.error) return;
  const busy = st.status !== 'idle';
  $('formView').hidden = busy;
  $('runView').hidden = !busy;
  show($('pill'), PILL[st.status]);
  if (!busy) return;

  $('bigStatus').textContent = {
    countdown: `Začínám za ${st.countdownLeft} s – klikni do pole`,
    running: st.waitingUntil
      ? `Čekám – pokračuju v ${clock(st.waitingUntil)}`
      : st.paragraph.total > 1 ? `Píšu – odstavec ${st.paragraph.current} z ${st.paragraph.total}` : 'Píšu…',
    paused: 'Pozastaveno',
    done: 'Hotovo ✓',
  }[st.status];

  const pct = st.status === 'done' ? 100 : Math.floor(st.progress * 100);
  $('barFill').style.width = `${pct}%`;
  $('pct').textContent = `${pct} % napsáno`;

  const left = st.totalMs - st.elapsed;
  let eta = '';
  if (st.status !== 'done') {
    eta = `zbývá ~${fmt(left)}`;
    if (st.status === 'running') eta += ` · konec ~${clock(Date.now() + left)}`;
  }
  $('eta').textContent = eta;
  show($('runMsg'), st.message);

  $('pauseBtn').hidden = !(st.status === 'running' || st.status === 'countdown');
  $('resumeBtn').hidden = st.status !== 'paused';
  $('stopBtn').hidden = st.status === 'done';
  $('newBtn').hidden = st.status !== 'done';
}

async function command(cmd) {
  const res = await chrome.runtime.sendMessage({ cmd });
  if (res?.error) show($('runMsg'), res.error);
  else render(res);
}

async function refresh() {
  try {
    render(await chrome.runtime.sendMessage({ cmd: 'status' }));
  } catch {}
}

// Unpacked extensions can't update themselves, so at least say when GitHub has a newer version.
const REPO = 'rehorektomas1/psaci-stroj';
async function checkUpdate() {
  try {
    const r = await fetch(`https://raw.githubusercontent.com/${REPO}/main/manifest.json`, { cache: 'no-store' });
    const latest = (await r.json()).version;
    const num = (v) => v.split('.').reduce((a, n) => a * 1000 + +n, 0);
    if (num(latest) <= num(chrome.runtime.getManifest().version)) return;
    $('update').textContent = `Nová verze ${latest} – jak aktualizovat`;
    $('update').href = `https://github.com/${REPO}#aktualizace`;
    $('update').hidden = false;
  } catch {} // offline or repo unreachable: just don't show anything
}

// --- init ---

(async () => {
  const { form } = await chrome.storage.local.get('form');
  if (form) for (const k of FIELDS) if (form[k] != null) setField(k, form[k]);
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  isDocs = /^https:\/\/docs\.google\.com\/document\//.test(tab?.url || '');
  $('docsBox').hidden = !isDocs;
  $('ver').textContent = 'v' + chrome.runtime.getManifest().version;
  checkUpdate();
  updateLabels();
  updatePreview();
  for (const k of FIELDS) $(k).addEventListener('input', onFormChange);
  for (const b of document.querySelectorAll('#presets button')) {
    b.addEventListener('click', () => {
      $('hours').value = Math.floor(b.dataset.min / 60);
      $('minutes').value = b.dataset.min % 60;
      onFormChange();
    });
  }

  $('text').addEventListener('paste', (e) => {
    e.preventDefault();
    const html = e.clipboardData.getData('text/html');
    const clean = html ? sanitize(html) : plainToHtml(e.clipboardData.getData('text/plain'));
    document.execCommand('insertHTML', false, clean);
  });
  for (const b of document.querySelectorAll('#toolbar button')) {
    b.addEventListener('mousedown', (e) => e.preventDefault()); // keep the selection in the editor
    b.addEventListener('click', () => { document.execCommand(b.dataset.cmd, false, b.dataset.arg); onFormChange(); });
  }
  $('formatting').addEventListener('change', updatePreview);

  $('startBtn').addEventListener('click', startTyping);
  $('pauseBtn').addEventListener('click', () => command('pause'));
  $('resumeBtn').addEventListener('click', () => command('resume'));
  $('newBtn').addEventListener('click', () => command('stop'));
  $('stopBtn').addEventListener('click', () => {
    if (confirm('Opravdu zastavit? Rozepsaný postup se ztratí (už napsaný text zůstane).')) command('stop');
  });

  await refresh();
  setInterval(refresh, 500);
})();
