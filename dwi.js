/*
 * Dwibana jwng lwmjwbbai
 * https://github.com/vladimirborgoyary/dwibana
 */
'use strict';

const fs = require('fs');
const fsp = fs.promises;
const path = require('path');
const http = require('http');
const https = require('https');
const zlib = require('zlib');
const { URL } = require('url');
const { spawnSync } = require('child_process');

const VERSION = '7.0.0';
const SCRIPT_DIR = __dirname;
const SELF = path.resolve(__filename);
const ORIG_ARGS = process.argv.slice(2);

const THREADS_MIN = 1;
const THREADS_MAX = 512;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const toInt = (v, d) => {
  const n = parseInt(String(v ?? '').trim(), 10);
  return Number.isFinite(n) ? n : d;
};

let BASE = process.env.BASE || 'http://dwijingfestival2026.com';
let mediaDir = process.env.MEDIA_DIR || '/media';
let threads = Math.min(THREADS_MAX, Math.max(THREADS_MIN, toInt(process.env.THREADS ?? process.env.SLOTS, 48)));
const slots = Math.max(1, toInt(process.env.PER_INSTANCE, 4));
let cycleDelay = Math.max(0, toInt(process.env.CYCLE_DELAY, 1));
let maxCycles = Math.max(0, toInt(process.env.MAX_CYCLES, 0));
let limitRate = parseRate(process.env.LIMIT_RATE || '');
let repeat = Math.max(0, toInt(process.env.REPEAT, 0));
const stateDirEnv = process.env.STATE_DIR || path.join(SCRIPT_DIR, 'hammer-state');
const UA = process.env.UA || 'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0 Safari/537.36 hammer/7.0';
const extra = [];

let stateDir = stateDirEnv;
let logFile = path.join(stateDir, 'hammer.log');
let mediaMode = process.env.MEDIA_MODE || 'user';
let noColor = !!process.env.NO_COLOR;
let diagOnly = false;
let useColor = false;

function parseRate(s) {
  const m = /^(\d+(?:\.\d+)?)\s*([kmg]?)/i.exec(String(s || '').trim());
  if (!m) return 0;
  const mult = { '': 1, k: 1024, m: 1048576, g: 1073741824 }[m[2].toLowerCase()] || 1;
  return Math.round(parseFloat(m[1]) * mult);
}

function usage() {
  process.stdout.write(`hammer ${VERSION} — direct image hammer, multi-instance

usage: ${path.basename(process.argv[1] || 'hammer.js')} [options]

  -j, --threads N     parallel worker lanes (default ${threads}, ${THREADS_MIN}-${THREADS_MAX})
  -s, --slots K       concurrent transfers per lane (default ${slots})
  -R, --repeat N      multiply the URL list N times per cycle (0 = auto, default ${repeat})
  -r, --rate RATE     per-transfer rate cap (e.g. 2M)
  -d, --delay SEC     pause between cycles (default ${cycleDelay})
  -c, --cycles N      0 = forever (default ${maxCycles})
  -u, --url URL       extra URL to hammer (repeatable)
  -b, --base URL      override base (default ${BASE})
  -m, --media DIR     override media dir (default ${mediaDir})
      --diag          print media/permission diagnostics and exit
      --no-color      plain output
  -V, --version       print version
  -h, --help          this text

keys: q quit · p pause · s skip delay · c cycle now · -/+ lanes · t preset · r reset peaks

${threads * slots} transfers in flight at the defaults.
`);
}

// ------------------------------- args ---------------------------------
const argv = ORIG_ARGS.slice();
for (let i = 0; i < argv.length; i++) {
  const a = argv[i];
  const next = () => argv[++i];
  switch (a) {
    case '-h': case '--help': usage(); process.exit(0);
    case '-V': case '--version': process.stdout.write(`hammer ${VERSION}\n`); process.exit(0);
    case '--preflight': case '--diag': diagOnly = true; break;
    case '--no-color': noColor = true; break;
    case '--color': noColor = false; break;
    case '-j': case '--threads': case '--instances': threads = toInt(next(), threads); break;
    case '-s': case '--slots': break; // slots fixed from env; kept for parity
    case '-R': case '--repeat': repeat = Math.max(0, toInt(next(), repeat)); break;
    case '-r': case '--rate': limitRate = parseRate(next()); break;
    case '-d': case '--delay': cycleDelay = Math.max(0, toInt(next(), cycleDelay)); break;
    case '-c': case '--cycles': maxCycles = Math.max(0, toInt(next(), 0)); break;
    case '-u': case '--url': { const u = next(); if (u) extra.push(u); break; }
    case '-b': case '--base': BASE = next() || BASE; break;
    case '-m': case '--media': mediaDir = next() || mediaDir; break;
    default:
      process.stderr.write(`unknown option: ${a} (try --help)\n`);
      process.exit(2);
  }
}
threads = Math.min(THREADS_MAX, Math.max(THREADS_MIN, threads || 48));

// ------------------------------- state --------------------------------
const state = {
  threads,
  slots,
  running: false,
  paused: false,
  stopping: false,
  cycle: 0,
  phase: 'init',
  started: Date.now(),
  tasks: [],
  cursor: 0,
  total: 0,
  ok: 0,
  fail: 0,
  requests: 0,
  bytesAll: 0,
  sessionBytes: 0,
  cycleBytes: 0,
  peak: 0,
  reqPeak: 0,
  skip: false,
  force: false,
};

const errors = [];
function pushError(line) {
  errors.push(line);
  if (errors.length > 200) errors.shift();
}

const IMAGES = [
  '/images/logo.png', '/images/avater.jpg', '/images/about/h1-gallery-img-7.jpg',
  '/images/about/main-home-img-1.jpg', '/images/about/flag.jpg', '/images/about/mithun.jpg',
  '/images/about/band.jpg', '/images/about/creativity.jpg', '/images/about/mukharji.jpg',
  '/images/about/jubli.jpg', '/images/about/salman.jpg', '/images/about/amit.jpg',
  '/images/about/shaan.jpg', '/images/about/bito.jpg', '/images/about/tamna.jpg',
  '/images/about/rakhi.jpg', '/images/about/mona.jpg', '/images/about/har.jpg',
  '/images/about/gem.jpg', '/images/about/neha.jpg', '/images/about/signup.png',
  '/images/about/login.jpg', '/images/banner/banner-2.png', '/images/banner/rev-slider-09.png',
  '/images/teams/a1.jpg', '/images/teams/a2.jpg', '/images/teams/a3.jpg',
  '/images/teams/a4.jpg', '/images/teams/a5.jpg', '/images/teams/a6.jpg', '/images/teams/a7.jpg',
  '/images/clients/client-img-1.png', '/images/clients/client-img-2.png',
  '/images/clients/client-img-3.png', '/images/clients/client-img-4.png',
  '/images/clients/client-img-5.png', '/images/clients/client-img-6.png',
  '/images/clients/client-img-7.png', '/images/clients/client-img-8.png',
  '/images/clients/client-img-9.png', '/images/clients/s-1.jpg', '/images/clients/s-2.jpg',
  '/images/bg/cta-bg.jpg', '/images/bg/ctg.jpg', '/images/blog/b1.jpg', '/images/blog/b2.jpg',
  '/images/blog/b3.jpg', '/images/blog/b4.jpg', '/images/blog/b5.jpg', '/images/blog/b6.jpg',
  '/images/blog/b7.jpg', '/images/blog/blog-1.jpg', '/images/blog/blog-2.jpg',
  '/images/blog/blog-3.jpg', '/images/blog/blog-img-1.jpg', '/images/blog/blog-img-2.jpg',
  '/images/blog/blog-img-3.jpg', '/images/blog/blog-post-1.jpg',
];

let listBase = [];

// ------------------------------ helpers -------------------------------
function log(msg) {
  try {
    fs.appendFileSync(logFile, `[${new Date().toISOString().replace('T', ' ').slice(0, 19)}] ${msg}\n`);
  } catch { /* ignore */ }
}

function human(n) {
  n = Number(n) || 0;
  const units = ['B', 'KiB', 'MiB', 'GiB', 'TiB'];
  let i = 0;
  let v = n;
  while (v >= 1024 && i < units.length - 1) { v /= 1024; i++; }
  return `${i === 0 ? String(v) : v.toFixed(1)}${units[i]}`;
}

function outName(u) {
  let p = u.replace(/^[a-z][a-z0-9+.-]*:\/\//i, '');
  let q = '';
  const qi = p.indexOf('?');
  if (qi >= 0) { q = `_q_${p.slice(qi + 1)}`; p = p.slice(0, qi); }
  q = q.split('#')[0].replace(/[^A-Za-z0-9]/g, '_').slice(0, 24);
  p = p.replace(/[^A-Za-z0-9._/-]/g, '_').replace(/\//g, '_');
  return p.slice(-140) + q;
}

// --------------------------- palette / TUI ----------------------------
const ESC = '\x1b';
let C = {};
const GRAD = [48, 84, 120, 156, 192, 228, 51];
const RS = [48, 78, 114, 150, 186, 222];
const WIDE = '⚡🗑📦⏱⬤▰▱█▁▂▃▄▅▆▇░';

function initPalette() {
  useColor = process.stdout.isTTY && !noColor;
  C = useColor
    ? {
        reset: `${ESC}[0m`, b: `${ESC}[1m`, dim: `${ESC}[2m`,
        accent: `${ESC}[38;5;51m`, ok: `${ESC}[38;5;48m`, warn: `${ESC}[38;5;220m`,
        err: `${ESC}[38;5;203m`, mute: `${ESC}[38;5;244m`, label: `${ESC}[38;5;110m`,
        frame: `${ESC}[38;5;31m`, track: `${ESC}[38;5;238m`,
      }
    : Object.fromEntries(['reset','b','dim','accent','ok','warn','err','mute','label','frame','track'].map((k) => [k, '']));
}

const ANSI = /\x1b\[[0-9;]*m/g;
const visLen = (s) => {
  const t = s.replace(ANSI, '');
  let n = 0;
  for (const ch of t) n += WIDE.includes(ch) ? 2 : 1;
  return n;
};
const truncVis = (s, w) => {
  let out = '';
  let n = 0;
  let i = 0;
  while (i < s.length) {
    if (s[i] === ESC) {
      const m = /^\x1b\[[0-9;]*m/.exec(s.slice(i));
      if (m) { out += m[0]; i += m[0].length; continue; }
    }
    const ch = String.fromCodePoint(s.codePointAt(i));
    const cw = WIDE.includes(ch) ? 2 : 1;
    if (n + cw > w) break;
    n += cw;
    out += ch;
    i += ch.length;
  }
  return out + C.reset;
};

let INNER = 98;

function row(s) {
  let line = s;
  let n = visLen(line);
  if (n > INNER) { line = truncVis(line, INNER); n = INNER; }
  return `${C.frame}│${C.reset}${line}${' '.repeat(Math.max(0, INNER - n))}${C.frame}│${C.reset}${ESC}[K\n`;
}
function hline(l, m, r) { return `${C.frame}${l}${m.repeat(INNER)}${r}${C.reset}${ESC}[K\n`; }
function labelLine(l, txt, fill, r) {
  const pad = Math.max(0, INNER - visLen(txt) - 1);
  return `${C.frame}${l}${txt}${fill.repeat(pad)}${r}${C.reset}${ESC}[K\n`;
}

function spark(arr, pal) {
  if (!arr.length) return '';
  const max = Math.max(1, ...arr);
  const chars = ['▁', '▂', '▃', '▄', '▅', '▆', '▇', '█'];
  let out = '';
  for (const v of arr) {
    const i = Math.min(7, Math.floor((v * 7) / max));
    out += `${ESC}[38;5;${pal[Math.floor((i * 5) / 7)]}m${chars[i]}`;
  }
  return out + C.reset;
}

function gauge(act, max) {
  const w = 14;
  let out = '';
  const frac = max > 0 ? Math.min(1, act / max) : 0;
  const fill = Math.round(frac * w);
  for (let i = 0; i < w; i++) {
    out += i < fill ? `${ESC}[38;5;${RS[Math.floor((i * 5) / w)]}m▰` : `${C.track}▱`;
  }
  return out + C.reset;
}

// ---------------------------- rate sampling ---------------------------
const buckets = [];
let lastBytes = 0;
let lastReq = 0;
let rate = 0;
let reqRate = 0;
let bSamples = [];
let rSamples = [];

setInterval(() => {
  const now = Date.now();
  const db = state.bytesAll - lastBytes;
  const dr = state.requests - lastReq;
  lastBytes = state.bytesAll;
  lastReq = state.requests;
  buckets.push({ t: now, b: db, r: dr });
  while (buckets.length && now - buckets[0].t > 2000) buckets.shift();
  let sb = 0;
  let sr = 0;
  for (const x of buckets) { sb += x.b; sr += x.r; }
  rate = Math.round(sb / 2);
  reqRate = Math.round(sr / 2);
  if (rate > state.peak) state.peak = rate;
  if (reqRate > state.reqPeak) state.reqPeak = reqRate;
  bSamples.push(rate);
  rSamples.push(reqRate);
  if (bSamples.length > 40) bSamples.shift();
  if (rSamples.length > 40) rSamples.shift();
}, 250).unref?.();

// ------------------------------ drawing -------------------------------
const lanes = [];
let laneSeq = 0;

function draw() {
  const cols = Math.max(72, process.stdout.columns || 100);
  const lines = Math.max(16, process.stdout.rows || 24);
  INNER = cols - 2;
  let recent = lines - 15;
  recent = Math.max(0, Math.min(5, recent));

  const act = lanes.reduce((a, l) => a + l.act, 0);
  const cap = state.threads * state.slots;
  const done = state.ok + state.fail;
  const pct = state.total > 0 ? Math.min(100, Math.floor((done * 100) / state.total)) : 0;
  const barW = 34;
  const fill = Math.floor((pct * barW) / 100);
  let bar = '';
  for (let i = 0; i < barW; i++) {
    bar += i < fill ? `${ESC}[38;5;${GRAD[Math.floor((i * 6) / barW)]}m█` : `${C.track}░`;
  }
  const up = Math.floor((Date.now() - state.started) / 1000);
  const clock = [Math.floor(up / 3600), Math.floor((up % 3600) / 60), up % 60]
    .map((v) => String(v).padStart(2, '0')).join(':');

  const phaseUp = state.phase.toUpperCase();
  const stat = state.paused ? 'PAUSED' : act > 0 ? 'ACTIVE' : 'IDLE';
  const statCol = state.paused ? C.warn : act > 0 ? C.ok : C.mute;

  let strip = '';
  const maxDots = Math.max(10, INNER - 26);
  const shown = lanes.slice(0, maxDots);
  for (const l of shown) strip += l.busy ? `${C.ok}⬤${C.reset}` : `${C.track}⬤${C.reset}`;
  if (lanes.length > maxDots) strip += `${C.mute}+${C.reset}`;
  if (!lanes.length) strip = `${C.mute}(none)${C.reset}`;

  let out = `${ESC}[H`;
  out += labelLine('╔═', ` ${C.b}${C.accent}⚡ HAMMER${C.reset}${C.frame} v${VERSION} ═`, '═', '╗');
  out += row(` ${C.mute}cycle${C.reset} ${C.b}${state.cycle}${C.reset} ${C.mute}·${C.reset} ${C.accent}${phaseUp}${C.reset} ${C.mute}·${C.reset} ${C.label}${clock}${C.reset} ${C.mute}·${C.reset} ${C.label}${state.threads}x${state.slots}${C.reset} ${C.mute}·${C.reset} ${C.mute}${mediaMode}:${mediaDir}${C.reset}`);
  out += hline('╠', '═', '╣');
  out += row(` ${C.label}● status${C.reset}     ${statCol}${C.b}${stat}${C.reset}  ${C.mute}·${C.reset}  ${C.label}inflight${C.reset} ${gauge(act, cap)} ${C.b}${act}${C.reset}${C.mute}/${cap}${C.reset}`);
  out += row(` ${C.label}⬤ lanes${C.reset}      ${strip}`);
  out += row(` ${C.label}▰ progress${C.reset}   [${bar}${C.reset}] ${C.b}${done}${C.reset}${C.mute}/${state.total}${C.reset} ${C.accent}${pct}%${C.reset}`);
  out += row(` ${C.label}↓ throughput${C.reset} ${spark(bSamples, GRAD)}  ${C.ok}${human(rate)}/s${C.reset} ${C.mute}peak ${C.dim}${human(state.peak)}/s${C.reset}`);
  out += row(` ${C.label}↻ requests${C.reset}   ${spark(rSamples, RS)}  ${C.accent}${reqRate} r/s${C.reset} ${C.mute}peak ${C.dim}${state.reqPeak} r/s${C.reset}`);
  out += row(` ${C.label}⇅ traffic${C.reset}    ${C.mute}cycle${C.reset} ${human(state.cycleBytes)}   ${C.mute}session${C.reset} ${human(state.sessionBytes + state.cycleBytes)}`);
  out += row(` ${C.label}✔ files${C.reset}      ${C.ok}ok ${state.ok}${C.reset}   ${C.err}fail ${state.fail}${C.reset}`);
  out += row(` ${C.label}▣ state${C.reset}      ${C.mute}${stateDir}${C.reset}`);
  if (lines >= 20) out += row('');
  out += labelLine('╟─', ` ${C.label}recent${C.reset} `, '─', '╢');
  if (recent > 0) {
    const tail = errors.slice(-recent);
    for (let i = 0; i < recent; i++) {
      const ln = tail[i] || '';
      out += row(ln ? ` ${C.err}${ln.slice(0, INNER - 2)}${C.reset}` : '');
    }
  }
  out += hline('╚', '═', '╝');
  out += ` ${C.accent}[q]${C.reset}uit ${C.accent}[p]${C.reset}ause ${C.accent}[s]${C.reset}kip ${C.accent}[c]${C.reset} now ${C.accent}[-/+]${C.reset} lanes ${C.accent}[t]${C.reset} preset ${C.accent}[r]${C.reset} peaks${C.dim}${C.reset}${ESC}[K${ESC}[J`;
  process.stdout.write(out);
}

// ------------------------------ agents --------------------------------
const totalSockets = () => Math.max(8, state.threads * state.slots + 8);
let httpAgent = new http.Agent({ keepAlive: true, maxSockets: totalSockets(), maxFreeSockets: totalSockets() });
let httpsAgent = new https.Agent({ keepAlive: true, maxSockets: totalSockets(), maxFreeSockets: totalSockets() });

function refreshAgents() {
  httpAgent.maxSockets = totalSockets();
  httpsAgent.maxSockets = totalSockets();
}

// ------------------------------ transfer ------------------------------
function fetchTo(url, dest, onBytes, redirects = 0) {
  return new Promise((resolve, reject) => {
    let u;
    try { u = new URL(url); } catch { return reject(new Error('bad url')); }
    const isHttps = u.protocol === 'https:';
    const mod = isHttps ? https : http;

    const req = mod.request(u, {
      method: 'GET',
      agent: isHttps ? httpsAgent : httpAgent,
      headers: {
        'user-agent': UA,
        accept: 'image/avif,image/webp,image/*,*/*;q=0.8',
        'accept-encoding': 'gzip, deflate',
        'cache-control': 'no-cache',
        pragma: 'no-cache',
      },
    }, (res) => {
      const code = res.statusCode || 0;

      if (code >= 300 && code < 400 && res.headers.location && redirects < 10) {
        res.resume();
        const next = new URL(res.headers.location, u).toString();
        return resolve(fetchTo(next, dest, onBytes, redirects + 1));
      }

      const enc = String(res.headers['content-encoding'] || '').toLowerCase();
      let src = res;
      if (enc === 'gzip') src = res.pipe(zlib.createGunzip());
      else if (enc === 'deflate') src = res.pipe(zlib.createInflate());

      const ws = fs.createWriteStream(dest);
      let got = 0;
      let winStart = Date.now();
      let winUsed = 0;
      let stalled = false;

      src.on('data', (chunk) => {
        got += chunk.length;
        onBytes(chunk.length);
        if (limitRate > 0) {
          const now = Date.now();
          if (now - winStart >= 1000) { winStart = now; winUsed = 0; }
          winUsed += chunk.length;
          if (winUsed > limitRate && !stalled) {
            stalled = true;
            src.pause();
            const wait = Math.max(10, 1000 - (now - winStart));
            setTimeout(() => { stalled = false; winStart = Date.now(); winUsed = 0; src.resume(); }, wait);
          }
        }
      });

      src.on('error', reject);
      res.on('error', reject);
      ws.on('error', reject);
      ws.on('finish', () => resolve({ code, bytes: got, url: u.toString() }));
      src.pipe(ws);
    });

    req.setTimeout(60000, () => req.destroy(new Error('timeout')));
    req.on('socket', (sock) => {
      if (sock.connecting) {
        const t = setTimeout(() => req.destroy(new Error('connect timeout')), 10000);
        sock.once('connect', () => clearTimeout(t));
      }
    });
    req.on('error', reject);
    req.end();
  });
}

async function transfer(lane, url) {
  lane.act++;
  lane.seq++;
  const dest = path.join(mediaDir, `w${lane.id}-${String(lane.seq).padStart(5, '0')}_${outName(url)}`);
  let code = 0;
  let bytes = 0;

  try {
    for (let attempt = 0; ; attempt++) {
      bytes = 0;
      try {
        const r = await fetchTo(url, dest, (n) => {
          bytes += n;
          lane.bytes += n;
          state.cycleBytes += n;
          state.bytesAll += n;
        });
        code = r.code;
        if (code >= 500 && attempt < 2) { await sleep(150 * (attempt + 1)); continue; }
        break;
      } catch (e) {
        if (attempt < 2) { await sleep(150 * (attempt + 1)); continue; }
        throw e;
      }
    }

    if (code >= 200 && code < 300 && bytes > 0) {
      lane.ok++;
      state.ok++;
      state.requests++;
    } else {
      lane.fail++;
      state.fail++;
      await fsp.rm(dest, { force: true }).catch(() => {});
      pushError(`[w${lane.id}] ${code || 'ERR'} ${url}`);
    }
  } catch (e) {
    lane.fail++;
    state.fail++;
    await fsp.rm(dest, { force: true }).catch(() => {});
    pushError(`[w${lane.id}] ${e.message} ${url}`);
  } finally {
    lane.act--;
    checkCycleDone();
  }
}

// ------------------------------- lanes --------------------------------
async function laneLoop(lane) {
  while (!state.stopping && !lane.retired) {
    if (state.paused || !state.running || state.cursor >= state.tasks.length) {
      lane.busy = false;
      await sleep(40);
      continue;
    }
    const batch = [];
    while (batch.length < state.slots && state.cursor < state.tasks.length) {
      batch.push(state.tasks[state.cursor++]);
    }
    if (!batch.length) { await sleep(20); continue; }
    lane.busy = true;
    await Promise.all(batch.map((u) => transfer(lane, u)));
    lane.busy = false;
  }
}

function ensureLanes() {
  while (lanes.length < state.threads) {
    const lane = { id: ++laneSeq, busy: false, act: 0, ok: 0, fail: 0, bytes: 0, seq: 0, retired: false };
    lanes.push(lane);
    laneLoop(lane).catch(() => {});
  }
  if (lanes.length > state.threads) {
    let excess = lanes.length - state.threads;
    for (let i = lanes.length - 1; i >= 0 && excess > 0; i--) {
      if (lanes[i].act === 0) {
        lanes[i].retired = true;
        lanes.splice(i, 1);
        excess--;
      }
    }
  }
  refreshAgents();
}

let cycleResolve = null;
function checkCycleDone() {
  if (!cycleResolve) return;
  if (state.cursor < state.tasks.length) return;
  const act = lanes.reduce((a, l) => a + l.act, 0);
  if (act > 0) return;
  const r = cycleResolve;
  cycleResolve = null;
  r();
}

async function drain() {
  for (;;) {
    if (state.stopping) return;
    if (lanes.reduce((a, l) => a + l.act, 0) === 0) { await sleep(150); return; }
    await sleep(80);
  }
}

// ------------------------------ lifecycle -----------------------------
function wipeMedia() {
  try {
    for (const e of fs.readdirSync(mediaDir, { withFileTypes: true })) {
      const p = path.join(mediaDir, e.name);
      if (e.isDirectory()) fs.rmSync(p, { recursive: true, force: true });
      else fs.rmSync(p, { force: true });
    }
  } catch { /* ignore */ }
}

async function runCycle(c) {
  state.running = false;
  state.tasks = [];
  state.phase = 'wipe';
  await drain();

  state.cycle = c;
  state.ok = 0;
  state.fail = 0;
  state.cycleBytes = 0;
  for (const l of lanes) { l.ok = 0; l.fail = 0; l.bytes = 0; l.seq = 0; }

  wipeMedia();

  const base = listBase.length;
  let r = repeat;
  if (r === 0) r = Math.max(1, Math.ceil((state.threads * state.slots * 3) / Math.max(1, base)));
  const tasks = [];
  for (let k = 0; k < r; k++) for (const u of listBase) tasks.push(u);

  state.tasks = tasks;
  state.cursor = 0;
  state.total = tasks.length;
  state.phase = `download (${tasks.length})`;
  state.running = true;

  await new Promise((res) => { cycleResolve = res; checkCycleDone(); });
  state.running = false;
  state.phase = 'idle';

  state.sessionBytes += state.cycleBytes;
  log(`cycle ${c}: repeat=${r} total=${tasks.length} ok=${state.ok} fail=${state.fail} bytes=${state.cycleBytes} lanes=${state.threads}`);
}

async function pauseWait() {
  while (state.paused && !state.stopping) await sleep(300);
}

async function delayPhase() {
  let i = cycleDelay;
  state.skip = false;
  while (i > 0 && !state.stopping) {
    state.phase = `idle ${i}s`;
    if (state.skip) break;
    if (state.force) { state.force = false; break; }
    await sleep(1000);
    i--;
    await pauseWait();
  }
}

function summary() {
  process.stdout.write(`\n${C.accent}──────────── SESSION SUMMARY ────────────${C.reset}\n`);
  process.stdout.write(`cycles      : ${C.b}${state.cycle}${C.reset}\n`);
  process.stdout.write(`downloaded  : ${C.ok}${state.ok}${C.reset}\n`);
  process.stdout.write(`failed      : ${C.err}${state.fail}${C.reset}\n`);
  process.stdout.write(`bandwidth   : ${C.b}${human(state.sessionBytes + state.cycleBytes)}${C.reset} (${state.sessionBytes + state.cycleBytes} bytes)\n`);
  process.stdout.write(`peak rate   : ${human(state.peak)}/s · peak ${state.reqPeak} r/s\n`);
  process.stdout.write(`lanes       : ${state.threads} x ${state.slots} slots\n`);
  process.stdout.write(`state/log   : ${stateDir}\n`);
  process.stdout.write(`${C.accent}─────────────────────────────────────────${C.reset}\n`);
}

async function finish(code = 0) {
  if (state.stopping && state.finished) return;
  state.finished = true;
  state.stopping = true;
  state.running = false;

  const restore = () => {
    if (process.stdout.isTTY) process.stdout.write(`${ESC}[0m${ESC}[?25h${ESC}[?1049l`);
    try { process.stdin.setRawMode(false); } catch { /* ignore */ }
  };

  for (const l of lanes) l.retired = true;
  await Promise.race([drain(), sleep(3000)]).catch(() => {});
  httpAgent.destroy();
  httpsAgent.destroy();
  restore();
  summary();
  process.exit(code);
}

// -------------------------------- keys --------------------------------
function keyLoop() {
  if (!process.stdin.isTTY) return;
  process.stdin.setRawMode(true);
  process.stdin.resume();
  process.stdin.setEncoding('utf8');
  process.stdin.on('data', (k) => {
    for (const ch of k) {
      switch (ch) {
        case 'q': case 'Q': case '\u0003': finish(0); return;
        case 'p': case 'P': state.paused = !state.paused; break;
        case 's': case 'S': state.skip = true; break;
        case 'c': case 'C': state.force = true; break;
        case 'r': case 'R': state.peak = 0; state.reqPeak = 0; break;
        case 't': case 'T': nextPreset(); break;
        case '+': case '=': setThreads(state.threads + 10); break;
        case '-': setThreads(state.threads - 10); break;
        default: break;
      }
    }
  });
}

function setThreads(v) {
  state.threads = Math.min(THREADS_MAX, Math.max(THREADS_MIN, v));
  ensureLanes();
}

function nextPreset() {
  const presets = [8, 16, 32, 64, 128, 256, 400];
  const next = presets.find((v) => v > state.threads);
  setThreads(next ?? 8);
}

// ------------------------------- media --------------------------------
function probeWrite(dir) {
  const t = path.join(dir, `.hammer-probe.${process.pid}`);
  try { fs.writeFileSync(t, ''); fs.rmSync(t, { force: true }); return true; } catch { return false; }
}

function diag() {
  const out = [];
  const st = (() => { try { return fs.statSync(mediaDir); } catch { return null; } })();
  const mount = spawnSync('findmnt', ['-no', 'TARGET,FSTYPE,OPTIONS', '--target', mediaDir], { encoding: 'utf8' });
  const mo = (mount.stdout || '').trim();
  out.push(`  uid        : ${process.getuid?.() ?? '?'}`);
  out.push(`  perms      : ${st ? `${(st.mode & 0o7777).toString(8)} ${st.uid}:${st.gid}` : 'MISSING'}`);
  out.push(`  mount      : ${mo || 'not a mountpoint'}`);
  out.push(`  read-only  : ${/\bro\b/.test(mo) ? 'YES' : 'no'}`);
  out.push(`  state dir  : ${stateDir}`);
  out.push(`  lanes      : ${state.threads} x ${state.slots}`);
  out.push(`  node       : ${process.version}`);
  const text = out.join('\n') + '\n';
  process.stdout.write(text);
  log(text.trimEnd());
}

function resolveMedia() {
  try {
    const st = fs.statSync(mediaDir);
    if (!st.isDirectory()) { process.stderr.write(`!! ${mediaDir} is not a directory\n`); process.exit(1); }
  } catch {
    try { fs.mkdirSync(mediaDir, { recursive: true }); } catch { /* ignore */ }
  }

  if (probeWrite(mediaDir)) { mediaMode = 'user'; return; }

  process.stderr.write(`!! cannot write to ${mediaDir}\n`);
  diag();

  const sudo = spawnSync('sudo', ['-n', 'true'], { stdio: 'ignore' });
  if (sudo.status === 0) {
    process.stderr.write('-> writable as root, re-executing under sudo\n');
    const r = spawnSync('sudo', ['-E', process.execPath, SELF, ...ORIG_ARGS], { stdio: 'inherit' });
    process.exit(r.status ?? 0);
  }

  mediaDir = path.join(SCRIPT_DIR, 'media');
  mediaMode = 'fallback';
  fs.mkdirSync(mediaDir, { recursive: true });
  process.stderr.write(`-> falling back to ${mediaDir}\n`);
}

async function probeNet() {
  await new Promise((res) => {
    let u;
    try { u = new URL(BASE); } catch { return res(); }
    const mod = u.protocol === 'https:' ? https : http;
    const req = mod.request(u, { method: 'HEAD', timeout: 20000, headers: { 'user-agent': UA } }, (r) => {
      const code = r.statusCode || 0;
      r.resume();
      if (code >= 200 && code < 400) {
        process.stdout.write(`${C.ok}->${C.reset} reachable ${C.mute}(${code})${C.reset}\n`);
      } else {
        process.stdout.write(`${C.err}!!${C.reset} cannot reach ${BASE} (code ${code})\n`);
        log(`unreachable: ${code}`);
      }
      res();
    });
    req.on('timeout', () => req.destroy(new Error('timeout')));
    req.on('error', (e) => {
      process.stdout.write(`${C.err}!!${C.reset} cannot reach ${BASE} (${e.message})\n`);
      log(`unreachable: ${e.message}`);
      res();
    });
    req.end();
  });
}

// -------------------------------- main --------------------------------
(async function main() {
  initPalette();

  try {
    fs.mkdirSync(stateDir, { recursive: true });
    probeWrite(stateDir);
  } catch {
    stateDir = path.join(process.env.HOME || '/tmp', '.cache', 'hammer');
    logFile = path.join(stateDir, 'hammer.log');
    fs.mkdirSync(stateDir, { recursive: true });
  }

  resolveMedia();
  if (diagOnly) { diag(); process.exit(0); }
  await probeNet();

  listBase = [...new Set([...IMAGES.map((i) => BASE + i), ...extra])].sort();
  if (!listBase.length) { process.stderr.write('!! empty URL list\n'); process.exit(1); }

  log(`start base=${BASE} lanes=${state.threads} slots=${state.slots} repeat=${repeat} media=${mediaDir} mode=${mediaMode} images=${listBase.length}`);

  ensureLanes();
  keyLoop();

  if (process.stdout.isTTY) process.stdout.write(`${ESC}[?1049h${ESC}[?25l${ESC}[2J`);
  const renderer = setInterval(() => {
    if (process.stdout.isTTY) draw();
    else if (Date.now() - (renderer.last || 0) > 5000) {
      renderer.last = Date.now();
      log(`cycle ${state.cycle} ok=${state.ok} fail=${state.fail} bytes=${state.sessionBytes + state.cycleBytes}`);
    }
  }, 120);

  process.on('SIGINT', () => finish(0));
  process.on('SIGTERM', () => finish(0));

  let c = 0;
  for (;;) {
    if (state.stopping) break;
    c++;
    if (maxCycles > 0 && c > maxCycles) break;
    await pauseWait();
    if (state.stopping) break;
    await runCycle(c);
    if (state.stopping) break;
    await delayPhase();
  }

  clearInterval(renderer);
  await finish(0);
})();
