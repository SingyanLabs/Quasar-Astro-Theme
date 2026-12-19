// src/pages/api/csp-report.ts — 轻量级 CSP 违规上报接收端点（限流 + 体积限制 + 脱敏留痕，汇总至后台安全态势）
import type { APIRoute } from 'astro';
import { getClientIp } from '../../lib/admin-auth';
import { getLocalFallbackKv } from '../../lib/kv-refresh';
import { resolveQuasarRuntime } from '../../lib/runtime/index';

export const prerender = false;

export const KV_CSP_REPORTS_KEY = 'admin:security:csp_reports:v1';
const MAX_REPORT_BODY_BYTES = 8192;
const MAX_STORED_REPORTS = 40;
const RL_WINDOW_MS = 60_000;
const RL_MAX_REPORTS = 20;

const reportRateMap = new Map<string, { count: number; resetAt: number }>();

export interface CspViolationRecord {
  ts: number;
  ip: string;
  documentUri: string;
  violatedDirective: string;
  blockedUri: string;
  sourceFile?: string;
  lineNumber?: number;
}

function checkReportRateLimit(ip: string): boolean {
  const now = Date.now();
  const entry = reportRateMap.get(ip);
  if (!entry || entry.resetAt <= now) {
    if (reportRateMap.size > 500) reportRateMap.clear();
    reportRateMap.set(ip, { count: 1, resetAt: now + RL_WINDOW_MS });
    return true;
  }
  if (entry.count >= RL_MAX_REPORTS) return false;
  entry.count += 1;
  return true;
}

function sanitizeUri(raw: unknown): string {
  const s = String(raw || '').trim();
  if (!s) return '';
  if (s === 'inline' || s === 'eval' || s === 'data' || s === 'blob' || s === 'self') return s;
  try {
    const u = new URL(s);
    return `${u.origin}${u.pathname}`.slice(0, 180);
  } catch {
    return s.split(/[?#]/)[0].slice(0, 180);
  }
}

export const POST: APIRoute = async ({ request, locals }) => {
  const headers = {
    'cache-control': 'no-store',
    'x-content-type-options': 'nosniff',
    'x-robots-tag': 'noindex, nofollow',
  };

  const ip = getClientIp(request);
  if (!checkReportRateLimit(ip)) {
    return new Response(null, { status: 429, headers: { ...headers, 'retry-after': '60' } });
  }

  const contentLength = Number(request.headers.get('content-length') || 0);
  if (contentLength > MAX_REPORT_BODY_BYTES) {
    return new Response(null, { status: 413, headers });
  }

  try {
    const rawText = await request.text();
    if (!rawText || rawText.length > MAX_REPORT_BODY_BYTES) {
      return new Response(null, { status: 204, headers });
    }
    const parsed = JSON.parse(rawText);
    const reports: any[] = [];
    if (Array.isArray(parsed)) {
      for (const item of parsed.slice(0, 5)) {
        if (item?.body && typeof item.body === 'object') reports.push(item.body);
      }
    } else if (parsed && typeof parsed === 'object') {
      if (parsed['csp-report'] && typeof parsed['csp-report'] === 'object') {
        reports.push(parsed['csp-report']);
      } else if (parsed['violated-directive'] || parsed.effectiveDirective) {
        reports.push(parsed);
      }
    }

    if (reports.length === 0) {
      return new Response(null, { status: 204, headers });
    }

    const qrt = await resolveQuasarRuntime(locals, ['SESSION', 'ADMIN_KV', 'KV']);
    const store = (qrt.isLocalCache ? null : qrt.kv) || getLocalFallbackKv();
    const existing = await store.get(KV_CSP_REPORTS_KEY, 'json').catch(() => null);
    const list: CspViolationRecord[] = Array.isArray(existing) ? existing : [];

    for (const rep of reports) {
      const violated = String(rep['effective-directive'] || rep.effectiveDirective || rep['violated-directive'] || rep.violatedDirective || '').trim().slice(0, 80);
      const blocked = sanitizeUri(rep['blocked-uri'] || rep.blockedURL || '');
      const docUri = sanitizeUri(rep['document-uri'] || rep.documentURL || '');
      if (!violated && !blocked) continue;
      const sourceFile = sanitizeUri(rep['source-file'] || rep.sourceFile || '');
      const lineNum = Number(rep['line-number'] || rep.lineNumber || 0);
      const entry: CspViolationRecord = {
        ts: Date.now(),
        ip,
        documentUri: docUri || '/',
        violatedDirective: violated || 'unknown',
        blockedUri: blocked || 'unknown',
      };
      if (sourceFile) entry.sourceFile = sourceFile;
      if (Number.isFinite(lineNum) && lineNum > 0) entry.lineNumber = Math.floor(lineNum);
      list.unshift(entry);
    }

    if (list.length > MAX_STORED_REPORTS) list.length = MAX_STORED_REPORTS;
    await store.put(KV_CSP_REPORTS_KEY, JSON.stringify(list)).catch(() => {});
  } catch {
    // 静默吞掉格式畸形的上报，避免暴露内部信息
  }

  return new Response(null, { status: 204, headers });
};
