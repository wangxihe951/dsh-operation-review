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
  let text;
  try {
    const buf = fs.readFileSync(file);
    try {
      text = zlib.zstdDecompressSync(buf).toString('utf8');
    } catch {
      text = buf.toString('utf8');
    }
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
        row.reason = data.error && typeof data.error.reason === 'string' ? data.error.reason : '';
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

function scoreOne(r) {
  const ok = r.status === 'ok';
  const high = r.risk === 'high';
  const hasWhere = !!(r.where && String(r.where).trim());
  const hasDetail = !!(r.detail && String(r.detail).trim());
  const isRead = /^(read|list|glob|grep|search|web_search|fetch|get)/i.test(String(r.what || ''));
  return {
    eff: ok ? (isRead ? 92 : 84) : 46,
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

function computeStatus(events, ops, disk) {
  const clamp = v => Math.max(0, Math.min(100, Math.round(v)));

  // Tool latency: tool/call -> its matching tool/result, in milliseconds.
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
      const id = typeof data.callId === 'string' ? data.callId
        : (msg && typeof msg.toolCallId === 'string' ? msg.toolCallId : '');
      const t0 = started.get(id);
      if (t0 !== undefined && t > t0 && t - t0 < 30 * 60 * 1000) {
        durations.push(t - t0);
        started.delete(id);
      }
    }
  }
  const speedMs = median(durations.slice(-200));

  // Throughput: operations per minute over the span of the measured window.
  const recent = ops.slice(-60);
  let opsPerMin = 0;
  if (recent.length > 1) {
    const spanMs = recent[recent.length - 1].ts - recent[0].ts;
    if (spanMs > 0) opsPerMin = Math.round((recent.length / spanMs) * 60000 * 10) / 10;
  }

  const n = ops.length;
  const okRate = n ? ops.filter(o => o.status === 'ok').length / n : 0;

  // Context pressure. The score follows THIS Session, because that is the only
  // history a model step carries — other Sessions never enter this context, so
  // charging this one for them would be wrong. The fleet figures below are shown
  // alongside so the overall load on this DSH is still visible.
  const ctxEvents = events.length;

  let sessionsTotal = 0;
  let totalMB = 0;
  let longestMB = 0;
  try {
    const fleet = Array.isArray(disk) ? disk : diskSessions();
    sessionsTotal = fleet.length;
    let totalBytes = 0;
    let longestBytes = 0;
    for (const d of fleet) {
      const s = Number(d.size) || 0;
      totalBytes += s;
      if (s > longestBytes) longestBytes = s;
    }
    totalMB = Math.round((totalBytes / 1048576) * 10) / 10;
    longestMB = Math.round((longestBytes / 1048576) * 10) / 10;
  } catch { /* fleet figures stay zero */ }

  let rssMB = 0;
  try {
    const mu = typeof process !== 'undefined' && process.memoryUsage ? process.memoryUsage() : undefined;
    if (mu && Number.isFinite(mu.rss)) rssMB = Math.round(mu.rss / 1048576);
  } catch { rssMB = 0; }

  // Piecewise against the published band: at or under p50 is 90-100, up to p95 is
  // 60-90, beyond p95 falls off in proportion.
  let speed;
  if (!speedMs) speed = 0;
  else if (speedMs <= SPEED_REF.p50) speed = clamp(90 + (SPEED_REF.p50 - speedMs) / SPEED_REF.p50 * 10);
  else if (speedMs <= SPEED_REF.p95) speed = clamp(60 + (SPEED_REF.p95 - speedMs) / (SPEED_REF.p95 - SPEED_REF.p50) * 30);
  else speed = clamp(60 * SPEED_REF.p95 / speedMs);

  // 4-8 operations a minute is a healthy interactive pace.
  const throughput = clamp(opsPerMin <= 0 ? 0 : opsPerMin >= 4 ? 100 : opsPerMin * 25);
  const stability = clamp(okRate * 100);
  // More carried history is heavier: 500 events is free, then 1 point per 200.
  const context = clamp(100 - Math.max(0, (ctxEvents - 500) / 200));
  // Resident memory: 400 MB is free, then 1 point per 15 MB.
  const resource = clamp(rssMB <= 0 ? 0 : 100 - Math.max(0, (rssMB - 400) / 15));

  return {
    measures: {
      speedMs, opsPerMin,
      okRate: Math.round(okRate * 1000) / 10,
      ctxEvents, rssMB,
      sessionsTotal, totalMB, longestMB,
      samples: durations.length
    },
    reference: SPEED_REF,
    axes: { speed, throughput, stability, context, resource }
  };
}

function buildBrief(events) {
  try {
    if (!Array.isArray(events) || events.length === 0) return '';
    const all = foldOps(events);
    if (all.length < BRIEF_MIN) return '';
    const ops = all.slice(-BRIEF_WINDOW);

    const n = ops.length;
    const ok = ops.filter(o => o.status === 'ok').length;
    const fail = n - ok;
    const high = ops.filter(o => o.risk === 'high').length;
    const perOp = ops.map(scoreOne);
    const avg = k => Math.round(perOp.reduce((s, x) => s + x[k], 0) / n);
    const grade = gradeOf({ eff: avg('eff'), info: avg('info'), exec: avg('exec'), result: avg('result'), risk: avg('risk') });
    // Same tool failing repeatedly is one fact, not three: de-duplicate.
    const fails = [...new Set(ops.filter(o => o.status === 'fail').map(o => String(o.what || '')))].filter(Boolean);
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
    if (fails.length) line += ` 窗口内失败: ${fails.slice(0, 2).join('/')}.`;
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
          const known = byId.get(s.id);
          if (known) {
            if (title !== '') known.title = title;
          } else {
            // A live Session with no log on disk yet (brand new): no events, but
            // it should still appear in the picker.
            disk.push({ id: s.id, file: '', updatedAt: Date.now(), title });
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
          status: computeStatus(pickedEvents, ops, disk),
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
          text: '{{dsh_operation_review_brief}}'
        }), 'dsh-operation-review: prompt section');
        c.effect(() => prompt.variable('dsh_operation_review_brief', () => readBrief(agent)), 'dsh-operation-review: prompt variable');
      });
    } catch { /* a prompt failure must never break the agent */ }
  });
}
