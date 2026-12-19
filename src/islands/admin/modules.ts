// src/islands/admin/modules.ts — 后台群岛模块注册表与独立路由映射
export type AdminModuleId =
  | 'overview'
  | 'security'
  | 'posts'
  | 'moments'
  | 'notes'
  | 'music'
  | 'friends'
  | 'config'
  | 'media'
  | 'settings';

export interface AdminModuleDef {
  id: AdminModuleId;
  route: string;
  label: string;
  title: string;
  island: 'overview' | 'security' | 'editor' | 'media' | 'settings';
}

export const ADMIN_MODULES: AdminModuleDef[] = [
  { id: 'overview', route: '/admin/overview', label: '概览与系统', title: '概览与系统', island: 'overview' },
  { id: 'security', route: '/admin/security', label: '安全态势 Security', title: '安全态势 · Security Center', island: 'security' },
  { id: 'posts', route: '/admin/posts', label: '文章 Posts', title: '文章管理 · Posts', island: 'editor' },
  { id: 'moments', route: '/admin/moments', label: '时刻 Moments', title: '时刻管理 · Moments', island: 'editor' },
  { id: 'notes', route: '/admin/notes', label: '语阁 Notes', title: '语阁管理 · Notes', island: 'editor' },
  { id: 'music', route: '/admin/music', label: '音乐 Music', title: '音乐管理 · Music', island: 'editor' },
  { id: 'friends', route: '/admin/friends', label: '友链 Friends', title: '友链管理 · Friends', island: 'editor' },
  { id: 'config', route: '/admin/config', label: '站点配置 config.ts', title: '站点配置 · src/config.ts', island: 'editor' },
  { id: 'media', route: '/admin/media', label: '媒体库', title: '媒体库', island: 'media' },
  { id: 'settings', route: '/admin/settings', label: '后台设置 Settings', title: '后台设置 · Preferences', island: 'settings' },
];

export const ADMIN_MODULE_MAP = new Map<string, AdminModuleDef>(ADMIN_MODULES.map((m) => [m.id, m]));

export function isValidAdminModule(raw: string | undefined): raw is AdminModuleId {
  return Boolean(raw && ADMIN_MODULE_MAP.has(raw));
}
