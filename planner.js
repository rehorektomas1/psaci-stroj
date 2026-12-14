// Builds a typing plan: a list of [timeMs, char] pairs, where char '\b' means Backspace.
// Keystrokes inside words keep a realistic speed; the remaining time is spread into pauses
// at word boundaries – the biggest after paragraphs, then after sentences, then after commas.

const QWERTZ = ['qwertzuiop', 'asdfghjkl', 'yxcvbnm'];
const ROW_SHIFT = [0, 0.25, 0.75];

const NEIGHBORS = (() => {
  const pos = {};
  QWERTZ.forEach((row, r) => [...row].forEach((k, c) => { pos[k] = [r, c + ROW_SHIFT[r]]; }));
  const out = {};
  for (const a in pos) {
    out[a] = Object.keys(pos).filter(
      (b) => b !== a && Math.hypot(pos[a][0] - pos[b][0], pos[a][1] - pos[b][1]) < 1.3,
    );
  }
  return out;
})();

const DIACRITICS = {
  'á': 'a', 'č': 'c', 'ď': 'd', 'é': 'e', 'ě': 'e', 'í': 'i', 'ň': 'n', 'ó': 'o', 'ř': 'r',
  'š': 's', 'ť': 't', 'ú': 'u', 'ů': 'u', 'ý': 'y', 'ž': 'z', 'ä': 'a', 'ö': 'o', 'ü': 'u',
};

// Relative share of the free time each kind of boundary gets ("spread over duration" mode).
// Words flow quickly; the waiting happens between sentences and, longest, between paragraphs.
const WEIGHT = { paragraph: 45, break: 28, sentence: 6, clause: 0.25, word: 0.01, think: 0.12 };
// Share of sentence ends that become a longer break (stretch, coffee, rereading).
const BREAK_RATE = 0.12;
// How much each kind of pause varies (log-normal sigma).
const SPREAD = { paragraph: 0.2, sentence: 0.35, break: 0.5 };

const rand = (a, b) => a + Math.random() * (b - a);
const pick = (arr) => arr[Math.floor(Math.random() * arr.length)];
const isLetter = (c) => /\p{L}/u.test(c);
const isSpace = (c) => /\s/.test(c);

function gauss() {
  let u = 0, v = 0;
  while (!u) u = Math.random();
  while (!v) v = Math.random();
  return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * v);
}

// Log-normal multiplier around 1.
const jitter = (sigma) => Math.exp(sigma * gauss());

const matchCase = (src, c) =>
  src !== src.toLowerCase() ? c.toUpperCase() : c;

function weightedPick(options) {
  const total = options.reduce((s, [, w]) => s + w, 0);
  let r = Math.random() * total;
  for (const [value, w] of options) {
    if ((r -= w) < 0) return value;
  }
  return options[options.length - 1][0];
}

// Kind of pause for the gap between chars[i] and chars[i + 1]. Pauses only happen after
// whitespace, i.e. right before a new word starts – never in the middle of a word.
function gapKind(chars, i) {
  const c = chars[i], next = chars[i + 1];
  if (next === undefined || isSpace(next)) return null;
  if (c === '\n') return 'paragraph';
  if (!isSpace(c)) return null;
  let j = i - 1;
  while (j >= 0 && /["'”“„»«)\]]/.test(chars[j])) j--;
  const p = chars[j] ?? '';
  // "např. když" – a lowercase word after a dot is not a new sentence.
  if (/[.!?…]/.test(p) && !/\p{Ll}/u.test(next)) return 'sentence';
  if (/[,;:–—-]/.test(p)) return 'clause';
  return Math.random() < 0.05 ? 'think' : 'word';
}

// Decides what goes wrong at position j of a word that ends (exclusive) at `end`.
function makeTypo(chars, j, end) {
  const ch = chars[j], lower = ch.toLowerCase(), next = chars[j + 1];
  const options = [];
  if (DIACRITICS[lower]) options.push(['diacritic', 5]);
  if (NEIGHBORS[lower]) options.push(['neighbor', 5]);
  if (j + 1 < end && next !== ch) options.push(['swap', 2]);
  options.push(['double', 1.5]);
  if (j + 1 < end) options.push(['skip', 1]);

  const type = weightedPick(options);
  let wrong, consumed = 1;
  switch (type) {
    case 'diacritic': wrong = [matchCase(ch, DIACRITICS[lower])]; break;
    case 'neighbor': wrong = [matchCase(ch, pick(NEIGHBORS[lower]))]; break;
    case 'swap': wrong = [next, ch]; consumed = 2; break;
    case 'double': wrong = [ch, ch]; break;
    case 'skip': wrong = []; break;
  }
  // Keep typing 0–2 more letters before noticing the mistake.
  const room = end - (j + consumed);
  let extra = Math.min(room, Math.floor(Math.random() * 3));
  if (type === 'skip' && extra === 0) extra = 1;
  const typed = [...wrong, ...chars.slice(j + consumed, j + consumed + extra)];
  const correct = chars.slice(j, j + consumed + extra);
  return { typed, correct, len: consumed + extra };
}

// Splits inline **bold** / *italic* into plain chars plus formatting toggles, appended to
// `out` and `commands`. A "*" next to a space is left alone, so "2 * 3 * 4" stays as it is.
function parseInline(line, out, addCommand) {
  const re = /\*\*(?=\S)(.+?)(?<=\S)\*\*|\*(?=[^\s*])(.+?)(?<=[^\s*])\*/g;
  let last = 0, m;
  while ((m = re.exec(line))) {
    out.push(...Array.from(line.slice(last, m.index)));
    const cmd = m[1] !== undefined ? 'cmd:bold' : 'cmd:italic';
    addCommand(out.length, cmd);
    parseInline(m[1] ?? m[2], out, addCommand);
    addCommand(out.length, cmd);
    last = m.index + m[0].length;
  }
  out.push(...Array.from(line.slice(last)));
}

const lineKind = (line) => {
  if (!line.trim()) return 'blank';
  if (/^#{1,6}\s+/.test(line)) return 'heading';
  if (/^\s*[-*•]\s+/.test(line)) return 'bullets';
  if (/^\s*\d+[.)]\s+/.test(line)) return 'numbers';
  return 'text';
};

// Turns Markdown into plain chars, the Google Docs commands to run before given positions
// and shorter pauses for lines that don't end a real paragraph (headings, list items).
function parseMarkup(text) {
  const lines = text.split('\n');
  const out = [];
  const commands = new Map();
  const gaps = new Map();
  const addCommand = (at, cmd) => commands.set(at, [...(commands.get(at) || []), cmd]);
  const isList = (kind) => kind === 'bullets' || kind === 'numbers';
  let prev = null, prevFilled = null;

  lines.forEach((line, l) => {
    const kind = lineKind(line);
    // A blank line between two items of one list would split the list.
    if (kind === 'blank' && isList(prevFilled) && lineKind(lines.slice(l + 1).find((x) => x.trim()) ?? '') === prevFilled) return;

    if (l > 0) out.push('\n');
    if (isList(prev) && kind !== prev) addCommand(out.length, `cmd:${prev}`);
    if (isList(kind) && kind !== prev) addCommand(out.length, `cmd:${kind}`);
    if (kind === 'heading') addCommand(out.length, `cmd:h${line.match(/^#+/)[0].length}`);
    else if (prev === 'heading') addCommand(out.length, 'cmd:h0');
    if (kind !== 'blank' && (prevFilled === 'heading' || (isList(prevFilled) && prevFilled === kind))) {
      gaps.set(out.length - 1, 'sentence');
    }

    parseInline(line.replace(/^#{1,6}\s+|^\s*[-*•]\s+|^\s*\d+[.)]\s+/, ''), out, addCommand);
    prev = kind;
    if (kind !== 'blank') prevFilled = kind;
  });
  return { chars: out, commands, gaps };
}

// Which paragraph is being typed, for the progress display.
export function paragraphProgress(actions, idx) {
  let total = 0, done = 0, sawText = false;
  actions.forEach(([, ch], k) => {
    if (ch === '\b' || ch.startsWith('cmd:')) return;
    if (ch !== '\n') sawText = true;
    else if (sawText) {
      total++;
      if (k < idx) done++;
      sawText = false;
    }
  });
  if (sawText) total++;
  return { current: Math.min(done + 1, total), total };
}

// Stretches the text over `durationMs`: typing itself is quick, the rest goes into pauses.
// With `formatting` the text is read as Markdown and styled through Google Docs shortcuts.
export function buildPlan(rawText, { durationMs, cpm = 450, typoRate = 0.04, formatting = false }) {
  const text = rawText.replace(/\r\n?/g, '\n');
  const { chars, commands, gaps } = formatting
    ? parseMarkup(text)
    : { chars: Array.from(text), commands: new Map(), gaps: new Map() };
  const n = chars.length;
  const base = 60000 / cpm;
  const steps = []; // { ch, d: keystroke delay before it, w: kind of pause before it }
  let typos = 0;

  let pace = 1;
  const keyDelay = (ch, wordStart) => {
    let m = pace;
    if (ch === ' ') m = 0.85;
    else if (ch === '\n') m = 1.8;
    else if (/\p{Lu}/u.test(ch)) m = 1.5;
    else if (/\d/.test(ch)) m = 1.3;
    else if (!isLetter(ch)) m = 1.4;
    if (DIACRITICS[ch.toLowerCase()]) m *= 1.25;
    if (wordStart) m *= 1.15;
    let d = base * m * jitter(0.4);
    // Rare short hesitation inside a word.
    if (!wordStart && isLetter(ch) && Math.random() < 0.02) d += base * rand(1, 3);
    return d;
  };
  const backspaceDelay = () => base * 0.5 * jitter(0.25);

  let typoPos = -1, wordEnd = 0;
  let i = 0;
  while (i < n) {
    const ch = chars[i];
    let w = i > 0 ? (gaps.get(i - 1) ?? gapKind(chars, i - 1)) : null;
    if (w === 'sentence' && !gaps.has(i - 1) && Math.random() < BREAK_RATE) w = 'break';
    const wordStart = isLetter(ch) && (i === 0 || !isLetter(chars[i - 1]));
    // Speed changes a lot from sentence to sentence, drifts from word to word, and now and then
    // jumps mid-sentence (a quick burst of a familiar phrase, or slowing down to think).
    if (w === 'sentence' || w === 'paragraph' || w === 'break') pace = jitter(0.7);
    else if (wordStart) pace *= Math.random() < 0.15 ? jitter(0.5) : jitter(0.15);
    pace = Math.min(3.5, Math.max(0.4, pace));

    if (wordStart) {
      wordEnd = i;
      let styledInside = false;
      while (wordEnd < n && isLetter(chars[wordEnd])) {
        if (wordEnd > i && commands.has(wordEnd)) styledInside = true;
        wordEnd++;
      }
      const len = wordEnd - i;
      typoPos = !styledInside && len >= 3 && Math.random() < typoRate
        ? i + 1 + Math.floor(Math.random() * (len - 1)) : -1;
    }

    for (const cmd of commands.get(i) || []) {
      steps.push({ ch: cmd, d: base * rand(1, 2), w });
      w = null;
    }

    if (i === typoPos) {
      const t = makeTypo(chars, i, wordEnd);
      let p = 0;
      while (p < t.typed.length && p < t.correct.length && t.typed[p] === t.correct[p]) p++;
      t.typed.forEach((c, k) => steps.push({ ch: c, d: keyDelay(c, false), w: k === 0 ? w : null }));
      const erase = t.typed.length - p;
      if (erase > 0) typos++;
      for (let k = 0; k < erase; k++) {
        // First Backspace comes after a moment of "wait, that's wrong".
        steps.push({ ch: '\b', d: backspaceDelay() + (k === 0 ? rand(350, 1200) : 0), w: null });
      }
      t.correct.slice(p).forEach((c, k) =>
        steps.push({ ch: c, d: keyDelay(c, false) + (k === 0 && erase ? rand(150, 450) : 0), w: null }));
      i += t.len;
      continue;
    }

    steps.push({ ch, d: keyDelay(ch, wordStart), w });
    i++;
  }
  for (const cmd of commands.get(n) || []) steps.push({ ch: cmd, d: base * rand(1, 2), w: null });

  if (steps.length) steps[0].d = 0;
  const typingMs = steps.reduce((s, x) => s + x.d, 0);
  let scale = 1;
  let pauses;

  const weights = steps.map(({ w }) =>
    w ? (WEIGHT[w] + (w === 'think' ? WEIGHT.word : 0)) * jitter(SPREAD[w] ?? 0.45) : 0);
  const wSum = weights.reduce((s, x) => s + x, 0);
  const free = durationMs - typingMs;
  if (durationMs == null) {
    // No target duration (speed demo): natural short pauses after sentences only.
    pauses = steps.map(({ w }) => (w === 'sentence' || w === 'paragraph' || w === 'break' ? rand(400, 1400) : 0));
  } else if (free < 0 || wSum === 0) {
    // Text too long for the time (type faster), or nowhere to put pauses (type slower).
    scale = typingMs > 0 ? durationMs / typingMs : 1;
    pauses = weights.map(() => 0);
  } else {
    pauses = weights.map((x) => (free * x) / wSum);
  }
  // Every paragraph pause stays the longest: nothing else may wait more than 70 % of the shortest one.
  // The trimmed time goes back to the paragraphs, so the total duration is unchanged.
  const paraIdx = steps.flatMap(({ w }, k) => (w === 'paragraph' ? [k] : []));
  const minPara = Math.min(...paraIdx.map((k) => pauses[k]));
  if (paraIdx.length && minPara > 0) {
    let cut = 0;
    pauses = pauses.map((x, k) => {
      if (steps[k].w === 'paragraph' || x <= minPara * 0.7) return x;
      cut += x - minPara * 0.7;
      return minPara * 0.7;
    });
    for (const k of paraIdx) pauses[k] += cut / paraIdx.length;
  }
  const pauseMs = pauses.reduce((s, x) => s + x, 0);

  let t = 0;
  const actions = steps.map((s, k) => {
    t += s.d * scale + pauses[k];
    return [Math.round(t), s.ch];
  });

  return {
    actions,
    totalMs: Math.round(t),
    typingMs: typingMs * scale,
    pauseMs,
    paragraphGaps: steps.filter(({ w }) => w === 'paragraph').length,
    breaks: steps.filter(({ w }) => w === 'break').length,
    chars: n,
    words: chars.join('').trim().split(/\s+/).filter(Boolean).length,
    typos,
    tooFast: scale < 1,
    cpm: cpm / scale,
  };
}
