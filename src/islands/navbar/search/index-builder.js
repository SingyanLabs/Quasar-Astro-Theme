// 构建全站搜索索引（构建时执行）
export function cleanMdContent(md = '') {
  return md
    .replace(/---[\s\S]*?---/g, '')
    .replace(/^\s*(import|export)\s+.*$/gm, '')
    .replace(/<!--[\s\S]*?-->/g, '')
    .replace(/\{\/\*[\s\S]*?\*\/\}/g, '')
    .replace(/```[\s\S]*?```/g, '')
    .replace(/<[^>]+>/g, '')
    .replace(/`([^`]+)`/g, '$1')
    .replace(/!\[.*?\]\(.*?\)/g, '')
    .replace(/\[(.*?)\]\(.*?\)/g, '$1')
    .replace(/[#*`_~>-]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

export function buildSearchIndex() {
  const searchIndex = [];
  try {
    const rawMdModules = import.meta.glob(['/src/pages/**/*.{md,mdx}', '/src/content/**/*.{md,mdx}'], {
      query: '?raw',
      import: 'default',
      eager: true,
    });
    const parsedMdModules = import.meta.glob(['/src/pages/**/*.{md,mdx}', '/src/content/**/*.{md,mdx}'], {
      eager: true,
    });

    Object.keys(rawMdModules).forEach((filePath) => {
      if (filePath.includes('/albums/') || filePath.includes('/friends') || filePath.includes('/links')) return;

      const rawContent = rawMdModules[filePath] || '';
      const fm = parsedMdModules[filePath]?.frontmatter || {};
      let collection = 'posts';
      let slug = '';

      if (filePath.includes('/src/content/')) {
        const parts = filePath.split('/src/content/')[1].replace(/\.(md|mdx)$/, '').split('/');
        collection = parts[0];
        slug = fm.slug || parts.slice(1).join('/');
      } else if (filePath.includes('/src/pages/')) {
        const parts = filePath.split('/src/pages/')[1].replace(/\.(md|mdx)$/, '').split('/');
        collection = parts[0];
        slug = parts.slice(1).join('/');
      }

      if (slug.endsWith('/index')) slug = slug.slice(0, -6);
      const cleanSlug = slug.replace(/^(music|moments)\//, '');
      const filename = filePath.split('/').pop()?.replace(/\.(md|mdx)$/, '') || '文档';
      const title = fm.title || fm.songTitle || filename;

      if (
        title === '友情链接' ||
        title === 'Friends' ||
        title === 'Links' ||
        fm.type === 'friends' ||
        collection === 'friends'
      ) return;

      let url = fm.permalink || fm.url || fm.link;
      if (!url) {
        if (collection === 'posts') url = `/posts/${cleanSlug}`;
        else if (collection === 'moments' || filePath.includes('/moments')) url = cleanSlug ? `/moments/${encodeURIComponent(cleanSlug)}` : '/moments';
        else if (collection === 'music' || filePath.includes('/music')) url = cleanSlug ? `/music#${cleanSlug}` : '/music';
        else url = `/${collection}/${cleanSlug}`.replace(/\/+/g, '/');
      }
      if (url && !url.startsWith('/')) url = '/' + url;

      let type = fm.type;
      if (!type) {
        if (filePath.includes('/music') || collection === 'music') type = '音乐';
        else if (filePath.includes('/moments') || collection === 'moments') type = '时刻';
        else if (filePath.includes('/notes') || collection === 'notes') type = '语阁';
        else type = '文章';
      }

      const extra = [fm.artist, fm.album, fm.subtitle, fm.description, fm.excerpt].filter(Boolean).join(' ');
      searchIndex.push({
        title,
        url,
        type,
        tags: Array.isArray(fm.tags) ? fm.tags : [],
        content: `${cleanMdContent(rawContent)} ${extra}`.trim(),
        description: fm.description || fm.subtitle || fm.artist || '',
        rawId: cleanSlug || title,
      });
    });
  } catch (e) {
    console.error('[SearchIndex] Build failed:', e);
  }
  return searchIndex;
}
