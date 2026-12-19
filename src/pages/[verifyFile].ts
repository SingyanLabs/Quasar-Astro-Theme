import type { APIRoute } from 'astro';
import { SEO_CONFIG } from '../config';

// 静态预渲染：在 astro build 时将 SEO_CONFIG.verifyFiles 直接输出到站点根目录（dist/client/<filename>），
// 确保 Cloudflare Workers Static Assets / Pages / 静态托管访问 /xxx.txt 直接返回 200 而非 404
export const prerender = true;

const VALID_VERIFY_FILE_RE = /^[A-Za-z0-9._-]{1,128}\.(txt|html|xml)$/i;

export function getStaticPaths() {
  const list = Array.isArray((SEO_CONFIG as any)?.verifyFiles) ? (SEO_CONFIG as any).verifyFiles : [];
  const seen = new Set<string>();
  const paths: Array<{ params: { verifyFile: string }; props: { content: string } }> = [];

  for (const item of list) {
    if (!item || typeof item.filename !== 'string') continue;
    const cleanName = item.filename.trim().replace(/^\/+/, '');
    if (!cleanName || !VALID_VERIFY_FILE_RE.test(cleanName) || seen.has(cleanName)) continue;
    seen.add(cleanName);
    const cleanContent = typeof item.content === 'string' ? item.content.replace(/^\uFEFF/, '').trim() : '';
    paths.push({
      params: { verifyFile: cleanName },
      props: { content: cleanContent },
    });
  }

  return paths;
}

export const GET: APIRoute = ({ params, props }) => {
  const filename = String(params.verifyFile || '').toLowerCase();
  const content = typeof (props as any)?.content === 'string' ? (props as any).content : '';
  const contentType = filename.endsWith('.html')
    ? 'text/html; charset=utf-8'
    : filename.endsWith('.xml')
      ? 'application/xml; charset=utf-8'
      : 'text/plain; charset=utf-8';

  return new Response(content, {
    status: 200,
    headers: {
      'Content-Type': contentType,
      'Cache-Control': 'public, max-age=300',
      'Cross-Origin-Resource-Policy': 'cross-origin',
      'Access-Control-Allow-Origin': '*',
    },
  });
};
