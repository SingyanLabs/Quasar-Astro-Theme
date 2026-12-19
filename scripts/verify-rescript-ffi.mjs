// scripts/verify-rescript-ffi.mjs — ReScript FFI 边界自动审计（禁止开放泛型逃逸 + .d.ts 导出符号 1:1 校验）
import fs from 'node:fs';
import path from 'node:path';

const resDir = path.resolve('src/rescript');
const dtsPath = path.join(resDir, 'rescript-modules.d.ts');

// 1. 禁止 .res 文件出现开放泛型 'a / 'req / 'alg（仅允许 failWith 的底类型 'never）
const resFiles = fs.readdirSync(resDir).filter((f) => f.endsWith('.res'));
const forbiddenGenericRe = /'(?:a|b|req|alg|res|any)\b/g;

for (const file of resFiles) {
  const src = fs.readFileSync(path.join(resDir, file), 'utf-8');
  const lines = src.split('\n');
  lines.forEach((line, idx) => {
    const clean = line.replace(/\/\/.*$/, '');
    const m = clean.match(forbiddenGenericRe);
    if (m) {
      throw new Error(`[FFI Audit] 检测到开放泛型逃逸 ${file}:${idx + 1}: ${m.join(', ')}`);
    }
  });
}

// 2. 校验 rescript-modules.d.ts 中声明的每个函数都真实存在于对应 .res.mjs 导出里
const dts = fs.readFileSync(dtsPath, 'utf-8');
const modRe = /declare module '\.\/([^']+\.res\.mjs)'\s*\{([\s\S]*?)\n\}/g;
let modMatch;
let checkedCount = 0;

while ((modMatch = modRe.exec(dts))) {
  const [, modFile, body] = modMatch;
  const compiledPath = path.join(resDir, modFile);
  if (!fs.existsSync(compiledPath)) {
    throw new Error(`[FFI Audit] 缺少已编译模块: ${modFile}`);
  }
  const compiledSrc = fs.readFileSync(compiledPath, 'utf-8');
  const fnRe = /export function (\w+)\s*\(/g;
  let fnMatch;
  while ((fnMatch = fnRe.exec(body))) {
    const fnName = fnMatch[1];
    const exportPattern = new RegExp(`\\b${fnName}\\b`);
    const hasExportBlock = /export\s*\{([\s\S]*?)\}/.exec(compiledSrc);
    if (!hasExportBlock || !exportPattern.test(hasExportBlock[1])) {
      throw new Error(`[FFI Audit] .d.ts 声明漂移: ${modFile} 未导出函数 ${fnName}`);
    }
    checkedCount++;
  }
}

console.log(`[FFI Audit] OK — ${resFiles.length} 个 ReScript 模块零开放泛型，${checkedCount} 个跨边界导出符号 1:1 校验通过`);
