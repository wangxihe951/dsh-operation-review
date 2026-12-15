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
import { execFileSync } from 'node:child_process';

const ROUTE_PATH = '/api/dsh-operation-review/mistakes';
const BOOK_DIR = path.join('E:\\新建文件夹\\_工作记录', 'DSH错题本');
const BOOK_FILE = path.join(BOOK_DIR, 'mistakes.jsonl');
const PENDING_FILE = path.join(BOOK_DIR, 'pending.jsonl');
const META_FILE = path.join(BOOK_DIR, 'meta.json');
const ARCHIVE_DIR = path.join(BOOK_DIR, 'archive');
const INBOX_NAME = '.dsh-mistake-inbox.jsonl';
const PENDING_WINDOW = 40;
const PENDING_INTERVAL = 60000;
const EXPIRE_DAYS = 30;

function dshHome() {
  const env = process.env.DSH_HOME;
  return env && env.trim() !== '' ? env.trim() : path.join(os.homedir(), '.dsh');
}

/* ----------------------------------------------------- host / environment */

let hostCache = { at: 0, info: null };

function regValue(key, name) {
  try {
    const out = execFileSync('reg', ['query', key, '/v', name], {
      encoding: 'utf8', timeout: 2000, windowsHide: true
    });
    const m = out.match(/REG_SZ\s+(.+)/);
    return m ? m[1].trim() : '';
  } catch {
    return '';
  }
}

function readAsarVersion(asar) {
  const fd = fs.openSync(asar, 'r');
  try {
    const b = Buffer.alloc(16);
    fs.readSync(fd, b, 0, 16, 0);
    const s = b.readUInt32LE(4);
    const hb = Buffer.alloc(s);
    fs.readSync(fd, hb, 0, s, 16);
    const t = hb.toString('utf8');
    const h = JSON.parse(t.slice(0, t.lastIndexOf('}') + 1));
    const e = h.files && h.files['package.json'];
    if (!e || !e.size) return '';
    const r = Buffer.alloc(Number(e.size));
    fs.readSync(fd, r, 0, Number(e.size), 8 + s + Number(e.offset));
    const j = JSON.parse(r.toString('utf8'));
    return typeof j.version === 'string' ? j.version : '';
  } finally {
    fs.closeSync(fd);
  }
}

let dshVersionCache = { at: 0, v: '' };

function currentDshVersion() {
  if (Date.now() - dshVersionCache.at < 60000) return dshVersionCache.v;
  const candidates = [];
  try { if (process.resourcesPath) candidates.push(path.join(process.resourcesPath, 'app.asar')); } catch {}
  try { candidates.push(path.join(path.dirname(process.execPath), 'resources', 'app.asar')); } catch {}
  try {
    if (process.env.LOCALAPPDATA) {
      candidates.push(path.join(process.env.LOCALAPPDATA, 'Programs', 'DeepSeek Harness', 'resources', 'app.asar'));
    }
  } catch {}
  try { candidates.push('C:\\Program Files\\DeepSeek Harness\\resources\\app.asar'); } catch {}
  for (const c of candidates) {
    try {
      if (!fs.existsSync(c)) continue;
      const v = readAsarVersion(c);
      if (v) {
        dshVersionCache = { at: Date.now(), v };
        return v;
      }
    } catch { /* try the next candidate */ }
  }
  dshVersionCache = { at: Date.now(), v: '' };
  return '';
}

/**
 * A compact description of the machine the lesson was learned on. It is what
 * lets the model decide whether "the same situation" holds now.
 */
function hostInfo() {
  if (hostCache.info && Date.now() - hostCache.at < 3600000) return hostCache.info;
  let machine = '';
  if (process.platform === 'win32') {
    const manufacturer = regValue('HKLM\\HARDWARE\\DESCRIPTION\\System\\BIOS', 'SystemManufacturer');
    const model = regValue('HKLM\\HARDWARE\\DESCRIPTION\\System\\BIOS', 'SystemProductName');
    machine = [manufacturer, model].filter(Boolean).join(' ').trim();
  }
  const cpu = os.cpus()[0] && os.cpus()[0].model ? os.cpus()[0].model.trim() : '';
  // Registry may be unavailable in a sandboxed process; the machine's own name
  // and CPU model still tell the model what "this machine" is.
  if (!machine) machine = [os.hostname(), cpu].filter(Boolean).join(' / ');
  const osName = process.platform === 'win32'
    ? 'Windows ' + os.release()
    : process.platform + ' ' + os.release();
  const info = {
    machine,
    cpu,
    os: osName + ' ' + os.arch(),
    memGB: Math.round(os.totalmem() / 1073741824),
    dsh: currentDshVersion()
  };
  hostCache = { at: Date.now(), info };
  return info;
}

/* ------------------------------------------------------------ book meta */

function readMeta() {
  try {
    const raw = fs.readFileSync(META_FILE, 'utf8');
    const j = JSON.parse(raw);
    return j && typeof j === 'object' ? j : {};
  } catch {
    return {};
  }
}

function writeMeta(meta) {
  fs.mkdirSync(BOOK_DIR, { recursive: true });
  fs.writeFileSync(META_FILE, JSON.stringify(meta, null, 2) + '\n', 'utf8');
}

function archiveEntries(list) {
  if (!Array.isArray(list) || list.length === 0) return '';
  fs.mkdirSync(ARCHIVE_DIR, { recursive: true });
  const stamp = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19);
  const file = path.join(ARCHIVE_DIR, 'mistakes-' + stamp + '.jsonl');
  fs.writeFileSync(file, list.map(m => JSON.stringify(m)).join('\n') + '\n', 'utf8');
  return file;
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
      host: hostInfo(),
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
  const host = hostInfo();
  const dshNow = host.dsh || '';
  const hostEnv = [host.os, dshNow ? 'DSH ' + dshNow : '', host.memGB ? host.memGB + 'GB' : '']
    .filter(Boolean).join(' / ');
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
        if (typeof it.cause === 'string' && it.cause) hit.cause = it.cause;
        if (typeof it.fix === 'string' && it.fix) hit.fix = it.fix;
        if (typeof it.machine === 'string' && it.machine) hit.machine = it.machine;
        if (typeof it.env === 'string' && it.env) hit.env = it.env;
        if (typeof it.when === 'string' && it.when) hit.when = it.when;
        if (dshNow) hit.dsh = dshNow; // recurred in the current version: still valid
        merged++;
      }
    } else if (typeof it.cat === 'string' && it.cat) {
      next++;
      const mistake = typeof it.mistake === 'string' ? it.mistake : '';
      const lesson = typeof it.lesson === 'string' ? it.lesson : '';
      book.push({
        id: 'm' + String(next).padStart(3, '0'),
        cat: it.cat,
        scene: typeof it.scene === 'string' ? it.scene : '',
        mistake,
        lesson,
        cause: typeof it.cause === 'string' && it.cause ? it.cause : mistake,
        fix: typeof it.fix === 'string' && it.fix ? it.fix : lesson,
        machine: typeof it.machine === 'string' && it.machine ? it.machine : host.machine,
        env: typeof it.env === 'string' && it.env ? it.env : hostEnv,
        when: typeof it.when === 'string' && it.when ? it.when : today,
        dsh: typeof it.dsh === 'string' && it.dsh ? it.dsh : dshNow,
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

/**
 * Expire stale mistakes: archive (never delete) entries whose last occurrence is
 * older than 30 days, or whose DSH version no longer matches after an update.
 * Runs when a monthly pass is due or when the DSH version has changed.
 */
function maybeCleanup(entries) {
  const now = Date.now();
  const today = new Date(now).toISOString().slice(0, 10);
  const meta = readMeta();
  const dshNow = hostInfo().dsh || '';

  if (!meta.lastCleanup) {
    try { writeMeta({ ...meta, lastCleanup: today, dshVersion: meta.dshVersion || dshNow }); } catch {}
    return entries;
  }
  const lastT = Date.parse(meta.lastCleanup);
  const monthlyDue = !Number.isFinite(lastT) || now - lastT >= EXPIRE_DAYS * 86400000;
  const dshChanged = !!(meta.dshVersion && dshNow && meta.dshVersion !== dshNow);
  if (!monthlyDue && !dshChanged) return entries;

  const keep = [];
  const stale = [];
  for (const m of entries) {
    const last = Date.parse(m.last || m.first || '');
    const ageExpired = !Number.isFinite(last) || now - last >= EXPIRE_DAYS * 86400000;
    const versionExpired = dshChanged && typeof m.dsh === 'string' && m.dsh && m.dsh !== dshNow;
    if (ageExpired || versionExpired) stale.push(m); else keep.push(m);
  }
  if (stale.length) {
    try { archiveEntries(stale); } catch { return entries; } // archive failed: drop nothing
    try { writeBookRaw(keep); } catch { return entries; }
  }
  try { writeMeta({ ...meta, lastCleanup: today, dshVersion: dshNow || meta.dshVersion || '' }); } catch {}
  return stale.length ? keep : entries;
}

function readBook() {
  let merged = 0;
  try { merged = mergeInbox(); } catch {}
  try {
    const entries = maybeCleanup(readBookRaw());
    return { ok: true, entries, merged, error: '' };
  } catch (e) {
    return { ok: false, entries: [], merged, error: String(e && e.message ? e.message : e) };
  }
}

let briefCache = { at: 0, text: '' };

const BRIEF_MAX_ITEMS = 6;
const BRIEF_MAX_CHARS = 2000;

function clip(s, n) {
  const x = String(s || '').replace(/\s+/g, ' ').trim();
  return x.length > n ? x.slice(0, n - 1) + '…' : x;
}

function entryWhen(m) {
  return m.when || m.last || m.first || '';
}

/**
 * Prompt line(s) with FULL context: machine, environment, time, situation,
 * cause and fix — because "is this the same situation?" is what the model must
 * judge before reusing a lesson. Still bounded: top 6 by count, ~2 KB cap.
 */
function mistakeBrief() {
  const now = Date.now();
  if (now - briefCache.at < 15000) return briefCache.text;
  let text = '';
  const r = readBook();
  const list = r.ok && r.entries.length ? r.entries : [];
  if (list.length) {
    const h = hostInfo();
    const sorted = [...list].sort((a, b) => {
      const ca = Number(b.count) || 0;
      const cb = Number(a.count) || 0;
      if (ca !== cb) return ca - cb;
      return String(b.last || b.first || '').localeCompare(String(a.last || a.first || ''));
    }).slice(0, BRIEF_MAX_ITEMS);
    const lines = [];
    for (const m of sorted) {
      const count = Number(m.count) > 0 ? Number(m.count) : 1;
      const parts = [m.cat + '×' + count];
      const when = clip(entryWhen(m), 24);
      const machine = clip(m.machine, 44);
      const env = clip(m.env, 70);
      const scene = clip(m.scene, 90);
      const cause = clip(m.cause || m.mistake, 90);
      const fix = clip(m.fix || m.lesson, 110);
      if (when) parts.push('时:' + when);
      if (machine) parts.push('机:' + machine);
      if (env) parts.push('境:' + env);
      if (scene) parts.push('题:' + scene);
      if (cause) parts.push('因:' + cause);
      if (fix) parts.push('解:' + fix);
      const line = parts.join(' | ');
      if (text.length + line.length > BRIEF_MAX_CHARS) break;
      lines.push(line);
    }
    if (lines.length) {
      const ctxEnv = [h.machine, h.os, h.dsh ? 'DSH ' + h.dsh : '', h.memGB ? h.memGB + 'GB' : '']
        .filter(Boolean).join(' / ');
      text = '[错题本·仅供参考,不改规则] 当前环境: ' + ctxEnv +
        '。以下为曾犯过的判断错误,遇到相同情境时避开:\n' +
        lines.map((l, i) => (i + 1) + ') ' + l).join('\n');
    }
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
