#!/usr/bin/env node
/**
 * dsh-operation-review — 手工注入安装器（不调用 pnpm，不联网）
 *
 * 为什么需要它：DSH 的 plugin_manager install_bundle 会跑 pnpm 全量重排
 * node_modules。若 DSH 正在运行，Windows 会拒绝 rename 它正持有的文件
 * （典型报错 ERR_PNPM_EPERM / @node-rs/jieba-*），安装失败。
 * 本脚本改为：把插件复制到稳定目录 + 精确改写 profile 的 package.json，
 * 不触碰任何被占用文件，因此可以在 DSH 运行时执行；重启 DSH 后生效。
 *
 * 用法：
 *   node install.mjs              # 执行安装（默认会先备份 package.json）
 *   node install.mjs --dry-run    # 只打印将要做的改动，不写文件
 *   node install.mjs --remove     # 卸载（从 package.json 移除并删除注入的副本）
 *
 * 回退：脚本每次运行都会把 package.json 备份到
 *   <DSH_HOME>\install-backups\package.json.<timestamp>.bak
 */
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { fileURLToPath } from 'node:url';

const argv = process.argv.slice(2);
const DRY = argv.includes('--dry-run');
const REMOVE = argv.includes('--remove');

const PLUGIN_NAME = 'dsh-operation-review';
const HERE = path.dirname(fileURLToPath(import.meta.url));

function resolveDshHome() {
  if (process.env.DSH_HOME) return process.env.DSH_HOME;
  return path.join(os.homedir(), '.dsh');
}

function resolveProfileDir() {
  if (process.env.DSH_PROFILE_DIR) return process.env.DSH_PROFILE_DIR;
  return path.join(resolveDshHome(), 'profiles', 'desktop');
}

const DSH_HOME = resolveDshHome();
const PROFILE = resolveProfileDir();
const PKG = path.join(PROFILE, 'package.json');
const STABLE = path.join(DSH_HOME, 'local-plugins', PLUGIN_NAME);
const TARGET = path.join(PROFILE, 'node_modules', PLUGIN_NAME);
const BACKUP_DIR = path.join(DSH_HOME, 'install-backups');

function log(...a) { console.log(...a); }
function fail(msg) { console.error('ERROR: ' + msg); process.exit(1); }

if (!fs.existsSync(PKG)) fail('找不到 profile 的 package.json：' + PKG);

const raw = fs.readFileSync(PKG, 'utf8');
let pkg;
try { pkg = JSON.parse(raw); } catch (e) { fail('package.json 不是合法 JSON：' + e.message); }
if (!pkg.dsh || !pkg.dsh.profile) fail('package.json 缺少 dsh.profile 段，可能不是 DSH profile');

pkg.dependencies = pkg.dependencies || {};
pkg.dsh.profile.bundles = pkg.dsh.profile.bundles || [];

const alreadyDep = Object.prototype.hasOwnProperty.call(pkg.dependencies, PLUGIN_NAME);
const alreadyBundle = pkg.dsh.profile.bundles.includes(PLUGIN_NAME);

log('DSH_HOME      : ' + DSH_HOME);
log('profile       : ' + PROFILE);
log('插件源        : ' + HERE);
log('稳定副本      : ' + STABLE);
log('node_modules  : ' + TARGET);
log('当前声明      : dep=' + alreadyDep + ' bundle=' + alreadyBundle);
log('模式          : ' + (REMOVE ? 'REMOVE' : DRY ? 'DRY-RUN' : 'APPLY'));

if (REMOVE) {
  if (!alreadyDep && !alreadyBundle) { log('未安装，无需卸载。'); process.exit(0); }
  if (!DRY) {
    backup();
    delete pkg.dependencies[PLUGIN_NAME];
    pkg.dsh.profile.bundles = pkg.dsh.profile.bundles.filter(n => n !== PLUGIN_NAME);
    fs.writeFileSync(PKG, JSON.stringify(pkg, null, 2) + '\n');
    rmDir(TARGET); rmDir(STABLE);
  }
  log('已移除声明与注入副本；重启 DSH 生效。');
  process.exit(0);
}

// 1) 复制插件到稳定目录（排除 .git）
if (!DRY) {
  copyPlugin(HERE, STABLE);
  log('已复制到稳定目录。');
} else {
  log('[dry-run] 将复制 ' + HERE + ' -> ' + STABLE);
}

// 2) 复制到 profile 的 node_modules（DSH 从这里解析 bundle）
if (!DRY) {
  rmDir(TARGET);
  copyPlugin(STABLE, TARGET);
  log('已复制到 node_modules。');
} else {
  log('[dry-run] 将复制 -> ' + TARGET);
}

// 3) 精确改写 package.json：dependency + bundle 各一条
if (!DRY) {
  backup();
  const fileSpec = 'file:' + toPosix(STABLE);
  pkg.dependencies[PLUGIN_NAME] = fileSpec;
  if (!pkg.dsh.profile.bundles.includes(PLUGIN_NAME)) pkg.dsh.profile.bundles.push(PLUGIN_NAME);
  fs.writeFileSync(PKG, JSON.stringify(pkg, null, 2) + '\n');
  log('已写入依赖声明：' + PLUGIN_NAME + ' = ' + fileSpec);
  log('已写入 bundles（共 ' + pkg.dsh.profile.bundles.length + ' 项）。');
} else {
  log('[dry-run] 将写入 dependency 与 bundles。');
}

// 4) 回读校验
if (!DRY) {
  const after = JSON.parse(fs.readFileSync(PKG, 'utf8'));
  const okDep = after.dependencies[PLUGIN_NAME] !== undefined;
  const okBundle = after.dsh.profile.bundles.includes(PLUGIN_NAME);
  const okFiles = fs.existsSync(path.join(TARGET, 'package.json')) &&
                  fs.existsSync(path.join(TARGET, 'client.js')) &&
                  fs.existsSync(path.join(TARGET, 'cordis.patch.yml'));
  log('回读：dep=' + okDep + ' bundle=' + okBundle + ' files=' + okFiles);
  if (!okDep || !okBundle || !okFiles) fail('回读校验未通过，请检查上方输出');
}

log('');
log('完成。请完全退出 DSH（含托盘）后重新打开，插件才会加载。');
log('卸载：node install.mjs --remove');

/* ---------------------------------------------------------------- helpers */
function toPosix(p) { return p.replace(/\\/g, '/'); }

function backup() {
  fs.mkdirSync(BACKUP_DIR, { recursive: true });
  const stamp = new Date().toISOString().replace(/[:.]/g, '-');
  const dst = path.join(BACKUP_DIR, 'package.json.' + stamp + '.bak');
  fs.copyFileSync(PKG, dst);
  log('已备份 package.json -> ' + dst);
}

function rmDir(p) {
  if (fs.existsSync(p)) fs.rmSync(p, { recursive: true, force: true });
}

function copyPlugin(src, dst) {
  fs.mkdirSync(dst, { recursive: true });
  for (const entry of fs.readdirSync(src, { withFileTypes: true })) {
    if (entry.name === '.git' || entry.name === 'node_modules') continue;
    const s = path.join(src, entry.name);
    const d = path.join(dst, entry.name);
    if (entry.isDirectory()) copyPlugin(s, d);
    else fs.copyFileSync(s, d);
  }
}
