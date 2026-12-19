// src/pages/api/admin/media.ts — 双模媒体库管理接口（Cloudflare R2 优先；Node / 本地部署自动切换至 public/images/uploads）
import type { APIRoute } from 'astro';
import { jsonResponse, requireAdminSession } from '../../../lib/admin-auth';
import * as AdminGuard from '../../../rescript/AdminGuard.res.mjs';

export const prerender = false;

const LOCAL_UPLOAD_WEB_PREFIX = '/images/uploads';

// 服务端强白名单：拒绝 SVG / HTML / JS / XML 等可执行脚本类型，且不信任客户端伪造的 file.type
const ALLOWED_UPLOAD_MIME_BY_EXT: Record<string, string> = {
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  png: 'image/png',
  webp: 'image/webp',
  gif: 'image/gif',
  avif: 'image/avif',
  mp3: 'audio/mpeg',
  m4a: 'audio/mp4',
  wav: 'audio/wav',
  flac: 'audio/flac',
  ogg: 'audio/ogg',
  mp4: 'video/mp4',
  webm: 'video/webm',
  lrc: 'text/plain; charset=utf-8',
  txt: 'text/plain; charset=utf-8',
  pdf: 'application/pdf',
};

const BLOCKED_SCRIPT_EXTS = new Set(['svg', 'svgz', 'html', 'htm', 'xhtml', 'xml', 'js', 'mjs', 'cjs', 'php', 'sh']);

function verifyImageMagicBytes(ext: string, bytes: Uint8Array): boolean {
  if (bytes.length < 12) return false;
  if (ext === 'jpg' || ext === 'jpeg') {
    return bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff;
  }
  if (ext === 'png') {
    return bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4e && bytes[3] === 0x47;
  }
  if (ext === 'gif') {
    return bytes[0] === 0x47 && bytes[1] === 0x49 && bytes[2] === 0x46 && bytes[3] === 0x38;
  }
  if (ext === 'webp') {
    return (
      bytes[0] === 0x52 && bytes[1] === 0x49 && bytes[2] === 0x46 && bytes[3] === 0x46 &&
      bytes[8] === 0x57 && bytes[9] === 0x45 && bytes[10] === 0x42 && bytes[11] === 0x50
    );
  }
  if (ext === 'avif') {
    // ISO BMFF ftyp box
    return bytes[4] === 0x66 && bytes[5] === 0x74 && bytes[6] === 0x79 && bytes[7] === 0x70;
  }
  return true;
}

function sanitizeKey(raw: string): string | null {
  return AdminGuard.sanitizeMediaKey(String(raw || ''));
}

function encodeR2Path(key: string): string {
  return key
    .split('/')
    .map((seg) => encodeURIComponent(seg))
    .join('/');
}

async function getLocalMediaRoot() {
  const fs = await import('node:fs/promises');
  const path = await import('node:path');
  const rootDir = path.join(process.cwd(), 'public', 'images', 'uploads');
  return { fs, path, rootDir };
}

async function listLocalMediaFiles(prefix = '', limit = 24, offset = 0): Promise<{ objects: Array<{ key: string; size: number; uploaded: string; url: string }>; truncated: boolean; cursor: string | null }> {
  const { fs, path, rootDir } = await getLocalMediaRoot();
  const results: Array<{ key: string; size: number; uploaded: string; url: string; mtimeMs: number }> = [];

  async function walk(dir: string, relBase: string) {
    let entries: any[];
    try {
      entries = await fs.readdir(dir, { withFileTypes: true });
    } catch {
      return;
    }
    for (const ent of entries) {
      if (ent.name.startsWith('.')) continue;
      const full = path.join(dir, ent.name);
      const rel = relBase ? `${relBase}/${ent.name}` : ent.name;
      if (ent.isDirectory()) {
        await walk(full, rel);
      } else if (ent.isFile()) {
        if (prefix && !rel.startsWith(prefix)) continue;
        try {
          const st = await fs.stat(full);
          results.push({
            key: rel,
            size: st.size,
            uploaded: st.mtime.toISOString(),
            url: `${LOCAL_UPLOAD_WEB_PREFIX}/${encodeURI(rel)}`,
            mtimeMs: st.mtimeMs,
          });
        } catch {}
      }
    }
  }

  await walk(rootDir, '');
  results.sort((a, b) => b.mtimeMs - a.mtimeMs);
  const page = results.slice(offset, offset + limit).map(({ mtimeMs: _m, ...rest }) => rest);
  const nextOffset = offset + page.length;
  const truncated = nextOffset < results.length;
  return { objects: page, truncated, cursor: truncated ? String(nextOffset) : null };
}

export const GET: APIRoute = async ({ request, locals }) => {
  const auth = await requireAdminSession(request, locals);
  if ('response' in auth) return auth.response;

  const url = new URL(request.url);
  const rawKeyParam = url.searchParams.get('raw');
  if (rawKeyParam && auth.runtime.r2) {
    const cleanKey = sanitizeKey(rawKeyParam);
    if (!cleanKey) return new Response('Bad Request', { status: 400 });
    try {
      const obj = await auth.runtime.r2.get(cleanKey);
      if (!obj || !obj.body) return new Response('Not Found', { status: 404 });
      const headers = new Headers();
      if (typeof obj.writeHttpMetadata === 'function') {
        obj.writeHttpMetadata(headers);
      }
      const ext = cleanKey.split('.').pop()?.toLowerCase() || '';
      const rawCt = (headers.get('content-type') || '').toLowerCase();
      if (BLOCKED_SCRIPT_EXTS.has(ext) || rawCt.includes('svg') || rawCt.includes('html') || rawCt.includes('javascript')) {
        headers.set('content-type', 'application/octet-stream');
        headers.set('content-disposition', 'attachment');
      } else if (!headers.get('content-type')) {
        headers.set('content-type', ALLOWED_UPLOAD_MIME_BY_EXT[ext] || 'application/octet-stream');
      }
      headers.set('x-content-type-options', 'nosniff');
      headers.set('content-security-policy', "default-src 'none'; sandbox");
      headers.set('cache-control', 'private, max-age=300');
      headers.set('x-robots-tag', 'noindex, nofollow');
      return new Response(obj.body, { status: 200, headers });
    } catch {
      return new Response('Not Found', { status: 404 });
    }
  }

  const prefix = url.searchParams.get('prefix') || '';
  const cursor = url.searchParams.get('cursor') || undefined;
  const rawLimit = Number(url.searchParams.get('limit') || 24);
  const limit = Number.isFinite(rawLimit) ? Math.max(1, Math.min(60, Math.floor(rawLimit))) : 24;

  if (auth.runtime.r2) {
    try {
      const res = await auth.runtime.r2.list({
        prefix: prefix || undefined,
        limit,
        cursor,
      });
      const publicBase = auth.runtime.config.r2PublicBase;
      const objects = (res.objects || []).map((obj: any) => ({
        key: obj.key,
        size: obj.size,
        uploaded: obj.uploaded,
        url: publicBase ? `${publicBase}/${encodeR2Path(obj.key)}` : `/${obj.key}`,
      }));
      return jsonResponse({
        available: true,
        backend: 'r2',
        binding: auth.runtime.r2Binding,
        publicBase,
        objects,
        truncated: Boolean(res.truncated),
        cursor: res.cursor || null,
      });
    } catch (err: any) {
      return jsonResponse({ error: err?.message || '读取 R2 列表失败' }, 500);
    }
  }

  if (auth.runtime.mediaBackend === 'local') {
    try {
      const offset = Math.max(0, Number(cursor) || 0);
      const localPage = await listLocalMediaFiles(prefix, limit, offset);
      return jsonResponse({
        available: true,
        backend: 'local',
        binding: 'public/images/uploads',
        publicBase: LOCAL_UPLOAD_WEB_PREFIX,
        objects: localPage.objects,
        truncated: localPage.truncated,
        cursor: localPage.cursor,
      });
    } catch (err: any) {
      return jsonResponse({ error: err?.message || '读取本地媒体目录失败' }, 500);
    }
  }

  return jsonResponse({
    available: false,
    backend: 'none',
    objects: [],
    publicBase: auth.runtime.config.r2PublicBase,
  });
};

export const POST: APIRoute = async ({ request, locals }) => {
  const auth = await requireAdminSession(request, locals);
  if ('response' in auth) return auth.response;

  if (!auth.runtime.r2 && auth.runtime.mediaBackend !== 'local') {
    return jsonResponse({ error: '当前未配置可用媒体存储后端' }, 400);
  }

  try {
    const form = await request.formData();
    const file = form.get('file');
    const folder = String(form.get('folder') || 'uploads').replace(/^\/+|\/+$/g, '');

    if (!(file instanceof File)) {
      return jsonResponse({ error: '请选择要上传的文件' }, 400);
    }
    if (file.size > 25 * 1024 * 1024) {
      return jsonResponse({ error: '单文件大小不能超过 25MB' }, 413);
    }

    const safeName = file.name.replace(/[^\w.\-\u4e00-\u9fa5]/g, '_');
    const key = sanitizeKey(folder ? `${folder}/${safeName}` : safeName);
    if (!key) return jsonResponse({ error: '文件名不合法' }, 400);

    const ext = safeName.includes('.') ? safeName.split('.').pop()!.toLowerCase() : '';
    if (!ext || BLOCKED_SCRIPT_EXTS.has(ext) || !ALLOWED_UPLOAD_MIME_BY_EXT[ext]) {
      return jsonResponse(
        { error: `安全策略拦截：不支持上传 .${ext || 'unknown'} 类型（已禁用 SVG/HTML/JS 等脚本文件以防存储型 XSS）` },
        400
      );
    }

    const buf = await file.arrayBuffer();
    const bytes = new Uint8Array(buf);
    if (!verifyImageMagicBytes(ext, bytes)) {
      return jsonResponse({ error: `文件魔数校验失败：内容与 .${ext} 图片格式不匹配` }, 400);
    }
    const verifiedContentType = ALLOWED_UPLOAD_MIME_BY_EXT[ext];

    if (auth.runtime.r2) {
      await auth.runtime.r2.put(key, buf, {
        httpMetadata: {
          contentType: verifiedContentType,
          cacheControl: 'public, max-age=31536000, immutable',
        },
      });
      const publicBase = auth.runtime.config.r2PublicBase;
      return jsonResponse({
        ok: true,
        backend: 'r2',
        key,
        size: file.size,
        url: publicBase ? `${publicBase}/${encodeR2Path(key)}` : `/${key}`,
      });
    }

    const { fs, path, rootDir } = await getLocalMediaRoot();
    const targetPath = path.resolve(rootDir, key);
    const resolvedRoot = path.resolve(rootDir);
    if (!targetPath.startsWith(resolvedRoot + path.sep) && targetPath !== resolvedRoot) {
      return jsonResponse({ error: '非法文件路径' }, 400);
    }
    await fs.mkdir(path.dirname(targetPath), { recursive: true });
    await fs.writeFile(targetPath, new Uint8Array(buf));

    return jsonResponse({
      ok: true,
      backend: 'local',
      key,
      size: file.size,
      url: `${LOCAL_UPLOAD_WEB_PREFIX}/${encodeR2Path(key)}`,
    });
  } catch (err: any) {
    return jsonResponse({ error: err?.message || '上传失败' }, 500);
  }
};

export const DELETE: APIRoute = async ({ request, locals }) => {
  const auth = await requireAdminSession(request, locals);
  if ('response' in auth) return auth.response;

  if (!auth.runtime.r2 && auth.runtime.mediaBackend !== 'local') {
    return jsonResponse({ error: '当前未配置可用媒体存储后端' }, 400);
  }

  let body: { key?: string } = {};
  try {
    body = await request.json();
  } catch {
    return jsonResponse({ error: '无效请求' }, 400);
  }

  const key = sanitizeKey(String(body.key || ''));
  if (!key) return jsonResponse({ error: '无效对象路径' }, 400);

  try {
    if (auth.runtime.r2) {
      await auth.runtime.r2.delete(key);
      return jsonResponse({ ok: true, backend: 'r2' });
    }
    const { fs, path, rootDir } = await getLocalMediaRoot();
    const targetPath = path.resolve(rootDir, key);
    const resolvedRoot = path.resolve(rootDir);
    if (!targetPath.startsWith(resolvedRoot + path.sep)) {
      return jsonResponse({ error: '非法文件路径' }, 400);
    }
    await fs.unlink(targetPath);
    return jsonResponse({ ok: true, backend: 'local' });
  } catch (err: any) {
    return jsonResponse({ error: err?.message || '删除失败' }, 500);
  }
};
