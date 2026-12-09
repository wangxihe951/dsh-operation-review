/**
 * Host half of dsh-operation-review.
 *
 * The Client panel cannot read Sessions: on the browser side `ctx.get('sessions')`
 * is not the host sessions service (it has no get/list), and the `main` slot does
 * not hand the panel a Session. So the Host owns the data and exposes one exact
 * POST route; the panel fetches it.
 *
 * Route registration uses the verified public shape:
 *   ctx.get('connection').fetch.register({ path, methods:['POST'], requestBody:'buffered', fetch })
 * Handler receives a standard Request and returns a standard Response.
 *
 * Read-only: it only lists Sessions and reads their committed events. Nothing is
 * appended, no tool is registered, and no file is written.
 */
const ROUTE_PATH = '/api/dsh-operation-review/ops';

/** One row per tool call, joined with its tool/result outcome. */
function foldOps(events) {
  const rows = [];
  const byCall = new Map();
  for (const ev of events) {
    if (!ev || typeof ev !== 'object') continue;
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
    const sessions = c.get('sessions');
    const register = connection && connection.fetch && typeof connection.fetch.register === 'function'
      ? connection.fetch.register.bind(connection.fetch)
      : undefined;
    if (typeof register !== 'function' || !sessions) return;

    const handler = async (req) => {
      let body = {};
      try { body = await req.json(); } catch { body = {}; }
      try {
        const list = typeof sessions.list === 'function' ? sessions.list() : [];
        const normalized = (Array.isArray(list) ? list : []).map((s) => {
          const header = s && s.header && typeof s.header === 'object' ? s.header : {};
          return {
            id: typeof s.id === 'string' ? s.id : '',
            title: typeof header.title === 'string' ? header.title : '',
            updatedAt: Number.isFinite(Number(header.updatedAt)) ? Number(header.updatedAt) : null
          };
        }).filter((s) => s.id !== '');

        const requested = typeof body.sessionId === 'string' && body.sessionId !== '' ? body.sessionId : undefined;
        const pickId = requested && normalized.some((s) => s.id === requested)
          ? requested
          : (normalized.length ? normalized[normalized.length - 1].id : undefined);

        let ops = [];
        let warning = '';
        if (pickId !== undefined) {
          const session = typeof sessions.get === 'function' ? sessions.get(pickId) : undefined;
          if (session !== undefined && session !== null) {
            let events;
            try {
              events = typeof session.snapshotEvents === 'function'
                ? session.snapshotEvents()
                : (typeof session.events === 'object' && Array.isArray(session.events) ? session.events : undefined);
            } catch (e) {
              warning = 'read-failed: ' + String(e && e.message ? e.message : e);
            }
            if (Array.isArray(events)) ops = foldOps(events);
            else if (!warning) warning = 'no-event-reader';
          } else {
            warning = 'session-not-found';
          }
        } else {
          warning = 'no-live-session';
        }

        return json({ ok: true, sessions: normalized, sessionId: pickId === undefined ? null : pickId, ops, warning });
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
