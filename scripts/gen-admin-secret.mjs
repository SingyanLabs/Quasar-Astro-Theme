#!/usr/bin/env node
// scripts/gen-admin-secret.mjs — Quasar 交互式真彩安全密钥与 TOTP 二维码配置向导（零外部依赖）
import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import { stdin, stdout } from 'node:process';

// ============================================================================
// 1. 真彩 ANSI 渲染与星河蓝视觉主题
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
  bg: (r, g, b) => `\x1b[48;2;${r};${g};${b}m`,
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

function printBanner() {
  stdout.write('\n');
  const line = '─'.repeat(58);
  stdout.write(`${C.border}╭${line}╮${ANSI.reset}\n`);
  stdout.write(
    `${C.border}│${ANSI.reset}  ${ANSI.bold}${gradientText('✦  QUASAR ADMIN SECURITY STUDIO')}${ANSI.reset}        ${C.border}│${ANSI.reset}\n`
  );
  stdout.write(
    `${C.border}│${ANSI.reset}  ${C.slate}PBKDF2-SHA256 · TOTP 2FA 二维码 · 无状态 HMAC 会话配置向导${ANSI.reset}  ${C.border}│${ANSI.reset}\n`
  );
  stdout.write(`${C.border}╰${line}╯${ANSI.reset}\n\n`);
}

function printStep(num, total, title, desc) {
  const dots = Array.from({ length: total }, (_, i) =>
    i + 1 < num
      ? `${C.emerald}●${ANSI.reset}`
      : i + 1 === num
        ? `${C.cyan}◉${ANSI.reset}`
        : `${C.border}○${ANSI.reset}`
  ).join(' ');
  stdout.write(
    `\n${dots}  ${C.blue}${ANSI.bold}Step ${num}/${total}${ANSI.reset}  ${C.white}${ANSI.bold}${title}${ANSI.reset}\n`
  );
  if (desc) stdout.write(`   ${C.muted}${desc}${ANSI.reset}\n\n`);
}

async function runSpinner(label, fn) {
  const frames = ['⠋', '⠙', '⠹', '⠸', '⠼', '⠴', '⠦', '⠧', '⠇', '⠏'];
  let idx = 0;
  stdout.write(ANSI.hideCursor);
  const timer = setInterval(() => {
    stdout.write(`${ANSI.clearLine}   ${C.cyan}${frames[idx++ % frames.length]}${ANSI.reset}  ${C.slate}${label}${ANSI.reset}`);
  }, 65);
  try {
    const [result] = await Promise.all([Promise.resolve().then(fn), sleep(420)]);
    clearInterval(timer);
    stdout.write(`${ANSI.clearLine}   ${C.emerald}✔${ANSI.reset}  ${C.white}${label}${ANSI.reset}\n`);
    return result;
  } catch (err) {
    clearInterval(timer);
    stdout.write(`${ANSI.clearLine}   ${C.rose}✖${ANSI.reset}  ${C.rose}${label}${ANSI.reset}\n`);
    throw err;
  } finally {
    stdout.write(ANSI.showCursor);
  }
}

// ============================================================================
// 2. 交互式终端控件（遮罩密码输入 + 强度实时指示 / 上下方向键菜单）
// ============================================================================
function evalPasswordStrength(pw) {
  let score = 0;
  if (pw.length >= 8) score++;
  if (pw.length >= 12) score++;
  if (/[a-z]/.test(pw) && /[A-Z]/.test(pw)) score++;
  if (/\d/.test(pw)) score++;
  if (/[^a-zA-Z0-9]/.test(pw)) score++;
  if (score <= 1) return { label: '弱', color: C.rose, bars: 1 };
  if (score === 2) return { label: '一般', color: C.amber, bars: 2 };
  if (score <= 4) return { label: '强', color: C.cyan, bars: 3 };
  return { label: '极强', color: C.emerald, bars: 4 };
}

function readMaskedPassword(promptText, showStrength = false) {
  return new Promise((resolve, reject) => {
    if (!stdin.isTTY) {
      let buf = '';
      stdin.setEncoding('utf8');
      const onData = (ch) => {
        buf += ch;
        if (buf.includes('\n')) {
          stdin.off('data', onData);
          resolve(buf.split('\n')[0].trim());
        }
      };
      stdin.on('data', onData);
      return;
    }

    let value = '';
    const render = () => {
      const dots = '•'.repeat(value.length);
      let suffix = '';
      if (showStrength && value.length > 0) {
        const st = evalPasswordStrength(value);
        const bar = '▰'.repeat(st.bars) + '▱'.repeat(4 - st.bars);
        suffix = `  ${st.color}${bar} ${st.label}${ANSI.reset}`;
      }
      stdout.write(`${ANSI.clearLine}   ${C.cyan}›${ANSI.reset} ${C.white}${promptText}${ANSI.reset} ${C.blue}${dots}${ANSI.reset}${suffix}`);
    };

    stdin.setRawMode(true);
    stdin.resume();
    render();

    const onKey = (buf) => {
      const s = buf.toString('utf8');
      if (s === '\u0003') {
        cleanup();
        stdout.write('\n\n' + C.amber + '   已取消配置。' + ANSI.reset + '\n');
        process.exit(130);
      }
      if (s === '\r' || s === '\n') {
        cleanup();
        stdout.write('\n');
        resolve(value);
        return;
      }
      if (s === '\u007f' || s === '\b') {
        if (value.length > 0) value = value.slice(0, -1);
        render();
        return;
      }
      // 忽略控制序列（方向键等）
      if (s.startsWith('\x1b')) return;
      value += s;
      render();
    };

    const cleanup = () => {
      stdin.off('data', onKey);
      stdin.setRawMode(false);
      stdin.pause();
    };

    stdin.on('data', onKey);
  });
}

function readPlainLine(promptText) {
  return new Promise((resolve) => {
    if (!stdin.isTTY) return resolve('');
    let value = '';
    const render = () => {
      stdout.write(`${ANSI.clearLine}   ${C.cyan}›${ANSI.reset} ${C.white}${promptText}${ANSI.reset} ${C.cyan}${value}${ANSI.reset}`);
    };
    stdin.setRawMode(true);
    stdin.resume();
    render();

    const onKey = (buf) => {
      const s = buf.toString('utf8');
      if (s === '\u0003') {
        stdin.off('data', onKey);
        stdin.setRawMode(false);
        stdin.pause();
        stdout.write('\n');
        process.exit(130);
      }
      if (s === '\r' || s === '\n') {
        stdin.off('data', onKey);
        stdin.setRawMode(false);
        stdin.pause();
        stdout.write('\n');
        resolve(value.trim());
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

function selectMenu(options) {
  return new Promise((resolve) => {
    if (!stdin.isTTY) return resolve(options[0].value);
    let idx = 0;
    let renderedLines = 0;

    const render = () => {
      if (renderedLines > 0) stdout.write(`\x1b[${renderedLines}A`);
      renderedLines = 0;
      for (let i = 0; i < options.length; i++) {
        const opt = options[i];
        const active = i === idx;
        const bullet = active ? `${C.cyan}❯ ●${ANSI.reset}` : `${C.border}  ○${ANSI.reset}`;
        const label = active ? `${C.white}${ANSI.bold}${opt.label}${ANSI.reset}` : `${C.slate}${opt.label}${ANSI.reset}`;
        const hint = opt.hint ? `  ${C.muted}${opt.hint}${ANSI.reset}` : '';
        stdout.write(`${ANSI.clearLine}   ${bullet} ${label}${hint}\n`);
        renderedLines++;
      }
      stdout.write(`${ANSI.clearLine}   ${C.muted}↑/↓ 切换 · Enter 确认${ANSI.reset}\n`);
      renderedLines++;
    };

    stdout.write(ANSI.hideCursor);
    stdin.setRawMode(true);
    stdin.resume();
    render();

    const onKey = (buf) => {
      const s = buf.toString('utf8');
      if (s === '\u0003') {
        cleanup();
        stdout.write('\n');
        process.exit(130);
      }
      if (s === '\x1b[A' || s === 'k') {
        idx = (idx - 1 + options.length) % options.length;
        render();
      } else if (s === '\x1b[B' || s === 'j') {
        idx = (idx + 1) % options.length;
        render();
      } else if (s === '\r' || s === '\n') {
        cleanup();
        resolve(options[idx].value);
      }
    };

    const cleanup = () => {
      stdin.off('data', onKey);
      stdin.setRawMode(false);
      stdin.pause();
      stdout.write(ANSI.showCursor);
    };

    stdin.on('data', onKey);
  });
}

// ============================================================================
// 3. 纯原生 ISO/IEC 18004 QR Code 编码器（Version 1–10 · EC Level M · 零依赖）
// ============================================================================
const QR_EC_M = {
  // [version]: [totalDataCodewords, ecCodewordsPerBlock, numBlocksGroup1, dataInGroup1, numBlocksGroup2, dataInGroup2, alignmentCenters]
  1: [16, 10, 1, 16, 0, 0, []],
  2: [28, 16, 1, 28, 0, 0, [6, 18]],
  3: [44, 26, 1, 44, 0, 0, [6, 22]],
  4: [64, 18, 2, 32, 0, 0, [6, 26]],
  5: [86, 24, 2, 43, 0, 0, [6, 30]],
  6: [108, 16, 4, 27, 0, 0, [6, 34]],
  7: [124, 18, 4, 31, 0, 0, [6, 22, 38]],
  8: [154, 22, 2, 38, 2, 39, [6, 24, 42]],
  9: [182, 22, 3, 36, 2, 37, [6, 26, 46]],
  10: [216, 26, 4, 43, 1, 44, [6, 28, 50]],
};

// GF(256) 乘法与 Reed-Solomon 生成多项式
const GF_EXP = new Uint8Array(512);
const GF_LOG = new Uint8Array(256);
(() => {
  let x = 1;
  for (let i = 0; i < 255; i++) {
    GF_EXP[i] = x;
    GF_LOG[x] = i;
    x <<= 1;
    if (x & 0x100) x ^= 0x11d;
  }
  for (let i = 255; i < 512; i++) GF_EXP[i] = GF_EXP[i - 255];
})();

function gfMul(a, b) {
  if (a === 0 || b === 0) return 0;
  return GF_EXP[GF_LOG[a] + GF_LOG[b]];
}

function rsGeneratorPoly(degree) {
  let poly = new Uint8Array([1]);
  for (let i = 0; i < degree; i++) {
    const next = new Uint8Array(poly.length + 1);
    for (let j = 0; j < poly.length; j++) {
      next[j] ^= poly[j];
      next[j + 1] ^= gfMul(poly[j], GF_EXP[i]);
    }
    poly = next;
  }
  return poly;
}

function rsComputeEc(data, ecLen) {
  const gen = rsGeneratorPoly(ecLen);
  const res = new Uint8Array(ecLen);
  for (let i = 0; i < data.length; i++) {
    const factor = data[i] ^ res[0];
    res.copyWithin(0, 1);
    res[ecLen - 1] = 0;
    if (factor !== 0) {
      for (let j = 0; j < ecLen; j++) {
        res[j] ^= gfMul(gen[j + 1], factor);
      }
    }
  }
  return res;
}

function encodeQrMatrix(text) {
  const dataBytes = Buffer.from(text, 'utf8');
  let version = 1;
  for (; version <= 10; version++) {
    const cap = QR_EC_M[version][0];
    const countBits = version <= 9 ? 8 : 16;
    const neededBytes = Math.ceil((4 + countBits + dataBytes.length * 8) / 8);
    if (neededBytes <= cap) break;
  }
  if (version > 10) throw new Error('QR payload too long');

  const [totalData, ecPerBlock, b1, d1, b2, d2, align] = QR_EC_M[version];
  const bits = [];
  const pushBits = (val, len) => {
    for (let i = len - 1; i >= 0; i--) bits.push((val >>> i) & 1);
  };

  // Byte mode (0100)
  pushBits(0b0100, 4);
  pushBits(dataBytes.length, version <= 9 ? 8 : 16);
  for (const b of dataBytes) pushBits(b, 8);

  const totalBits = totalData * 8;
  pushBits(0, Math.min(4, totalBits - bits.length));
  while (bits.length % 8 !== 0) bits.push(0);

  const codewords = [];
  for (let i = 0; i < bits.length; i += 8) {
    let v = 0;
    for (let j = 0; j < 8; j++) v = (v << 1) | bits[i + j];
    codewords.push(v);
  }
  const padBytes = [0xec, 0x11];
  let padIdx = 0;
  while (codewords.length < totalData) codewords.push(padBytes[padIdx++ & 1]);

  // Split blocks & compute Reed-Solomon EC
  const dataBlocks = [];
  const ecBlocks = [];
  let offset = 0;
  for (let i = 0; i < b1; i++) {
    const blk = Uint8Array.from(codewords.slice(offset, offset + d1));
    offset += d1;
    dataBlocks.push(blk);
    ecBlocks.push(rsComputeEc(blk, ecPerBlock));
  }
  for (let i = 0; i < b2; i++) {
    const blk = Uint8Array.from(codewords.slice(offset, offset + d2));
    offset += d2;
    dataBlocks.push(blk);
    ecBlocks.push(rsComputeEc(blk, ecPerBlock));
  }

  // Interleave
  const finalBytes = [];
  const maxDataLen = Math.max(d1, d2);
  for (let i = 0; i < maxDataLen; i++) {
    for (const blk of dataBlocks) if (i < blk.length) finalBytes.push(blk[i]);
  }
  for (let i = 0; i < ecPerBlock; i++) {
    for (const ec of ecBlocks) finalBytes.push(ec[i]);
  }

  // Build matrix
  const size = version * 4 + 17;
  const mat = Array.from({ length: size }, () => new Uint8Array(size));
  const isFunc = Array.from({ length: size }, () => new Uint8Array(size));

  const setFunc = (r, c, val) => {
    if (r >= 0 && r < size && c >= 0 && c < size) {
      mat[r][c] = val ? 1 : 0;
      isFunc[r][c] = 1;
    }
  };

  // Finder patterns + separators
  const drawFinder = (r0, c0) => {
    for (let dr = -1; dr <= 7; dr++) {
      for (let dc = -1; dc <= 7; dc++) {
        const r = r0 + dr;
        const c = c0 + dc;
        const inOuter = dr >= 0 && dr <= 6 && dc >= 0 && dc <= 6;
        const dark =
          inOuter &&
          (dr === 0 || dr === 6 || dc === 0 || dc === 6 || (dr >= 2 && dr <= 4 && dc >= 2 && dc <= 4));
        setFunc(r, c, dark);
      }
    }
  };
  drawFinder(0, 0);
  drawFinder(0, size - 7);
  drawFinder(size - 7, 0);

  // Timing patterns
  for (let i = 8; i < size - 8; i++) {
    setFunc(6, i, i % 2 === 0);
    setFunc(i, 6, i % 2 === 0);
  }

  // Alignment patterns
  for (const r of align) {
    for (const c of align) {
      if ((r === 6 && c === 6) || (r === 6 && c === size - 7) || (r === size - 7 && c === 6)) continue;
      for (let dr = -2; dr <= 2; dr++) {
        for (let dc = -2; dc <= 2; dc++) {
          const dark = Math.max(Math.abs(dr), Math.abs(dc)) !== 1;
          setFunc(r + dr, c + dc, dark);
        }
      }
    }
  }

  // Reserve format info + dark module
  for (let i = 0; i <= 8; i++) {
    if (i !== 6) {
      setFunc(8, i, 0);
      setFunc(i, 8, 0);
    }
  }
  for (let i = 0; i < 8; i++) {
    setFunc(8, size - 1 - i, 0);
    setFunc(size - 1 - i, 8, 0);
  }
  setFunc(size - 8, 8, 1);

  // Reserve & write version info (Version >= 7)
  if (version >= 7) {
    let rem = version;
    for (let i = 0; i < 12; i++) rem = (rem << 1) ^ ((rem >>> 11) * 0x1f25);
    const vBits = (version << 12) | rem;
    for (let i = 0; i < 18; i++) {
      const bit = (vBits >>> i) & 1;
      const a = size - 11 + (i % 3);
      const b = Math.floor(i / 3);
      setFunc(a, b, bit);
      setFunc(b, a, bit);
    }
  }

  // Place data bits in zigzag
  let bitIdx = 0;
  const totalOutBits = finalBytes.length * 8;
  for (let right = size - 1; right >= 1; right -= 2) {
    if (right === 6) right = 5;
    for (let vert = 0; vert < size; vert++) {
      for (let j = 0; j < 2; j++) {
        const c = right - j;
        const upward = ((right + 1) & 2) === 0;
        const r = upward ? size - 1 - vert : vert;
        if (!isFunc[r][c]) {
          let bit = 0;
          if (bitIdx < totalOutBits) {
            bit = (finalBytes[bitIdx >>> 3] >>> (7 - (bitIdx & 7))) & 1;
          }
          mat[r][c] = bit;
          bitIdx++;
        }
      }
    }
  }

  // Apply mask pattern 0 (best balanced for alphanumeric/URI) & write format info (EC Level M = 00)
  const maskPattern = 0;
  for (let r = 0; r < size; r++) {
    for (let c = 0; c < size; c++) {
      if (!isFunc[r][c] && (r + c) % 2 === 0) {
        mat[r][c] ^= 1;
      }
    }
  }

  // Format bits for EC Level M (00) + mask 0 (000) -> 5-bit data = 0b00000
  const formatData = (0b00 << 3) | maskPattern;
  let rem = formatData;
  for (let i = 0; i < 10; i++) rem = (rem << 1) ^ ((rem >>> 9) * 0x537);
  const fBits = ((formatData << 10) | rem) ^ 0x5412;

  for (let i = 0; i <= 5; i++) mat[8][i] = (fBits >>> (14 - i)) & 1;
  mat[8][7] = (fBits >>> 8) & 1;
  mat[8][8] = (fBits >>> 7) & 1;
  mat[7][8] = (fBits >>> 6) & 1;
  for (let i = 9; i < 15; i++) mat[14 - i][8] = (fBits >>> (14 - i)) & 1;
  for (let i = 0; i < 8; i++) mat[8][size - 1 - i] = (fBits >>> i) & 1;
  for (let i = 8; i < 15; i++) mat[size - 15 + i][8] = (fBits >>> i) & 1;

  return mat;
}

function renderTerminalQr(mat) {
  const quiet = 2;
  const n = mat.length;
  const total = n + quiet * 2;
  const get = (r, c) => {
    const rr = r - quiet;
    const cc = c - quiet;
    if (rr < 0 || rr >= n || cc < 0 || cc >= n) return 0;
    return mat[rr][cc];
  };

  // 白底黑模块（高对比度，手机相机/验证器秒扫）
  const whiteBg = '\x1b[48;5;231m';
  const blackFg = '\x1b[38;5;16m';
  const lines = [];
  for (let r = 0; r < total; r += 2) {
    let row = '   ' + whiteBg + blackFg;
    for (let c = 0; c < total; c++) {
      const top = get(r, c);
      const bot = r + 1 < total ? get(r + 1, c) : 0;
      if (top && bot) row += '█';
      else if (top && !bot) row += '▀';
      else if (!top && bot) row += '▄';
      else row += ' ';
    }
    row += ANSI.reset;
    lines.push(row);
  }
  return lines.join('\n');
}

// ============================================================================
// 4. TOTP 密钥生成与实时 6 位验证码计算
// ============================================================================
const BASE32 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';

function generateBase32Secret(byteLen = 20) {
  const bytes = crypto.randomBytes(byteLen);
  let bits = 0;
  let value = 0;
  let out = '';
  for (const b of bytes) {
    value = (value << 8) | b;
    bits += 8;
    while (bits >= 5) {
      out += BASE32[(value >>> (bits - 5)) & 31];
      bits -= 5;
    }
  }
  if (bits > 0) out += BASE32[(value << (5 - bits)) & 31];
  return out;
}

function decodeBase32(str) {
  let bits = 0;
  let value = 0;
  const out = [];
  for (const ch of str.toUpperCase()) {
    const idx = BASE32.indexOf(ch);
    if (idx === -1) continue;
    value = (value << 5) | idx;
    bits += 5;
    if (bits >= 8) {
      out.push((value >>> (bits - 8)) & 0xff);
      bits -= 8;
    }
  }
  return Buffer.from(out);
}

function computeTotp(base32Secret, offsetSteps = 0) {
  const key = decodeBase32(base32Secret);
  const step = Math.floor(Date.now() / 1000 / 30) + offsetSteps;
  const buf = Buffer.alloc(8);
  buf.writeUInt32BE(Math.floor(step / 0x100000000), 0);
  buf.writeUInt32BE(step >>> 0, 4);
  const hmac = crypto.createHmac('sha1', key).update(buf).digest();
  const off = hmac[hmac.length - 1] & 0x0f;
  const bin =
    ((hmac[off] & 0x7f) << 24) |
    ((hmac[off + 1] & 0xff) << 16) |
    ((hmac[off + 2] & 0xff) << 8) |
    (hmac[off + 3] & 0xff);
  return String(bin % 1000000).padStart(6, '0');
}

function verifyTotpLocal(code, secret) {
  const clean = String(code || '').replace(/\s+/g, '');
  if (!/^\d{6}$/.test(clean)) return false;
  return [-1, 0, 1].some((off) => computeTotp(secret, off) === clean);
}

async function upsertEnvFile(vars) {
  const envPath = path.resolve(process.cwd(), '.env');
  let content = '';
  try {
    content = await fs.readFile(envPath, 'utf8');
  } catch {
    content = '# Quasar /admin 本地环境变量（请勿提交到 Git）\n';
  }
  for (const [k, v] of Object.entries(vars)) {
    const re = new RegExp(`^${k}=.*$`, 'm');
    const line = `${k}="${v}"`;
    if (re.test(content)) content = content.replace(re, line);
    else content = content.trimEnd() + '\n' + line + '\n';
  }
  await fs.writeFile(envPath, content, 'utf8');
  return envPath;
}

// ============================================================================
// 5. 主流程
// ============================================================================
async function main() {
  printBanner();

  // Step 1: 密码设置与二次确认
  printStep(1, 4, '设置后台管理密码', '密码输入全程星号遮罩，将使用 PBKDF2-SHA256 (100,000 轮) 加盐哈希');
  let password = '';
  while (true) {
    password = await readMaskedPassword('输入管理密码（至少 8 位）:', true);
    if (password.length < 8) {
      stdout.write(`   ${C.rose}✖ 密码至少需要 8 位，请重新输入。${ANSI.reset}\n`);
      continue;
    }
    const confirmPw = await readMaskedPassword('再次输入以确认密码:', false);
    if (confirmPw !== password) {
      stdout.write(`   ${C.rose}✖ 两次输入的密码不一致，请重试。${ANSI.reset}\n`);
      continue;
    }
    stdout.write(`   ${C.emerald}✔ 密码确认完成${ANSI.reset}\n`);
    break;
  }

  // Step 2: 安全模式选择
  printStep(2, 4, '选择登录安全级别', '支持 Google Authenticator、1Password、Apple 密码等任意 TOTP 验证器');
  const useTotp = await selectMenu([
    { label: '密码 + TOTP 6 位动态码（双因素认证）', hint: '推荐 · 终端直接生成二维码秒扫', value: true },
    { label: '仅管理密码 + 无状态签名 Cookie', hint: '轻量单因素', value: false },
  ]);

  // Step 3: 加密派生动画
  printStep(3, 4, '派生加密凭证与二维码矩阵', '纯原生加密运算，密钥仅在本地生成');
  const passwordHash = await runSpinner('计算 PBKDF2-SHA256 (100,000 轮) 随机加盐密码哈希', () => {
    const salt = crypto.randomBytes(16);
    const derived = crypto.pbkdf2Sync(password, salt, 100000, 32, 'sha256');
    return `pbkdf2:100000:${salt.toString('hex')}:${derived.toString('hex')}`;
  });

  const sessionSecret = await runSpinner('生成 256-bit 无状态 HMAC-SHA256 会话签名密钥', () =>
    crypto.randomBytes(32).toString('hex')
  );

  let totpSecret = '';
  let otpauth = '';
  let qrOutput = '';
  if (useTotp) {
    const res = await runSpinner('生成 160-bit Base32 TOTP 密钥并编译 ISO 二维码', () => {
      const sec = generateBase32Secret(20);
      const uri = `otpauth://totp/QuasarBlog:Admin?secret=${sec}&issuer=QuasarBlog&algorithm=SHA1&digits=6&period=30`;
      const mat = encodeQrMatrix(uri);
      return { sec, uri, qr: renderTerminalQr(mat) };
    });
    totpSecret = res.sec;
    otpauth = res.uri;
    qrOutput = res.qr;
  }

  // Step 4: 扫码绑定、实时核验与导出
  printStep(4, 4, '扫码绑定与环境配置', '请将下方环境变量写入本地 .env 或 Cloudflare Worker Secrets');

  if (useTotp) {
    stdout.write(`   ${C.cyan}${ANSI.bold}📱 使用手机验证器扫描下方二维码：${ANSI.reset}\n\n`);
    stdout.write(qrOutput + '\n\n');
    const grouped = totpSecret.match(/.{1,4}/g)?.join(' ') || totpSecret;
    stdout.write(`   ${C.slate}手动密钥 (Base32):${ANSI.reset}  ${C.amber}${ANSI.bold}${grouped}${ANSI.reset}\n`);
    stdout.write(`   ${C.slate}otpauth 链接:${ANSI.reset}       ${C.muted}${otpauth}${ANSI.reset}\n\n`);

    if (stdin.isTTY) {
      const testCode = await readPlainLine('扫码后可输入手机显示的 6 位验证码核验（回车跳过）:');
      if (testCode) {
        if (verifyTotpLocal(testCode, totpSecret)) {
          stdout.write(`   ${C.emerald}✔ 绑定核验通过！手机验证器与服务端算法/时钟完全一致。${ANSI.reset}\n`);
        } else {
          stdout.write(
            `   ${C.amber}⚠ 校验未通过（当前理论值约为 ${computeTotp(totpSecret)}），请确认手机系统时间已自动同步。${ANSI.reset}\n`
          );
        }
      }
    }
  }

  const outVars = {
    ADMIN_PASSWORD_HASH: passwordHash,
    ADMIN_SESSION_SECRET: sessionSecret,
    ...(useTotp ? { ADMIN_TOTP_SECRET: totpSecret } : {}),
  };

  stdout.write(`\n${C.border}╭─ ${C.cyan}Cloudflare Worker Secrets / .env 配置清单${C.border} ${'─'.repeat(16)}╮${ANSI.reset}\n`);
  for (const [k, v] of Object.entries(outVars)) {
    stdout.write(`${C.border}│${ANSI.reset} ${C.indigo}${k}${ANSI.reset}=${C.emerald}"${v}"${ANSI.reset}\n`);
  }
  stdout.write(`${C.border}╰${'─'.repeat(60)}╯${ANSI.reset}\n\n`);

  const writeChoice = await selectMenu([
    { label: '一键写入本地 .env 文件（仅保留在本地，已被 .gitignore 忽略）', hint: '推荐本地立即体验 /admin', value: 'write' },
    { label: '仅在终端查看，不写入文件', hint: '手动复制到 Cloudflare Dashboard', value: 'skip' },
  ]);

  if (writeChoice === 'write') {
    const savedPath = await runSpinner('安全写入本地 .env 文件', () => upsertEnvFile(outVars));
    stdout.write(`   ${C.slate}文件路径：${C.white}${savedPath}${ANSI.reset}\n`);
  }

  stdout.write(`\n   ${C.emerald}${ANSI.bold}✨ 配置完成！${ANSI.reset} ${C.slate}运行 ${C.cyan}pnpm dev${C.slate} 后访问 ${C.cyan}http://localhost:4321/admin${C.slate} 即可登录。${ANSI.reset}\n\n`);
}

main().catch((err) => {
  stdout.write(`${ANSI.showCursor}\n   ${C.rose}✖ 运行异常：${err?.message || err}${ANSI.reset}\n`);
  process.exit(1);
});
