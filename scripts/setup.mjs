#!/usr/bin/env node
// scripts/setup.mjs — Quasar 交互式真彩 TUI 安装与全量环境变量向导（零外部依赖）
// 支持：
//   npm run setup                       启动 5 步交互式 TUI 向导（自动写 .env + 按需同步 wrangler.toml + Cloudflare 落点指引）
//   npm run status                      查看当前 .env 生效配置与推荐命令看板
//   npm run admin:on / admin:off        一键开启或关闭管理后台（保留原密钥，CF 模式自动同步 wrangler.toml）
//   node scripts/setup.mjs --preset=ssg 快速写入预设（cf | heavy | memory | nocache | ssg）
//   node scripts/setup.mjs --postinstall-hint 安装后非阻塞引导提示（CI 安全）

import fs from 'node:fs/promises';
import path from 'node:path';
import { spawn, spawnSync } from 'node:child_process';
import { stdin, stdout } from 'node:process';
import {
  normalizeCspDirectives,
  normalizeCspOrigin,
  readCspPolicyFile,
  writeCspPolicyAndHeaders,
} from './csp-policy.mjs';

const ROOT = process.cwd();
const ENV_PATH = path.join(ROOT, '.env');
const WRANGLER_PATH = path.join(ROOT, 'wrangler.toml');
const ADMIN_SECRET_SCRIPT = path.join(ROOT, 'scripts', 'gen-admin-secret.mjs');

const CONFIG_TS_PATH = path.join(ROOT, 'src', 'config.ts');
const ASTRO_CFG_PATH = path.join(ROOT, 'astro.config.mjs');

function findExportBlockRange(src, exportName) {
  const re = new RegExp(`export\\s+const\\s+${exportName}\\s*=\\s*\\{`);
  const m = re.exec(src);
  if (!m) return null;
  let depth = 0;
  let start = m.index + m[0].length - 1;
  let inStr = null;
  let escaped = false;
  for (let i = start; i < src.length; i++) {
    const ch = src[i];
    if (inStr) {
      if (escaped) { escaped = false; continue; }
      if (ch === '\\') { escaped = true; continue; }
      if (ch === inStr) inStr = null;
      continue;
    }
    if (ch === '"' || ch === "'" || ch === '`') { inStr = ch; continue; }
    if (ch === '{') depth++;
    else if (ch === '}') {
      depth--;
      if (depth === 0) return { start, end: i + 1 };
    }
  }
  return null;
}

function extractTsProp(block, key) {
  const re = new RegExp(`(^|\\n)(\\s*)${key}\\s*:\\s*("(?:[^"\\\\]|\\\\.)*"|'(?:[^'\\\\]|\\\\.)*'|true|false|-?\\d+(?:\\.\\d+)?)`);
  const m = block.match(re);
  if (!m) return '';
  const raw = m[3];
  if (raw === 'true' || raw === 'false' || /^-?\d/.test(raw)) return raw;
  try {
    if (raw.startsWith('"')) return JSON.parse(raw);
    return raw.slice(1, -1).replace(/\\'/g, "'").replace(/\\\\/g, '\\');
  } catch {
    return raw.slice(1, -1);
  }
}

function replaceTsPropInBlock(block, key, value, type = 'string') {
  const re = new RegExp(`((?:^|\\n)\\s*${key}\\s*:\\s*)("(?:[^"\\\\]|\\\\.)*"|'(?:[^'\\\\]|\\\\.)*'|true|false|-?\\d+(?:\\.\\d+)?)`);
  let formatted;
  if (type === 'boolean') formatted = value ? 'true' : 'false';
  else if (type === 'number') formatted = String(Number(value));
  else formatted = JSON.stringify(String(value));
  if (!re.test(block)) return block;
  return block.replace(re, `$1${formatted}`);
}

async function readSiteConfigState() {
  const exists = await fileExists(CONFIG_TS_PATH);
  const cfg = {
    title: 'Quasar Blog',
    logo: 'Quasar',
    subtitle: '⛰️ 不要紧，山野都有雾灯',
    siteUrl: 'https://example.com',
    themeColor: '#015EFB',
    copyRight: 'Quasar Blog',
    authorName: 'Quasar',
    bioHeader: 'Hello, Welcome to Quasar',
    bioTitle: '在琐碎与热爱中记录每一个闪光的瞬间',
    bioDesc: '',
    earthCity: 'Greenwich',
    earthLat: '51.4769',
    earthLng: '0.0005',
    googleSharedId: '',
    introEnabled: true,
    introWord: 'Quasar',
    exchangeEmail: '',
  };

  if (await fileExists(ASTRO_CFG_PATH)) {
    const astroSrc = await fs.readFile(ASTRO_CFG_PATH, 'utf8');
    const sm = astroSrc.match(/\bsite\s*:\s*['"]([^'"]+)['"]/);
    if (sm) cfg.siteUrl = sm[1];
  }

  if (!exists) return { configExists: false, siteConfig: cfg };
  const src = await fs.readFile(CONFIG_TS_PATH, 'utf8');

  const siteBlk = (() => { const r = findExportBlockRange(src, 'SITE_CONFIG'); return r ? src.slice(r.start, r.end) : ''; })();
  const aboutBlk = (() => { const r = findExportBlockRange(src, 'ABOUT_CONFIG'); return r ? src.slice(r.start, r.end) : ''; })();
  const earthBlk = (() => { const r = findExportBlockRange(src, 'EARTH_CONFIG'); return r ? src.slice(r.start, r.end) : ''; })();
  const albumsBlk = (() => { const r = findExportBlockRange(src, 'ALBUMS_CONFIG'); return r ? src.slice(r.start, r.end) : ''; })();
  const introBlk = (() => { const r = findExportBlockRange(src, 'INTRO_CONFIG'); return r ? src.slice(r.start, r.end) : ''; })();
  const friendsBlk = (() => { const r = findExportBlockRange(src, 'FRIENDS_CONFIG'); return r ? src.slice(r.start, r.end) : ''; })();

  if (siteBlk) {
    cfg.title = extractTsProp(siteBlk, 'title') || cfg.title;
    cfg.logo = extractTsProp(siteBlk, 'logo') || cfg.logo;
    cfg.subtitle = extractTsProp(siteBlk, 'subtitle') || cfg.subtitle;
    cfg.themeColor = extractTsProp(siteBlk, 'themeColor') || cfg.themeColor;
    cfg.copyRight = extractTsProp(siteBlk, 'copyRight') || cfg.copyRight;
    cfg.bioHeader = extractTsProp(siteBlk, 'bioHeader') || cfg.bioHeader;
    cfg.bioTitle = extractTsProp(siteBlk, 'bioTitle') || cfg.bioTitle;
    cfg.bioDesc = extractTsProp(siteBlk, 'bioDesc') || cfg.bioDesc;
  }
  if (aboutBlk) {
    cfg.authorName = extractTsProp(aboutBlk, 'name') || cfg.authorName;
  }
  if (earthBlk) {
    cfg.earthCity = extractTsProp(earthBlk, 'name') || cfg.earthCity;
    cfg.earthLat = extractTsProp(earthBlk, 'latitude') || cfg.earthLat;
    cfg.earthLng = extractTsProp(earthBlk, 'longitude') || cfg.earthLng;
  }
  if (albumsBlk) {
    cfg.googleSharedId = extractTsProp(albumsBlk, 'googleSharedId') || '';
  }
  if (introBlk) {
    const en = extractTsProp(introBlk, 'enabled');
    if (en === 'true' || en === 'false') cfg.introEnabled = en === 'true';
    cfg.introWord = extractTsProp(introBlk, 'word') || cfg.introWord;
  }
  if (friendsBlk) {
    cfg.exchangeEmail = extractTsProp(friendsBlk, 'link') || '';
  }
  return { configExists: true, siteConfig: cfg };
}

async function writeMergedSiteConfig(updates) {
  if (!updates || typeof updates !== 'object') return { updated: false, reason: 'empty' };
  const exists = await fileExists(CONFIG_TS_PATH);
  let astroUpdated = false;

  if (updates.siteUrl && /^https?:\/\/.+/.test(String(updates.siteUrl).trim()) && (await fileExists(ASTRO_CFG_PATH))) {
    const cleanUrl = String(updates.siteUrl).trim().replace(/\/+$/, '');
    const astroSrc = await fs.readFile(ASTRO_CFG_PATH, 'utf8');
    const nextAstro = astroSrc.replace(/(\bsite\s*:\s*)(['"])[^'"]+\2/, `$1'${cleanUrl}'`);
    if (nextAstro !== astroSrc) {
      await fs.writeFile(ASTRO_CFG_PATH, nextAstro, 'utf8');
      astroUpdated = true;
    }
  }

  if (!exists) {
    return { updated: false, astroUpdated, reason: 'missing' };
  }

  let src = await fs.readFile(CONFIG_TS_PATH, 'utf8');
  const patchBlock = (exportName, mutator) => {
    const r = findExportBlockRange(src, exportName);
    if (!r) return;
    const orig = src.slice(r.start, r.end);
    const next = mutator(orig);
    if (next !== orig) src = src.slice(0, r.start) + next + src.slice(r.end);
  };

  patchBlock('SITE_CONFIG', (b) => {
    let out = b;
    if (updates.title) out = replaceTsPropInBlock(out, 'title', updates.title);
    if (updates.logo) out = replaceTsPropInBlock(out, 'logo', updates.logo);
    if (updates.subtitle !== undefined && updates.subtitle !== '') out = replaceTsPropInBlock(out, 'subtitle', updates.subtitle);
    if (updates.themeColor && /^#[0-9a-fA-F]{3,8}$/.test(updates.themeColor.trim())) out = replaceTsPropInBlock(out, 'themeColor', updates.themeColor.trim());
    if (updates.copyRight) out = replaceTsPropInBlock(out, 'copyRight', updates.copyRight);
    if (updates.bioHeader !== undefined && updates.bioHeader !== '') out = replaceTsPropInBlock(out, 'bioHeader', updates.bioHeader);
    if (updates.bioTitle !== undefined && updates.bioTitle !== '') out = replaceTsPropInBlock(out, 'bioTitle', updates.bioTitle);
    if (updates.bioDesc !== undefined && updates.bioDesc !== '') out = replaceTsPropInBlock(out, 'bioDesc', updates.bioDesc);
    return out;
  });

  patchBlock('ABOUT_CONFIG', (b) => (updates.authorName ? replaceTsPropInBlock(b, 'name', updates.authorName) : b));

  patchBlock('EARTH_CONFIG', (b) => {
    let out = b;
    if (updates.earthCity) out = replaceTsPropInBlock(out, 'name', updates.earthCity);
    if (updates.earthLat !== undefined && updates.earthLat !== '' && !Number.isNaN(Number(updates.earthLat))) {
      out = replaceTsPropInBlock(out, 'latitude', Number(updates.earthLat), 'number');
    }
    if (updates.earthLng !== undefined && updates.earthLng !== '' && !Number.isNaN(Number(updates.earthLng))) {
      out = replaceTsPropInBlock(out, 'longitude', Number(updates.earthLng), 'number');
    }
    return out;
  });

  if (updates.googleSharedId !== undefined) {
    patchBlock('ALBUMS_CONFIG', (b) => replaceTsPropInBlock(b, 'googleSharedId', updates.googleSharedId));
  }

  patchBlock('INTRO_CONFIG', (b) => {
    let out = b;
    if (typeof updates.introEnabled === 'boolean') out = replaceTsPropInBlock(out, 'enabled', updates.introEnabled, 'boolean');
    if (updates.introWord) out = replaceTsPropInBlock(out, 'word', updates.introWord);
    return out;
  });

  if (updates.exchangeEmail || updates.siteUrl) {
    patchBlock('FRIENDS_CONFIG', (b) => {
      let out = b;
      if (updates.exchangeEmail) out = replaceTsPropInBlock(out, 'link', updates.exchangeEmail);
      if (updates.siteUrl) {
        const host = String(updates.siteUrl).trim().replace(/^https?:\/\//, '').replace(/\/+$/, '');
        if (host) out = replaceTsPropInBlock(out, 'url', host);
      }
      return out;
    });
  }

  if (updates.siteUrl) {
    const cleanUrl = String(updates.siteUrl).trim().replace(/\/+$/, '') + '/';
    patchBlock('BUCKET_CONFIG', (b) => replaceTsPropInBlock(b, 'actionUrl', cleanUrl));
  }

  await fs.writeFile(CONFIG_TS_PATH, src, 'utf8');
  return { updated: true, astroUpdated };
}

// ============================================================================
// 1. 真彩 ANSI 渲染与星河蓝视觉主题（与 gen-admin-secret.mjs 统一设计语言）
// ============================================================================
const ANSI = {
  reset: '\x1b[0m',
  bold: '\x1b[1m',
  dim: '\x1b[2m',
  italic: '\x1b[3m',
  hideCursor: '\x1b[?25l',
  showCursor: '\x1b[?25h',
  clearLine: '\x1b[2K\r',
  fg: (r, g, b) => `\x1b[38;2;${r};${g};${b}m`,
};

const C = {
  cyan: ANSI.fg(56, 189, 248),
  blue: ANSI.fg(96, 165, 250),
  indigo: ANSI.fg(129, 140, 248),
  emerald: ANSI.fg(52, 211, 153),
  amber: ANSI.fg(251, 191, 36),
  rose: ANSI.fg(251, 113, 133),
  slate: ANSI.fg(148, 163, 184),
  muted: ANSI.fg(100, 116, 139),
  white: ANSI.fg(241, 245, 249),
  border: ANSI.fg(51, 65, 85),
};

function gradientText(text, from = [56, 189, 248], to = [129, 140, 248]) {
  const chars = [...text];
  if (chars.length <= 1) return ANSI.fg(...from) + text + ANSI.reset;
  return (
    chars
      .map((ch, i) => {
        const t = i / (chars.length - 1);
        const r = Math.round(from[0] + (to[0] - from[0]) * t);
        const g = Math.round(from[1] + (to[1] - from[1]) * t);
        const b = Math.round(from[2] + (to[2] - from[2]) * t);
        return ANSI.fg(r, g, b) + ch;
      })
      .join('') + ANSI.reset
  );
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

let ACTIVE_GUI_URL = '';

function clearStage() {
  if (stdout.isTTY) {
    stdout.write('\x1b[2J\x1b[H');
  }
}

async function printHelloScreen({ configExists, envExists, wranglerExists, guiUrl }) {
  ACTIVE_GUI_URL = guiUrl || '';
  clearStage();
  stdout.write('\n');
  const bar = '─'.repeat(62);
  stdout.write(`   ${C.border}┌${bar}┐${ANSI.reset}\n`);
  stdout.write(`   ${C.border}│${ANSI.reset}                                                              ${C.border}│${ANSI.reset}\n`);
  stdout.write(`   ${C.border}│${ANSI.reset}     ${C.cyan}◈${ANSI.reset}  ${C.white}${ANSI.bold}你好  ·  hello${ANSI.reset}                                        ${C.border}│${ANSI.reset}\n`);
  stdout.write(`   ${C.border}│${ANSI.reset}     ${C.slate}欢迎来到 Quasar 配置中心${ANSI.reset}                           ${C.border}│${ANSI.reset}\n`);
  stdout.write(`   ${C.border}│${ANSI.reset}                                                              ${C.border}│${ANSI.reset}\n`);
  stdout.write(`   ${C.border}├${bar}┤${ANSI.reset}\n`);
  const st = (ok, yesTxt, noTxt) => ok ? `${C.emerald}● ${yesTxt}${ANSI.reset}` : `${C.muted}○ ${noTxt}${ANSI.reset}`;
  stdout.write(`   ${C.border}│${ANSI.reset}   ${C.muted}src/config.ts${ANSI.reset}  ${st(configExists, '已检测（无损编辑）', '未检测到')}                   ${C.border}│${ANSI.reset}\n`);
  stdout.write(`   ${C.border}│${ANSI.reset}   ${C.muted}.env         ${ANSI.reset}  ${st(envExists, '已存在（保留机密）', '首次保存自动生成')}           ${C.border}│${ANSI.reset}\n`);
  stdout.write(`   ${C.border}│${ANSI.reset}   ${C.muted}wrangler.toml${ANSI.reset}  ${st(wranglerExists, '已存在（无损同步）', 'CF 模式自动创建')}            ${C.border}│${ANSI.reset}\n`);
  stdout.write(`   ${C.border}└${bar}┘${ANSI.reset}\n`);
  if (guiUrl) {
    stdout.write(`   ${C.cyan}↗ 网页版 GUI：${ANSI.bold}${guiUrl}${ANSI.reset} ${C.muted}（终端与网页双向同步）${ANSI.reset}\n`);
  }
  stdout.write('\n');
  if (stdout.isTTY) await sleep(220);
}

function printBanner() {
  stdout.write('\n');
  const line = '─'.repeat(62);
  stdout.write(`${C.border}┌${line}┐${ANSI.reset}\n`);
  stdout.write(
    `${C.border}│${ANSI.reset}  ${C.cyan}◈${ANSI.reset}  ${ANSI.bold}${C.white}QUASAR SETUP · QUASAR BLOG 配置中心${ANSI.reset}                    ${C.border}│${ANSI.reset}\n`
  );
  stdout.write(`${C.border}└${line}┘${ANSI.reset}\n\n`);
}

async function printStep(num, total, title, desc, crumb = '') {
  clearStage();
  const filled = Math.max(1, Math.round((num / total) * 24));
  const prog = `${C.white}${'━'.repeat(filled)}${C.border}${'─'.repeat(Math.max(0, 24 - filled))}${ANSI.reset}`;
  const ch = String(num).padStart(2, '0');
  const tot = String(total).padStart(2, '0');
  const guiHint = ACTIVE_GUI_URL ? `   ${C.muted}GUI: ${C.cyan}${ACTIVE_GUI_URL}${ANSI.reset}` : '';
  stdout.write(`\n   ${C.cyan}◈${ANSI.reset} ${C.white}${ANSI.bold}Quasar Setup${ANSI.reset}${guiHint}\n`);
  stdout.write(`   ${prog}  ${C.muted}CHAPTER ${ch} / ${tot}${ANSI.reset}\n`);
  if (crumb) stdout.write(`   ${C.muted}路径：${C.white}${crumb}${ANSI.reset}\n`);
  stdout.write(`\n   ${C.white}${ANSI.bold}${title}${ANSI.reset}\n`);
  if (desc) stdout.write(`   ${C.slate}${desc}${ANSI.reset}\n`);
  stdout.write('\n');
  if (stdout.isTTY) await sleep(200);
}

async function exportTuiHandbookFiles({ format, siteCfg, runtimeMode, deployTarget, scopeLabel, enableDynamicEarth, enableAlbums, enableEarthTelemetry, enableAdmin, cfBindings, envMap }) {
  const m = MODES[runtimeMode] || MODES['node-memory'];
  const isCf = deployTarget === 'cloudflare';
  const nowStr = new Date().toLocaleString('zh-CN', { hour12: false });
  const buildCmd = runtimeMode === 'ssg' ? 'npm run build:ssg' : (isCf ? 'npm run build:cf' : m.buildCmd);
  const runCmd = runtimeMode === 'ssg' && isCf ? 'npx wrangler pages deploy dist' : (isCf ? 'npx wrangler deploy' : m.runCmd);
  const cmds = [
    { label: '本地开发调试', cmd: 'npm run dev' },
    { label: '生产构建', cmd: buildCmd },
    { label: '启动 / 部署上线', cmd: runCmd },
    { label: '重新打开配置向导', cmd: 'npm run setup' },
  ];
  const secretKeys = new Set(['ADMIN_PASSWORD_HASH', 'ADMIN_SESSION_SECRET', 'ADMIN_TOTP_SECRET', 'GITHUB_TOKEN', 'R2_ACCESS_KEY_ID', 'R2_SECRET_ACCESS_KEY', 'ADMIN_GOOGLE_EMAILS']);
  const envRows = Array.from(envMap.entries()).map(([k, v]) => ({
    key: k,
    val: secretKeys.has(k) ? '••••••••（机密已脱敏，详见本地 .env）' : String(v),
  }));
  const exported = [];

  if (format === 'md' || format === 'both') {
    const mdPath = path.join(ROOT, 'quasar-setup-guide.md');
    const md = [
      `# ${siteCfg?.title || 'Quasar Blog'} · Quasar 部署与配置速查手册`,
      '',
      `> 导出时间：${nowStr}  `,
      `> 部署路径：${scopeLabel} · **${m.label}** (\`${runtimeMode}\` / \`${deployTarget}\`)`,
      '',
      '## 1. 站点名片（src/config.ts）',
      '',
      `- **站点标题**：${siteCfg?.title || '-'}`,
      `- **主域名**：${siteCfg?.siteUrl || '-'}`,
      `- **主题色**：\`${siteCfg?.themeColor || '-'}\``,
      `- **博主名称**：${siteCfg?.authorName || '-'}`,
      `- **3D 地球焦点**：${siteCfg?.earthCity || '-'} (${siteCfg?.earthLat || '-'}, ${siteCfg?.earthLng || '-'})`,
      '',
      '## 2. 运行架构与动态部件',
      '',
      `- **3D WebGL 地球**：${enableDynamicEarth ? '✔ 开启' : '○ 关闭'}`,
      `- **云相册**：${enableAlbums ? '✔ 开启' : '○ 关闭'}`,
      `- **气候遥测**：${enableEarthTelemetry ? '✔ 开启' : '○ 关闭'}`,
      `- **群岛管理后台**：${enableAdmin ? '✔ 开启' : '○ 关闭'}`,
      ...(isCf ? [
        `- **Cloudflare KV (SESSION)**：${cfBindings.useKv ? '✔ 开启' : '○ 关闭'}`,
        `- **Cloudflare R2 (MEDIA_BUCKET)**：${cfBindings.useR2 ? '✔ 开启' : '○ 关闭'}`,
        `- **Cloudflare D1 (DB)**：${cfBindings.useD1 ? '✔ 开启' : '○ 关闭'}`,
      ] : []),
      '',
      '## 3. 常用启动与部署命令速查',
      '',
      ...cmds.map((c) => `- **${c.label}**：\`${c.cmd}\``),
      '',
      '## 4. 环境变量清单（已自动脱敏）',
      '',
      '| 变量名 | 当前值 |',
      '| --- | --- |',
      ...envRows.map((r) => `| \`${r.key}\` | \`${r.val.replace(/\|/g, '\\|')}\` |`),
      '',
    ].join('\n');
    await fs.writeFile(mdPath, md, 'utf8');
    exported.push(mdPath);
  }

  if (format === 'pdf' || format === 'both') {
    const htmlPath = path.join(ROOT, 'quasar-setup-handbook.html');
    const esc = (s) => String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
    const htmlDoc = `<!DOCTYPE html>
<html lang="zh-CN">
<head>
<meta charset="UTF-8" />
<title>${esc(siteCfg?.title || 'Quasar Blog')} · 配置与部署速查手册</title>
<style>
  * { box-sizing: border-box; }
  @page { size: A4; margin: 14mm; }
  body { margin: 0; padding: 32px; background: #f5f7fa; color: #0b0d12; font-family: -apple-system, BlinkMacSystemFont, "SF Pro Display", "PingFang SC", "Microsoft YaHei", sans-serif; -webkit-print-color-adjust: exact; print-color-adjust: exact; }
  .sheet { max-width: 860px; margin: 0 auto; }
  .print-bar { display: flex; justify-content: space-between; align-items: center; margin-bottom: 20px; padding: 12px 16px; background: #ffffff; border: 1px solid #dfe4ec; }
  .print-bar span { font-size: 12px; color: #5c6473; }
  .print-btn { padding: 8px 16px; background: #0b0d12; color: #ffffff; border: 1px solid #0b0d12; font-size: 12.5px; font-weight: 600; cursor: pointer; }
  @media print { body { padding: 0; background: #ffffff; } .print-bar { display: none; } }
  .hero { background: #ffffff; border: 1px solid #dfe4ec; padding: 24px 26px; margin-bottom: 16px; display: flex; justify-content: space-between; align-items: flex-start; gap: 16px; }
  .eyebrow { font-family: ui-monospace, SFMono-Regular, Menlo, monospace; font-size: 10.5px; letter-spacing: 0.1em; text-transform: uppercase; color: #647084; margin-bottom: 6px; }
  .hero h1 { margin: 0; font-size: 22px; font-weight: 700; letter-spacing: -0.02em; }
  .hero p { margin: 6px 0 0; font-size: 12.5px; color: #5c6473; }
  .badge-dark { font-family: ui-monospace, SFMono-Regular, Menlo, monospace; font-size: 11px; padding: 4px 10px; background: #0b0d12; color: #ffffff; white-space: nowrap; }
  .panel { background: #ffffff; border: 1px solid #dfe4ec; margin-bottom: 16px; break-inside: avoid; }
  .panel-hd { padding: 11px 18px; background: #f8fafc; border-bottom: 1px solid #e6ebf2; font-family: ui-monospace, SFMono-Regular, Menlo, monospace; font-size: 11px; font-weight: 600; letter-spacing: 0.08em; text-transform: uppercase; color: #334155; }
  .tile-grid { display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: 10px; padding: 16px 18px; }
  .tile { background: #fafbfd; border: 1px solid #e5eaf1; padding: 11px 13px; }
  .tile-k { display: block; font-family: ui-monospace, SFMono-Regular, Menlo, monospace; font-size: 10px; color: #64748b; text-transform: uppercase; letter-spacing: 0.05em; margin-bottom: 4px; }
  .tile-v { font-size: 12.5px; font-weight: 600; color: #0b0d12; word-break: break-all; }
  .tile-v.ok { color: #059669; }
  .cmd-list { padding: 14px 18px; display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 10px; }
  .cmd-tile { background: #fafbfd; border: 1px solid #e5eaf1; padding: 11px 13px; }
  .cmd-code { display: block; margin-top: 6px; padding: 7px 9px; background: #ffffff; border: 1px solid #dfe4ec; font-family: ui-monospace, SFMono-Regular, Menlo, monospace; font-size: 11.5px; color: #0b0d12; }
  table { width: 100%; border-collapse: collapse; font-size: 12px; }
  th, td { text-align: left; padding: 9px 18px; border-bottom: 1px solid #edf0f5; }
  th { font-family: ui-monospace, SFMono-Regular, Menlo, monospace; font-size: 10.5px; text-transform: uppercase; color: #64748b; background: #fafbfd; }
  td code { font-family: ui-monospace, SFMono-Regular, Menlo, monospace; font-size: 11.5px; color: #0f172a; }
</style>
</head>
<body>
<div class="sheet">
  <div class="print-bar">
    <span>在浏览器中点击右侧按钮即可另存为 PDF 或打印。</span>
    <button class="print-btn" onclick="window.print()">保存为 PDF / 打印</button>
  </div>
  <div class="hero">
    <div>
      <div class="eyebrow">QUASAR CONFIGURATION & DEPLOYMENT HANDBOOK · ${esc(nowStr)}</div>
      <h1>${esc(siteCfg?.title || 'Quasar Blog')} 配置与启动速查手册</h1>
      <p>部署路径：${esc(scopeLabel)} · ${esc(m.label)}（${esc(runtimeMode)} / ${esc(deployTarget)}）</p>
    </div>
    <span class="badge-dark">${esc(m.badge)}</span>
  </div>
  <div class="panel">
    <div class="panel-hd">01 · SITE IDENTITY & WIDGETS · 站点名片与核心部件</div>
    <div class="tile-grid">
      <div class="tile"><span class="tile-k">站点主域名</span><span class="tile-v">${esc(siteCfg?.siteUrl || '-')}</span></div>
      <div class="tile"><span class="tile-k">全局主题色</span><span class="tile-v">${esc(siteCfg?.themeColor || '-')}</span></div>
      <div class="tile"><span class="tile-k">博主署名</span><span class="tile-v">${esc(siteCfg?.authorName || '-')}</span></div>
      <div class="tile"><span class="tile-k">3D WebGL 地球</span><span class="tile-v ${enableDynamicEarth ? 'ok' : ''}">${enableDynamicEarth ? '● 已开启' : '○ 已关闭'}</span></div>
      <div class="tile"><span class="tile-k">云相册 / 气候遥测</span><span class="tile-v">${enableAlbums ? '相册开' : '相册关'} · ${enableEarthTelemetry ? '遥测开' : '遥测关'}</span></div>
      <div class="tile"><span class="tile-k">群岛管理后台</span><span class="tile-v ${enableAdmin ? 'ok' : ''}">${enableAdmin ? '● 已开启（零信任 403）' : '○ 已关闭'}</span></div>
    </div>
  </div>
  <div class="panel">
    <div class="panel-hd">02 · QUICK START COMMANDS · 启动与部署常用命令速查</div>
    <div class="cmd-list">
      ${cmds.map((c) => `<div class="cmd-tile"><span class="tile-k">${esc(c.label)}</span><code class="cmd-code">${esc(c.cmd)}</code></div>`).join('')}
    </div>
  </div>
  <div class="panel">
    <div class="panel-hd">03 · ENVIRONMENT MATRIX · 环境变量清单（机密已自动脱敏）</div>
    <table>
      <thead><tr><th>Variable Key</th><th>Configured Value</th></tr></thead>
      <tbody>${envRows.map((r) => `<tr><td><code>${esc(r.key)}</code></td><td><code>${esc(r.val)}</code></td></tr>`).join('')}</tbody>
    </table>
  </div>
</div>
</body>
</html>`;
    await fs.writeFile(htmlPath, htmlDoc, 'utf8');
    exported.push(htmlPath);
  }
  return exported;
}

async function runSpinner(label, fn) {
  const frames = ['⠋', '⠙', '⠹', '⠸', '⠼', '⠴', '⠦', '⠧', '⠇', '⠏'];
  let idx = 0;
  if (stdout.isTTY) stdout.write(ANSI.hideCursor);
  const timer = stdout.isTTY
    ? setInterval(() => {
        stdout.write(`${ANSI.clearLine}   ${C.cyan}${frames[idx++ % frames.length]}${ANSI.reset}  ${C.slate}${label}${ANSI.reset}`);
      }, 65)
    : null;
  try {
    const [result] = await Promise.all([Promise.resolve().then(fn), stdout.isTTY ? sleep(280) : Promise.resolve()]);
    if (timer) clearInterval(timer);
    stdout.write(`${ANSI.clearLine}   ${C.emerald}✔${ANSI.reset}  ${C.white}${label}${ANSI.reset}\n`);
    return result;
  } catch (err) {
    if (timer) clearInterval(timer);
    stdout.write(`${ANSI.clearLine}   ${C.rose}✖${ANSI.reset}  ${C.rose}${label}${ANSI.reset}\n`);
    throw err;
  } finally {
    if (stdout.isTTY) stdout.write(ANSI.showCursor);
  }
}

// ============================================================================
// 2. 交互式终端控件（单选 / 多选 / 明文输入 / 遮罩机密输入）
// ============================================================================
function selectMenu(options, initialIndex = 0) {
  return new Promise((resolve) => {
    if (!stdin.isTTY) return resolve(options[initialIndex]?.value ?? options[0].value);
    let idx = Math.max(0, Math.min(initialIndex, options.length - 1));
    let renderedLines = 0;

    const render = () => {
      if (renderedLines > 0) stdout.write(`\x1b[${renderedLines}A`);
      renderedLines = 0;
      for (let i = 0; i < options.length; i++) {
        const opt = options[i];
        const active = i === idx;
        const bullet = active ? `${C.cyan}❯ ●${ANSI.reset}` : `${C.border}  ○${ANSI.reset}`;
        const badge = opt.badge ? ` ${C.indigo}[${opt.badge}]${ANSI.reset}` : '';
        const label = active
          ? `${C.white}${ANSI.bold}${opt.label}${ANSI.reset}${badge}`
          : `${C.slate}${opt.label}${ANSI.reset}${badge}`;
        const hint = opt.hint ? `\n     ${C.muted}${opt.hint}${ANSI.reset}` : '';
        stdout.write(`${ANSI.clearLine}   ${bullet} ${label}${hint}\n`);
        renderedLines += opt.hint ? 2 : 1;
      }
      stdout.write(`${ANSI.clearLine}   ${C.muted}↑/↓ 切换 · Enter 确认 · Ctrl+C 退出${ANSI.reset}\n`);
      renderedLines++;
    };

    stdout.write(ANSI.hideCursor);
    stdin.setRawMode(true);
    stdin.resume();
    render();

    const cleanup = () => {
      stdin.off('data', onKey);
      stdin.setRawMode(false);
      stdin.pause();
      stdout.write(ANSI.showCursor);
    };

    const onKey = (buf) => {
      const s = buf.toString('utf8');
      if (s === '\u0003') {
        cleanup();
        stdout.write(`\n${C.amber}   已取消配置向导。${ANSI.reset}\n`);
        process.exit(130);
      }
      if (s === '\x1b[A' || s === 'k') {
        idx = (idx - 1 + options.length) % options.length;
        render();
        return;
      }
      if (s === '\x1b[B' || s === 'j') {
        idx = (idx + 1) % options.length;
        render();
        return;
      }
      if (s === '\r' || s === '\n') {
        cleanup();
        resolve(options[idx].value);
      }
    };

    stdin.on('data', onKey);
  });
}

function multiSelectMenu(items) {
  return new Promise((resolve) => {
    const selected = new Set(items.filter((it) => it.checked).map((it) => it.value));
    if (!stdin.isTTY) return resolve(selected);

    let idx = 0;
    let renderedLines = 0;

    const render = () => {
      if (renderedLines > 0) stdout.write(`\x1b[${renderedLines}A`);
      renderedLines = 0;
      for (let i = 0; i < items.length; i++) {
        const it = items[i];
        const active = i === idx;
        const isChecked = selected.has(it.value);
        const pointer = active ? `${C.cyan}❯${ANSI.reset}` : ' ';
        const box = it.locked
          ? `${C.emerald}■${ANSI.reset}`
          : isChecked
            ? `${C.emerald}☑${ANSI.reset}`
            : `${C.border}☐${ANSI.reset}`;
        const label = active ? `${C.white}${ANSI.bold}${it.label}${ANSI.reset}` : `${C.slate}${it.label}${ANSI.reset}`;
        const tag = it.locked ? ` ${C.muted}(已锁定)${ANSI.reset}` : '';
        const hint = it.hint ? `  ${C.muted}${it.hint}${ANSI.reset}` : '';
        stdout.write(`${ANSI.clearLine}   ${pointer} ${box} ${label}${tag}${hint}\n`);
        renderedLines++;
      }
      stdout.write(`${ANSI.clearLine}   ${C.muted}↑/↓ 移动 · Space 开关 · A 全选/反选 · Enter 确认${ANSI.reset}\n`);
      renderedLines++;
    };

    stdout.write(ANSI.hideCursor);
    stdin.setRawMode(true);
    stdin.resume();
    render();

    const cleanup = () => {
      stdin.off('data', onKey);
      stdin.setRawMode(false);
      stdin.pause();
      stdout.write(ANSI.showCursor);
    };

    const onKey = (buf) => {
      const s = buf.toString('utf8');
      if (s === '\u0003') {
        cleanup();
        stdout.write(`\n${C.amber}   已取消配置向导。${ANSI.reset}\n`);
        process.exit(130);
      }
      if (s === '\x1b[A' || s === 'k') {
        idx = (idx - 1 + items.length) % items.length;
        render();
        return;
      }
      if (s === '\x1b[B' || s === 'j') {
        idx = (idx + 1) % items.length;
        render();
        return;
      }
      if (s === ' ') {
        const cur = items[idx];
        if (!cur.locked) {
          if (selected.has(cur.value)) selected.delete(cur.value);
          else selected.add(cur.value);
          render();
        }
        return;
      }
      if (s === 'a' || s === 'A') {
        const mutable = items.filter((it) => !it.locked);
        const allOn = mutable.every((it) => selected.has(it.value));
        for (const it of mutable) {
          if (allOn) selected.delete(it.value);
          else selected.add(it.value);
        }
        render();
        return;
      }
      if (s === '\r' || s === '\n') {
        cleanup();
        resolve(selected);
      }
    };

    stdin.on('data', onKey);
  });
}

function readInput(promptText, defaultValue = '') {
  return new Promise((resolve) => {
    if (!stdin.isTTY) return resolve(defaultValue);
    let value = '';
    const defaultHint = defaultValue
      ? `${C.muted}(回车保留: ${defaultValue})${ANSI.reset} `
      : `${C.muted}(可留空跳过)${ANSI.reset} `;
    const render = () => {
      stdout.write(`${ANSI.clearLine}   ${C.cyan}›${ANSI.reset} ${C.white}${promptText}${ANSI.reset} ${defaultHint}${C.cyan}${value}${ANSI.reset}`);
    };

    stdin.setRawMode(true);
    stdin.resume();
    render();

    const cleanup = () => {
      stdin.off('data', onKey);
      stdin.setRawMode(false);
      stdin.pause();
    };

    const onKey = (buf) => {
      const s = buf.toString('utf8');
      if (s === '\u0003') {
        cleanup();
        stdout.write(`\n${C.amber}   已取消配置向导。${ANSI.reset}\n`);
        process.exit(130);
      }
      if (s === '\r' || s === '\n') {
        cleanup();
        const finalVal = value.trim() || defaultValue;
        stdout.write(`${ANSI.clearLine}   ${C.emerald}✔${ANSI.reset} ${C.slate}${promptText}${ANSI.reset} ${C.white}${finalVal || '(未设置)'}${ANSI.reset}\n`);
        resolve(finalVal);
        return;
      }
      if (s === '\u007f' || s === '\b') {
        value = value.slice(0, -1);
        render();
        return;
      }
      if (s.startsWith('\x1b')) return;
      value += s;
      render();
    };

    stdin.on('data', onKey);
  });
}

function readMaskedInput(promptText, existingValue = '') {
  return new Promise((resolve) => {
    if (!stdin.isTTY) return resolve(existingValue);
    let value = '';
    const defaultHint = existingValue
      ? `${C.muted}(已配置，回车保留原值)${ANSI.reset} `
      : `${C.muted}(可留空跳过)${ANSI.reset} `;
    const render = () => {
      const dots = '•'.repeat(value.length);
      stdout.write(`${ANSI.clearLine}   ${C.cyan}›${ANSI.reset} ${C.white}${promptText}${ANSI.reset} ${defaultHint}${C.blue}${dots}${ANSI.reset}`);
    };

    stdin.setRawMode(true);
    stdin.resume();
    render();

    const cleanup = () => {
      stdin.off('data', onKey);
      stdin.setRawMode(false);
      stdin.pause();
    };

    const onKey = (buf) => {
      const s = buf.toString('utf8');
      if (s === '\u0003') {
        cleanup();
        stdout.write(`\n${C.amber}   已取消配置向导。${ANSI.reset}\n`);
        process.exit(130);
      }
      if (s === '\r' || s === '\n') {
        cleanup();
        const finalVal = value.trim() || existingValue;
        const display = value.trim() ? '•••••••• (已更新)' : existingValue ? '•••••••• (保留原值)' : '(未设置)';
        stdout.write(`${ANSI.clearLine}   ${C.emerald}✔${ANSI.reset} ${C.slate}${promptText}${ANSI.reset} ${C.white}${display}${ANSI.reset}\n`);
        resolve(finalVal);
        return;
      }
      if (s === '\u007f' || s === '\b') {
        value = value.slice(0, -1);
        render();
        return;
      }
      if (s.startsWith('\x1b')) return;
      value += s;
      render();
    };

    stdin.on('data', onKey);
  });
}

// ============================================================================
// 3. 模式目录、全量环境变量分类表与 .env / wrangler.toml 无损读写
// ============================================================================
const MODES = {
  cloudflare: {
    id: 'cloudflare',
    deployTarget: 'cloudflare',
    label: 'Cloudflare 纯云模式',
    badge: 'CF Workers',
    hint: 'Workers + KV + D1 + R2 + Edge Cache 全边缘托管，全球低延迟',
    buildCmd: 'npm run build:cf',
    runCmd: 'npx wrangler deploy',
  },
  'local-heavy': {
    id: 'local-heavy',
    deployTarget: 'node',
    label: '本地重量级模式 (Node.js + LMDB + SQLite)',
    badge: 'VPS 推荐',
    hint: '对标 KV 的 LMDB 内存映射 + 对标 D1 的 SQLite WAL 持久化数据库',
    buildCmd: 'npm run build:node',
    runCmd: 'npm run start:heavy',
  },
  'node-memory': {
    id: 'node-memory',
    deployTarget: 'node',
    label: '纯 Node.js 内存加速型',
    badge: '默认轻量',
    hint: '零原生依赖，进程内 LRU + TTL 极速缓存（带轻量异步落盘）',
    buildCmd: 'npm run build:node',
    runCmd: 'npm run start:memory',
  },
  'no-cache': {
    id: 'no-cache',
    deployTarget: 'node',
    label: '无缓存直读型',
    badge: '极低内存',
    hint: '跳过内容与遥测缓存层，极低内存占用（安全鉴权状态仍正常保留）',
    buildCmd: 'npm run build:node',
    runCmd: 'npm run start:nocache',
  },
  ssg: {
    id: 'ssg',
    deployTarget: 'ssg',
    label: '纯 SSG 静态站模式',
    badge: '零服务端',
    hint: '默认保留离线 3D 地球，自动关闭相册/遥测/后台，输出纯静态 dist/',
    buildCmd: 'npm run build:ssg',
    runCmd: '将 dist/ 部署至 GitHub Pages / Cloudflare Pages / Netlify / Nginx',
  },
};

// 允许安全同步到 wrangler.toml [vars] 的全部非敏感运行时 Text 变量
const CF_RUNTIME_TEXT_KEYS = [
  'QUASAR_RUNTIME_MODE',
  'QUASAR_DEPLOY_TARGET',
  'QUASAR_ENABLE_DYNAMIC_EARTH',
  'QUASAR_ENABLE_ALBUMS',
  'QUASAR_ENABLE_EARTH_TELEMETRY',
  'QUASAR_ENABLE_ADMIN',
  'GITHUB_REPO',
  'GITHUB_BRANCH',
  'GOOGLE_OAUTH_CLIENT_ID',
  'CF_ACCESS_TEAM_DOMAIN',
  'CF_ACCESS_AUD',
];

// 绝不写入 wrangler.toml 的运行时机密 Secret 变量
const CF_RUNTIME_SECRET_KEYS = [
  'ADMIN_PASSWORD_HASH',
  'ADMIN_SESSION_SECRET',
  'ADMIN_TOTP_SECRET',
  'GITHUB_TOKEN',
  'ADMIN_GOOGLE_EMAILS',
];

// 构建期 R2 同步变量（Settings → Build → Variables and secrets，或本地 .env）
const CF_BUILD_KEYS = [
  { key: 'PUBLIC_CDN_URL', secret: false },
  { key: 'R2_ACCOUNT_ID', secret: false },
  { key: 'R2_BUCKET', secret: false },
  { key: 'R2_ACCESS_KEY_ID', secret: true },
  { key: 'R2_SECRET_ACCESS_KEY', secret: true },
  { key: 'CF_IMAGE_TRANSFORM', secret: false },
  { key: 'R2_PRUNE_DIST', secret: false },
];

function parseEnvFile(raw) {
  const map = new Map();
  for (const line of raw.split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith('#')) continue;
    const eq = trimmed.indexOf('=');
    if (eq <= 0) continue;
    const key = trimmed.slice(0, eq).trim();
    const val = trimmed.slice(eq + 1).trim();
    map.set(key, val);
  }
  return map;
}

async function readExistingEnv() {
  try {
    const raw = await fs.readFile(ENV_PATH, 'utf8');
    return { exists: true, raw, map: parseEnvFile(raw) };
  } catch {
    return { exists: false, raw: '', map: new Map() };
  }
}

async function writeMergedEnv(updates) {
  const { exists, raw } = await readExistingEnv();
  const keysToSet = Object.entries(updates).filter(([, v]) => v !== undefined && v !== null && String(v) !== '');

  if (!exists) {
    const lines = [
      '# ==================== Quasar 配置（由 npm run setup 生成） ====================',
      ...keysToSet.map(([k, v]) => `${k}=${v}`),
      '',
    ];
    await fs.writeFile(ENV_PATH, lines.join('\n'), 'utf8');
    return;
  }

  const remaining = new Map(keysToSet);
  const outLines = raw.split(/\r?\n/).map((line) => {
    const m = line.match(/^\s*#?\s*([A-Z0-9_]+)\s*=/);
    if (m && remaining.has(m[1])) {
      const k = m[1];
      const v = remaining.get(k);
      remaining.delete(k);
      return `${k}=${v}`;
    }
    return line;
  });

  if (remaining.size > 0) {
    if (outLines.length > 0 && outLines[outLines.length - 1].trim() !== '') {
      outLines.push('');
    }
    outLines.push('# --- 由 npm run setup 自动补充 ---');
    for (const [k, v] of remaining.entries()) {
      outLines.push(`${k}=${v}`);
    }
  }

  await fs.writeFile(ENV_PATH, outLines.join('\n').replace(/\n*$/, '\n'), 'utf8');
}

async function fileExists(p) {
  try {
    await fs.access(p);
    return true;
  } catch {
    return false;
  }
}

function formatTomlString(val) {
  return '"' + String(val).replace(/\\/g, '\\\\').replace(/"/g, '\\"') + '"';
}

function sanitizeWorkerName(raw) {
  const cleaned = String(raw || '').trim().toLowerCase().replace(/[^a-z0-9-]+/g, '-').replace(/^-+|-+$/g, '');
  return cleaned || 'quasar-blog';
}

function buildDefaultWranglerToml({
  workerName = 'quasar-blog',
  useKv = true,
  kvNamespaceId = '',
  useR2 = false,
  r2Bucket = '',
  useD1 = false,
  d1Name = 'quasar-blog-db',
  d1Id = '',
} = {}) {
  const safeName = sanitizeWorkerName(workerName);
  const kvId = String(kvNamespaceId || '').trim();
  const bucket = String(r2Bucket || '').trim();
  const dbName = String(d1Name || 'quasar-blog-db').trim();
  const dbId = String(d1Id || '').trim();

  const sections = [
    `name = ${formatTomlString(safeName)}`,
    'main = "src/worker.ts"',
    'compatibility_flags = ["nodejs_compat"]',
    'compatibility_date = "2026-12-01"',
    '',
    '[triggers]',
    'crons = ["*/15 * * * *"]',
    '',
    '[observability.logs]',
    'enabled = true',
    'head_sampling_rate = 1',
    'invocation_logs = true',
    'persist = true',
    '',
    '[observability.traces]',
    'enabled = true',
    'head_sampling_rate = 0.2',
    'persist = true',
  ];

  if (useKv) {
    sections.push('');
    if (kvId) {
      sections.push(`[[kv_namespaces]]\nbinding = "SESSION"\nid = ${formatTomlString(kvId)}`);
    } else {
      sections.push(`# 已勾选启用 KV（SESSION），请填入 Namespace ID 或在 Cloudflare Dashboard 绑定\n# [[kv_namespaces]]\n# binding = "SESSION"\n# id = "YOUR_KV_NAMESPACE_ID"`);
    }
  }

  if (useR2) {
    sections.push('');
    if (bucket) {
      sections.push(`[[r2_buckets]]\nbinding = "MEDIA_BUCKET"\nbucket_name = ${formatTomlString(bucket)}`);
    } else {
      sections.push(`# 已勾选启用 R2（MEDIA_BUCKET），请填入存储桶名或在 Cloudflare Dashboard 绑定\n# [[r2_buckets]]\n# binding = "MEDIA_BUCKET"\n# bucket_name = "YOUR_R2_BUCKET_NAME"`);
    }
  }

  if (useD1) {
    sections.push('');
    if (dbId) {
      sections.push(`[[d1_databases]]\nbinding = "DB"\ndatabase_name = ${formatTomlString(dbName)}\ndatabase_id = ${formatTomlString(dbId)}`);
    } else {
      sections.push(`# 已勾选启用 D1（DB），请填入 database_id 或在 Cloudflare Dashboard 绑定\n# [[d1_databases]]\n# binding = "DB"\n# database_name = ${formatTomlString(dbName)}\n# database_id = "YOUR_D1_DATABASE_ID"`);
    }
  }

  sections.push('');
  return sections.join('\n');
}

// 无损同步全部非敏感运行变量到 wrangler.toml 的 [vars] 区块（若文件不存在则自动创建；绝不写入密码/Token 等 Secret）
async function syncWranglerVars(varsObj, options = {}) {
  const SAFE_SET = new Set(CF_RUNTIME_TEXT_KEYS);
  const entries = Object.entries(varsObj).filter(([k, v]) => SAFE_SET.has(k) && v !== undefined && v !== null && String(v) !== '');
  const createIfMissing = options.createIfMissing !== false;
  const existed = await fileExists(WRANGLER_PATH);
  if (!existed && !createIfMissing) return { synced: false, created: false, reason: 'missing', keys: [] };
  if (entries.length === 0 && existed) return { synced: false, created: false, reason: 'empty', keys: [] };

  const raw = existed
    ? await fs.readFile(WRANGLER_PATH, 'utf8')
    : buildDefaultWranglerToml({
        workerName: options.workerName || 'quasar-blog',
        useKv: options.useKv !== undefined ? Boolean(options.useKv) : true,
        kvNamespaceId: options.kvNamespaceId || '',
        useR2: options.useR2 !== undefined ? Boolean(options.useR2) : Boolean(options.r2Bucket || varsObj.R2_BUCKET),
        r2Bucket: options.r2Bucket || varsObj.R2_BUCKET || '',
        useD1: Boolean(options.useD1),
        d1Name: options.d1Name || 'quasar-blog-db',
        d1Id: options.d1Id || '',
      });

  const lines = raw.split(/\r?\n/);
  const remaining = new Map(entries);

  let inVars = false;
  let varsStart = -1;
  let varsEnd = -1;

  for (let i = 0; i < lines.length; i++) {
    const trimmed = lines[i].trim();
    if (/^\[/.test(trimmed)) {
      if (inVars) {
        varsEnd = i;
        inVars = false;
      }
      if (/^\[vars\](\s*#.*)?$/.test(trimmed)) {
        inVars = true;
        varsStart = i;
      }
      continue;
    }
    if (inVars) {
      const m = lines[i].match(/^\s*#?\s*([A-Z0-9_]+)\s*=/);
      if (m && remaining.has(m[1])) {
        const k = m[1];
        lines[i] = `${k} = ${formatTomlString(remaining.get(k))}`;
        remaining.delete(k);
      }
    }
  }
  if (inVars) varsEnd = lines.length;

  if (varsStart === -1 && remaining.size > 0) {
    if (lines.length > 0 && lines[lines.length - 1].trim() !== '') lines.push('');
    lines.push('# --- Quasar 运行模式与非敏感变量（由 Setup 向导自动同步） ---');
    lines.push('[vars]');
    for (const [k, v] of remaining.entries()) {
      lines.push(`${k} = ${formatTomlString(v)}`);
    }
  } else if (remaining.size > 0) {
    let insertAt = varsEnd;
    while (insertAt > varsStart + 1 && lines[insertAt - 1].trim() === '') {
      insertAt--;
    }
    const extra = [...remaining.entries()].map(([k, v]) => `${k} = ${formatTomlString(v)}`);
    lines.splice(insertAt, 0, ...extra);
  }

  await fs.writeFile(WRANGLER_PATH, lines.join('\n').replace(/\n*$/, '\n'), 'utf8');
  return { synced: true, created: !existed, count: entries.length, keys: entries.map(([k]) => k) };
}

function renderCloudflareGuide(envMap, enableAdmin, enableAlbums, syncedKeys = [], revealSecrets = false) {
  const syncedSet = new Set(syncedKeys);
  const valOf = (k) => (envMap instanceof Map ? envMap.get(k) || '' : envMap?.[k] || '');

  stdout.write(`${C.border}╭──────────────── Cloudflare 全量环境变量落点清单 ────────────────╮${ANSI.reset}\n`);
  if (syncedKeys.length > 0) {
    stdout.write(`  ${C.emerald}✔ 已自动同步 ${syncedKeys.length} 项非敏感运行变量到 wrangler.toml [vars]${ANSI.reset}\n`);
  } else {
    stdout.write(`  ${C.amber}✦ 未自动修改 wrangler.toml${ANSI.reset} ${C.muted}（以下全量变量已写入本地 .env，请按区块同步至 Cloudflare）${ANSI.reset}\n`);
  }

  // 区块 ① Runtime Text
  stdout.write(`\n  ${C.white}${ANSI.bold}① 运行时明文变量（Runtime Text）${ANSI.reset}\n`);
  stdout.write(`     ${C.cyan}放置位置${ANSI.reset}：${C.white}wrangler.toml [vars]${ANSI.reset}  或  Dashboard → ${C.white}Workers & Pages → 项目 → Settings → Variables and Secrets → Add (Type: Text)${ANSI.reset}\n`);
  for (const k of CF_RUNTIME_TEXT_KEYS) {
    const v = valOf(k);
    if (!v) continue;
    const tag = syncedSet.has(k) ? `${C.emerald}[已同步 wrangler.toml]${ANSI.reset}` : `${C.slate}[已写 .env]${ANSI.reset}`;
    stdout.write(`       ${C.muted}•${ANSI.reset} ${C.white}${k}${ANSI.reset} = ${C.cyan}"${v}"${ANSI.reset}  ${tag}\n`);
  }

  // 区块 ② Runtime Secret
  if (enableAdmin) {
    stdout.write(`\n  ${C.white}${ANSI.bold}② 运行时机密密钥（Runtime Secret · 严禁写入 wrangler.toml）${ANSI.reset}\n`);
    stdout.write(`     ${C.indigo}放置位置${ANSI.reset}：Dashboard → ${C.white}Settings → Variables and Secrets → Add (Type: Secret)${ANSI.reset}  或  ${C.cyan}npx wrangler secret put <KEY>${ANSI.reset}\n`);
    if (revealSecrets) {
      stdout.write(`     ${C.amber}✦ 一次性明文展示${ANSI.reset}：以下机密明文${C.white}仅本次向导结束时显示一次${ANSI.reset}（后续 --status 将自动脱敏），请及时复制填入 Cloudflare，切勿提交至 Git！\n`);
    }
    for (const k of CF_RUNTIME_SECRET_KEYS) {
      const v = valOf(k);
      if (v) {
        if (revealSecrets) {
          stdout.write(`       ${C.muted}•${ANSI.reset} ${C.white}${k}${ANSI.reset} = ${C.amber}${v}${ANSI.reset}\n`);
          stdout.write(`         ${C.muted}↳ 推送命令：${C.cyan}npx wrangler secret put ${k}${ANSI.reset}\n`);
        } else {
          stdout.write(`       ${C.muted}•${ANSI.reset} ${C.white}${k}${ANSI.reset}  ${C.emerald}✔ 已写本地 .env（请推送至 CF Secret）${ANSI.reset}\n`);
        }
      } else {
        stdout.write(`       ${C.muted}•${ANSI.reset} ${C.white}${k}${ANSI.reset}  ${C.muted}○ 可选/未填${ANSI.reset}\n`);
      }
    }
  }

  // 区块 ③ Build Variables (sync-r2)
  const hasAnyBuildVar = CF_BUILD_KEYS.some(({ key }) => Boolean(valOf(key)));
  if (enableAlbums || hasAnyBuildVar) {
    stdout.write(`\n  ${C.white}${ANSI.bold}③ 构建期 R2 媒体同步变量（Build Variables · 供 scripts/sync-r2.mjs 使用）${ANSI.reset}\n`);
    stdout.write(`     ${C.amber}放置位置${ANSI.reset}：Dashboard → ${C.white}Settings → Build → Variables and secrets${ANSI.reset}（本地构建直接读 .env）\n`);
    for (const { key, secret } of CF_BUILD_KEYS) {
      const v = valOf(key);
      const typeLabel = secret ? `${C.amber}Secret${ANSI.reset}` : `${C.slate}Text${ANSI.reset}`;
      const status = v
        ? (secret
            ? (revealSecrets
                ? `${C.amber}${v}${ANSI.reset} ${C.muted}(仅本次显示)${ANSI.reset}`
                : `${C.emerald}✔ ••••••••${ANSI.reset}`)
            : `${C.emerald}✔ "${v}"${ANSI.reset}`)
        : `${C.muted}○ 未填（未启用 R2 构建上传可留空）${ANSI.reset}`;
      stdout.write(`       ${C.muted}•${ANSI.reset} ${C.white}${key}${ANSI.reset} (${typeLabel})  ${status}\n`);
    }
  }

  // 区块 ④ Resource Bindings
  stdout.write(`\n  ${C.white}${ANSI.bold}④ Cloudflare 资源绑定（Bindings · 非环境变量）${ANSI.reset}\n`);
  stdout.write(`     ${C.blue}放置位置${ANSI.reset}：Dashboard → ${C.white}Settings → Bindings${ANSI.reset}（或在 ${C.white}wrangler.toml${ANSI.reset} 解除注释）\n`);
  stdout.write(`       ${C.muted}•${ANSI.reset} ${C.white}SESSION${ANSI.reset}       KV Namespace（会话/限流/气候缓存）\n`);
  stdout.write(`       ${C.muted}•${ANSI.reset} ${C.white}MEDIA_BUCKET${ANSI.reset}  R2 Bucket（云相册与后台媒体上传）\n`);
  stdout.write(`       ${C.muted}•${ANSI.reset} ${C.white}DB${ANSI.reset}            D1 Database（可选，安全审计日志持久化）\n`);
  stdout.write(`${C.border}╰────────────────────────────────────────────────────────────────╯${ANSI.reset}\n\n`);
}

function boolFlag(val, fallback) {
  if (val === undefined || val === '') return fallback;
  const v = String(val).trim().toLowerCase();
  if (['1', 'true', 'on', 'yes'].includes(v)) return true;
  if (['0', 'false', 'off', 'no'].includes(v)) return false;
  return fallback;
}

// ============================================================================
// 4. 配置总览卡片渲染
// ============================================================================
function renderSummaryCard(cfg, hasAdminSecret) {
  const modeMeta = MODES[cfg.runtimeMode] || MODES['node-memory'];
  const flagStr = (on, extra = '') =>
    on ? `${C.emerald}● 开启${ANSI.reset}${extra ? ` ${C.muted}${extra}${ANSI.reset}` : ''}` : `${C.muted}○ 关闭${ANSI.reset}`;

  stdout.write('\n');
  stdout.write(`${C.border}╭────────────────────── 当前生效配置总览 ──────────────────────╮${ANSI.reset}\n`);
  stdout.write(`  ${C.slate}运行模式${ANSI.reset}     ${C.cyan}${ANSI.bold}${modeMeta.label}${ANSI.reset} ${C.muted}(${modeMeta.id})${ANSI.reset}\n`);
  stdout.write(`  ${C.slate}部署目标${ANSI.reset}     ${C.white}${cfg.deployTarget}${ANSI.reset}\n`);
  stdout.write(`  ${C.slate}3D 地球背景${ANSI.reset}  ${flagStr(cfg.enableDynamicEarth, cfg.runtimeMode === 'ssg' ? '(离线 WebGL)' : '')}\n`);
  stdout.write(`  ${C.slate}云相册部件${ANSI.reset}   ${flagStr(cfg.enableAlbums)}\n`);
  stdout.write(`  ${C.slate}气候遥测${ANSI.reset}     ${flagStr(cfg.enableEarthTelemetry)}\n`);
  stdout.write(`  ${C.slate}管理后台${ANSI.reset}     ${flagStr(cfg.enableAdmin, cfg.enableAdmin ? (hasAdminSecret ? '(已配置密钥)' : '(待配置密码)') : '')}\n`);
  if (cfg.runtimeMode === 'local-heavy') {
    stdout.write(`  ${C.slate}LMDB 路径${ANSI.reset}    ${C.white}${cfg.lmdbPath || '.quasar-cache/lmdb'}${ANSI.reset}\n`);
    stdout.write(`  ${C.slate}SQLite 路径${ANSI.reset}  ${C.white}${cfg.sqlitePath || '.quasar-cache/quasar.sqlite'}${ANSI.reset}\n`);
  } else if (cfg.runtimeMode === 'node-memory') {
    stdout.write(`  ${C.slate}内存缓存上限${ANSI.reset} ${C.white}${cfg.memCacheMax || '1500'} 条${ANSI.reset}\n`);
  } else if (cfg.runtimeMode === 'cloudflare' && cfg.r2PublicBaseUrl) {
    stdout.write(`  ${C.slate}R2 公共域名${ANSI.reset}  ${C.white}${cfg.r2PublicBaseUrl}${ANSI.reset}\n`);
  }
  stdout.write(`${C.border}├──────────────────────── 常用命令速查 ────────────────────────┤${ANSI.reset}\n`);
  stdout.write(`  ${C.muted}本地开发${ANSI.reset}     ${C.cyan}npm run dev${ANSI.reset}\n`);
  stdout.write(`  ${C.muted}生产构建${ANSI.reset}     ${C.emerald}${modeMeta.buildCmd}${ANSI.reset}\n`);
  stdout.write(`  ${C.muted}启动 / 部署${ANSI.reset}  ${C.blue}${modeMeta.runCmd}${ANSI.reset}\n`);
  stdout.write(`  ${C.muted}后台开关${ANSI.reset}     ${C.indigo}npm run admin:on${ANSI.reset} / ${C.indigo}npm run admin:off${ANSI.reset}\n`);
  if (cfg.enableAdmin) {
    stdout.write(`  ${C.muted}后台密钥${ANSI.reset}     ${C.indigo}npm run admin:secret${ANSI.reset}\n`);
  }
  stdout.write(`${C.border}╰──────────────────────────────────────────────────────────────╯${ANSI.reset}\n\n`);
}

// ============================================================================
// 5. 快捷子命令（--postinstall-hint / --status / --admin=on|off / --preset=xxx）
// ============================================================================
async function handlePostinstallHint() {
  if (process.env.CI || !stdout.isTTY) return;
  const { exists } = await readExistingEnv();
  if (exists) return;
  stdout.write('\n');
  stdout.write(`${C.border}╭──────────────────────────────────────────────────────────╮${ANSI.reset}\n`);
  stdout.write(
    `${C.border}│${ANSI.reset}  ${C.cyan}✦${ANSI.reset} ${C.white}${ANSI.bold}Quasar 依赖安装完成！${ANSI.reset}                  ${C.border}│${ANSI.reset}\n`
  );
  stdout.write(
    `${C.border}│${ANSI.reset}  ${C.slate}运行 ${C.emerald}${ANSI.bold}npm run setup${ANSI.reset}${C.slate} (终端) 或 ${C.cyan}${ANSI.bold}npm run setup:gui${ANSI.reset}${C.slate} (网页) 配齐配置${ANSI.reset} ${C.border}│${ANSI.reset}\n`
  );
  stdout.write(`${C.border}╰──────────────────────────────────────────────────────────╯${ANSI.reset}\n\n`);
}

async function handleStatus() {
  printBanner();
  const { exists, map } = await readExistingEnv();
  if (!exists) {
    stdout.write(`   ${C.amber}⚠ 尚未检测到 .env 配置文件。${ANSI.reset}\n`);
    stdout.write(`   ${C.slate}请运行 ${C.cyan}${ANSI.bold}npm run setup${ANSI.reset}${C.slate} 启动交互式配置向导。${ANSI.reset}\n\n`);
    return;
  }
  const rawMode = (map.get('QUASAR_RUNTIME_MODE') || 'node-memory').toLowerCase();
  const runtimeMode = MODES[rawMode] ? rawMode : 'node-memory';
  const isSsg = runtimeMode === 'ssg';
  const cfg = {
    runtimeMode,
    deployTarget: map.get('QUASAR_DEPLOY_TARGET') || MODES[runtimeMode].deployTarget,
    enableDynamicEarth: boolFlag(map.get('QUASAR_ENABLE_DYNAMIC_EARTH'), true),
    enableAlbums: boolFlag(map.get('QUASAR_ENABLE_ALBUMS'), !isSsg),
    enableEarthTelemetry: boolFlag(map.get('QUASAR_ENABLE_EARTH_TELEMETRY'), !isSsg),
    enableAdmin: boolFlag(map.get('QUASAR_ENABLE_ADMIN'), !isSsg),
    lmdbPath: map.get('QUASAR_LMDB_PATH'),
    sqlitePath: map.get('QUASAR_SQLITE_PATH'),
    memCacheMax: map.get('QUASAR_MEM_CACHE_MAX_ITEMS'),
    r2PublicBaseUrl: map.get('PUBLIC_CDN_URL') || map.get('R2_PUBLIC_BASE_URL'),
  };
  const hasAdminSecret = Boolean(map.get('ADMIN_PASSWORD_HASH'));
  renderSummaryCard(cfg, hasAdminSecret);
  if (runtimeMode === 'cloudflare') {
    renderCloudflareGuide(map, cfg.enableAdmin, cfg.enableAlbums, []);
  }
}

async function handlePreset(presetName) {
  const aliasMap = {
    cf: 'cloudflare',
    cloudflare: 'cloudflare',
    heavy: 'local-heavy',
    'local-heavy': 'local-heavy',
    memory: 'node-memory',
    'node-memory': 'node-memory',
    nocache: 'no-cache',
    'no-cache': 'no-cache',
    ssg: 'ssg',
    static: 'ssg',
  };
  const mode = aliasMap[String(presetName || '').trim().toLowerCase()];
  if (!mode) {
    stdout.write(`${C.rose}未知预设 "${presetName}"。可选值：cf | heavy | memory | nocache | ssg${ANSI.reset}\n`);
    process.exit(1);
  }
  const isSsg = mode === 'ssg';
  const cfg = {
    runtimeMode: mode,
    deployTarget: MODES[mode].deployTarget,
    enableDynamicEarth: true,
    enableAlbums: !isSsg,
    enableEarthTelemetry: !isSsg,
    enableAdmin: !isSsg,
  };
  const cfBindings = { useKv: true, kvNamespaceId: '', useR2: false, r2Bucket: '', useD1: false, d1Name: 'quasar-blog-db', d1Id: '' };
  const envPayload = {
    QUASAR_RUNTIME_MODE: cfg.runtimeMode,
    QUASAR_DEPLOY_TARGET: cfg.deployTarget,
    QUASAR_ENABLE_DYNAMIC_EARTH: 'true',
    QUASAR_ENABLE_ALBUMS: String(cfg.enableAlbums),
    QUASAR_ENABLE_EARTH_TELEMETRY: String(cfg.enableEarthTelemetry),
    QUASAR_ENABLE_ADMIN: String(cfg.enableAdmin),
  };
  await runSpinner(`正在应用预设 [${MODES[mode].label}] 并写入 .env`, async () => {
    await writeMergedEnv(envPayload);
  });
  const { map } = await readExistingEnv();
  let syncedKeys = [];
  if (mode === 'cloudflare') {
    const existed = await fileExists(WRANGLER_PATH);
    const syncObj = Object.fromEntries(map.entries());
    const label = existed
      ? '检测到 wrangler.toml，正在同步非敏感变量至 [vars]'
      : '未检测到 wrangler.toml，正在自动创建并写入非敏感变量至 [vars]';
    const res = await runSpinner(label, () => syncWranglerVars(syncObj, { createIfMissing: true }));
    syncedKeys = res.keys || [];
  }
  renderSummaryCard(cfg, Boolean(map.get('ADMIN_PASSWORD_HASH')));
  if (mode === 'cloudflare') {
    renderCloudflareGuide(map, cfg.enableAdmin, cfg.enableAlbums, syncedKeys);
  }
}

async function handleAdminToggle(rawState) {
  const enable = ['on', 'true', '1', 'enable', 'yes'].includes(String(rawState || '').trim().toLowerCase());
  const disable = ['off', 'false', '0', 'disable', 'no'].includes(String(rawState || '').trim().toLowerCase());
  if (!enable && !disable) {
    stdout.write(`${C.rose}无效参数 "${rawState}"。请使用 --admin=on 或 --admin=off${ANSI.reset}\n`);
    process.exit(1);
  }
  const existing = await readExistingEnv();
  const curMode = (existing.map.get('QUASAR_RUNTIME_MODE') || 'node-memory').toLowerCase();
  const updates = { QUASAR_ENABLE_ADMIN: String(enable) };
  let switchedFromSsg = false;
  if (enable && curMode === 'ssg') {
    updates.QUASAR_RUNTIME_MODE = 'node-memory';
    updates.QUASAR_DEPLOY_TARGET = 'node';
    switchedFromSsg = true;
  }
  await runSpinner(
    enable ? '正在开启 Admin 管理后台 (QUASAR_ENABLE_ADMIN=true)' : '正在关闭 Admin 管理后台 (QUASAR_ENABLE_ADMIN=false，已保留原密钥)',
    async () => {
      await writeMergedEnv(updates);
    }
  );
  if (switchedFromSsg) {
    stdout.write(`   ${C.amber}✦ 当前原本为纯 SSG 静态站模式，开启 Admin 已自动切回「纯 Node.js 内存加速型」（如需 Cloudflare 模式可运行 npm run setup）。${ANSI.reset}\n`);
  }
  const refreshed = await readExistingEnv();
  const hasSecret = Boolean(refreshed.map.get('ADMIN_PASSWORD_HASH'));
  if (enable && !hasSecret) {
    stdout.write(`   ${C.amber}⚠ 尚未检测到管理员密码，请运行 ${C.cyan}${ANSI.bold}npm run admin:secret${ANSI.reset}${C.amber} 完成密码与 TOTP 2FA 配置。${ANSI.reset}\n`);
  }
  const finalMode = MODES[(refreshed.map.get('QUASAR_RUNTIME_MODE') || 'node-memory').toLowerCase()]
    ? (refreshed.map.get('QUASAR_RUNTIME_MODE') || 'node-memory').toLowerCase()
    : 'node-memory';
  const isSsg = finalMode === 'ssg';
  const enableAlbums = boolFlag(refreshed.map.get('QUASAR_ENABLE_ALBUMS'), !isSsg);
  let syncedKeys = [];
  if (finalMode === 'cloudflare') {
    const existed = await fileExists(WRANGLER_PATH);
    const label = existed
      ? '检测到 Cloudflare 模式，同步 QUASAR_ENABLE_ADMIN 至 wrangler.toml [vars]'
      : '检测到 Cloudflare 模式且缺少 wrangler.toml，自动创建并写入 [vars]';
    const syncObj = existed ? { QUASAR_ENABLE_ADMIN: String(enable) } : Object.fromEntries(refreshed.map.entries());
    const res = await runSpinner(label, () => syncWranglerVars(syncObj, { createIfMissing: true }));
    syncedKeys = res.keys || [];
  }
  renderSummaryCard(
    {
      runtimeMode: finalMode,
      deployTarget: refreshed.map.get('QUASAR_DEPLOY_TARGET') || MODES[finalMode].deployTarget,
      enableDynamicEarth: boolFlag(refreshed.map.get('QUASAR_ENABLE_DYNAMIC_EARTH'), true),
      enableAlbums,
      enableEarthTelemetry: boolFlag(refreshed.map.get('QUASAR_ENABLE_EARTH_TELEMETRY'), !isSsg),
      enableAdmin: enable,
      lmdbPath: refreshed.map.get('QUASAR_LMDB_PATH'),
      sqlitePath: refreshed.map.get('QUASAR_SQLITE_PATH'),
      memCacheMax: refreshed.map.get('QUASAR_MEM_CACHE_MAX_ITEMS'),
      r2PublicBaseUrl: refreshed.map.get('PUBLIC_CDN_URL') || refreshed.map.get('R2_PUBLIC_BASE_URL'),
    },
    hasSecret
  );
  if (finalMode === 'cloudflare') {
    renderCloudflareGuide(refreshed.map, enable, enableAlbums, syncedKeys);
  }
}


function startEmbeddedGui() {
  if (!stdin.isTTY || process.env.CI || process.argv.includes('--tui-only')) {
    return Promise.resolve({ url: null, child: null, stop: () => {} });
  }
  const guiScript = path.join(ROOT, 'scripts', 'setup-gui.mjs');
  return new Promise((resolve) => {
    let settled = false;
    const child = spawn(process.execPath, [guiScript, '--embedded', '--no-open'], {
      cwd: ROOT,
      stdio: ['ignore', 'pipe', 'ignore'],
    });
    const stop = () => {
      try {
        if (child && !child.killed) child.kill('SIGTERM');
      } catch {}
    };
    const finish = (url) => {
      if (settled) return;
      settled = true;
      resolve({ url, child, stop });
    };
    const timer = setTimeout(() => finish(null), 1600);
    let buf = '';
    child.stdout?.on('data', (chunk) => {
      buf += chunk.toString('utf8');
      const m = buf.match(/QUASAR_GUI_READY=(http:\/\/[^\s]+)/);
      if (m) {
        clearTimeout(timer);
        finish(m[1]);
      }
    });
    child.on('error', () => {
      clearTimeout(timer);
      finish(null);
    });
    process.on('exit', stop);
  });
}

function waitEnterOrGuiClose(guiHandle) {
  return new Promise((resolve) => {
    if (!stdin.isTTY || !guiHandle?.child || guiHandle.child.exitCode !== null) return resolve();
    stdout.write(`   ${C.cyan}🌐 网页版 GUI 仍在运行：${ANSI.bold}${guiHandle.url}${ANSI.reset}\n`);
    stdout.write(`   ${C.muted}你可以继续在浏览器复制 Cloudflare 变量清单，按 Enter / Ctrl+C 或点击网页「关闭向导」退出。${ANSI.reset}\n`);
    const cleanup = () => {
      stdin.off('data', onKey);
      try { stdin.setRawMode(false); stdin.pause(); } catch {}
    };
    const onKey = (buf) => {
      const k = buf.toString('utf8');
      if (k === '\r' || k === '\n' || k === '\u0003') {
        cleanup();
        guiHandle.stop();
        resolve();
      }
    };
    guiHandle.child.once('exit', () => {
      cleanup();
      stdout.write(`   ${C.emerald}✔ 网页版向导已安全关闭。${ANSI.reset}\n`);
      resolve();
    });
    stdin.setRawMode(true);
    stdin.resume();
    stdin.on('data', onKey);
  });
}

// ============================================================================
// 6. 完整 5 步交互式 TUI 主流程（覆盖全站全部环境变量）
// ============================================================================
async function runInteractiveWizard() {
  const guiHandle = await startEmbeddedGui();
  const existing = await readExistingEnv();
  const siteState = await readSiteConfigState();
  const hasWranglerInit = await fileExists(WRANGLER_PATH);

  await printHelloScreen({
    configExists: siteState.configExists,
    envExists: existing.exists,
    wranglerExists: hasWranglerInit,
    guiUrl: guiHandle.url,
  });

  // 在 Hello 欢迎屏原地操作：开始配置或直接退出
  const startChoice = await selectMenu(
    [
      { value: 'start', label: '开始配置 →', hint: '按章节逐页原地刷新完成配置' },
      { value: 'exit', label: '退出向导', hint: '不做任何修改直接退出' },
    ],
    0
  );
  if (startChoice === 'exit') {
    if (guiHandle.close) guiHandle.close();
    return;
  }

  const TOTAL_STEPS = 9;
  let stepNo = 0;

  // Chapter 1: 站点名片（拆分为 品牌 / 博主 / 地球与相册 三页原地刷新，可选快捷跳过）
  let siteConfigUpdates = null;
  if (siteState.configExists) {
    await printStep(++stepNo, TOTAL_STEPS, '站点名片与核心配置（src/config.ts）', '支持无损读写 src/config.ts 与 astro.config.mjs，完整保留自定义 SVG Logo 与语录库。');
    const editSite = await selectMenu(
      [
        { value: true, label: '逐页配置站点品牌、博主名片与 3D 地球坐标', hint: '按 站点品牌 → 博主名片 → 地球与相册 分页原地刷新' },
        { value: false, label: '保留现有 src/config.ts 不变，直接进入部署位置', hint: `当前站点：${siteState.siteConfig.title || 'Quasar Blog'} (${siteState.siteConfig.siteUrl || '-'})` },
      ],
      1
    );
    if (editSite) {
      const sv = siteState.siteConfig;
      await printStep(stepNo, TOTAL_STEPS, '站点品牌与域名', '同步更新 SITE_CONFIG 与 astro.config.mjs 主域名。', '站点名片 → 01 品牌');
      const title = await readInput('站点标题 (SITE_CONFIG.title):', sv.title || 'Quasar Blog');
      const logo = await readInput('品牌 Logo 名称 (SITE_CONFIG.logo):', sv.logo || 'Quasar');
      const subtitle = await readInput('站点副标题 (SITE_CONFIG.subtitle):', sv.subtitle || '');
      const siteUrl = await readInput('站点主域名 (astro.config.mjs):', sv.siteUrl || 'https://example.com');
      const themeColor = await readInput('全局主题色 (SITE_CONFIG.themeColor):', sv.themeColor || '#015EFB');
      const copyRight = await readInput('页脚版权归属 (SITE_CONFIG.copyRight):', sv.copyRight || title);

      await printStep(stepNo, TOTAL_STEPS, '博主名片与首页简介', '用于首页底部名片、关于页署名及友链联系入口。', '站点名片 → 02 博主');
      const authorName = await readInput('博主名称 (ABOUT_CONFIG.name):', sv.authorName || 'Quasar');
      const bioHeader = await readInput('欢迎标语 (SITE_CONFIG.bioHeader):', sv.bioHeader || '');
      const bioTitle = await readInput('简介主标 (SITE_CONFIG.bioTitle):', sv.bioTitle || '');
      const bioDesc = await readInput('个人简介正文 (SITE_CONFIG.bioDesc):', sv.bioDesc || '');
      const exchangeEmail = await readInput('友链联系邮箱 (FRIENDS_CONFIG):', sv.exchangeEmail || '');

      await printStep(stepNo, TOTAL_STEPS, '3D 地球坐标、相册源与开屏动画', '微调 3D 地球默认聚焦城市、Google Photos 相册与开屏动画词。', '站点名片 → 03 地球与相册');
      const earthCity = await readInput('3D 地球焦点城市 (focusLocation.name):', sv.earthCity || 'Greenwich');
      const earthLat = await readInput('纬度 (latitude):', sv.earthLat || '51.4769');
      const earthLng = await readInput('经度 (longitude):', sv.earthLng || '0.0005');
      const googleSharedId = await readInput('Google Photos 分享 ID (可留空):', sv.googleSharedId || '');
      const introWord = await readInput('开屏动画词 (INTRO_CONFIG.word):', sv.introWord || logo);
      const introEnabled = await selectMenu(
        [
          { value: true, label: '开启首页开屏动画 (INTRO_CONFIG.enabled = true)' },
          { value: false, label: '关闭首页开屏动画 (INTRO_CONFIG.enabled = false)' },
        ],
        sv.introEnabled === false ? 1 : 0
      );

      siteConfigUpdates = {
        title, logo, subtitle, siteUrl, themeColor, copyRight,
        authorName, bioHeader, bioTitle, bioDesc, exchangeEmail,
        earthCity, earthLat, earthLng, googleSharedId, introWord, introEnabled,
      };
    }
  } else {
    stepNo++;
  }

  // Chapter 2: 三级递进部署向导 — 第 1 步：上云还是本地
  const prevMode = existing.map.get('QUASAR_RUNTIME_MODE') || 'node-memory';
  const prevTarget = existing.map.get('QUASAR_DEPLOY_TARGET') || (MODES[prevMode]?.deployTarget || 'node');
  const prevIsCloud = prevTarget === 'cloudflare' || prevMode === 'cloudflare';

  await printStep(++stepNo, TOTAL_STEPS, '站点准备部署在哪里？', '先选「上云部署」还是「本地运行」，下一步仅展示对应架构的精简选项。');
  const deployScope = await selectMenu(
    [
      { value: 'cloud', label: '上云部署', badge: 'Cloud', hint: 'Cloudflare 边缘网络，或 GitHub Pages / Vercel / Netlify / 通用云容器' },
      { value: 'local', label: '本地运行 / 自托管', badge: 'Local', hint: '本地电脑、家庭实验室或独立 VPS（支持 Node.js SSR 多引擎或纯静态构建）' },
    ],
    prevIsCloud ? 0 : 1
  );

  // Chapter 3 & 4: 分支与具体运行模式
  let runtimeMode = prevMode;
  let deployTarget = prevTarget;
  let scopeLabel = '';

  if (deployScope === 'cloud') {
    await printStep(
      ++stepNo,
      TOTAL_STEPS,
      '选择云端托管平台',
      '目前优先深度适配了 Cloudflare，其余云服务商（Vercel / Netlify / AWS / 阿里云等）我们会继续加油补齐。',
      '上云部署'
    );
    const cloudProvider = await selectMenu(
      [
        { value: 'cloudflare', label: 'Cloudflare', badge: 'CF Edge', hint: '支持边缘缓存、无缓存直读与 Pages 纯静态 3 种形态，可选配 KV / R2 / D1' },
        { value: 'other', label: '其他云平台（Other）', badge: 'Other Cloud', hint: 'GitHub Pages / Vercel / Netlify / Docker 等，支持纯 SSG 或无缓存直读 SSR' },
      ],
      prevTarget === 'cloudflare' ? 0 : 1
    );

    if (cloudProvider === 'cloudflare') {
      scopeLabel = '上云部署 → Cloudflare';
      deployTarget = 'cloudflare';
      await printStep(++stepNo, TOTAL_STEPS, '选择 Cloudflare 运行模式', 'Cloudflare 原生支持以下 3 种运行形态，后续可自由开关 KV / R2 / D1。', scopeLabel);
      runtimeMode = await selectMenu(
        [
          { value: 'cloudflare', label: 'Cloudflare 边缘缓存模式', badge: 'CF Edge Cache', hint: 'Workers + KV + D1 + R2 + Edge Cache 全边缘托管，全球低延迟' },
          { value: 'no-cache', label: '无缓存直读型（CF Workers）', badge: 'CF No-Cache', hint: 'Workers 直读上游，跳过内容与遥测缓存层，仍可按需勾选 KV / R2 / D1' },
          { value: 'ssg', label: '纯 SSG 静态站（CF Pages / Assets）', badge: 'CF Static', hint: '100% 纯静态 dist/，默认保留离线 3D 地球，仍可按需启用 R2 外链/同步' },
        ],
        prevMode === 'no-cache' ? 1 : prevMode === 'ssg' ? 2 : 0
      );
    } else {
      scopeLabel = '上云部署 → 其他云平台';
      await printStep(++stepNo, TOTAL_STEPS, '选择通用云端运行模式', '非 Cloudflare 云平台推荐以下 2 种零绑定架构（不含 R2 与 CF 依赖）。', scopeLabel);
      runtimeMode = await selectMenu(
        [
          { value: 'ssg', label: '纯 SSG 静态站模式', badge: 'Static', hint: '零服务端、零 R2、零后台，适用 GitHub Pages / Vercel / Netlify / Nginx' },
          { value: 'no-cache', label: '无缓存直读型 SSR', badge: 'No-Cache SSR', hint: '跳过内容与遥测缓存层，极低内存占用，适用通用云容器 / PaaS / VPS' },
        ],
        prevMode === 'no-cache' ? 1 : 0
      );
      deployTarget = runtimeMode === 'ssg' ? 'ssg' : 'node';
    }
  } else {
    await printStep(
      ++stepNo,
      TOTAL_STEPS,
      '选择本地渲染形态',
      '选择 SSR 动态服务将进入 3 种本地引擎选择；选择 SSG 纯静态将直接跳过引擎页进入动态部件。',
      '本地运行'
    );
    const localKind = await selectMenu(
      [
        { value: 'ssr', label: 'SSR 动态服务', badge: 'Node.js SSR', hint: '完整启用本地服务端、管理后台、云相册与遥测，支持 3 种本地缓存引擎' },
        { value: 'ssg', label: 'SSG 纯静态站', badge: 'Static Build', hint: '零服务端适配器，默认保留离线 3D 地球，输出纯静态 dist/' },
      ],
      prevMode === 'ssg' ? 1 : 0
    );

    if (localKind === 'ssg') {
      scopeLabel = '本地运行 → SSG 纯静态站';
      runtimeMode = 'ssg';
      deployTarget = 'ssg';
      stepNo++;
    } else {
      scopeLabel = '本地运行 → SSR 动态服务';
      deployTarget = 'node';
      await printStep(++stepNo, TOTAL_STEPS, '选择本地 Node.js SSR 引擎', '本地 SSR 支持以下 3 种缓存与存储引擎，按机器内存与持久化需求任选其一。', scopeLabel);
      runtimeMode = await selectMenu(
        [
          { value: 'local-heavy', label: '本地重量级 (LMDB + SQLite)', badge: 'VPS 推荐', hint: '对标 KV 的 LMDB 内存映射引擎 + 对标 D1 的 SQLite WAL 持久化库' },
          { value: 'node-memory', label: '纯 Node.js 内存加速型', badge: '默认轻量', hint: '零原生依赖，进程内 LRU + TTL 极速缓存（带轻量异步落盘）' },
          { value: 'no-cache', label: '无缓存直读型', badge: '极低内存', hint: '跳过内容与遥测缓存层，极低内存占用（鉴权状态正常保留）' },
        ],
        prevMode === 'local-heavy' ? 0 : prevMode === 'no-cache' ? 2 : 1
      );
    }
  }

  const isCloudflareTarget = deployTarget === 'cloudflare';
  const cfBindings = {
    useKv: isCloudflareTarget && runtimeMode !== 'ssg',
    kvNamespaceId: '',
    useR2: isCloudflareTarget,
    r2Bucket: existing.map.get('R2_BUCKET') || '',
    useD1: false,
    d1Name: 'quasar-blog-db',
    d1Id: '',
  };

  // Chapter 5: 动态部件按需裁剪
  let enableDynamicEarth = true;
  let enableAlbums = runtimeMode !== 'ssg';
  let enableEarthTelemetry = runtimeMode !== 'ssg';
  let enableAdmin = runtimeMode !== 'ssg';

  if (runtimeMode === 'ssg') {
    await printStep(++stepNo, TOTAL_STEPS, '纯 SSG 静态站部件配置', '已自动保留离线 3D 地球，并关闭依赖 SSR 的云相册、气候遥测与管理后台。', scopeLabel);
    stdout.write(`   ${C.emerald}●${ANSI.reset} ${C.white}离线 3D WebGL 地球背景${ANSI.reset}  ${C.emerald}开启${ANSI.reset}\n`);
    stdout.write(`   ${C.muted}○ 云相册 / 气候遥测 / 管理后台  已自动关闭（零服务端依赖）${ANSI.reset}\n`);
  } else {
    await printStep(++stepNo, TOTAL_STEPS, '按需开关动态部件', '不需要的模块可直接取消勾选；关闭全部 SSR 部件将自动切换为纯 SSG 静态站。', scopeLabel);
    const chosen = await multiSelectMenu([
      { value: 'earth', label: '3D WebGL 地球背景', hint: '离线即可运行，纯静态也支持', checked: boolFlag(existing.map.get('QUASAR_ENABLE_DYNAMIC_EARTH'), true) },
      { value: 'albums', label: '云相册 (/albums + /api/albums)', hint: '依赖 SSR + R2/本地媒体存储', checked: boolFlag(existing.map.get('QUASAR_ENABLE_ALBUMS'), true) },
      { value: 'telemetry', label: '地球服务端气候遥测 (/earth-telemetry.json)', hint: '依赖 SSR 缓存，关闭后仍保留离线 3D 地球', checked: boolFlag(existing.map.get('QUASAR_ENABLE_EARTH_TELEMETRY'), true) },
      { value: 'admin', label: '群岛管理后台 (/admin/*)', hint: '依赖 SSR + PBKDF2/TOTP 鉴权（未登录一律 403）', checked: boolFlag(existing.map.get('QUASAR_ENABLE_ADMIN'), true) },
    ]);

    enableDynamicEarth = chosen.has('earth');
    enableAlbums = chosen.has('albums');
    enableEarthTelemetry = chosen.has('telemetry');
    enableAdmin = chosen.has('admin');

    if (!enableAlbums && !enableEarthTelemetry && !enableAdmin) {
      runtimeMode = 'ssg';
      enableDynamicEarth = true;
      if (!isCloudflareTarget) deployTarget = 'ssg';
      stdout.write(`\n   ${C.amber}◈ 检测到所有 SSR 部件均已关闭，已自动切换为「纯 SSG 静态站模式」（保留离线 3D 地球）。${ANSI.reset}\n`);
    }
  }

  // Chapter 6: 引擎参数与 Cloudflare 资源按需开关（KV / R2 / D1）
  const envPayload = {
    QUASAR_RUNTIME_MODE: runtimeMode,
    QUASAR_DEPLOY_TARGET: deployTarget,
    QUASAR_ENABLE_DYNAMIC_EARTH: String(enableDynamicEarth),
    QUASAR_ENABLE_ALBUMS: String(enableAlbums),
    QUASAR_ENABLE_EARTH_TELEMETRY: String(enableEarthTelemetry),
    QUASAR_ENABLE_ADMIN: String(enableAdmin),
  };

  if (runtimeMode === 'local-heavy') {
    await printStep(++stepNo, TOTAL_STEPS, '本地重量级引擎路径配置', '直接回车采用默认路径，自动写入 .env。', scopeLabel);
    envPayload.QUASAR_LMDB_PATH = await readInput('LMDB 数据目录:', existing.map.get('QUASAR_LMDB_PATH') || '.quasar-cache/lmdb');
    envPayload.QUASAR_SQLITE_PATH = await readInput('SQLite 数据库文件:', existing.map.get('QUASAR_SQLITE_PATH') || '.quasar-cache/quasar.sqlite');
  } else if (runtimeMode === 'node-memory') {
    await printStep(++stepNo, TOTAL_STEPS, '内存加速缓存参数', '控制进程内 LRU 缓存最大条目数，直接回车使用默认值。', scopeLabel);
    envPayload.QUASAR_MEM_CACHE_MAX_ITEMS = await readInput('LRU 最大缓存条目数:', existing.map.get('QUASAR_MEM_CACHE_MAX_ITEMS') || '1500');
  } else if (isCloudflareTarget) {
    await printStep(++stepNo, TOTAL_STEPS, 'Cloudflare 资源绑定（KV / R2 / D1 按需开关）', '自由勾选需要启用的 Cloudflare 资源；未勾选的资源不会写入 wrangler.toml。', scopeLabel);
    const cfResItems = [
      { value: 'r2', label: 'Cloudflare R2 (MEDIA_BUCKET 媒体存储 / 外链同步)', hint: '云相册、后台上传与静态资源加速', checked: enableAlbums || enableAdmin },
    ];
    if (runtimeMode !== 'ssg') {
      cfResItems.unshift({ value: 'kv', label: 'Cloudflare KV (SESSION 会话与边缘缓存)', hint: 'Workers 缓存、后台登录会话与防爆破', checked: runtimeMode === 'cloudflare' });
      cfResItems.push({ value: 'd1', label: 'Cloudflare D1 (DB 边缘 SQLite 数据库)', hint: '可选结构化数据表绑定', checked: false });
    }
    const cfChosen = await multiSelectMenu(cfResItems);
    cfBindings.useKv = cfChosen.has('kv');
    cfBindings.useR2 = cfChosen.has('r2');
    cfBindings.useD1 = cfChosen.has('d1');

    if (cfBindings.useKv) {
      cfBindings.kvNamespaceId = await readInput('SESSION KV Namespace ID（可选，留空生成注释占位）:', '');
    }
    if (cfBindings.useR2) {
      const r2Choice = await selectMenu(
        [
          { value: 'basic', label: '仅填写 R2 / CDN 公共域名与存储桶名（推荐）', hint: '配置 PUBLIC_CDN_URL / R2_BUCKET' },
          { value: 'full', label: '完整配置 R2 域名 + 构建期 sync-r2 上传凭证', hint: '额外填写 R2_ACCOUNT_ID / Access Key / Secret Key / 裁剪开关' },
          { value: 'placeholder', label: '仅在 wrangler.toml 保留 R2 绑定占位，暂不填变量' },
        ],
        0
      );
      if (r2Choice === 'basic' || r2Choice === 'full') {
        const r2Url = await readInput('R2 / CDN 公共域名 (PUBLIC_CDN_URL):', existing.map.get('PUBLIC_CDN_URL') || existing.map.get('R2_PUBLIC_BASE_URL') || '');
        const bucket = await readInput('R2 存储桶名 (R2_BUCKET):', existing.map.get('R2_BUCKET') || '');
        if (r2Url) { envPayload.PUBLIC_CDN_URL = r2Url; }
        if (bucket) { envPayload.R2_BUCKET = bucket; cfBindings.r2Bucket = bucket; }
      }
      if (r2Choice === 'full') {
        const accId = await readInput('Cloudflare 账户 ID (R2_ACCOUNT_ID):', existing.map.get('R2_ACCOUNT_ID') || '');
        const ak = await readMaskedInput('R2 Access Key ID (R2_ACCESS_KEY_ID):', existing.map.get('R2_ACCESS_KEY_ID') || '');
        const sk = await readMaskedInput('R2 Secret Access Key (R2_SECRET_ACCESS_KEY):', existing.map.get('R2_SECRET_ACCESS_KEY') || '');
        const imgTf = await readInput('开启 CF Image Transform (true/false):', existing.map.get('CF_IMAGE_TRANSFORM') || 'false');
        const prune = await readInput('上传后清理本地 dist 副本 (true/false):', existing.map.get('R2_PRUNE_DIST') || 'false');
        if (accId) envPayload.R2_ACCOUNT_ID = accId;
        if (ak) envPayload.R2_ACCESS_KEY_ID = ak;
        if (sk) envPayload.R2_SECRET_ACCESS_KEY = sk;
        if (imgTf) envPayload.CF_IMAGE_TRANSFORM = imgTf;
        if (prune) envPayload.R2_PRUNE_DIST = prune;
      }
    }
    if (cfBindings.useD1) {
      cfBindings.d1Name = await readInput('D1 数据库名称 (database_name):', 'quasar-blog-db');
      cfBindings.d1Id = await readInput('D1 Database ID（可选，留空生成注释占位）:', '');
    }
  } else {
    stepNo++;
  }

  // Chapter 7: Admin 后台高级集成变量（仅非 SSG 且开启 Admin 时询问）
  if (runtimeMode !== 'ssg' && enableAdmin) {
    const isCf = isCloudflareTarget;
    await printStep(
      ++stepNo,
      TOTAL_STEPS,
      'Admin 后台集成与免密登录（可选）',
      isCf
        ? 'Cloudflare 无本地磁盘时建议配置 GitHub 仓库与 Token；也可按需启用 Google OAuth 或 CF Access。'
        : '本地 Node 模式默认直写磁盘，可按需选配 GitHub 同步或 Google OAuth 免密登录。',
      scopeLabel
    );
    const adminExtras = await selectMenu(
      [
        { value: 'github', label: isCf ? '配置 GitHub 远端内容读写（Cloudflare 后台写文章必需）' : '配置 GitHub 远端内容同步（可选）', hint: '填写 GITHUB_REPO / GITHUB_BRANCH / GITHUB_TOKEN' },
        { value: 'all', label: isCf ? '完整配置 GitHub + Google OAuth + Cloudflare Access' : '配置 GitHub + Google OAuth 免密登录', hint: isCf ? '一站式补齐全部可选免密登录与零信任变量' : '非 Cloudflare 模式已自动隐藏 CF Access 专属项' },
        { value: 'skip', label: '暂不配置高级集成（本地磁盘写作或稍后再填）' },
      ],
      isCf ? 0 : 2
    );

    if (adminExtras === 'github' || adminExtras === 'all') {
      const repo = await readInput('GitHub 仓库 (GITHUB_REPO，如 user/blog):', existing.map.get('GITHUB_REPO') || '');
      const branch = await readInput('GitHub 分支 (GITHUB_BRANCH):', existing.map.get('GITHUB_BRANCH') || 'main');
      const token = await readMaskedInput('GitHub PAT 令牌 (GITHUB_TOKEN):', existing.map.get('GITHUB_TOKEN') || '');
      if (repo) envPayload.GITHUB_REPO = repo;
      if (branch) envPayload.GITHUB_BRANCH = branch;
      if (token) envPayload.GITHUB_TOKEN = token;
    }
    if (adminExtras === 'all') {
      const gClient = await readInput('Google OAuth Client ID (GOOGLE_OAUTH_CLIENT_ID):', existing.map.get('GOOGLE_OAUTH_CLIENT_ID') || '');
      const gEmails = await readInput('允许登录的 Google 邮箱 (ADMIN_GOOGLE_EMAILS，逗号分隔):', existing.map.get('ADMIN_GOOGLE_EMAILS') || '');
      if (gClient) envPayload.GOOGLE_OAUTH_CLIENT_ID = gClient;
      if (gEmails) envPayload.ADMIN_GOOGLE_EMAILS = gEmails;
      if (isCf) {
        const cfTeam = await readInput('CF Access 团队域名 (CF_ACCESS_TEAM_DOMAIN):', existing.map.get('CF_ACCESS_TEAM_DOMAIN') || '');
        const cfAud = await readInput('CF Access AUD Tag (CF_ACCESS_AUD):', existing.map.get('CF_ACCESS_AUD') || '');
        if (cfTeam) envPayload.CF_ACCESS_TEAM_DOMAIN = cfTeam;
        if (cfAud) envPayload.CF_ACCESS_AUD = cfAud;
      }
    }
  } else {
    stepNo++;
  }

  // Chapter 8: 全站 CSP 安全策略与白名单配置（默认严格模式 Strict）
  const currentCsp = readCspPolicyFile();
  await printStep(
    ++stepNo,
    TOTAL_STEPS,
    'CSP 安全策略与白名单',
    '配置前台 Content-Security-Policy 策略（默认严格模式 Strict，支持按需放行第三方白名单域名或切换宽松模式）。',
    scopeLabel
  );
  const cspModeChoice = await selectMenu(
    [
      {
        value: 'strict',
        label: '严格策略（Strict · 默认推荐）',
        badge: 'DEFAULT',
        hint: '仅放行本站、字体、R2 域名与下方白名单，默认阻断未授权第三方脚本与 iframe',
      },
      {
        value: 'relaxed',
        label: '宽松策略（Relaxed · 兼容模式）',
        badge: 'COMPAT',
        hint: '放行任意 https: 第三方资源，适合外链评论/统计/视频嵌入较多的场景',
      },
    ],
    currentCsp.mode === 'relaxed' ? 1 : 0
  );

  const existingDomainsStr = currentCsp.whitelist.map((x) => x.origin).join(', ');
  stdout.write(`
   ${C.muted}提示：可输入逗号分隔的白名单域名（如 https://cdn.example.com, *.example.com），回车保留现有，输入 clear 清空。${ANSI.reset}
`);
  const whitelistRaw = await readInput('自定义 CSP 白名单域名（选填）:', existingDomainsStr);
  let nextWhitelist = [...currentCsp.whitelist];
  if (whitelistRaw.toLowerCase() === 'clear') {
    nextWhitelist = [];
  } else if (whitelistRaw !== existingDomainsStr) {
    const parsedList = [];
    const seen = new Set();
    for (const part of whitelistRaw.split(/[,，\s]+/)) {
      const orig = normalizeCspOrigin(part);
      if (orig && !seen.has(orig)) {
        seen.add(orig);
        const prev = currentCsp.whitelist.find((x) => x.origin === orig);
        parsedList.push(prev || { origin: orig, directives: normalizeCspDirectives('all') });
      }
    }
    nextWhitelist = parsedList;
  }
  const cspPolicyUpdate = { mode: cspModeChoice, whitelist: nextWhitelist };

  // Chapter 9: 统一落盘（src/config.ts + .env + csp-defaults.json + public/_headers + wrangler.toml）+ 导出速查手册
  await printStep(++stepNo, TOTAL_STEPS, '落盘与部署', '将全部修改统一无损写入本地配置文件与 CSP 策略，并支持导出浅色瓷砖版 PDF / Markdown 手册。', scopeLabel);

  const resolvedR2Url = (envPayload.PUBLIC_CDN_URL || existing.map.get('PUBLIC_CDN_URL') || existing.map.get('R2_PUBLIC_BASE_URL') || '').trim();
  if (siteConfigUpdates) {
    await runSpinner('正在无损更新 src/config.ts 与 astro.config.mjs', async () => {
      await writeMergedSiteConfig(siteConfigUpdates);
    });
  }

  await runSpinner('正在将全部环境变量无损写入 .env', async () => {
    await writeMergedEnv(envPayload);
  });

  await runSpinner('正在写入 CSP 策略至 src/lib/csp-defaults.json 并同步 public/_headers', async () => {
    const r2Origin = resolvedR2Url;
    if (r2Origin) {
      const normR2 = /^https?:\/\//i.test(r2Origin) ? r2Origin.replace(/\/+$/, '') : `https://${r2Origin.replace(/\/+$/, '')}`;
      if (!cspPolicyUpdate.whitelist.some((x) => (x.origin || '').toLowerCase() === normR2.toLowerCase())) {
        cspPolicyUpdate.whitelist.push({ origin: normR2, directives: ['img', 'media', 'connect'], note: 'R2 公共媒体存储（安装向导自动加入）' });
      }
    }
    writeCspPolicyAndHeaders(cspPolicyUpdate, { r2Origin });
  });

  let syncedKeys = [];
  if (isCloudflareTarget && runtimeMode !== 'ssg') {
    const hasWrangler = await fileExists(WRANGLER_PATH);
    const titleMsg = hasWrangler
      ? '检测到本地 wrangler.toml，是否自动同步全部非敏感运行变量到 [vars] 区块？'
      : '尚未检测到 wrangler.toml，是否自动创建并写入全部非敏感运行变量到 [vars] 区块？';
    stdout.write(`\n   ${C.white}${ANSI.bold}${titleMsg}${ANSI.reset}\n`);
    stdout.write(`   ${C.muted}涵盖 QUASAR_* / R2 域名 / GITHUB_REPO 等非敏感明文，绝不写入密码或 Token。${ANSI.reset}\n\n`);
    const shouldSyncWrangler = await selectMenu(
      [
        { value: true, label: hasWrangler ? '自动同步到 wrangler.toml [vars]（推荐）' : '自动创建 wrangler.toml 并写入 [vars]（推荐）' },
        { value: false, label: '仅展示 Cloudflare 落点清单，不生成/修改 wrangler.toml' },
      ],
      0
    );
    if (shouldSyncWrangler) {
      let workerName = 'quasar-blog';
      if (!hasWrangler) workerName = await readInput('Worker 项目名称 (name):', 'quasar-blog');
      const refreshedBeforeSync = await readExistingEnv();
      const envObj = Object.fromEntries(refreshedBeforeSync.map.entries());
      const spinLabel = hasWrangler ? '正在无损同步非敏感变量到 wrangler.toml [vars]' : '正在自动创建 wrangler.toml 并写入 [vars]';
      const res = await runSpinner(spinLabel, () =>
        syncWranglerVars(envObj, {
          createIfMissing: true,
          workerName,
          useKv: cfBindings.useKv,
          kvNamespaceId: cfBindings.kvNamespaceId,
          useR2: cfBindings.useR2,
          r2Bucket: cfBindings.r2Bucket || envObj.R2_BUCKET || '',
          useD1: cfBindings.useD1,
          d1Name: cfBindings.d1Name,
          d1Id: cfBindings.d1Id,
        })
      );
      syncedKeys = res.keys || [];
    }
  }

  let refreshed = await readExistingEnv();
  let hasAdminSecret = Boolean(refreshed.map.get('ADMIN_PASSWORD_HASH'));

  if (enableAdmin) {
    const promptTitle = hasAdminSecret
      ? '检测到已有管理员密码，是否需要重新运行 Admin 安全配置向导？'
      : '已启用管理后台，尚未检测到管理员密码，是否立即启动密码与 TOTP 2FA 向导？';
    stdout.write(`\n   ${C.white}${ANSI.bold}${promptTitle}${ANSI.reset}\n\n`);
    const launchAdmin = await selectMenu(
      [
        { value: true, label: hasAdminSecret ? '重新配置 Admin 密码 / TOTP 2FA' : '立即启动 Admin 密码与 TOTP 2FA 向导（推荐）', hint: '自动生成 PBKDF2 哈希、256-bit 会话密钥与 TOTP 二维码并写入 .env' },
        { value: false, label: hasAdminSecret ? '保留现有 Admin 密钥，跳过' : '稍后再配置（之后可运行 npm run admin:secret）' },
      ],
      hasAdminSecret ? 1 : 0
    );

    if (launchAdmin) {
      stdout.write(`\n   ${C.cyan}→ 正在移交至 Admin Security Studio...${ANSI.reset}\n`);
      const res = spawnSync(process.execPath, [ADMIN_SECRET_SCRIPT], { cwd: ROOT, stdio: 'inherit' });
      if (res.status === 0) {
        refreshed = await readExistingEnv();
        hasAdminSecret = Boolean(refreshed.map.get('ADMIN_PASSWORD_HASH'));
      }
    }
  }

  renderSummaryCard(
    {
      runtimeMode,
      deployTarget,
      enableDynamicEarth,
      enableAlbums,
      enableEarthTelemetry,
      enableAdmin,
      lmdbPath: refreshed.map.get('QUASAR_LMDB_PATH'),
      sqlitePath: refreshed.map.get('QUASAR_SQLITE_PATH'),
      memCacheMax: refreshed.map.get('QUASAR_MEM_CACHE_MAX_ITEMS'),
      r2PublicBaseUrl: refreshed.map.get('PUBLIC_CDN_URL') || refreshed.map.get('R2_PUBLIC_BASE_URL'),
    },
    hasAdminSecret
  );

  if (isCloudflareTarget) {
    renderCloudflareGuide(refreshed.map, enableAdmin, enableAlbums, syncedKeys, true);
  }

  // 可选导出配置与部署速查手册（Markdown / PDF 手册）
  stdout.write(`\n   ${C.white}${ANSI.bold}是否导出当前配置与常用启动命令速查手册？${ANSI.reset}\n\n`);
  const exportChoice = await selectMenu(
    [
      { value: 'none', label: '暂不导出，完成配置' },
      { value: 'md', label: '导出 Markdown 手册 (quasar-setup-guide.md)', hint: '包含站点名片、启动/部署命令与脱敏环境变量表' },
      { value: 'pdf', label: '导出 PDF 手册 (quasar-setup-handbook.html，打开即可另存为 PDF)', hint: '浅色瓷砖排版，适合打印与留档' },
      { value: 'both', label: '同时导出 Markdown + PDF 手册' },
    ],
    0
  );
  if (exportChoice !== 'none') {
    const latestSite = siteConfigUpdates || (await readSiteConfigState()).siteConfig;
    const files = await runSpinner('正在生成配置与部署速查手册', () =>
      exportTuiHandbookFiles({
        format: exportChoice,
        siteCfg: latestSite,
        runtimeMode,
        deployTarget,
        scopeLabel,
        enableDynamicEarth,
        enableAlbums,
        enableEarthTelemetry,
        enableAdmin,
        cfBindings,
        envMap: refreshed.map,
      })
    );
    files.forEach((f) => stdout.write(`   ${C.emerald}●${ANSI.reset} ${C.white}${path.relative(ROOT, f)}${ANSI.reset}\n`));
  }

  if (guiHandle.url) {
    await waitEnterOrGuiClose(guiHandle);
  }
}

// ============================================================================
// 7. 入口分发
// ============================================================================
const args = process.argv.slice(2);
if (args.includes('--gui')) {
  const guiScript = path.join(ROOT, 'scripts', 'setup-gui.mjs');
  const res = spawnSync(process.execPath, [guiScript, ...args.filter((a) => a !== '--gui')], {
    cwd: ROOT,
    stdio: 'inherit',
  });
  process.exit(res.status ?? 0);
} else if (args.includes('--postinstall-hint')) {
  await handlePostinstallHint();
} else if (args.includes('--status')) {
  await handleStatus();
} else {
  const adminArg = args.find((a) => a.startsWith('--admin='));
  const presetArg = args.find((a) => a.startsWith('--preset='));
  if (adminArg) {
    await handleAdminToggle(adminArg.slice('--admin='.length));
  } else if (presetArg) {
    await handlePreset(presetArg.slice('--preset='.length));
  } else {
    await runInteractiveWizard();
  }
}
