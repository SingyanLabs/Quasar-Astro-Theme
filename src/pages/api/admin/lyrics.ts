// src/pages/api/admin/lyrics.ts — 音乐 LRC 歌词预览与在线编辑接口（兼容本地 public/、GitHub API、Cloudflare R2 与外链只读预览）
import type { APIRoute } from 'astro';
import { isSafeExternalHttpUrl, jsonResponse, requireAdminSession, type AdminRuntime } from '../../../lib/admin-auth';

export const prerender = false;

const textEncoder = new TextEncoder();
const textDecoder = new TextDecoder();

function utf8ToBase64(str: string): string {
  const bytes = textEncoder.encode(str);
  let bin = '';
  for (let i = 0; i < bytes.length; i++) bin += String.fromCharCode(bytes[i]);
  return btoa(bin);
}

function base64ToUtf8(b64: string): string {
  const clean = b64.replace(/\s+/g, '');
  const bin = atob(clean);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  return textDecoder.decode(bytes);
}

function sanitizeRelativeLyricPath(rawUrl: string): string | null {
  let clean = String(rawUrl || '').trim();
  if (!clean.startsWith('/')) return null;
  try {
    clean = decodeURIComponent(clean.split('?')[0].split('#')[0]);
  } catch {
    clean = clean.split('?')[0].split('#')[0];
  }
  const rel = clean.replace(/^\/+/, '').replace(/\\/g, '/');
  if (!rel || rel.includes('..') || rel.length > 260) return null;
  if (!/\.(lrc|txt)$/i.test(rel)) return null;
  return rel;
}

function extractR2Key(rawUrl: string, r2PublicBase: string): string | null {
  if (!r2PublicBase) return null;
  const base = r2PublicBase.replace(/\/+$/, '');
  if (!rawUrl.startsWith(base + '/')) return null;
  let key = rawUrl.slice(base.length + 1).split('?')[0].split('#')[0];
  try {
    key = decodeURIComponent(key);
  } catch {}
  if (!key || key.includes('..') || !/\.(lrc|txt)$/i.test(key)) return null;
  return key;
}

async function githubFetch(runtime: AdminRuntime, apiPath: string, init: RequestInit = {}) {
  const { githubToken, githubRepo } = runtime.config;
  return fetch(`https://api.github.com/repos/${githubRepo}${apiPath}`, {
    ...init,
    headers: {
      Accept: 'application/vnd.github+json',
      Authorization: `Bearer ${githubToken}`,
      'User-Agent': 'Quasar-Admin/1.0',
      'X-GitHub-Api-Version': '2022-11-28',
      ...(init.headers || {}),
    },
  });
}

export const GET: APIRoute = async ({ request, locals }) => {
  const auth = await requireAdminSession(request, locals);
  if ('response' in auth) return auth.response;

  const reqUrl = new URL(request.url);
  const lyricUrl = String(reqUrl.searchParams.get('url') || '').trim();
  if (!lyricUrl) {
    return jsonResponse({ ok: true, exists: false, content: '', writable: false, backend: 'none' });
  }

  // 1. 站点相对路径（如 /music/xxx.lrc）
  if (lyricUrl.startsWith('/')) {
    const rel = sanitizeRelativeLyricPath(lyricUrl);
    if (!rel) return jsonResponse({ error: '歌词路径不合法（仅支持 .lrc / .txt）' }, 400);

    if (auth.runtime.storageMode === 'local') {
      try {
        const fs = await import('node:fs/promises');
        const path = await import('node:path');
        const publicRoot = path.resolve(process.cwd(), 'public');
        const fullPath = path.resolve(publicRoot, rel);
        if (!fullPath.startsWith(publicRoot + path.sep)) {
          return jsonResponse({ error: '非法歌词路径' }, 400);
        }
        try {
          const content = await fs.readFile(fullPath, 'utf-8');
          return jsonResponse({ ok: true, exists: true, content, writable: true, backend: 'local', path: `public/${rel}` });
        } catch {
          return jsonResponse({ ok: true, exists: false, content: '', writable: true, backend: 'local', path: `public/${rel}` });
        }
      } catch (err: any) {
        return jsonResponse({ error: err?.message || '读取本地歌词失败' }, 500);
      }
    }

    // GitHub 模式读取 public/<rel>
    const repoPath = `public/${rel}`;
    const branch = auth.runtime.config.githubBranch || 'main';
    const encodedPath = repoPath.split('/').map(encodeURIComponent).join('/');
    const res = await githubFetch(auth.runtime, `/contents/${encodedPath}?ref=${encodeURIComponent(branch)}`);
    if (res.status === 404) {
      return jsonResponse({ ok: true, exists: false, content: '', writable: true, backend: 'github', path: repoPath });
    }
    if (!res.ok) {
      return jsonResponse({ error: `读取 GitHub 歌词失败 (${res.status})` }, 500);
    }
    const data: any = await res.json();
    const content = data?.content ? base64ToUtf8(data.content) : '';
    return jsonResponse({ ok: true, exists: true, content, sha: data?.sha, writable: true, backend: 'github', path: repoPath });
  }

  // 2. Cloudflare R2 绑定域名歌词
  const r2Key = extractR2Key(lyricUrl, auth.runtime.config.r2PublicBase);
  if (r2Key && auth.runtime.r2) {
    try {
      const obj = await auth.runtime.r2.get(r2Key);
      const content = obj ? await obj.text() : '';
      return jsonResponse({ ok: true, exists: Boolean(obj), content, writable: true, backend: 'r2', path: r2Key });
    } catch (err: any) {
      return jsonResponse({ error: err?.message || '读取 R2 歌词失败' }, 500);
    }
  }

  // 3. 其他外部 HTTP/HTTPS 链接：提供只读拉取预览
  if (/^https?:\/\//i.test(lyricUrl)) {
    if (!isSafeExternalHttpUrl(lyricUrl)) {
      return jsonResponse({ error: '禁止访问内网或受限地址的外部歌词链接' }, 400);
    }
    try {
      const res = await fetch(lyricUrl);
      if (!res.ok) {
        return jsonResponse({ ok: true, exists: false, content: '', writable: false, backend: 'external', error: `HTTP ${res.status}` });
      }
      const content = await res.text();
      return jsonResponse({ ok: true, exists: true, content, writable: false, backend: 'external' });
    } catch (err: any) {
      return jsonResponse({ ok: true, exists: false, content: '', writable: false, backend: 'external', error: err?.message || '拉取失败' });
    }
  }

  return jsonResponse({ error: '不支持的歌词链接格式' }, 400);
};

export const PUT: APIRoute = async ({ request, locals }) => {
  const auth = await requireAdminSession(request, locals);
  if ('response' in auth) return auth.response;

  let body: { url?: string; content?: string; sha?: string } = {};
  try {
    body = await request.json();
  } catch {
    return jsonResponse({ error: '无效请求体' }, 400);
  }

  const lyricUrl = String(body.url || '').trim();
  const content = String(body.content ?? '');
  if (!lyricUrl) return jsonResponse({ error: '请先填写 LRC 歌词路径' }, 400);

  if (lyricUrl.startsWith('/')) {
    const rel = sanitizeRelativeLyricPath(lyricUrl);
    if (!rel) return jsonResponse({ error: '歌词路径不合法（仅支持 .lrc / .txt）' }, 400);

    if (auth.runtime.storageMode === 'local') {
      try {
        const fs = await import('node:fs/promises');
        const path = await import('node:path');
        const publicRoot = path.resolve(process.cwd(), 'public');
        const fullPath = path.resolve(publicRoot, rel);
        if (!fullPath.startsWith(publicRoot + path.sep)) {
          return jsonResponse({ error: '非法歌词路径' }, 400);
        }
        await fs.mkdir(path.dirname(fullPath), { recursive: true });
        await fs.writeFile(fullPath, content, 'utf-8');
        return jsonResponse({ ok: true, backend: 'local', path: `public/${rel}` });
      } catch (err: any) {
        return jsonResponse({ error: err?.message || '保存本地歌词失败' }, 500);
      }
    }

    const repoPath = `public/${rel}`;
    const branch = auth.runtime.config.githubBranch || 'main';
    const encodedPath = repoPath.split('/').map(encodeURIComponent).join('/');
    let sha = body.sha;
    if (!sha) {
      const checkRes = await githubFetch(auth.runtime, `/contents/${encodedPath}?ref=${encodeURIComponent(branch)}`);
      if (checkRes.ok) {
        const existing: any = await checkRes.json();
        sha = existing?.sha;
      }
    }
    const payload: Record<string, any> = {
      message: `chore(music): update lyrics ${rel}`,
      content: utf8ToBase64(content),
      branch,
    };
    if (sha) payload.sha = sha;
    const putRes = await githubFetch(auth.runtime, `/contents/${encodedPath}`, {
      method: 'PUT',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(payload),
    });
    if (!putRes.ok) {
      return jsonResponse({ error: `提交 GitHub 歌词失败 (${putRes.status})` }, 500);
    }
    const out: any = await putRes.json();
    return jsonResponse({ ok: true, backend: 'github', path: repoPath, sha: out?.content?.sha });
  }

  const r2Key = extractR2Key(lyricUrl, auth.runtime.config.r2PublicBase);
  if (r2Key && auth.runtime.r2) {
    try {
      await auth.runtime.r2.put(r2Key, content, {
        httpMetadata: {
          contentType: 'text/plain; charset=utf-8',
          cacheControl: 'public, max-age=300',
        },
      });
      return jsonResponse({ ok: true, backend: 'r2', path: r2Key });
    } catch (err: any) {
      return jsonResponse({ error: err?.message || '保存 R2 歌词失败' }, 500);
    }
  }

  return jsonResponse({ error: '外部域名歌词仅支持预览，请改用站内 /music/*.lrc 或已绑定 R2 路径以启用在线编辑' }, 400);
};
