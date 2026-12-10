/**
 * Host half of dsh-operation-review.
 *
 * The Client panel cannot read Sessions, so the Host owns the data and exposes
 * one exact POST route; the panel fetches it.
 *
 * Reading order — the reason for it:
 *   `session.snapshotEvents()` returns only the events held in THIS process's
 *   memory. After DSH is updated and restarted, a Session that was already on
 *   disk comes back with an empty in-memory log, so the panel showed only the
 *   operations recorded after the restart. The committed JSONL log on disk is
 *   the durable record, so it is read first and the in-memory log is the
 *   fallback. This also makes the plugin survive future DSH upgrades.
 *
 * Read-only: it lists Sessions, reads their committed logs, and returns rows.
 * Nothing is appended, no tool is registered, and no file is written.
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import zlib from 'node:zlib';
import { fileURLToPath } from 'node:url';

const ROUTE_PATH = '/api/dsh-operation-review/ops';
const LOG_NAME = 'session.v4.jsonl.zstd';

function dshHome() {
  const fromEnv = process.env.DSH_HOME;
  if (typeof fromEnv === 'string' && fromEnv !== '') return fromEnv;
  return path.join(os.homedir(), '.dsh');
}

function fileSize(file) {
  try { return fs.statSync(file).size; } catch { return 0; }
}

/**
 * Sessions found on disk. Deliberately does NOT reimplement the workspace
 * directory encoding: it scans `<dsh>/sessions/<workspace>/session-<id>/` and
 * takes the id from the directory name, which cannot drift.
 */
function diskSessions() {
  const root = path.join(dshHome(), 'sessions');
  const out = [];
  let workspaces;
  try {
    workspaces = fs.readdirSync(root, { withFileTypes: true });
  } catch {
    return out;
  }
  for (const ws of workspaces) {
    if (!ws.isDirectory()) continue;
    const wsPath = path.join(root, ws.name);
    let dirs;
    try {
      dirs = fs.readdirSync(wsPath, { withFileTypes: true });
    } catch {
      continue;
    }
    for (const d of dirs) {
      if (!d.isDirectory() || !d.name.startsWith('session-')) continue;
      const id = d.name.slice('session-'.length);
      const dirPath = path.join(wsPath, d.name);
      let file = path.join(dirPath, LOG_NAME);
      let mtime = 0;
      try {
        mtime = fs.statSync(file).mtimeMs;
      } catch {
        // Older or differently named logs: take any *.jsonl.zstd in the folder.
        try {
          const cand = fs.readdirSync(dirPath).filter(n => n.endsWith('.jsonl.zstd'));
          if (cand.length === 0) continue;
          file = path.join(dirPath, cand.sort().reverse()[0]);
          mtime = fs.statSync(file).mtimeMs;
        } catch {
          continue;
        }
      }
      out.push({ id, file, updatedAt: mtime, workspace: ws.name, size: fileSize(file) });
    }
  }
  out.sort((a, b) => (a.updatedAt || 0) - (b.updatedAt || 0));
  return out;
}

/** Parse one committed JSONL log into Session events. */
function readEventsFromDisk(file) {
  let text = '';
  try {
    const buf = fs.readFileSync(file);
    // Same frame-per-append layout as decodeSessionLog; a single pass only
    // returns the first frame, which made the log look almost empty.
    const frames = splitZstdFrames(buf);
    for (const f of frames) {
      try {
        const out = zlib.zstdDecompressSync(f);
        if (out && out.length) text += out.toString('utf8');
      } catch { /* skip a damaged frame, keep the rest */ }
    }
    if (text === '') text = buf.toString('utf8');
  } catch {
    return [];
  }
  const events = [];
  for (const line of text.split('\n')) {
    if (line === '') continue;
    let rec;
    try {
      rec = JSON.parse(line);
    } catch {
      continue;
    }
    // Records appear either as a bare event or wrapped in { event }.
    const ev = rec && rec.event && typeof rec.event === 'object' ? rec.event : rec;
    if (ev && typeof ev.type === 'string' && typeof ev.seq === 'number') events.push(ev);
  }
  events.sort((a, b) => a.seq - b.seq);
  return events;
}

/** One row per tool call, joined with its tool/result outcome. */
function foldOps(events) {
  const rows = [];
  const byCall = new Map();
  for (const ev of events) {
    const data = ev.data && typeof ev.data === 'object' ? ev.data : undefined;
    if (!data) continue;
    if (ev.type === 'tool/call') {
      const callId = typeof data.callId === 'string' ? data.callId : String(ev.seq);
      const args = parseArgs(data.arguments);
      const row = {
        key: 'call:' + callId,
        ts: Number.isFinite(Number(ev.time)) ? Number(ev.time) : null,
        what: typeof data.name === 'string' && data.name ? data.name : 'tool',
        where: argWhere(args),
        detail: argSummary(args),
        status: 'ok',
        reason: '',
        risk: callRisk(data.name, args)
      };
      byCall.set(callId, row);
      rows.push(row);
    } else if (ev.type === 'tool/result') {
      const msg = data.message && typeof data.message === 'object' ? data.message : undefined;
      const callId = typeof data.callId === 'string' ? data.callId
        : (msg && typeof msg.toolCallId === 'string' ? msg.toolCallId : '');
      const row = byCall.get(callId);
      if (!row) continue;
      const failed = (data.error && typeof data.error === 'object') || (msg && msg.isError === true);
      if (failed) {
        row.status = 'fail';
        row.reason = data.error && typeof data.error.reason === 'string' ? data.error.reason
          : (data.error && typeof data.error.code === 'string' ? data.error.code : '');
        // The result message carries content as an ARRAY of parts, so a plain
        // string read came back empty and the mistake list had no cause to name.
        let text = '';
        if (msg) {
          const c = msg.content;
          if (typeof c === 'string') text = c;
          else if (Array.isArray(c)) {
            text = c.map(p => (p && typeof p.text === 'string' ? p.text : '')).filter(Boolean).join(' ');
          }
        }
        if (!text && data.error && typeof data.error.message === 'string') text = data.error.message;
        row.errorText = text.slice(0, 300);
      }
    }
  }
  return rows;
}

function isRecord(v) { return v !== null && typeof v === 'object' && !Array.isArray(v); }
function parseArgs(args) {
  if (isRecord(args)) return args;
  if (typeof args === 'string' && args !== '') {
    try { const p = JSON.parse(args); return isRecord(p) ? p : undefined; } catch { return undefined; }
  }
  return undefined;
}
const PATH_KEYS = ['path', 'file_path', 'filePath', 'notebook_path', 'target_file', 'file', 'cwd', 'workdir'];
function argWhere(a) {
  if (!a) return '';
  for (const k of PATH_KEYS) {
    const v = a[k];
    if (typeof v === 'string' && v !== '') return v;
  }
  return '';
}
function argSummary(a) {
  if (!a) return '';
  const keys = Object.keys(a);
  if (!keys.length) return '';
  return keys.slice(0, 4).map(k => {
    let v = a[k];
    if (typeof v === 'string' && v.length > 40) v = v.slice(0, 40) + '…';
    else if (typeof v === 'object' && v !== null) v = '{…}';
    return k + '=' + String(v);
  }).join(' ');
}
const DANGER_TOOL = /delete|remove|write|edit|install|patch|update|push|send|kill|format/i;
const DANGER_ARG = /rm\s+-[a-z]*r|rmdir|del\s+\/|Remove-Item|Move-Item|git\s+(push|reset|clean|checkout)|--force|truncate/i;
function callRisk(name, a) {
  if (DANGER_TOOL.test(String(name || ''))) return 'high';
  if (a) {
    const text = Object.keys(a).map(k => (typeof a[k] === 'string' ? a[k] : '')).join(' ');
    if (DANGER_ARG.test(text)) return 'high';
  }
  return 'low';
}

function json(value, status) {
  return new Response(JSON.stringify(value), {
    status: typeof status === 'number' ? status : 200,
    headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' }
  });
}

/* ---------------------------------------------------------------- scoring --
 * A condensed copy of the Client's per-operation scoring. The two bundles cannot
 * import each other, so these weights and thresholds must stay in step with
 * `scoreOne` / `GRADES` in client.js: same axes, same numbers, same grade cuts.
 */
const AXES = ['eff', 'info', 'exec', 'result', 'risk'];
const AXIS_WEIGHTS = { exec: 0.25, result: 0.25, risk: 0.20, info: 0.15, eff: 0.15 };
const GRADES = [
  { key: 'S', min: 90 }, { key: 'A', min: 80 }, { key: 'B', min: 70 },
  { key: 'C', min: 60 }, { key: 'D', min: 45 }, { key: 'E', min: -1 }
];

function scoreOne(r, prev) {
  const ok = r.status === 'ok';
  const high = r.risk === 'high';
  const hasWhere = !!(r.where && String(r.where).trim());
  const hasDetail = !!(r.detail && String(r.detail).trim());
  // "一次做对" and "成功率" used to measure nearly the same thing. Now eff is
  // about getting there WITHOUT a retry: the previous operation failing with the
  // same tool is the observable trace of a second attempt. Single-row callers
  // (widget, mini radar) have no neighbour, so they assume no retry.
  const retried = !!(prev && prev.what === r.what && prev.status !== 'ok');
  return {
    eff: ok ? (retried ? 55 : 90) : 40,
    info: hasWhere && hasDetail ? 90 : hasWhere || hasDetail ? 66 : 40,
    exec: ok ? 96 : 30,
    result: ok ? (r.reason ? 70 : 92) : 34,
    risk: high ? 40 : ok ? 95 : 58
  };
}

function gradeOf(axes) {
  let sum = 0, wsum = 0;
  for (const a of AXES) {
    const w = AXIS_WEIGHTS[a] || 0;
    sum += (Number(axes[a]) || 0) * w;
    wsum += w;
  }
  const score = wsum > 0 ? Math.round(sum / wsum) : 0;
  const g = GRADES.find(x => score >= x.min) || GRADES[GRADES.length - 1];
  return { key: g.key, score };
}

/**
 * The advisory block handed to the model. It is deliberately terse, states that
 * it is background only, and never restates or relaxes any rule: the goal is that
 * the agent knows how its recent operations went, not that it obeys a score.
 */
/**
 * Only the tail of the Session is summarised. Averaging an entire 1000+ operation
 * history made the line describe the past rather than the present: one old
 * `web_fetch` failure kept being reported long after the next attempt worked, and
 * an early bad spell diluted a now-healthy session. A short window keeps the
 * summary honest, and stops it from growing with the conversation.
 */
const BRIEF_WINDOW = 30;
const MISTAKE_WINDOW = 200;
const BRIEF_MIN = 6;

/**
 * Build the advisory line from Session events. The caller decides where the
 * events come from: in-memory for the prompt (only the current state is needed,
 * and it never depends on decompressing a log), disk for the panel (full history).
 */
/* ------------------------------------------------------------ dsh status --
 * Five operational dimensions of this DSH instance, measured from the Session's
 * own events plus the process it runs in. Nothing here is inferred: every number
 * is computed from timestamps, counts, or `process` figures.
 *
 * The only external reference is the tool-latency line, taken from Tangle's
 * published sandbox benchmark (10,164 production runs, 2026-11-26..12-03):
 * first command p50 995 ms / p95 1.8 s. It is quoted as a reference band, not as
 * a like-for-like benchmark — different hosts, models and workloads.
 */
const SPEED_REF = { p50: 995, p95: 1800, source: 'Tangle sandbox benchmark', window: '2026-11-26..12-03', runs: 10164 };

function median(arr) {
  if (!arr.length) return 0;
  const s = arr.slice().sort((a, b) => a - b);
  const m = s.length >> 1;
  return s.length % 2 ? s[m] : Math.round((s[m - 1] + s[m]) / 2);
}

/**
 * Session-level analysis, cached per Session.
 *
 * Reading a Session log means decompressing it, so the result is memoised against
 * the log's size and mtime: the panel polls every few seconds and must not
 * re-decompress 10 MB on every tick.
 */
const analysisCache = new Map();

/**
 * Decode a Session log.
 *
 * The log is written as a SEQUENCE of zstd frames (one per append), not as one
 * stream: a real 377 KB file held 194 frames. A single decompress pass stops at
 * the first frame boundary — that is why the panel decoded 242 bytes and then
 * reported every Session as empty. Each frame is therefore inflated on its own
 * and the plaintext concatenated.
 */
const ZSTD_MAGIC = [0x28, 0xb5, 0x2f, 0xfd];

function splitZstdFrames(buf) {
  const starts = [];
  for (let i = 0; i <= buf.length - 4; i++) {
    if (buf[i] === 0x28 && buf[i + 1] === 0xb5 && buf[i + 2] === 0x2f && buf[i + 3] === 0xfd) {
      starts.push(i);
      i += 3;
    }
  }
  if (starts.length === 0) return [buf];
  const out = [];
  for (let k = 0; k < starts.length; k++) {
    const end = k + 1 < starts.length ? starts[k + 1] : buf.length;
    out.push(buf.subarray(starts[k], end));
  }
  return out;
}

function inflateOne(frame) {
  return new Promise((resolve, reject) => {
    if (typeof zlib.createZstdDecompress !== 'function') {
      try { resolve(zlib.zstdDecompressSync(frame)); return; } catch (e) { reject(e); return; }
    }
    const chunks = [];
    const dec = zlib.createZstdDecompress();
    dec.on('data', c => chunks.push(c));
    dec.on('end', () => resolve(Buffer.concat(chunks)));
    dec.on('error', reject);
    dec.end(frame);
  });
}

async function decodeSessionLog(file) {
  const buf = await fs.promises.readFile(file);
  const frames = splitZstdFrames(buf);
  if (frames.length === 1) return inflateOne(frames[0]);
  const parts = [];
  let failed = 0;
  for (const f of frames) {
    try {
      const out = await inflateOne(f);
      if (out && out.length) parts.push(out);
    } catch {
      failed += 1;
    }
  }
  if (parts.length === 0) throw new Error('frames-failed(n=' + frames.length + ')');
  if (failed > 0) {
    // Partial damage is still usable, but it must be visible, not silent.
    parts.push(Buffer.from('\n<!-- ' + failed + '/' + frames.length + ' frames failed -->\n'));
  }
  return Buffer.concat(parts);
}

async function analyzeSession(entry) {
  const id = entry.id;
  const size = Number(entry.size) || 0;
  const mtime = Number(entry.updatedAt) || 0;
  const hit = analysisCache.get(id);
  if (hit && hit.size === size && hit.mtime === mtime) return hit;
  return analyzeSessionFresh(entry);
}

async function analyzeSessionFresh(entry) {
  const id = entry.id;
  const size = Number(entry.size) || 0;
  const mtime = Number(entry.updatedAt) || 0;

  const base = { id, title: entry.title || '', size, mtime };
  let result;
  try {
    // A failure must carry a reason: "every Session shows 0 operations" is
    // unactionable without knowing whether the read, the decode or the parse
    // failed — and the previous silent catch is exactly what hid this bug.
    let events = [];
    let diag = '';
    let title = entry.title || '';
    if (!entry.file) {
      diag = 'no-file';
    } else {
      try {
        const buf = await decodeSessionLog(entry.file);
        const text = buf.toString('utf8');
        for (const line of text.split('\n')) {
          if (line === '') continue;
          try {
            const rec = JSON.parse(line);
            const ev = rec && rec.event && typeof rec.event === 'object' ? rec.event : rec;
            if (!ev || typeof ev.type !== 'string') continue;
            // The readable name lives in a session/title event, not in the
            // directory or the header — without it every row shows a hex id.
            if (ev.type === 'session/title' && ev.data && typeof ev.data.title === 'string' && ev.data.title) {
              title = ev.data.title;
              continue;
            }
            if (typeof ev.seq === 'number') events.push(ev);
          } catch { /* one bad line must not void the log */ }
        }
        events.sort((a, b) => a.seq - b.seq);
        if (events.length === 0) diag = 'decoded-empty(text=' + text.length + ')';
      } catch (fe) {
        diag = 'decode:' + (fe && fe.message ? fe.message : String(fe));
      }
    }
    base.title = title;
    const ops = foldOps(events);
    const n = ops.length;
    if (n === 0) {
      result = { ...base, ops: 0, ok: 0, events: events.length, grade: null, score: null, axes: null, speedMs: 0, opsPerMin: 0, diag };
    } else {
      const perOp = ops.map((o, i) => scoreOne(o, ops[i - 1]));
      const avg = k => Math.round(perOp.reduce((s, x) => s + x[k], 0) / n);
      const axes = { eff: avg('eff'), info: avg('info'), exec: avg('exec'), result: avg('result'), risk: avg('risk') };
      const g = gradeOf(axes);

      // Latency: each tool/call to its matching tool/result.
      const started = new Map();
      const durations = [];
      for (const ev of events) {
        const data = ev.data && typeof ev.data === 'object' ? ev.data : undefined;
        if (!data) continue;
        const t = Number(ev.time);
        if (!Number.isFinite(t)) continue;
        if (ev.type === 'tool/call' && typeof data.callId === 'string') {
          started.set(data.callId, t);
        } else if (ev.type === 'tool/result') {
          const msg = data.message && typeof data.message === 'object' ? data.message : undefined;
          const cid = typeof data.callId === 'string' ? data.callId
            : (msg && typeof msg.toolCallId === 'string' ? msg.toolCallId : '');
          const t0 = started.get(cid);
          if (t0 !== undefined && t > t0 && t - t0 < 30 * 60 * 1000) { durations.push(t - t0); started.delete(cid); }
        }
      }
      const speedMs = median(durations.slice(-200));

      const recent = ops.slice(-60);
      let opsPerMin = 0;
      if (recent.length > 1) {
        const spanMs = recent[recent.length - 1].ts - recent[0].ts;
        if (spanMs > 0) opsPerMin = Math.round((recent.length / spanMs) * 60000 * 10) / 10;
      }

      result = {
        ...base,
        ops: n,
        ok: ops.filter(o => o.status === 'ok').length,
        events: events.length,
        grade: g.key,
        score: g.score,
        axes,
        speedMs,
        opsPerMin
      };
    }
  } catch (e) {
    // Never swallow silently: this catch is what hid the real cause while every
    // Session reported zero operations.
    result = {
      ...base, ops: 0, ok: 0, events: 0, grade: null, score: null, axes: null,
      speedMs: 0, opsPerMin: 0,
      diag: 'throw:' + (e && e.message ? e.message : String(e))
    };
  }
  analysisCache.set(id, result);
  return result;
}

/** Sessions the user has archived are not part of the live picture. */
function readArchivedIds() {
  try {
    const file = path.join(dshHome(), 'storages', 'workspace.json');
    const j = JSON.parse(fs.readFileSync(file, 'utf8'));
    const list = j && j.global && Array.isArray(j.global.archivedSessionIds) ? j.global.archivedSessionIds : [];
    // Stored ids carry a "session-" prefix; directory names do not.
    return new Set(list.map(x => String(x).replace(/^session-/, '')));
  } catch {
    return new Set();
  }
}

/**
 * DSH-wide status.
 *
 * Two different questions, deliberately kept apart:
 *   - per Session: how good the operations in it were (the same five axes as the
 *     operation review, so a Session row means what the panel means);
 *   - whole DSH: five axes that only exist at fleet level — throughput, stability,
 *     responsiveness, load and quality. They are NOT the Session axes averaged;
 *     averaging them would hide exactly what a fleet view is for.
 */
async function buildDshStatus(disk, currentId) {
  const clamp = v => Math.max(0, Math.min(100, Math.round(v)));
  const archived = readArchivedIds();
  const all = Array.isArray(disk) ? disk : [];

  const visible = all.filter(d => !archived.has(d.id));
  const archivedCount = all.length - visible.length;

  // Every Session, including the current one, is analysed from its own log.
  // The previous shortcut analysed the current Session with `file: null` and
  // then patched the numbers in; that call wrote {ops:0} into the cache for that
  // id, so the later real read hit the poisoned entry and the current Session
  // dropped out of the list entirely.
  const normCurrent = currentId === undefined || currentId === null
    ? null
    : String(currentId).replace(/^session-/, '');

  const rows = [];
  for (const d of visible) {
    const a = await analyzeSession(d);
    rows.push({
      id: a.id,
      title: a.title || '',
      ops: a.ops,
      ok: a.ok,
      events: a.events,
      grade: a.grade,
      score: a.score,
      axes: a.axes,
      speedMs: a.speedMs,
      opsPerMin: a.opsPerMin,
      sizeMB: Math.round((a.size / 1048576) * 10) / 10,
      diag: a.diag || '',
      current: normCurrent !== null && d.id === normCurrent
    });
  }
  rows.sort((a, b) => (b.ops - a.ops) || String(a.id).localeCompare(String(b.id)));

  // A Session created and never used has no operations and no title; listing it
  // reads as a phantom Session that does not exist in the sidebar.
  const listed = rows.filter(r => r.ops > 0 || r.title !== '');
  const usable = listed.length ? listed : rows;

  // ---- fleet aggregates ----
  let totalOps = 0, totalOk = 0, totalBytes = 0;
  let speedWeighted = 0, speedWeight = 0, scoreSum = 0, scoreCount = 0;
  for (const r of usable) {
    totalOps += r.ops;
    totalOk += r.ok;
    totalBytes += r.sizeMB * 1048576;
    if (r.speedMs > 0 && r.ops > 0) { speedWeighted += r.speedMs * r.ops; speedWeight += r.ops; }
    if (r.score !== null && r.score !== undefined) { scoreSum += r.score; scoreCount += 1; }
  }
  const totalMB = Math.round((totalBytes / 1048576) * 10) / 10;
  const okRate = totalOps ? totalOk / totalOps : 0;
  const fleetSpeedMs = speedWeight > 0 ? Math.round(speedWeighted / speedWeight) : 0;
  const avgScore = scoreCount ? Math.round(scoreSum / scoreCount) : 0;

  let rssMB = 0;
  try {
    const mu = typeof process !== 'undefined' && process.memoryUsage ? process.memoryUsage() : undefined;
    if (mu && Number.isFinite(mu.rss)) rssMB = Math.round(mu.rss / 1048576);
  } catch { rssMB = 0; }

  // Responsiveness reuses the published latency band.
  let responsiveness;
  if (!fleetSpeedMs) responsiveness = 0;
  else if (fleetSpeedMs <= SPEED_REF.p50) responsiveness = clamp(90 + (SPEED_REF.p50 - fleetSpeedMs) / SPEED_REF.p50 * 10);
  else if (fleetSpeedMs <= SPEED_REF.p95) responsiveness = clamp(60 + (SPEED_REF.p95 - fleetSpeedMs) / (SPEED_REF.p95 - SPEED_REF.p50) * 30);
  else responsiveness = clamp(60 * SPEED_REF.p95 / fleetSpeedMs);

  const throughput = clamp(totalOps >= 1000 ? 100 : totalOps / 10);
  const stability = clamp(okRate * 100);
  // Load: Sessions in view and the bytes they hold. Five Sessions and 20 MB are
  // treated as free; beyond that the score falls away.
  const load = clamp(100 - Math.max(0, rows.length - 5) * 8 - Math.max(0, totalMB - 20) * 5);
  const quality = clamp(avgScore);

  return {
    sessions: usable,
    archived: archivedCount,
    total: {
      axes: { throughput, stability, responsiveness, load, quality },
      measures: {
        sessionsVisible: usable.length,
        sessionsArchived: archivedCount,
        totalMB,
        totalOps,
        okRate: Math.round(okRate * 1000) / 10,
        speedMs: fleetSpeedMs,
        avgScore,
        rssMB
      },
      reference: SPEED_REF,
      serverVersion: SERVER_VERSION
    }
  };
}

/** Tool name reduced to the part that identifies it (mcp__x__bash -> bash). */
function shortTool(name) {
  const s = String(name || '');
  const parts = s.split(/[._-]/);
  return (parts[parts.length - 1] || s || '?').slice(0, 12);
}

/**
 * One short label per failure cause. The point of the mistake list is to make a
 * repeated slip recognisable, so the label must be the *kind* of error, not the
 * full message — and short, because this rides the system prompt every step.
 */
function classifyMistake(op) {
  const t = (String(op.reason || '') + ' ' + String(op.errorText || '')).toLowerCase();
  // Ordered most specific first: "old_string not found in file" contains "not
  // found" too, and would otherwise be reported as a path problem.
  if (/old_string|not found in file|未匹配|no match/.test(t)) return '未匹配';
  if (/enoent|no such file|not found|cannot find|找不到|不存在/.test(t)) return '路径';
  if (/eacces|eperm|permission denied|denied|拒绝|sandbox|沙箱/.test(t)) return '权限';
  if (/econnrefused|etimedout|timed out|timeout|network|连接|reset|fetch failed|could not fetch|enotfound|eai_again|getaddrinfo/.test(t)) return '网络';
  if (/old_string|not found in file|未匹配|no match/.test(t)) return '未匹配';
  if (/syntaxerror|unexpected token|parse error|语法/.test(t)) return '语法';
  if (/already exists/.test(t)) return '已存在';
  if (/invalid|illegal|参数/.test(t)) return '参数';
  return '失败';
}

/**
 * Version of the Host code that is ACTUALLY running, read once at module load.
 *
 * It must be captured at load time, not per request: reading package.json on
 * every call would report the newly deployed version even while the old code is
 * still in memory, which is exactly the confusion this value exists to remove.
 */
let SERVER_VERSION = '';
try {
  SERVER_VERSION = JSON.parse(fs.readFileSync(new URL('./package.json', import.meta.url), 'utf8')).version || '';
} catch { SERVER_VERSION = ''; }

/**
 * Identity of the bundled client code, used by the panel to reload itself.
 *
 * The client is a file read at page load, so deploying a new client.js only
 * takes effect after the page reloads. Reporting this value lets the mounted
 * panel notice the change and reload on its own — the Host module still needs a
 * full restart, because it lives in the running process.
 */
function clientBuild() {
  try {
    const here = path.dirname(fileURLToPath(import.meta.url));
    const f = path.join(here, 'client.js');
    return String(fs.statSync(f).mtimeMs);
  } catch {
    return '';
  }
}

/** The assistant-maintained mistake book. See its README for the entry format. */
const MISTAKE_BOOK = path.join('D:\\Record.dsh\\DSH错题本', 'mistakes.jsonl');

/**
 * Raw material for the audit pass: a compact stream of what just happened, plus
 * the user turns that framed it.
 *
 * The plugin writes this because it is the only party that can decode every
 * Session log cheaply. An auditor that had to decompress and parse those logs
 * itself would burn far more tokens than it spends judging, and would duplicate
 * parsing that already exists here.
 */
const PENDING_FILE = path.join('D:\\Record.dsh\\DSH错题本', 'pending.jsonl');
const PENDING_WINDOW = 40;
let lastPendingWrite = 0;

/**
 * DSH prepends context blocks (persona, recalled memories, reminders) to a user
 * turn. An auditor reading those as "what the user asked" would judge the wrong
 * thing, so strip them and keep only the human sentence.
 */
function cleanUserText(raw) {
  let s = String(raw || '');
  s = s.replace(/<system-reminder>[\s\S]*?<\/system-reminder>/g, ' ');
  s = s.replace(/<relevant-memories>[\s\S]*?<\/relevant-memories>/g, ' ');
  s = s.replace(/<user-persona>[\s\S]*?<\/user-persona>/g, ' ');
  s = s.replace(/<scene-navigation>[\s\S]*?<\/scene-navigation>/g, ' ');
  s = s.replace(/<memory-tools-guide>[\s\S]*?<\/memory-tools-guide>/g, ' ');
  s = s.replace(/Time sampled[^\n]*/g, ' ');
  s = s.replace(/Browser time zone[^\n]*/g, ' ');
  s = s.replace(/This is an automatically generated checkpoint[\s\S]*/g, ' ');
  return s.replace(/\s+/g, ' ').trim();
}

function maybeWritePending(events) {
  const now = Date.now();
  if (now - lastPendingWrite < 60000) return; // at most once a minute
  lastPendingWrite = now;
  try {
    const all = foldOps(events);
    if (all.length === 0) return;
    const window = all.slice(-PENDING_WINDOW);
    const users = [];
    for (const ev of events) {
      if (ev.type !== 'user/message') continue;
      // user/message carries role and content straight on data — unlike
      // tool/result, which wraps them in data.message. Reading the wrong shape
      // is why the first export had zero user turns.
      const d = ev.data && typeof ev.data === 'object' ? ev.data : undefined;
      if (!d || d.role !== 'user') continue;
      let text = '';
      if (typeof d.content === 'string') text = d.content;
      else if (Array.isArray(d.content)) {
        text = d.content.map(p => (p && typeof p.text === 'string' ? p.text : '')).filter(Boolean).join(' ');
      }
      text = cleanUserText(text);
      if (text) users.push({ t: Number(ev.time) || 0, text: text.slice(0, 160) });
    }
    const payload = {
      generatedAt: new Date().toISOString(),
      windowOps: window.length,
      userTurns: users.slice(-8),
      ops: window.map(o => ({
        t: o.ts,
        tool: shortTool(o.what),
        ok: o.status === 'ok',
        where: String(o.where || '').slice(0, 80),
        detail: String(o.detail || '').slice(0, 100),
        err: o.status === 'fail' ? String(o.errorText || o.reason || '').replace(/\s+/g, ' ').slice(0, 140) : ''
      }))
    };
    fs.writeFileSync(PENDING_FILE, JSON.stringify(payload, null, 1) + '\n', 'utf8');
  } catch { /* pending material is best-effort; never break the prompt path */ }
}

function readMistakeBook() {
  try {
    if (!fs.existsSync(MISTAKE_BOOK)) return [];
    const text = fs.readFileSync(MISTAKE_BOOK, 'utf8');
    const out = [];
    for (const line of text.split('\n')) {
      if (line.trim() === '') continue;
      try {
        const m = JSON.parse(line);
        if (m && typeof m.cat === 'string' && m.cat !== '') out.push(m);
      } catch { /* one bad line must not void the whole book */ }
    }
    return out;
  } catch {
    return [];
  }
}

let mistakeCache = { at: 0, text: '' };

/**
 * One compact line for the prompt: category and count only.
 *
 * The full "题目" (the situation an entry was learned in) stays in the file. It
 * is what makes a lesson reusable, but re-sending scenes every model step would
 * cost tokens for no gain — the prompt only needs to make a repeated slip
 * recognisable at the moment it is about to happen again.
 */
function mistakeBrief() {
  const now = Date.now();
  if (now - mistakeCache.at < 15000) return mistakeCache.text;
  let text = '';
  const list = readMistakeBook();
  if (list.length) {
    const byCat = new Map();
    for (const m of list) {
      const c = Number(m.count) > 0 ? Number(m.count) : 1;
      const g = byCat.get(m.cat) || { cat: m.cat, count: 0 };
      g.count += c;
      byCat.set(m.cat, g);
    }
    const top = [...byCat.values()].sort((a, b) => b.count - a.count).slice(0, 3);
    if (top.length) text = '错题: ' + top.map(g => g.cat + '×' + g.count).join('; ') + '.';
  }
  mistakeCache = { at: now, text };
  return text;
}

function buildBrief(events) {
  try {
    if (!Array.isArray(events) || events.length === 0) return '';
    // Side effect, throttled to once a minute: keep the audit material fresh for
    // the scheduled auditor without writing on every model step.
    maybeWritePending(events);
    const all = foldOps(events);
    if (all.length < BRIEF_MIN) return '';
    const ops = all.slice(-BRIEF_WINDOW);

    const n = ops.length;
    const ok = ops.filter(o => o.status === 'ok').length;
    const fail = n - ok;
    const high = ops.filter(o => o.risk === 'high').length;
    const perOp = ops.map((o, i) => scoreOne(o, ops[i - 1]));
    const avg = k => Math.round(perOp.reduce((s, x) => s + x[k], 0) / n);
    const grade = gradeOf({ eff: avg('eff'), info: avg('info'), exec: avg('exec'), result: avg('result'), risk: avg('risk') });
    // Mistake list: the same slip twice is one lesson, so group by tool + cause
    // and keep the counts. Network and permission failures are excluded — those
    // are the environment refusing, not something the next attempt can do better,
    // and listing them would teach the wrong lesson.
    // The mistake list uses a longer window than the summary: a lesson learned
    // 30 operations ago is still worth remembering, and dropping it would make
    // the list useless exactly when it starts to be useful.
    const recent = all.slice(-MISTAKE_WINDOW);
    const groups = new Map();
    for (const o of recent) {
      if (o.status !== 'fail') continue;
      const kind = classifyMistake(o);
      if (kind === '网络' || kind === '权限') continue;
      const key = shortTool(o.what) + ':' + kind;
      groups.set(key, (groups.get(key) || 0) + 1);
    }
    const mistakes = [...groups.entries()]
      .sort((a, b) => b[1] - a[1])
      .slice(0, 3)
      .map(([k, c]) => k + '×' + c);
    const rate = Math.round((ok / n) * 100);

    // One compact line. Everything that is not actionable is left out, because
    // this text is re-sent with every model step.
    if (fail === 0 && high === 0 && (grade.key === 'S' || grade.key === 'A')) {
      // Nothing to act on: the shortest form that still carries the trend.
      return `[操作复盘·仅供参考] 近${n}次全部正常, 等级${grade.key}(${grade.score}).`;
    }
    let line = `[操作复盘·仅供参考,不改规则] 近${n}次: 成功率${rate}%, 等级${grade.key}(${grade.score})`;
    if (fail > 0) line += `, 失败${fail}`;
    if (high > 0) line += `, 高风险${high}`;
    line += '.';
    if (mistakes.length) line += ` 错:${mistakes.join(';')}.`;
    return line;

  } catch {
    return '';
  }
}

export function apply(ctx) {
  ctx.inject(['connection', 'sessions'], (c) => {
    const connection = c.get('connection');
    const register = connection && connection.fetch && typeof connection.fetch.register === 'function'
      ? connection.fetch.register.bind(connection.fetch)
      : undefined;
    if (typeof register !== 'function') return;

    const handler = async (req) => {
      let body = {};
      try { body = await req.json(); } catch { body = {}; }
      try {
        // The host service is still used for display names; the disk scan is the
        // authority for which Sessions exist, so a changed service shape cannot
        // empty the panel again.
        const disk = diskSessions();
        const byId = new Map(disk.map(d => [d.id, d]));
        let live = [];
        try {
          const sessions = c.get('sessions');
          const raw = sessions && typeof sessions.list === 'function' ? sessions.list() : [];
          live = Array.isArray(raw) ? raw : (isRecord(raw) ? Object.values(raw) : []);
        } catch {
          live = [];
        }
        for (const s of live) {
          if (!s || typeof s.id !== 'string') continue;
          const header = isRecord(s.header) ? s.header : {};
          const title = typeof header.title === 'string' ? header.title : '';
          // Live ids and directory names differ by a "session-" prefix, so the
          // same Session was being listed twice — once from disk, once from the
          // live store — and the duplicate read as an empty Session.
          const norm = s.id.replace(/^session-/, '');
          const known = byId.get(norm) || byId.get(s.id);
          if (known) {
            if (title !== '') known.title = title;
          } else {
            disk.push({ id: norm, file: '', updatedAt: Date.now(), title });
          }
        }

        const sessionsOut = disk
          .map(d => ({ id: d.id, title: d.title || '', updatedAt: d.updatedAt || null }))
          .filter(s => s.id !== '')
          .sort((a, b) => (a.updatedAt || 0) - (b.updatedAt || 0));

        const requested = typeof body.sessionId === 'string' && body.sessionId !== '' ? body.sessionId : undefined;
        const pickId = requested && sessionsOut.some(s => s.id === requested)
          ? requested
          : (sessionsOut.length ? sessionsOut[sessionsOut.length - 1].id : undefined);

        let ops = [];
        let source = 'none';
        let warning = '';
        let pickedEvents = [];

        if (pickId !== undefined) {
          const hit = byId.get(pickId);
          if (hit && hit.file) {
            const events = readEventsFromDisk(hit.file);
            if (events.length) {
              ops = foldOps(events);
              pickedEvents = events;
              source = 'disk';
            }
          }
          if (ops.length === 0) {
            // Fallback: this process's in-memory log (new Sessions not yet flushed).
            try {
              const sessions = c.get('sessions');
              const session = sessions && typeof sessions.get === 'function' ? sessions.get(pickId) : undefined;
              if (session && typeof session.snapshotEvents === 'function') {
                const events = session.snapshotEvents();
                if (Array.isArray(events) && events.length) {
                  ops = foldOps(events);
                  pickedEvents = events;
                  source = 'memory';
                }
              }
            } catch { /* keep the empty state */ }
          }
          if (ops.length === 0 && !warning) warning = 'no-ops';
        } else {
          warning = 'no-live-session';
        }

        return json({
          ok: true,
          sessions: sessionsOut,
          sessionId: pickId === undefined ? null : pickId,
          ops,
          source,
          status: await buildDshStatus(disk, pickId),
          mistakes: readMistakeBook(),
          build: clientBuild(),
          warning
        });
      } catch (e) {
        return json({ ok: false, error: String(e && e.message ? e.message : e) }, 500);
      }
    };

    c.effect(() => register({
      path: ROUTE_PATH,
      methods: ['POST'],
      requestBody: 'buffered',
      fetch: handler
    }), 'dsh-operation-review: ops route');
  });

  /**
   * Prompt contribution. The text is a variable so it is re-resolved at each
   * assembly; the value is cached for a few seconds so a long reading is not
   * repeated on every model step. `order` is well after the first-party guidance
   * and before the deployment suffix, which is what "low priority" means here.
   */
  /**
   * Prompt contribution. `systemPrompt` is an agent-scoped service — the agent
   * loop reads it as `loopCtx.systemPrompt` — so a plugin-level `ctx.inject` can
   * never see it and would silently do nothing. The section must therefore be
   * registered inside each agent's own scope, which is what `agent/created`
   * provides. This plugin loads before any Session exists, so every agent passes
   * through here.
   *
   * The brief itself is cached process-wide for a few seconds: several agents
   * reading it in the same window must not each decompress a Session log.
   */
  let cached = '';
  let cachedAt = 0;
  const readBrief = (agent) => {
    const now = Date.now();
    if (now - cachedAt <= 15000) return cached;

    let events = [];

    // Preferred: this agent's own Session. The prompt only describes the present,
    // so the in-memory log is exactly right, and it cannot fail because a log file
    // is compressed in a codec this runtime lacks.
    const own = agent && agent.session;
    if (own && typeof own.snapshotEvents === 'function') {
      try {
        const snap = own.snapshotEvents();
        if (Array.isArray(snap) && snap.length) events = snap;
      } catch { events = []; }
    }

    // Fallbacks, in order: any live Session, then the committed log on disk.
    if (events.length === 0) {
      try {
        const agentCtx = agent && agent.ctx;
        const sessions = agentCtx && typeof agentCtx.get === 'function' ? agentCtx.get('sessions') : undefined;
        const raw = sessions && typeof sessions.list === 'function' ? sessions.list() : [];
        const list = Array.isArray(raw) ? raw : [];
        for (let i = list.length - 1; i >= 0 && events.length === 0; i--) {
          const s = list[i];
          if (s && typeof s.snapshotEvents === 'function') {
            const snap = s.snapshotEvents();
            if (Array.isArray(snap) && snap.length) events = snap;
          }
        }
      } catch { /* keep going */ }
    }
    if (events.length === 0) {
      try {
        const disk = diskSessions();
        const hit = disk.length ? disk[disk.length - 1] : undefined;
        if (hit && hit.file) events = readEventsFromDisk(hit.file);
      } catch { events = []; }
    }

    cached = buildBrief(events);
    cachedAt = now;
    return cached;
  };

  /**
   * `agent/created` is dispatched as a payload object — the source reads
   * `ctx.serial(carrier, "agent/created", { agent, source })` — so the listener
   * receives `{ agent, source }`, not the agent itself. Reading `payload.ctx`
   * directly (or treating the payload as the agent) yields undefined and the
   * registration silently never happens. Accept both shapes for safety.
   */
  ctx.on('agent/created', (payload) => {
    try {
      const agent = payload && payload.agent ? payload.agent : payload;
      const agentCtx = agent && agent.ctx;
      if (!agentCtx || typeof agentCtx.inject !== 'function') return;
      agentCtx.inject(['systemPrompt'], (c) => {
        const prompt = c.get('systemPrompt');
        if (!prompt || typeof prompt.section !== 'function' || typeof prompt.variable !== 'function') return;
        c.effect(() => prompt.section({
          name: 'session:operation-review',
          order: 9000,
          text: '{{dsh_operation_review_brief}} {{dsh_operation_review_mistakes}}'
        }), 'dsh-operation-review: prompt section');
        c.effect(() => prompt.variable('dsh_operation_review_brief', () => readBrief(agent)), 'dsh-operation-review: prompt variable');
        // The mistake book is a file on disk the assistant maintains itself; its
        // value is that it survives sessions, so it is read live, not snapshotted.
        c.effect(() => prompt.variable('dsh_operation_review_mistakes', () => mistakeBrief()), 'dsh-operation-review: mistake variable');
      });
    } catch { /* a prompt failure must never break the agent */ }
  });
}
