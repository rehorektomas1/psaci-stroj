// Runs the typing plan. Keystrokes are sent through the Chrome DevTools protocol
// (chrome.debugger), so the page sees real key events – this works in plain text fields,
// rich editors and Google Docs alike, and keeps going when the tab is in the background.

import { buildPlan, paragraphProgress } from './planner.js';

const PROTOCOL = '1.3';
const IDLE = { status: 'idle', tabId: null, idx: 0, elapsed: 0, totalMs: 0, countdown: 5, countdownLeft: 0, message: '', toEnd: false };
const FOCUS_MSG = {
  nofocus: 'Kurzor není v poli, kam se má psát. Klikni do něj (v Google Docs do textu dokumentu) a dej Pokračovat.',
  offline: 'Jsi offline, Google Docs by text nemusel uložit. Až budeš online, dej Pokračovat.',
};
const LONG_WAIT_MS = 20000;
const isMac = chrome.runtime.getPlatformInfo().then((info) => info.os === 'mac');

let S = { ...IDLE };
let plan = [];
let token = 0;          // bumped on every pause/stop so stale loops exit
let virtualStart = 0;   // Date.now() at which plan time 0 happened (shifted by pauses)
let attached = false;

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const send = (method, params = {}) => chrome.debugger.sendCommand({ tabId: S.tabId }, method, params);
// `panel` is a small snapshot for the on-page status panel (panel.js).
const save = () => chrome.storage.local.set({ state: S, panel: { ...status(), tabId: S.tabId, at: Date.now() } });

const ready = (async () => {
  const data = await chrome.storage.local.get(['state', 'plan']);
  if (data.state) S = data.state;
  plan = data.plan || [];
  // The worker was restarted mid-run – the loop is gone, so let the user resume.
  if (S.status === 'running' || S.status === 'countdown') {
    S.status = 'paused';
    S.message = 'Psaní se přerušilo. Klikni do pole a dej Pokračovat.';
    await save();
  }
  badge();
})();

chrome.runtime.onMessage.addListener((msg, sender, reply) => {
  if (msg.cmd === 'whoami') return reply(sender.tab?.id);
  ready.then(() => handle(msg)).then(reply, (e) => reply({ error: e.message }));
  return true;
});

chrome.commands.onCommand.addListener(async (cmd) => {
  if (cmd !== 'toggle-pause') return;
  await ready;
  if (S.status === 'running' || S.status === 'countdown') await pause();
  else if (S.status === 'paused') await resume().catch(() => {});
});

chrome.debugger.onDetach.addListener((source, reason) => {
  if (source.tabId !== S.tabId || !attached) return;
  attached = false;
  pause(reason === 'canceled_by_user'
    ? 'Lišta ladění byla zavřena – psaní je pozastavené.'
    : 'Záložka se zavřela nebo odpojila – psaní je pozastavené.');
});

async function handle(msg) {
  switch (msg.cmd) {
    case 'start': await start(msg); break;
    case 'pause': await pause(); break;
    case 'resume': await resume(); break;
    case 'stop': await stop(); break;
  }
  return status();
}

function status() {
  const elapsed = S.status === 'running' ? Math.min(Date.now() - virtualStart, S.totalMs) : S.elapsed;
  // During a long pause (e.g. after a paragraph) tell the popup when typing continues.
  const next = plan[S.idx];
  const waitingUntil = S.status === 'running' && next && next[0] - elapsed > LONG_WAIT_MS
    ? virtualStart + next[0] : null;
  return {
    waitingUntil,
    paragraph: paragraphProgress(plan, S.idx),
    status: S.status,
    progress: plan.length ? S.idx / plan.length : 0,
    elapsed,
    totalMs: S.totalMs,
    countdownLeft: S.countdownLeft,
    message: S.message,
  };
}

async function start({ text, durationMs, cpm, typoRate, formatting, toEnd, countdown, tabId }) {
  await stop();
  const result = buildPlan(text, { durationMs, cpm, typoRate, formatting });
  if (!result.actions.length) throw new Error('Není co psát.');
  plan = result.actions;
  S = { ...IDLE, tabId, totalMs: result.totalMs, countdown, toEnd: Boolean(toEnd), status: 'paused' };
  try {
    await attach();
  } catch (e) {
    S = { ...IDLE };
    plan = [];
    await save();
    throw e;
  }
  await chrome.storage.local.set({ plan });
  chrome.tabs.update(tabId, { autoDiscardable: false }).catch(() => {});
  countdownThenRun();
}

async function pause(message = '') {
  if (S.status !== 'running' && S.status !== 'countdown') return;
  token++;
  if (S.status === 'running') {
    S.elapsed = Math.min(Date.now() - virtualStart, plan[S.idx]?.[0] ?? S.totalMs);
  }
  S.status = 'paused';
  S.message = message;
  S.countdownLeft = 0;
  chrome.power.releaseKeepAwake();
  badge();
  await save();
  await detach();
}

async function resume() {
  if (S.status !== 'paused') return;
  try {
    await attach();
  } catch (e) {
    S.message = e.message;
    await save();
    throw e;
  }
  countdownThenRun();
}

async function stop() {
  token++;
  const tabId = S.tabId;
  chrome.power.releaseKeepAwake();
  await detach();
  if (tabId != null) chrome.tabs.update(tabId, { autoDiscardable: true }).catch(() => {});
  S = { ...IDLE };
  plan = [];
  await chrome.storage.local.remove('plan');
  await save();
  badge();
}

async function countdownThenRun() {
  const my = ++token;
  S.status = 'countdown';
  S.message = '';
  for (let s = S.countdown; s > 0; s--) {
    S.countdownLeft = s;
    badge();
    save();
    await sleep(1000);
    if (my !== token) return;
  }
  S.countdownLeft = 0;
  let state = await focusState();
  if (state === 'nofocus') {
    // In Google Docs the cursor can be put back into the text without a click.
    await refocusDocs();
    state = await focusState();
  }
  if (my !== token) return;
  if (state !== 'ok') return pause(FOCUS_MSG[state]);
  S.status = 'running';
  virtualStart = Date.now() - S.elapsed;
  // 'display' also keeps the screen saver and the lock screen away while typing.
  chrome.power.requestKeepAwake('display');
  badge();
  save();
  run(my);
}

async function run(my) {
  const st = S;
  let goToEnd = st.toEnd;
  while (st.idx < plan.length) {
    const [t, ch] = plan[st.idx];
    const wait = virtualStart + t - Date.now();
    if (wait > 0) {
      if (wait > LONG_WAIT_MS) goToEnd = st.toEnd;
      // Sleep in chunks; each storage write also keeps the service worker alive.
      await sleep(Math.min(wait, 15000));
      if (my !== token) return;
      st.elapsed = Date.now() - virtualStart;
      save();
      badge();
      continue;
    }
    // Way behind schedule (the computer slept) – carry on instead of typing a burst.
    if (wait < -5000) virtualStart -= wait;
    // Checked before every key, so nothing lands in the document title or a comment.
    const state = await focusState();
    if (my !== token) return;
    if (state !== 'ok') return pause(FOCUS_MSG[state]);
    try {
      // The cursor may have been moved during the wait – go back to the end of the document.
      if (goToEnd) await typeKey('cmd:end');
      goToEnd = false;
      await typeKey(ch);
    } catch (e) {
      if (my === token) await pause('Psaní selhalo: ' + e.message);
      return;
    }
    // Count the key even if a pause came in meanwhile – it was already typed.
    st.idx++;
    if (st.status === 'running') st.elapsed = Date.now() - virtualStart;
    if (st === S) save();
    if (my !== token) return;
  }
  S.status = 'done';
  S.elapsed = S.totalMs;
  chrome.power.releaseKeepAwake();
  badge();
  await save();
  await detach();
  chrome.tabs.update(S.tabId, { autoDiscardable: true }).catch(() => {});
}

// --- debugger ---

function friendly(e) {
  const m = e?.message || String(e);
  if (/Another debugger/i.test(m)) return 'K záložce je už připojený jiný debugger (třeba otevřené DevTools). Zavři je a zkus to znovu.';
  if (/Cannot access|cannot be attached|chrome:\/\/|chrome-extension/i.test(m)) return 'Na téhle stránce Chrome psaní nedovolí. Otevři stránku s textovým polem.';
  if (/No tab with/i.test(m)) return 'Záložka už neexistuje.';
  return m;
}

async function attach() {
  if (attached) return;
  try {
    await chrome.debugger.attach({ tabId: S.tabId }, PROTOCOL);
  } catch (e) {
    // Maybe our own session survived a worker restart – drop it and try once more.
    try {
      await chrome.debugger.detach({ tabId: S.tabId }).catch(() => {});
      await chrome.debugger.attach({ tabId: S.tabId }, PROTOCOL);
    } catch (e2) {
      throw new Error(friendly(e2));
    }
  }
  attached = true;
  // Lets the page accept keys even when its window isn't focused.
  try { await send('Emulation.setFocusEmulationEnabled', { enabled: true }); } catch {}
}

async function detach() {
  if (!attached) return;
  attached = false;
  try { await chrome.debugger.detach({ tabId: S.tabId }); } catch {}
}

const DOCS_INPUT = `document.querySelector('.docs-texteventtarget-iframe')`;

const FOCUS_CHECK = `(() => {
  if (!navigator.onLine) return 'offline';
  // Google Docs takes keys through this hidden iframe; anything else focused there is the
  // document title, a comment or a dialog, which must not get the text.
  const docs = ${DOCS_INPUT};
  if (docs) return document.activeElement === docs ? 'ok' : 'nofocus';
  return isEditable() ? 'ok' : 'nofocus';

  function isEditable() {
  let el = document.activeElement;
  while (el && el.tagName === 'IFRAME') {
    try { el = el.contentDocument.activeElement; } catch (e) { return true; }
  }
  if (!el) return false;
  if (el.isContentEditable) return true;
  if (el.tagName === 'TEXTAREA') return !el.readOnly && !el.disabled;
  if (el.tagName === 'INPUT') return /^(text|search|email|url|tel|password|number)$/i.test(el.type) && !el.readOnly && !el.disabled;
  return false;
  }
})()`;

const DOCS_REFOCUS = `(() => {
  const docs = ${DOCS_INPUT};
  if (!docs) return;
  docs.focus();
  const inner = docs.contentDocument;
  (inner?.querySelector('[contenteditable="true"]') || inner?.body)?.focus();
})()`;

async function focusState() {
  try {
    const r = await send('Runtime.evaluate', { expression: FOCUS_CHECK, returnByValue: true });
    return r?.result?.value === 'ok' || r?.result?.value === 'offline' ? r.result.value : 'nofocus';
  } catch {
    return 'nofocus';
  }
}

async function refocusDocs() {
  try { await send('Runtime.evaluate', { expression: DOCS_REFOCUS }); } catch {}
}

function keyCode(ch) {
  let vk = 0, code;
  if (/^[a-z]$/i.test(ch)) { vk = ch.toUpperCase().charCodeAt(0); code = 'Key' + ch.toUpperCase(); }
  else if (/^\d$/.test(ch)) { vk = ch.charCodeAt(0); code = 'Digit' + ch; }
  else if (ch === ' ') { vk = 32; code = 'Space'; }
  return code ? { code, windowsVirtualKeyCode: vk, nativeVirtualKeyCode: vk } : {};
}

async function press(params, downType = 'keyDown') {
  await send('Input.dispatchKeyEvent', { type: downType, ...params });
  const { text, unmodifiedText, ...up } = params;
  await send('Input.dispatchKeyEvent', { type: 'keyUp', ...up });
}

// Google Docs keyboard shortcuts: [Shift, Alt, key, code, virtual key code]
const DOCS_SHORTCUTS = {
  'cmd:bold': [0, 0, 'b', 'KeyB', 66],
  'cmd:italic': [0, 0, 'i', 'KeyI', 73],
  'cmd:bullets': [1, 0, '*', 'Digit8', 56],
  'cmd:numbers': [1, 0, '&', 'Digit7', 55],
  ...Object.fromEntries([0, 1, 2, 3, 4, 5, 6].map((n) => [`cmd:h${n}`, [0, 1, String(n), `Digit${n}`, 48 + n]])),
};

async function sendShortcut(ch) {
  const mac = await isMac;
  const primary = mac ? 4 : 2; // Cmd on Mac, Ctrl elsewhere
  if (ch === 'cmd:end') {
    const [key, code, vk] = mac ? ['ArrowDown', 'ArrowDown', 40] : ['End', 'End', 35];
    return press({ key, code, windowsVirtualKeyCode: vk, nativeVirtualKeyCode: vk, modifiers: primary }, 'rawKeyDown');
  }
  const [shift, alt, key, code, vk] = DOCS_SHORTCUTS[ch];
  const modifiers = primary | (shift ? 8 : 0) | (alt ? 1 : 0);
  return press({ key, code, windowsVirtualKeyCode: vk, nativeVirtualKeyCode: vk, modifiers }, 'rawKeyDown');
}

function typeKey(ch) {
  if (ch.startsWith('cmd:')) return sendShortcut(ch);
  if (ch === '\b') return press({ key: 'Backspace', code: 'Backspace', windowsVirtualKeyCode: 8, nativeVirtualKeyCode: 8 }, 'rawKeyDown');
  if (ch === '\n') return press({ key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 13, nativeVirtualKeyCode: 13, text: '\r', unmodifiedText: '\r' });
  // A real Tab key would move focus out of the field.
  if (ch === '\t') return send('Input.insertText', { text: '\t' });
  return press({ key: ch, text: ch, unmodifiedText: ch, ...keyCode(ch) });
}

// --- badge ---

function badge() {
  const pct = plan.length ? Math.floor((S.idx / plan.length) * 100) : 0;
  const [text, color] = {
    countdown: [String(S.countdownLeft), '#e8890c'],
    running: [pct + '%', '#1f9d55'],
    paused: ['II', '#6b7280'],
    done: ['✓', '#1f9d55'],
  }[S.status] || ['', '#000000'];
  chrome.action.setBadgeText({ text });
  chrome.action.setBadgeBackgroundColor({ color });
}
