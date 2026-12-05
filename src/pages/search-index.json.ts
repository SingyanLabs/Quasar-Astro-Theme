import type { APIRoute } from 'astro';
import { buildSearchIndex } from '../islands/navbar/search/index-builder.js';

export const prerender = true;

export const GET: APIRoute = () => {
  const index = buildSearchIndex();
  return new Response(JSON.stringify(index), {
    status: 200,
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': 'public, max-age=3600, stale-while-revalidate=86400',
    },
  });
};
