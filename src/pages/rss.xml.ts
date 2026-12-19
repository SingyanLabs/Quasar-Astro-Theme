import type { APIRoute } from 'astro';
import { getCollection } from 'astro:content';
import { SITE_CONFIG } from '../config.ts';

export const prerender = true;

const escapeXml = (str = '') =>
  String(str)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');

const toRfc822 = (input: unknown) => {
  const d = input ? new Date(String(input)) : new Date();
  return isNaN(d.getTime()) ? new Date().toUTCString() : d.toUTCString();
};

export const GET: APIRoute = async ({ site }) => {
  const origin = (site?.toString() || 'https://example.com').replace(/\/$/, '');

  const [posts, notes, moments] = await Promise.all([
    getCollection('posts').catch(() => []),
    getCollection('notes').catch(() => []),
    getCollection('moments').catch(() => []),
  ]);

  const items: Array<{ title: string; link: string; description: string; pubDate: string; ts: number }> = [];

  posts.forEach((post) => {
    const data: any = post.data || {};
    const d = data.pubDate ? new Date(data.pubDate) : new Date();
    items.push({
      title: data.title || post.id,
      link: `${origin}/posts/${encodeURIComponent(post.id)}`,
      description: data.description || data.subtitle || data.title || '',
      pubDate: toRfc822(d),
      ts: isNaN(d.getTime()) ? 0 : d.getTime(),
    });
  });

  notes.forEach((note) => {
    const data: any = note.data || {};
    const title = data.title || data.quote || note.id;
    const desc = data.quote
      ? `“${data.quote}”${data.author ? ` —— ${data.author}` : ''}`
      : data.subtitle || data.description || '';
    items.push({
      title: `${title} · 语阁`,
      link: `${origin}/notes/${encodeURIComponent(note.id)}`,
      description: desc,
      pubDate: toRfc822(data.pubDate || data.date),
      ts: data.pubDate ? new Date(data.pubDate).getTime() || 0 : 0,
    });
  });

  moments.forEach((m) => {
    const data: any = m.data || {};
    const rawDate = String(data.time || data.date || '').replace(/年|月/g, '-').replace(/日/g, ' ').trim();
    const d = new Date(rawDate);
    items.push({
      title: `${data.title || m.id} · 时刻`,
      link: `${origin}/moments/${encodeURIComponent(m.id)}`,
      description: (m.body || data.subtitle || data.title || '').slice(0, 240),
      pubDate: toRfc822(d),
      ts: isNaN(d.getTime()) ? 0 : d.getTime(),
    });
  });

  items.sort((a, b) => b.ts - a.ts);

  const xml = `<?xml version="1.0" encoding="UTF-8"?>
<rss version="2.0" xmlns:atom="http://www.w3.org/2005/Atom">
  <channel>
    <title>${escapeXml(SITE_CONFIG.title)}</title>
    <link>${origin}</link>
    <description>${escapeXml(SITE_CONFIG.subtitle || SITE_CONFIG.bioDesc || SITE_CONFIG.title)}</description>
    <language>zh-CN</language>
    <atom:link href="${origin}/rss.xml" rel="self" type="application/rss+xml" />
${items
  .map(
    (item) => `    <item>
      <title>${escapeXml(item.title)}</title>
      <link>${escapeXml(item.link)}</link>
      <guid isPermaLink="true">${escapeXml(item.link)}</guid>
      <description>${escapeXml(item.description)}</description>
      <pubDate>${item.pubDate}</pubDate>
    </item>`
  )
  .join('\n')}
  </channel>
</rss>`;

  return new Response(xml, {
    status: 200,
    headers: {
      'Content-Type': 'application/rss+xml; charset=utf-8',
      'Cache-Control': 'public, max-age=3600',
    },
  });
};
