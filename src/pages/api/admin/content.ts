// src/pages/api/admin/content.ts — 全站内容 CRUD 接口（posts / moments / notes / music / friends / config）
import type { APIRoute } from 'astro';
import { jsonResponse, recordAuditEvent, requireAdminSession } from '../../../lib/admin-auth';
import {
  deleteContentFile,
  isValidCollection,
  listCollectionFiles,
  readContentFile,
  saveContentFile,
} from '../../../lib/admin-storage';

export const prerender = false;

export const GET: APIRoute = async ({ request, locals }) => {
  const auth = await requireAdminSession(request, locals);
  if ('response' in auth) return auth.response;

  const url = new URL(request.url);
  const collection = url.searchParams.get('collection') || '';
  const file = url.searchParams.get('file') || '';

  if (!isValidCollection(collection)) {
    return jsonResponse({ error: '不支持的内容集合' }, 400);
  }

  try {
    if (collection === 'config' || file) {
      const data = await readContentFile(auth.runtime, collection, file || undefined);
      return jsonResponse({ item: data, storageMode: auth.runtime.storageMode });
    }
    const items = await listCollectionFiles(auth.runtime, collection);
    return jsonResponse({ items, storageMode: auth.runtime.storageMode });
  } catch (err: any) {
    return jsonResponse({ error: err?.message || '读取内容失败' }, 500);
  }
};

export const PUT: APIRoute = async ({ request, locals }) => {
  const auth = await requireAdminSession(request, locals);
  if ('response' in auth) return auth.response;

  let body: {
    collection?: string;
    file?: string;
    content?: string;
    sha?: string;
    message?: string;
  } = {};

  try {
    body = await request.json();
  } catch {
    return jsonResponse({ error: '无效的 JSON 请求体' }, 400);
  }

  const collection = String(body.collection || '');
  if (!isValidCollection(collection)) {
    return jsonResponse({ error: '不支持的内容集合' }, 400);
  }
  if (typeof body.content !== 'string') {
    return jsonResponse({ error: '内容不能为空' }, 400);
  }

  try {
    const saved = await saveContentFile(
      auth.runtime,
      collection,
      body.file,
      body.content,
      body.sha,
      body.message
    );
    return jsonResponse({
      ok: true,
      ...saved,
      storageMode: auth.runtime.storageMode,
    });
  } catch (err: any) {
    return jsonResponse({ error: err?.message || '保存失败' }, 500);
  }
};

export const DELETE: APIRoute = async ({ request, locals }) => {
  const auth = await requireAdminSession(request, locals);
  if ('response' in auth) return auth.response;

  let body: { collection?: string; file?: string; sha?: string } = {};
  try {
    body = await request.json();
  } catch {
    return jsonResponse({ error: '无效的 JSON 请求体' }, 400);
  }

  const collection = String(body.collection || '');
  if (!isValidCollection(collection)) {
    return jsonResponse({ error: '不支持的内容集合' }, 400);
  }

  try {
    await deleteContentFile(auth.runtime, collection, String(body.file || ''), body.sha);
    return jsonResponse({ ok: true });
  } catch (err: any) {
    return jsonResponse({ error: err?.message || '删除失败' }, 500);
  }
};
