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
      out.push({ id, file, updatedAt: mtime, workspace: ws.name });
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

        if (pickId !== undefined) {
          const hit = byId.get(pickId);
          if (hit && hit.file) {
            const events = readEventsFromDisk(hit.file);
            if (events.length) {
              ops = foldOps(events);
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
}
