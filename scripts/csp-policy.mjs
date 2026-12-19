#!/usr/bin/env node
// scripts/csp-policy.mjs — 全站 CSP 策略与白名单管理脚本（支持命令行参数 + 交互式向导，并供 setup.mjs / setup-gui.mjs 复用）
import fs from 'node:fs';
import path from 'node:path';
import readline from 'node:readline';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
export const ROOT_DIR = path.resolve(__dirname, '..');
export const CSP_DEFAULTS_PATH = path.join(ROOT_DIR, 'src', 'lib', 'csp-defaults.json');
export const PUBLIC_HEADERS_PATH = path.join(ROOT_DIR, 'public', '_headers');

export const ALL_CSP_DIRECTIVES = ['script', 'style', 'img', 'media', 'connect', 'font', 'frame'];
const SAFE_HOST_RE = /^(\*\.)?[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)*(?::\d{1,5})?$/i;

export function normalizeCspOrigin(raw) {
  const trimmed = String(raw || '').trim();
  if (!trimmed || trimmed.length > 200) return null;
  if (/[\s;,'"`<>\\]/.test(trimmed)) return null;
  if (/^(javascript|data|vbscript|blob|file):/i.test(trimmed)) return null;

  let candidate = trimmed;
  if (!/^https?:\/\//i.test(candidate)) {
    candidate = `https://${candidate}`;
  }

  const wildcardMatch = candidate.match(/^(https?):\/\/(\*\.[a-z0-9.-]+(?::\d{1,5})?)(\/.*)?$/i);
  if (wildcardMatch) {
    if (wildcardMatch[1].toLowerCase() !== 'https') return null;
    const host = wildcardMatch[2].toLowerCase();
    return SAFE_HOST_RE.test(host) ? `https://${host}` : null;
  }

  try {
    const parsed = new URL(candidate);
    const proto = parsed.protocol.toLowerCase();
    if (proto !== 'https:' && !(proto === 'http:' && (parsed.hostname === 'localhost' || parsed.hostname === '127.0.0.1'))) {
      return null;
    }
    if (!SAFE_HOST_RE.test(parsed.host)) return null;
    return `${proto}//${parsed.host.toLowerCase()}`;
  } catch {
    return null;
  }
}

export function normalizeCspDirectives(raw) {
  if (!raw) return [...ALL_CSP_DIRECTIVES];
  const arr = Array.isArray(raw) ? raw : String(raw).split(/[\s,]+/);
  const set = new Set();
  for (const item of arr) {
    const key = String(item || '').trim().toLowerCase();
    if (!key) continue;
    if (key === 'all' || key === '*') return [...ALL_CSP_DIRECTIVES];
    if (ALL_CSP_DIRECTIVES.includes(key)) set.add(key);
  }
  return set.size > 0 ? Array.from(set) : [...ALL_CSP_DIRECTIVES];
}

export function normalizeCspPolicy(raw) {
  const obj = raw && typeof raw === 'object' ? raw : {};
  const mode = obj.mode === 'relaxed' ? 'relaxed' : 'strict';
  const listRaw = Array.isArray(obj.whitelist) ? obj.whitelist : [];
  const map = new Map();
  for (const item of listRaw) {
    const rawOrigin = typeof item === 'string' ? item : item?.origin;
    const origin = normalizeCspOrigin(rawOrigin);
    if (!origin) continue;
    const directives = typeof item === 'string' ? [...ALL_CSP_DIRECTIVES] : normalizeCspDirectives(item?.directives);
    const note = typeof item === 'object' && item?.note ? String(item.note).trim().slice(0, 60) : '';
    map.set(origin, note ? { origin, directives, note } : { origin, directives });
  }
  return { mode, whitelist: Array.from(map.values()) };
}

export function buildCspHeaderString(policy, options = {}) {
  const norm = normalizeCspPolicy(policy);
  const isRelaxed = norm.mode === 'relaxed';
  const r2Origin = options.r2Origin ? normalizeCspOrigin(options.r2Origin) : null;

  const byDir = {
    script: new Set(["'self'", "'unsafe-inline'"]),
    style: new Set(["'self'", "'unsafe-inline'", 'https://fonts.googleapis.com', 'https://cdn.jsdelivr.net']),
    font: new Set(["'self'", 'data:', 'https://fonts.gstatic.com', 'https://cdn.jsdelivr.net']),
    img: new Set(["'self'", 'data:', 'blob:', 'https://lh3.googleusercontent.com']),
    media: new Set(["'self'", 'blob:']),
    connect: new Set(["'self'"]),
    frame: new Set(["'self'"]),
  };

  if (r2Origin) {
    byDir.img.add(r2Origin);
    byDir.media.add(r2Origin);
    byDir.connect.add(r2Origin);
  }

  if (isRelaxed) {
    for (const k of ALL_CSP_DIRECTIVES) byDir[k].add('https:');
  }

  for (const entry of norm.whitelist) {
    for (const dir of entry.directives) {
      if (byDir[dir]) byDir[dir].add(entry.origin);
    }
  }

  return [
    isRelaxed ? "default-src 'self' https:" : "default-src 'self'",
    `script-src ${Array.from(byDir.script).join(' ')}`,
    `style-src ${Array.from(byDir.style).join(' ')}`,
    `font-src ${Array.from(byDir.font).join(' ')}`,
    `img-src ${Array.from(byDir.img).join(' ')}`,
    `media-src ${Array.from(byDir.media).join(' ')}`,
    `connect-src ${Array.from(byDir.connect).join(' ')}`,
    "worker-src 'self' blob:",
    "manifest-src 'self'",
    `frame-src ${Array.from(byDir.frame).join(' ')}`,
    "object-src 'none'",
    "base-uri 'self'",
    "form-action 'self'",
    "frame-ancestors 'self'",
    "report-to csp-endpoint",
    'upgrade-insecure-requests',
  ].join('; ');
}

export function readCspPolicyFile() {
  try {
    if (fs.existsSync(CSP_DEFAULTS_PATH)) {
      const parsed = JSON.parse(fs.readFileSync(CSP_DEFAULTS_PATH, 'utf-8'));
      return normalizeCspPolicy(parsed);
    }
  } catch {}
  return { mode: 'strict', whitelist: [] };
}

export function writeCspPolicyAndHeaders(policy, options = {}) {
  const norm = normalizeCspPolicy(policy);
  fs.mkdirSync(path.dirname(CSP_DEFAULTS_PATH), { recursive: true });
  fs.writeFileSync(CSP_DEFAULTS_PATH, JSON.stringify(norm, null, 2) + '\n', 'utf-8');

  const header = buildCspHeaderString(norm, { r2Origin: options.r2Origin || null });
  let headersUpdated = false;
  if (fs.existsSync(PUBLIC_HEADERS_PATH)) {
    const raw = fs.readFileSync(PUBLIC_HEADERS_PATH, 'utf-8');
    const replaced = raw.replace(
      /(\/\*\r?\n[\s\S]*?^[ \t]*Content-Security-Policy:[ \t]*)([^\r\n]+)/m,
      `$1${header}`
    );
    if (replaced !== raw) {
      fs.writeFileSync(PUBLIC_HEADERS_PATH, replaced, 'utf-8');
      headersUpdated = true;
    }
  }
  return { policy: norm, header, headersUpdated };
}

function readR2OriginFromEnv() {
  const envPath = path.join(ROOT_DIR, '.env');
  if (!fs.existsSync(envPath)) return null;
  const txt = fs.readFileSync(envPath, 'utf-8');
  for (const key of ['PUBLIC_CDN_URL', 'R2_PUBLIC_BASE_URL']) {
    const m = txt.match(new RegExp(`^\\s*${key}\\s*=\\s*(.+)$`, 'm'));
    if (m && m[1]) {
      const clean = m[1].trim().replace(/^['"]|['"]$/g, '');
      const orig = normalizeCspOrigin(clean);
      if (orig) return orig;
    }
  }
  return null;
}

function printStatus(policy, r2Origin) {
  const header = buildCspHeaderString(policy, { r2Origin });
  console.log('\n╔════════════════════════════════════════════════════════════╗');
  console.log('║          Quasar Blog · CSP 安全策略与白名单管理            ║');
  console.log('╚════════════════════════════════════════════════════════════╝');
  console.log(`  当前模式 : ${policy.mode === 'strict' ? '严格策略 (strict · 推荐默认)' : '宽松策略 (relaxed · 兼容模式)'}`);
  if (r2Origin) console.log(`  自动放行 : ${r2Origin} (来自 .env R2/CDN 配置)`);
  console.log(`  白名单数 : ${policy.whitelist.length} 条`);
  if (policy.whitelist.length > 0) {
    policy.whitelist.forEach((item, i) => {
      const scope = item.directives.length === ALL_CSP_DIRECTIVES.length ? 'ALL' : item.directives.join(',');
      const note = item.note ? `  (${item.note})` : '';
      console.log(`    ${i + 1}. ${item.origin}  [${scope}]${note}`);
    });
  } else {
    console.log('    (无自定义白名单域名)');
  }
  console.log('\n  生成的 Content-Security-Policy:');
  console.log(`  ${header}\n`);
}

function printHelp() {
  console.log(`
用法:
  npm run csp                                    进入交互式 CSP 策略与白名单向导
  npm run csp -- --status                        查看当前 CSP 模式、白名单与响应头
  npm run csp -- --mode=strict|relaxed           切换严格 / 宽松策略并同步 _headers
  npm run csp -- --add=https://cdn.example.com   添加白名单域名（可配 --scope=script,connect --note=备注）
  npm run csp -- --remove=https://cdn.example.com 移除指定白名单域名
  npm run csp -- --clear                         清空全部自定义白名单
  npm run csp -- --sync                          按当前配置重新同步 public/_headers
`);
}

async function runInteractive() {
  const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
  const ask = (q) => new Promise((resolve) => rl.question(q, (ans) => resolve(ans.trim())));
  const r2Origin = readR2OriginFromEnv();
  let policy = readCspPolicyFile();

  try {
    while (true) {
      printStatus(policy, r2Origin);
      console.log('  [1] 切换为严格策略 (strict · 默认推荐)');
      console.log('  [2] 切换为宽松策略 (relaxed · 放行全部 https:)');
      console.log('  [3] 添加 / 更新白名单域名');
      console.log('  [4] 删除白名单域名');
      console.log('  [5] 清空白名单');
      console.log('  [0] 退出');
      const choice = await ask('\n请选择操作 [0-5]: ');

      if (choice === '0' || choice.toLowerCase() === 'q') {
        break;
      } else if (choice === '1') {
        policy.mode = 'strict';
        writeCspPolicyAndHeaders(policy, { r2Origin });
        console.log('✅ 已切换为严格策略 (strict) 并同步至 src/lib/csp-defaults.json 与 public/_headers');
      } else if (choice === '2') {
        policy.mode = 'relaxed';
        writeCspPolicyAndHeaders(policy, { r2Origin });
        console.log('⚠️ 已切换为宽松策略 (relaxed) 并同步至 src/lib/csp-defaults.json 与 public/_headers');
      } else if (choice === '3') {
        const rawOrig = await ask('请输入要放行的域名（如 https://cdn.example.com 或 *.example.com）: ');
        const origin = normalizeCspOrigin(rawOrig);
        if (!origin) {
          console.log('❌ 域名格式不合法，仅允许 https:// 域名或 *.domain');
          continue;
        }
        const scopeRaw = await ask('放行指令范围（回车默认 all；可选 script,style,img,media,connect,font,frame）: ');
        const directives = normalizeCspDirectives(scopeRaw || 'all');
        const note = (await ask('备注说明（回车可跳过，如：评论系统 / 统计）: ')).slice(0, 60);
        const idx = policy.whitelist.findIndex((x) => x.origin === origin);
        const entry = note ? { origin, directives, note } : { origin, directives };
        if (idx >= 0) policy.whitelist[idx] = entry;
        else policy.whitelist.push(entry);
        writeCspPolicyAndHeaders(policy, { r2Origin });
        console.log(`✅ 已保存白名单 ${origin} 并同步配置文件`);
      } else if (choice === '4') {
        if (!policy.whitelist.length) {
          console.log('ℹ️ 当前白名单为空');
          continue;
        }
        const rawDel = await ask('请输入要移除的序号或域名: ');
        const asIdx = Number.parseInt(rawDel, 10);
        if (Number.isFinite(asIdx) && asIdx >= 1 && asIdx <= policy.whitelist.length) {
          const [removed] = policy.whitelist.splice(asIdx - 1, 1);
          writeCspPolicyAndHeaders(policy, { r2Origin });
          console.log(`✅ 已移除 ${removed.origin} 并同步配置文件`);
        } else {
          const normDel = normalizeCspOrigin(rawDel);
          const before = policy.whitelist.length;
          policy.whitelist = policy.whitelist.filter((x) => x.origin !== normDel && x.origin !== rawDel);
          if (policy.whitelist.length < before) {
            writeCspPolicyAndHeaders(policy, { r2Origin });
            console.log(`✅ 已移除 ${normDel || rawDel} 并同步配置文件`);
          } else {
            console.log('❌ 未找到匹配的白名单条目');
          }
        }
      } else if (choice === '5') {
        policy.whitelist = [];
        writeCspPolicyAndHeaders(policy, { r2Origin });
        console.log('✅ 已清空自定义白名单并同步配置文件');
      }
    }
  } finally {
    rl.close();
  }
}

async function main() {
  const args = process.argv.slice(2);
  if (args.includes('--help') || args.includes('-h')) {
    printHelp();
    return;
  }

  const r2Origin = readR2OriginFromEnv();
  let policy = readCspPolicyFile();

  if (args.length === 0) {
    await runInteractive();
    return;
  }

  if (args.includes('--status') || args.includes('--list')) {
    printStatus(policy, r2Origin);
    return;
  }

  let mutated = false;
  const scopeArg = args.find((a) => a.startsWith('--scope='));
  const noteArg = args.find((a) => a.startsWith('--note='));
  const scopeDirectives = normalizeCspDirectives(scopeArg ? scopeArg.slice('--scope='.length) : 'all');
  const noteVal = noteArg ? noteArg.slice('--note='.length).trim().slice(0, 60) : '';

  for (const arg of args) {
    if (arg.startsWith('--mode=')) {
      const m = arg.slice('--mode='.length).trim().toLowerCase();
      if (m !== 'strict' && m !== 'relaxed') {
        console.error('❌ --mode 仅支持 strict 或 relaxed');
        process.exit(1);
      }
      policy.mode = m;
      mutated = true;
    } else if (arg.startsWith('--add=')) {
      const origin = normalizeCspOrigin(arg.slice('--add='.length));
      if (!origin) {
        console.error(`❌ 无效的白名单域名: ${arg.slice('--add='.length)}`);
        process.exit(1);
      }
      const entry = noteVal ? { origin, directives: scopeDirectives, note: noteVal } : { origin, directives: scopeDirectives };
      const idx = policy.whitelist.findIndex((x) => x.origin === origin);
      if (idx >= 0) policy.whitelist[idx] = entry;
      else policy.whitelist.push(entry);
      mutated = true;
    } else if (arg.startsWith('--remove=')) {
      const raw = arg.slice('--remove='.length);
      const norm = normalizeCspOrigin(raw);
      policy.whitelist = policy.whitelist.filter((x) => x.origin !== norm && x.origin !== raw);
      mutated = true;
    } else if (arg === '--clear') {
      policy.whitelist = [];
      mutated = true;
    } else if (arg === '--sync') {
      mutated = true;
    }
  }

  if (mutated) {
    const res = writeCspPolicyAndHeaders(policy, { r2Origin });
    console.log(`✅ CSP 策略已更新并同步（模式: ${res.policy.mode}，白名单: ${res.policy.whitelist.length} 项）`);
    printStatus(res.policy, r2Origin);
  } else {
    printHelp();
  }
}

if (path.resolve(process.argv[1] || '') === __filename) {
  main().catch((err) => {
    console.error('❌ CSP 脚本执行异常:', err?.message || err);
    process.exit(1);
  });
}
