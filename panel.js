// Small status panel in the bottom-right corner of the tab that is being typed into.
// It reads the snapshot background.js keeps in storage, so it also works while paused.
(async () => {
  let myTab;
  try { myTab = await chrome.runtime.sendMessage({ cmd: 'whoami' }); } catch { return; }

  const host = document.createElement('div');
  host.style.cssText = 'all:initial;position:fixed;right:16px;bottom:16px;z-index:2147483647';
  const root = host.attachShadow({ mode: 'closed' });
  root.innerHTML = `<style>
    .box{font:13px/1.4 system-ui,-apple-system,sans-serif;width:260px;padding:12px 14px;border-radius:12px;
      background:#fbfaf7;color:#1d1d1b;border:1px solid #e4e1da;box-shadow:0 6px 24px rgba(0,0,0,.18)}
    @media (prefers-color-scheme:dark){.box{background:#1b1b1a;color:#ecebe7;border-color:#34332f}}
    .top{display:flex;justify-content:space-between;align-items:center;font-weight:650;margin-bottom:6px}
    .x{background:none;border:0;color:inherit;opacity:.6;cursor:pointer;font-size:16px;padding:0 2px}
    .bar{height:6px;border-radius:9px;background:rgba(127,127,127,.25);overflow:hidden;margin:6px 0}
    .fill{height:100%;background:#2f8f5f;transition:width .4s}
    .meta{display:flex;justify-content:space-between;opacity:.7;font-size:12px}
    .msg{margin-top:8px;padding:6px 8px;border-radius:8px;background:#fff4e0;color:#8a5300;font-size:12px}
    .btn{margin-top:8px;width:100%;padding:6px;border-radius:8px;border:1px solid #2f8f5f;background:#2f8f5f;color:#fff;font:inherit;font-weight:600;cursor:pointer}
    .btn.alt{background:transparent;color:inherit;border-color:rgba(127,127,127,.4)}
    [hidden]{display:none!important}
  </style>
  <div class="box" role="status" aria-live="polite">
    <div class="top"><span id="title"></span><button class="x" id="close" title="Skrýt">×</button></div>
    <div id="line"></div>
    <div class="bar"><div class="fill" id="fill"></div></div>
    <div class="meta"><span id="pct"></span><span id="eta"></span></div>
    <div class="msg" id="msg" hidden></div>
    <button class="btn alt" id="pause">Pauza (⌥⇧P)</button>
    <button class="btn" id="resume">Pokračovat</button>
  </div>`;
  const $ = (id) => root.getElementById(id);

  let snap = null, hiddenByUser = false;
  // mousedown would move the cursor out of the document, which pauses typing.
  for (const b of root.querySelectorAll('button')) b.addEventListener('mousedown', (e) => e.preventDefault());
  $('close').onclick = () => { hiddenByUser = true; host.remove(); };
  $('pause').onclick = () => chrome.runtime.sendMessage({ cmd: 'pause' });
  $('resume').onclick = () => chrome.runtime.sendMessage({ cmd: 'resume' });

  const fmt = (ms) => {
    const s = Math.max(0, Math.round(ms / 1000));
    if (s < 60) return `${s} s`;
    const m = Math.round(s / 60);
    if (m < 60) return `${m} min`;
    return m % 60 ? `${Math.floor(m / 60)} h ${m % 60} min` : `${m / 60} h`;
  };
  const clock = (ms) => new Date(ms).toLocaleTimeString('cs-CZ', { hour: '2-digit', minute: '2-digit' });

  function render() {
    const st = snap;
    if (!st || st.tabId !== myTab || st.status === 'idle' || hiddenByUser) return host.remove();
    if (!host.isConnected) document.documentElement.appendChild(host);
    const running = st.status === 'running';
    const elapsed = running ? Math.min(st.elapsed + Date.now() - st.at, st.totalMs) : st.elapsed;
    const left = st.totalMs - elapsed;
    const countdown = Math.max(0, st.countdownLeft - Math.floor((Date.now() - st.at) / 1000));
    const para = st.paragraph.total > 1 ? `Odstavec ${st.paragraph.current} z ${st.paragraph.total}` : '';
    $('title').textContent = { countdown: '⏳ Odpočet', running: st.waitingUntil ? '☕ Čekám' : '⌨️ Píšu', paused: '⏸ Pozastaveno', done: '✓ Hotovo' }[st.status];
    $('line').textContent = {
      countdown: `Začínám za ${countdown} s – klikni do textu`,
      running: st.waitingUntil ? `Pauza, pokračuju v ${clock(st.waitingUntil)} (za ${fmt(st.waitingUntil - Date.now())})` : para || 'Píšu text…',
      paused: para,
      done: 'Text je napsaný.',
    }[st.status];
    const pct = st.status === 'done' ? 100 : Math.floor(st.progress * 100);
    $('fill').style.width = pct + '%';
    $('pct').textContent = `${pct} % napsáno`;
    $('eta').textContent = st.status === 'done' ? '' : running ? `konec ~${clock(Date.now() + left)}` : `zbývá ~${fmt(left)}`;
    $('msg').textContent = st.message || '';
    $('msg').hidden = !st.message;
    $('pause').hidden = !(running || st.status === 'countdown');
    $('resume').hidden = st.status !== 'paused';
  }

  snap = (await chrome.storage.local.get('panel')).panel;
  chrome.storage.onChanged.addListener((ch) => {
    if (!ch.panel) return;
    snap = ch.panel.newValue;
    if (snap?.status === 'countdown' || snap?.status === 'idle') hiddenByUser = false; // a new run shows it again
    render();
  });
  render();
  setInterval(render, 1000);
})();
