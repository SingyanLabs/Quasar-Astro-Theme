// src/lib/admin-storage.ts — 双模内容存储适配器（GitHub Contents API 与路径校验已下沉至 src/rescript/* 强类型 ReScript 核心）
import { DEMO_READONLY_ERROR_MSG, type AdminRuntime } from './admin-auth';
import * as AdminGuard from '../rescript/AdminGuard.res.mjs';
import * as AdminGitHub from '../rescript/AdminGitHub.res.mjs';

export type AdminCollection = 'posts' | 'moments' | 'notes' | 'music' | 'friends' | 'config';

export interface ContentFileMeta {
  name: string;
  path: string;
  size: number;
  sha?: string;
}

export interface ContentFileData extends ContentFileMeta {
  content: string;
}

export function isValidCollection(name: string): name is AdminCollection {
  return AdminGuard.isValidCollection(String(name || ''));
}

export function sanitizeFileName(raw: string): string | null {
  return AdminGuard.sanitizeFileName(String(raw || ''));
}

function getRepoPath(collection: AdminCollection, fileName?: string): string {
  if (collection === 'config') return 'src/config.ts';
  return fileName ? `src/content/${collection}/${fileName}` : `src/content/${collection}`;
}

function toGitHubConfig(runtime: AdminRuntime) {
  return {
    token: runtime.config.githubToken,
    repo: runtime.config.githubRepo,
    branch: runtime.config.githubBranch,
  };
}


// 编译期打包的只读内容快照（用于 Cloudflare Workers 无 GITHUB_TOKEN 时的只读演示后台浏览）
const BUNDLED_CONTENT_LOADERS = import.meta.glob<string>(
  [
    '../content/posts/*.{md,mdx}',
    '../content/moments/*.{md,mdx}',
    '../content/notes/*.{md,mdx}',
    '../content/music/*.{md,mdx}',
    '../content/friends/*.{md,mdx}',
    '../config.ts',
  ],
  { query: '?raw', import: 'default' }
);

function listBundledCollectionFiles(collection: AdminCollection): ContentFileMeta[] {
  if (collection === 'config') {
    return [{ name: 'config.ts', path: 'src/config.ts', size: 0 }];
  }
  const prefix = `../content/${collection}/`;
  const files: ContentFileMeta[] = [];
  for (const key of Object.keys(BUNDLED_CONTENT_LOADERS)) {
    if (!key.startsWith(prefix)) continue;
    const name = key.slice(prefix.length);
    if (!/\.(md|mdx)$/i.test(name)) continue;
    files.push({
      name,
      path: `src/content/${collection}/${name}`,
      size: 0,
    });
  }
  return files.sort((a, b) => b.name.localeCompare(a.name, 'zh-CN'));
}

async function readBundledContentFile(
  collection: AdminCollection,
  safeName: string
): Promise<ContentFileData | null> {
  const key = collection === 'config' ? '../config.ts' : `../content/${collection}/${safeName}`;
  const loader = BUNDLED_CONTENT_LOADERS[key];
  if (!loader) return null;
  const content = await loader();
  return {
    name: safeName,
    path: getRepoPath(collection, safeName),
    size: new TextEncoder().encode(content).byteLength,
    content,
  };
}

async function getNodeFs() {
  const fs = await import('node:fs/promises');
  const path = await import('node:path');
  return { fs, path };
}

export async function listCollectionFiles(
  runtime: AdminRuntime,
  collection: AdminCollection
): Promise<ContentFileMeta[]> {
  if (collection === 'config') {
    return [{ name: 'config.ts', path: 'src/config.ts', size: 0 }];
  }

  const repoPath = getRepoPath(collection);

  if (runtime.storageMode === 'github') {
    return AdminGitHub.listCollection(toGitHubConfig(runtime), repoPath);
  }

  if (runtime.platform === 'cloudflare' || runtime.demoReadOnly) {
    return listBundledCollectionFiles(collection);
  }

  const { fs, path } = await getNodeFs();
  const dir = path.resolve(process.cwd(), repoPath);
  try {
    const entries = await fs.readdir(dir, { withFileTypes: true });
    const files: ContentFileMeta[] = [];
    for (const ent of entries) {
      if (!ent.isFile() || !/\.(md|mdx)$/i.test(ent.name)) continue;
      const full = path.join(dir, ent.name);
      const stat = await fs.stat(full);
      files.push({
        name: ent.name,
        path: `${repoPath}/${ent.name}`,
        size: stat.size,
      });
    }
    return files.sort((a, b) => b.name.localeCompare(a.name, 'zh-CN'));
  } catch {
    return [];
  }
}

export async function readContentFile(
  runtime: AdminRuntime,
  collection: AdminCollection,
  fileName?: string
): Promise<ContentFileData> {
  const safeName = collection === 'config' ? 'config.ts' : sanitizeFileName(fileName || '');
  if (!safeName) throw new Error('无效的文件名（必须为 .md 或 .mdx）');

  const repoPath = getRepoPath(collection, safeName);

  if (runtime.storageMode === 'github') {
    return AdminGitHub.readFile(toGitHubConfig(runtime), repoPath, safeName);
  }

  if (runtime.platform === 'cloudflare' || runtime.demoReadOnly) {
    const bundled = await readBundledContentFile(collection, safeName);
    if (bundled) return bundled;
    throw new Error('未找到对应的演示内容文件');
  }

  const { fs, path } = await getNodeFs();
  const root = process.cwd();
  const full = path.resolve(root, repoPath);
  if (!full.startsWith(root)) throw new Error('非法文件路径');
  const content = await fs.readFile(full, 'utf-8');
  const stat = await fs.stat(full);
  return {
    name: safeName,
    path: repoPath,
    size: stat.size,
    content,
  };
}

export async function saveContentFile(
  runtime: AdminRuntime,
  collection: AdminCollection,
  fileName: string | undefined,
  content: string,
  sha?: string,
  commitMessage?: string
): Promise<{ path: string; sha?: string }> {
  if (runtime.demoReadOnly) {
    throw new Error(DEMO_READONLY_ERROR_MSG);
  }
  const safeName = collection === 'config' ? 'config.ts' : sanitizeFileName(fileName || '');
  if (!safeName) throw new Error('无效的文件名（必须为 .md 或 .mdx，且不含路径符）');

  const repoPath = getRepoPath(collection, safeName);

  if (runtime.storageMode === 'github') {
    return AdminGitHub.saveFile(toGitHubConfig(runtime), repoPath, content, sha, commitMessage);
  }

  const { fs, path } = await getNodeFs();
  const root = process.cwd();
  const full = path.resolve(root, repoPath);
  if (!full.startsWith(root)) throw new Error('非法文件路径');
  await fs.mkdir(path.dirname(full), { recursive: true });
  await fs.writeFile(full, content, 'utf-8');
  return { path: repoPath };
}

export async function deleteContentFile(
  runtime: AdminRuntime,
  collection: AdminCollection,
  fileName: string,
  sha?: string
): Promise<void> {
  if (runtime.demoReadOnly) {
    throw new Error(DEMO_READONLY_ERROR_MSG);
  }
  if (collection === 'config') throw new Error('不允许删除站点配置文件');
  const safeName = sanitizeFileName(fileName);
  if (!safeName) throw new Error('无效的文件名');

  const repoPath = getRepoPath(collection, safeName);

  if (runtime.storageMode === 'github') {
    await AdminGitHub.deleteFile(toGitHubConfig(runtime), repoPath, sha);
    return;
  }

  const { fs, path } = await getNodeFs();
  const root = process.cwd();
  const full = path.resolve(root, repoPath);
  if (!full.startsWith(root)) throw new Error('非法文件路径');
  await fs.unlink(full);
}
