/**
 * dsh-operation-review — Host of the Mistake Book (错题本).
 *
 * One focus: remember the judgement errors the assistant made while carrying
 * out the user's commands, and put the smallest useful reminder back into the
 * next thinking step.
 *
 * Flow:
 *   1. On an agent turn the Host exports the current session's latest
 *      operations + real user turns to the pending file on E:.
 *      (Audit sessions are skipped — otherwise the auditor reads its own echo.)
 *   2. A scheduled auditor reads that file and writes NEW entries or repeat
 *      marks to a workspace inbox, because its sandbox can write the workspace
 *      but not E:.
 *   3. The Host merges the inbox into the book on E: and clears the inbox.
 *   4. The prompt gets one short line: `错题: 分类×次数; ...`.
 *   5. The settings section reads everything through one route.
 *
 * Read-only toward Session logs: only the in-memory snapshot is used for the
 * pending export, so no log decoding (and none of its failure modes) is needed.
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROUTE_PATH = '/api/dsh-operation-review/mistakes';
const BOOK_DIR = path.join('E:\\新建文件夹\\_工作记录', 'DSH错题本');
const BOOK_FILE = path.join(BOOK_DIR, 'mistakes.jsonl');
const PENDING_FILE = path.join(BOOK_DIR, 'pending.jsonl');
const INBOX_NAME = '.dsh-mistake-inbox.jsonl';
const PENDING_WINDOW = 40;
const PENDING_INTERVAL = 60000;

function dshHome() {
  const env = process.env.DSH_HOME;
  return env && env.trim() !== '' ? env.trim() : path.join(os.homedir(), '.dsh');
}

function json(value, status = 200) {
  return new Response(JSON.stringify(value), {
    status,
    headers: { 'content-type': 'application/json; charset=utf-8' }
  });
}

function isRecord(v) { return v !== null && typeof v === 'object' && !Array.isArray(v); }

function parseArgs(args) {
  if (isRecord(args)) return args;
  if (typeof args === 'string' && args !== '') {
    try {
      const v = JSON.parse(args);
      if (isRecord(v)) return v;
    } catch { /* not JSON */ }
  }
  return {};
}

const PATH_KEYS = ['path', 'file_path', 'filePath', 'notebook_path', 'target_file', 'file', 'cwd', 'workdir'];

function argWhere(a) {
  for (const k of PATH_KEYS) {
    if (typeof a[k] === 'string' && a[k].trim() !== '') return a[k];
  }
  return '';
}

function argSummary(a) {
  const keys = Object.keys(a);
  if (keys.length === 0) return '';
  const bits = [];
  for (const k of keys.slice(0, 3)) {
    const v = a[k];
    const s = typeof v === 'string' ? v : JSON.stringify(v);
    if (s !== undefined && s !== null && s !== '') bits.push(k + '=' + String(s).slice(0, 70));
  }
  return bits.join(' ').slice(0, 140);
}

/**
 * Tool calls paired with their results. Deliberately small: only what the
 * auditor needs to recognise a judgement error (what ran, did it work, what
 * error came back).
 */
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
        ts: Number.isFinite(Number(ev.time)) ? Number(ev.time) : null,
        what: typeof data.name === 'string' && data.name ? data.name : 'tool',
        where: argWhere(args),
        detail: argSummary(args),
        status: 'ok',
        errorText: ''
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

/** Tool name reduced to the part that identifies it (mcp__x__bash -> bash). */
function shortTool(name) {
  const s = String(name || '');
  const parts = s.split(/[._-]/);
  return (parts[parts.length - 1] || s || '?').slice(0, 12);
}

/** DSH prepends persona/memory/reminder blocks to a user turn; keep only the human text. */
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

function userEventText(events) {
  const out = [];
  for (const ev of events) {
    if (ev.type !== 'user/message') continue;
    const d = ev.data && typeof ev.data === 'object' ? ev.data : undefined;
    if (!d || d.role !== 'user') continue;
    let text = '';
    if (typeof d.content === 'string') text = d.content;
    else if (Array.isArray(d.content)) {
      text = d.content.map(p => (p && typeof p.text === 'string' ? p.text : '')).filter(Boolean).join(' ');
    }
    const t = cleanUserText(text);
    if (t) out.push(t);
  }
  return out;
}

function isAuditSession(events) {
  for (const t of userEventText(events)) {
    if (t.includes('操作复盘审计员') || t.includes('错题审计员')) return true;
  }
  return false;
}

let lastPendingWrite = 0;

/**
 * Export raw material for the auditor. Throttled to once a minute so a long
 * turn does not rewrite the file on every model step.
 */
function maybeWritePending(events) {
  const now = Date.now();
  if (now - lastPendingWrite < PENDING_INTERVAL) return;
  lastPendingWrite = now;
  try {
    if (isAuditSession(events)) return;
    const all = foldOps(events);
    if (all.length === 0) return;
    const window = all.slice(-PENDING_WINDOW);
    const users = [];
    for (const ev of events) {
      if (ev.type !== 'user/message') continue;
      const d = ev.data && typeof ev.data === 'object' ? ev.data : undefined;
      if (!d || d.role !== 'user') continue;
      let text = '';
      if (typeof d.content === 'string') text = d.content;
      else if (Array.isArray(d.content)) {
        text = d.content.map(p => (p && typeof p.text === 'string' ? p.text : '')).filter(Boolean).join(' ');
      }
      const t = cleanUserText(text);
      if (t) users.push({ t: Number(ev.time) || 0, text: t.slice(0, 160) });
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
        err: o.status === 'fail' ? String(o.errorText || '').replace(/\s+/g, ' ').slice(0, 140) : ''
      }))
    };
    fs.mkdirSync(BOOK_DIR, { recursive: true });
    fs.writeFileSync(PENDING_FILE, JSON.stringify(payload, null, 1) + '\n', 'utf8');
  } catch { /* best effort */ }
}

function readBookRaw() {
  if (!fs.existsSync(BOOK_FILE)) return [];
  const text = fs.readFileSync(BOOK_FILE, 'utf8');
  const out = [];
  for (const line of text.split('\n')) {
    if (line.trim() === '') continue;
    try {
      const m = JSON.parse(line);
      if (m && typeof m.cat === 'string' && m.cat !== '') out.push(m);
    } catch { /* one bad line must not void the whole book */ }
  }
  return out;
}

function writeBookRaw(list) {
  const tmp = BOOK_FILE + '.tmp';
  fs.mkdirSync(BOOK_DIR, { recursive: true });
  fs.writeFileSync(tmp, list.map(m => JSON.stringify(m)).join('\n') + '\n', 'utf8');
  fs.renameSync(tmp, BOOK_FILE);
}

/** Workspace root (where the auditor's sandbox can write). */
function workspaceRoot() {
  try {
    const file = path.join(dshHome(), 'storages', 'workspace.json');
    const j = JSON.parse(fs.readFileSync(file, 'utf8'));
    const id = j && j.global && j.global.defaultWorkspaceId;
    const p = j && j.tables && j.tables.workspaces && id ? j.tables.workspaces[id] && j.tables.workspaces[id].path : '';
    if (typeof p === 'string' && p) return p;
  } catch {}
  return process.cwd();
}

function inboxFile() {
  return path.join(workspaceRoot(), INBOX_NAME);
}

function nextEntryId(list) {
  let max = 0;
  for (const m of list) {
    const mm = /^m(\d+)$/.exec(String(m.id || ''));
    if (mm) max = Math.max(max, Number(mm[1]));
  }
  return max;
}

/**
 * Merge the auditor's inbox into the book.
 *   - entry with an existing `id`  -> one more occurrence: count+1, last updated
 *   - entry with `cat` and no id    -> a new entry, id assigned here
 * The inbox is cleared only after the book was written successfully.
 */
function mergeInbox() {
  const inbox = inboxFile();
  let raw;
  try {
    raw = fs.readFileSync(inbox, 'utf8');
  } catch {
    return 0;
  }
  const lines = raw.split('\n').filter(l => l.trim() !== '');
  if (lines.length === 0) return 0;
  const items = [];
  for (const line of lines) {
    try {
      const o = JSON.parse(line);
      if (isRecord(o)) items.push(o);
    } catch { /* ignore malformed line */ }
  }
  if (items.length === 0) {
    try { fs.writeFileSync(inbox, '', 'utf8'); } catch {}
    return 0;
  }

  let book;
  try {
    book = readBookRaw();
  } catch {
    return 0; // cannot read the book: keep the inbox for a later attempt
  }
  const today = new Date().toISOString().slice(0, 10);
  let next = nextEntryId(book);
  let merged = 0;

  for (const it of items) {
    if (typeof it.id === 'string' && it.id) {
      const hit = book.find(x => x.id === it.id);
      if (hit) {
        hit.count = (Number(hit.count) || 1) + 1;
        hit.last = typeof it.last === 'string' ? it.last : today;
        if (typeof it.mistake === 'string' && it.mistake) hit.mistake = it.mistake;
        if (typeof it.lesson === 'string' && it.lesson) hit.lesson = it.lesson;
        if (typeof it.scene === 'string' && it.scene) hit.scene = it.scene;
        merged++;
      }
    } else if (typeof it.cat === 'string' && it.cat) {
      next++;
      book.push({
        id: 'm' + String(next).padStart(3, '0'),
        cat: it.cat,
        scene: typeof it.scene === 'string' ? it.scene : '',
        mistake: typeof it.mistake === 'string' ? it.mistake : '',
        lesson: typeof it.lesson === 'string' ? it.lesson : '',
        count: 1,
        first: typeof it.first === 'string' ? it.first : today,
        last: typeof it.last === 'string' ? it.last : today
      });
      merged++;
    }
  }

  if (merged > 0) {
    try {
      writeBookRaw(book);
    } catch {
      return 0; // keep the inbox so the merge can be retried
    }
  }
  try { fs.writeFileSync(inbox, '', 'utf8'); } catch {}
  return merged;
}

function readBook() {
  let merged = 0;
  try { merged = mergeInbox(); } catch {}
  try {
    return { ok: true, entries: readBookRaw(), merged, error: '' };
  } catch (e) {
    return { ok: false, entries: [], merged, error: String(e && e.message ? e.message : e) };
  }
}

let briefCache = { at: 0, text: '' };

/**
 * One compact line for the prompt: category and total count only.
 * The full "题目" stays in the file; re-sending scenes every step would cost
 * tokens for no gain — the prompt only needs to make a repeated slip
 * recognisable at the moment it is about to happen again.
 */
function mistakeBrief() {
  const now = Date.now();
  if (now - briefCache.at < 15000) return briefCache.text;
  let text = '';
  const r = readBook();
  if (r.ok && r.entries.length) {
    const byCat = new Map();
    for (const m of r.entries) {
      const c = Number(m.count) > 0 ? Number(m.count) : 1;
      const g = byCat.get(m.cat) || { cat: m.cat, count: 0 };
      g.count += c;
      byCat.set(m.cat, g);
    }
    const top = [...byCat.values()].sort((a, b) => b.count - a.count).slice(0, 3);
    if (top.length) text = '错题: ' + top.map(g => g.cat + '×' + g.count).join('; ') + '.';
  }
  briefCache = { at: now, text };
  return text;
}

/** Identity of the bundled client code, used by the panel to reload itself. */
function clientBuild() {
  try {
    const here = path.dirname(fileURLToPath(import.meta.url));
    const f = path.join(here, 'client.js');
    return String(fs.statSync(f).mtimeMs);
  } catch {
    return '';
  }
}

export function apply(ctx) {
  ctx.inject(['connection'], (c) => {
    const connection = c.get('connection');
    const register = connection && connection.fetch && typeof connection.fetch.register === 'function'
      ? connection.fetch.register.bind(connection.fetch)
      : undefined;
    if (typeof register !== 'function') return;

    const handler = async () => {
      try {
        const r = readBook();
        let brief = '';
        try { brief = mistakeBrief(); } catch {}
        return json({
          ok: r.ok,
          mistakes: r.entries,
          brief,
          merged: r.merged,
          store: { path: BOOK_FILE, dir: BOOK_DIR, inbox: inboxFile() },
          build: clientBuild(),
          error: r.error || ''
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
    }), 'dsh-operation-review: mistakes route');
  });

  /**
   * Prompt contribution. `systemPrompt` is an agent-scoped service, so the
   * section must be registered inside each agent's own scope — that is what
   * `agent/created` provides. The payload is `{ agent, source }`.
   *
   * The variable callback also does the pending export (throttled), because
   * that is the only place that sees this agent's live event snapshot.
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
          name: 'session:mistake-book',
          order: 9000,
          text: '{{dsh_mistake_book}}'
        }), 'dsh-operation-review: prompt section');
        c.effect(() => prompt.variable('dsh_mistake_book', () => {
          try {
            const own = agent && agent.session;
            if (own && typeof own.snapshotEvents === 'function') {
              const ev = own.snapshotEvents();
              if (Array.isArray(ev) && ev.length) maybeWritePending(ev);
            }
          } catch { /* pending export is peripheral */ }
          return mistakeBrief();
        }), 'dsh-operation-review: mistake variable');
      });
    } catch { /* a prompt failure must never break the agent */ }
  });
}
