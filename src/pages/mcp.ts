// src/pages/mcp.ts — 只读公开博客 MCP Server（Streamable HTTP · JSON-RPC 2.0 · 内置限流与草稿过滤）
import type { APIRoute } from 'astro';
import { getCollection } from 'astro:content';
import { SITE_CONFIG } from '../config';
import { getClientIp } from '../lib/admin-auth';

export const prerender = false;

const PROTOCOL_VERSION = '2025-06-18';
const MAX_BODY_BYTES = 16 * 1024;
const RL_WINDOW_MS = 60_000;
const RL_MAX_REQUESTS = 60;

const mcpRateMap = new Map<string, { count: number; resetAt: number }>();

function checkMcpRateLimit(ip: string): boolean {
  const now = Date.now();
  const entry = mcpRateMap.get(ip);
  if (!entry || entry.resetAt <= now) {
    if (mcpRateMap.size > 500) mcpRateMap.clear();
    mcpRateMap.set(ip, { count: 1, resetAt: now + RL_WINDOW_MS });
    return true;
  }
  if (entry.count >= RL_MAX_REQUESTS) return false;
  entry.count += 1;
  return true;
}

const CORS_HEADERS: Record<string, string> = {
  'access-control-allow-origin': '*',
  'access-control-allow-methods': 'GET, POST, OPTIONS',
  'access-control-allow-headers': 'Content-Type, Accept, Mcp-Session-Id, MCP-Protocol-Version',
  'cross-origin-resource-policy': 'cross-origin',
  'x-content-type-options': 'nosniff',
  'cache-control': 'no-store',
};

const MCP_TOOLS = [
  {
    name: 'list_posts',
    description: 'List published blog posts with title, slug, date, category, tags, and URL.',
    inputSchema: {
      type: 'object',
      properties: {
        limit: { type: 'integer', minimum: 1, maximum: 50, description: 'Maximum number of posts to return (default 15).' },
        tag: { type: 'string', description: 'Optional tag filter (case-insensitive).' },
      },
      additionalProperties: false,
    },
  },
  {
    name: 'get_post',
    description: 'Read the full Markdown content and metadata of a single published blog post by slug.',
    inputSchema: {
      type: 'object',
      properties: {
        slug: { type: 'string', description: 'The post slug/id returned by list_posts or search_blog.' },
      },
      required: ['slug'],
      additionalProperties: false,
    },
  },
  {
    name: 'search_blog',
    description: 'Search across published blog posts, notes (语阁), and moments (动态) by keyword.',
    inputSchema: {
      type: 'object',
      properties: {
        query: { type: 'string', description: 'Keyword to search for.' },
        limit: { type: 'integer', minimum: 1, maximum: 30, description: 'Maximum matches to return (default 10).' },
      },
      required: ['query'],
      additionalProperties: false,
    },
  },
  {
    name: 'get_site_info',
    description: 'Return public blog metadata, navigation routes, RSS feed, and privacy policy URLs.',
    inputSchema: {
      type: 'object',
      properties: {},
      additionalProperties: false,
    },
  },
];

function buildServerCard(origin: string) {
  const siteTitle = SITE_CONFIG.title || 'Quasar Blog';
  const serverSlug = `${(SITE_CONFIG.logo || 'quasar').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'quasar'}-blog-mcp`;
  return {
    $schema: 'https://static.modelcontextprotocol.io/schemas/mcp-server-card/v1.json',
    version: '1.0',
    protocolVersion: PROTOCOL_VERSION,
    serverInfo: {
      name: serverSlug,
      title: `${siteTitle} MCP Server`,
      version: '2.0.0',
      description: `Read-only Model Context Protocol server for browsing and searching public articles, notes, and moments on ${siteTitle}.`,
    },
    transport: {
      type: 'streamable-http',
      endpoint: '/mcp',
    },
    authentication: {
      required: false,
    },
    capabilities: {
      tools: {},
      resources: {},
    },
    tools: MCP_TOOLS,
    links: {
      homepage: origin || '/',
      rss: `${origin}/rss.xml`,
      privacy: `${origin}/privacy`,
    },
  };
}

function rpcOk(id: string | number | null, result: unknown): Response {
  return new Response(JSON.stringify({ jsonrpc: '2.0', id, result }), {
    status: 200,
    headers: { ...CORS_HEADERS, 'content-type': 'application/json; charset=utf-8' },
  });
}

function rpcError(id: string | number | null, code: number, message: string, httpStatus = 200): Response {
  return new Response(JSON.stringify({ jsonrpc: '2.0', id, error: { code, message } }), {
    status: httpStatus,
    headers: { ...CORS_HEADERS, 'content-type': 'application/json; charset=utf-8' },
  });
}

async function runTool(name: string, args: Record<string, any>, origin: string) {
  if (name === 'get_site_info') {
    return {
      title: SITE_CONFIG.title,
      logo: SITE_CONFIG.logo,
      subtitle: SITE_CONFIG.subtitle,
      bioHeader: SITE_CONFIG.bioHeader,
      bioTitle: SITE_CONFIG.bioTitle,
      bioDesc: SITE_CONFIG.bioDesc,
      routes: {
        home: `${origin}/`,
        posts: `${origin}/posts`,
        notes: `${origin}/notes`,
        moments: `${origin}/moments`,
        about: `${origin}/about`,
        privacy: `${origin}/privacy`,
        rss: `${origin}/rss.xml`,
        mcp: `${origin}/mcp`,
      },
    };
  }

  if (name === 'list_posts') {
    const limit = Math.min(50, Math.max(1, Number(args?.limit) || 15));
    const tagFilter = typeof args?.tag === 'string' ? args.tag.trim().toLowerCase() : '';
    const posts = (await getCollection('posts'))
      .filter((p) => !p.data.draft)
      .filter((p) => !tagFilter || (p.data.tags || []).some((t) => t.toLowerCase() === tagFilter))
      .sort((a, b) => {
        const ta = a.data.pubDate ? new Date(a.data.pubDate).getTime() : 0;
        const tb = b.data.pubDate ? new Date(b.data.pubDate).getTime() : 0;
        return tb - ta;
      })
      .slice(0, limit);

    return {
      totalReturned: posts.length,
      posts: posts.map((p) => ({
        slug: p.id,
        title: p.data.title,
        subtitle: p.data.subtitle || '',
        description: p.data.description || '',
        pubDate: p.data.pubDate ? new Date(p.data.pubDate).toISOString().slice(0, 10) : null,
        category: p.data.category || 'Uncategorized',
        tags: p.data.tags || [],
        url: `${origin}/posts/${encodeURIComponent(p.id)}`,
      })),
    };
  }

  if (name === 'get_post') {
    const slug = typeof args?.slug === 'string' ? args.slug.trim() : '';
    if (!slug) throw new Error('Missing required parameter: slug');
    const posts = (await getCollection('posts')).filter((p) => !p.data.draft);
    const match = posts.find((p) => p.id === slug || p.id.replace(/\.mdx?$/i, '') === slug);
    if (!match) return { found: false, slug };
    return {
      found: true,
      slug: match.id,
      title: match.data.title,
      subtitle: match.data.subtitle || '',
      description: match.data.description || '',
      pubDate: match.data.pubDate ? new Date(match.data.pubDate).toISOString().slice(0, 10) : null,
      category: match.data.category || 'Uncategorized',
      tags: match.data.tags || [],
      url: `${origin}/posts/${encodeURIComponent(match.id)}`,
      markdown: String(match.body || '').slice(0, 24000),
    };
  }

  if (name === 'search_blog') {
    const q = typeof args?.query === 'string' ? args.query.trim().toLowerCase() : '';
    if (!q) throw new Error('Missing required parameter: query');
    const limit = Math.min(30, Math.max(1, Number(args?.limit) || 10));

    const [posts, notes, moments] = await Promise.all([
      getCollection('posts').catch(() => []),
      getCollection('notes').catch(() => []),
      getCollection('moments').catch(() => []),
    ]);

    const hits: Array<Record<string, unknown>> = [];

    for (const p of posts) {
      if (p.data.draft) continue;
      const hay = `${p.data.title} ${p.data.subtitle || ''} ${p.data.description || ''} ${(p.data.tags || []).join(' ')} ${p.body || ''}`.toLowerCase();
      if (hay.includes(q)) {
        hits.push({
          type: 'post',
          slug: p.id,
          title: p.data.title,
          excerpt: (p.data.description || p.data.subtitle || String(p.body || '').slice(0, 140)).trim(),
          url: `${origin}/posts/${encodeURIComponent(p.id)}`,
        });
      }
    }

    for (const n of notes) {
      const hay = `${n.data.title || ''} ${n.data.author || ''} ${n.data.quote || ''} ${n.body || ''}`.toLowerCase();
      if (hay.includes(q)) {
        hits.push({
          type: 'note',
          slug: n.id,
          title: n.data.title || n.id,
          author: n.data.author || '',
          excerpt: (n.data.quote || String(n.body || '').slice(0, 140)).trim(),
          url: `${origin}/notes/${encodeURIComponent(n.id)}`,
        });
      }
    }

    for (const m of moments) {
      const hay = `${m.data.title} ${m.data.subtitle} ${m.data.location || ''} ${m.body || ''}`.toLowerCase();
      if (hay.includes(q)) {
        hits.push({
          type: 'moment',
          slug: m.id,
          title: m.data.title,
          time: m.data.time,
          excerpt: (m.data.subtitle || String(m.body || '').slice(0, 140)).trim(),
          url: `${origin}/moments/${encodeURIComponent(m.id)}`,
        });
      }
    }

    return {
      query: q,
      totalMatches: hits.length,
      results: hits.slice(0, limit),
    };
  }

  throw new Error(`Unknown tool: ${name}`);
}

export const OPTIONS: APIRoute = async () => {
  return new Response(null, { status: 204, headers: CORS_HEADERS });
};

export const GET: APIRoute = async ({ url }) => {
  return new Response(JSON.stringify(buildServerCard(url.origin), null, 2), {
    status: 200,
    headers: { ...CORS_HEADERS, 'content-type': 'application/json; charset=utf-8' },
  });
};

export const POST: APIRoute = async ({ request, url }) => {
  const ip = getClientIp(request);
  if (!checkMcpRateLimit(ip)) {
    return rpcError(null, -32000, 'Rate limit exceeded. Please retry later.', 429);
  }

  const contentLength = Number(request.headers.get('content-length') || 0);
  if (contentLength > MAX_BODY_BYTES) {
    return rpcError(null, -32600, 'Payload too large.', 413);
  }

  let body: any;
  try {
    const raw = await request.text();
    if (raw.length > MAX_BODY_BYTES) {
      return rpcError(null, -32600, 'Payload too large.', 413);
    }
    body = JSON.parse(raw);
  } catch {
    return rpcError(null, -32700, 'Parse error: invalid JSON.', 400);
  }

  if (!body || typeof body !== 'object' || body.jsonrpc !== '2.0' || typeof body.method !== 'string') {
    return rpcError(body?.id ?? null, -32600, 'Invalid JSON-RPC 2.0 request.', 400);
  }

  const id = body.id !== undefined ? body.id : null;
  const method = body.method;
  const params = body.params && typeof body.params === 'object' ? body.params : {};

  if (method === 'notifications/initialized' || method.startsWith('notifications/')) {
    return new Response(null, { status: 202, headers: CORS_HEADERS });
  }

  if (method === 'ping') {
    return rpcOk(id, {});
  }

  if (method === 'initialize') {
    return rpcOk(id, {
      protocolVersion: PROTOCOL_VERSION,
      capabilities: {
        tools: {},
        resources: {},
      },
      serverInfo: {
        name: `${(SITE_CONFIG.logo || 'quasar').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'quasar'}-blog-mcp`,
        title: `${SITE_CONFIG.title || 'Quasar Blog'} MCP Server`,
        version: '2.0.0',
      },
    });
  }

  if (method === 'tools/list') {
    return rpcOk(id, { tools: MCP_TOOLS });
  }

  if (method === 'resources/list') {
    return rpcOk(id, {
      resources: [
        {
          uri: 'mcp://server-card.json',
          name: 'MCP Server Card',
          description: 'Static discovery metadata for this MCP server.',
          mimeType: 'application/json',
        },
      ],
    });
  }

  if (method === 'resources/read') {
    if (params.uri === 'mcp://server-card.json') {
      return rpcOk(id, {
        contents: [
          {
            uri: 'mcp://server-card.json',
            mimeType: 'application/json',
            text: JSON.stringify(buildServerCard(url.origin), null, 2),
          },
        ],
      });
    }
    return rpcError(id, -32602, `Unknown resource URI: ${String(params.uri || '')}`);
  }

  if (method === 'tools/call') {
    const toolName = typeof params.name === 'string' ? params.name : '';
    const toolArgs = params.arguments && typeof params.arguments === 'object' ? params.arguments : {};
    try {
      const output = await runTool(toolName, toolArgs, url.origin);
      return rpcOk(id, {
        content: [{ type: 'text', text: JSON.stringify(output, null, 2) }],
      });
    } catch (err: any) {
      return rpcOk(id, {
        isError: true,
        content: [{ type: 'text', text: String(err?.message || 'Tool execution failed') }],
      });
    }
  }

  return rpcError(id, -32601, `Method not found: ${method}`);
};
