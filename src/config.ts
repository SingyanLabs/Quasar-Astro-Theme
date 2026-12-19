/**
 * Quasar v2.0.0 — Centralized Site Configuration
 * 站点核心配置文件：80% 以上的品牌、导航、3D 地球、相册与个人展示均可在此一站式定制。
 */

export const SITE_CONFIG = {
  // 站点基础元信息（用于浏览器标题、SEO Meta 与 RSS）
  title: 'Quasar Blog',
  logo: 'Quasar',
  subtitle: '🌌 灵感源于宇宙，稳健如大地',

  // 顶栏左侧品牌图标（内联 SVG，零额外网络请求）
  logoIconPath: `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 52 52" width="100%" height="100%">
  <defs>
    <radialGradient id="globeGradNav" cx="32%" cy="28%" r="72%">
      <stop offset="0%" stop-color="#60A5FA"/>
      <stop offset="50%" stop-color="#015EFB"/>
      <stop offset="100%" stop-color="#002D8B"/>
    </radialGradient>
    <linearGradient id="cyanNav" x1="0%" y1="0%" x2="100%" y2="100%">
      <stop offset="0%" stop-color="#00F2FE"/>
      <stop offset="100%" stop-color="#015EFB"/>
    </linearGradient>
  </defs>
  <g transform="translate(26, 26)">
    <circle cx="0" cy="0" r="18" fill="url(#globeGradNav)"/>
    <path d="M 0 -10 Q 0 0 -10 0 Q 0 0 0 10 Q 0 0 10 0 Q 0 0 0 -10 Z" fill="#FFFFFF" opacity="0.95"/>
    <path d="M 24 5 A 28 10 0 0 1 -24 5" transform="rotate(-28)" fill="none" stroke="url(#cyanNav)" stroke-width="4.5" stroke-linecap="round"/>
    <path d="M 10 10 L 20.5 20.5" stroke="url(#cyanNav)" stroke-width="4.0" stroke-linecap="round"/>
    <path d="M 10 10 L 20.5 20.5" stroke="#FFFFFF" stroke-width="1.5" stroke-linecap="round"/>
  </g>
</svg>`,

  // 站点头像与默认 Open Graph 分享图（替换为你自己的 public/images/avatar.webp）
  avatar: {
    src: '/pwa-512.png',
    alt: 'Quasar Profile',
  },

  // 全局主题强调色（控制开屏蓝色方块、阅读进度条、高亮交互等）
  themeColor: '#015EFB',

  // 异常页自定义文案
  notFoundMessage: '哎呀，你访问的星球似乎已经迷失在宇宙深处了...',
  forbiddenMessage: '访问被拒绝，此区域受到严密安全保护...',

  // 外链安全守卫弹窗文案配置
  externalGuard: {
    subtitle: 'OUTGOING REDIRECT',
    titlePrefix: '即将离开',
    description: '您点击的链接指向站外第三方页面，请注意账号与信息安全。',
    cancelText: '返回安全区',
    continueText: '继续访问',
  },

  // 首页左下角个人简介区
  bioHeader: 'Hello, Welcome to Quasar',
  bioTitle: '在星辰与代码之间，记录思考与生活',
  bioDesc:
    '基于 Astro v7 孤岛架构，融合 3D 生态地球、液态毛玻璃与原生 LaTeX 公式，让创作回归纯粹与流畅。',

  // 首页每日语录挂件（支持 "句子——作者" 或 "句子|作者" 格式）
  quotes: [
    '穿越逆境，直抵繁星。——Quasar',
    '保持热爱，奔赴山海。——Quasar',
    '于微尘处见星辰，于静默中听风声。——Quasar',
    'Simplicity is the ultimate sophistication.——Leonardo da Vinci',
  ],

  // 首页天气挂件按时段展示的问候语
  greetings: {
    morning: '早上好 ☀️',
    afternoon: '下午好 🌤️',
    evening: '晚上好 🌙',
    night: '夜深了，早点休息 🌌',
  },

  // 页脚版权与首页徽章标签
  copyRight: 'Quasar Theme',
  redStar1: 'Islands Architecture',
  redStar2: '3D WebGL Earth',
  redStar3: 'Zero-Dependency PWA',
};

// 顶部液态毛玻璃导航栏与系统提示配置
export const NAVBAR_CONFIG = {
  searchBox: '🔍 搜索文章、语阁、时刻与友链...',
  // 如需裁剪某个频道，直接从下方数组移除即可
  navItems: [
    { label: '文章', url: '/posts' },
    { label: '音乐', url: '/music' },
    { label: '相册', url: '/albums' },
    { label: '时刻', url: '/moments' },
    { label: '语阁', url: '/notes' },
    { label: '友链', url: '/friends' },
    { label: '关于', url: '/about' },
  ],
  perfWarning: '❗ 运转偶现波澜，已将动效轻轻收束',
  perfRestored: '✨ 微澜平息，完整动效将重新舒展',
  perfManualDegraded: '🎐 随心而静，已将动效轻轻收束',
  themeLight: '☀️ 日光漫入，明亮场景已就绪',
  themeDark: '🌑 夜幕低垂，暗黑场景已就绪',
  mobileMenuTitle: 'Quasar Menu',
  mobileLyricTitle: 'Lyric Card',
};

// 3D 生态地球渲染参数
export const EARTH_CONFIG = {
  // 初始镜头对焦经纬度（北纬、东经为正）
  focusLocation: {
    name: 'Greenwich',
    latitude: 51.4769,
    longitude: 0.0005,
  },
  rendering: {
    starsCount: 58000, // 星空背景粒子总数（低性能模式自动收敛至 4000）
    saturation: 0.88,  // 地球与大气饱和度系数
  },
};

// 文章页头部文案
export const POSTS_CONFIG = {
  nav: 'Posts',
  title: 'Quasar Posts',
  subtitle: '内置完整主题使用文档、架构解析与 LaTeX 数学公式演示。',
};

// 相册页配置（接入你自己的 Google Photos 共享相册 ID）
export const ALBUMS_CONFIG = {
  nav: 'Albums',
  title: 'Quasar Albums',
  subtitle: '光影流转之处，留存每一个值得回望的瞬间。',
  // 填入 Google Photos 公开分享链接末尾 ID（留空则展示空状态引导）
  googleSharedId: 'PtUsaMmHbd132Z749',
};

// 语阁（Notes）页头部文案
export const NOTES_CONFIG = {
  title: 'Quasar Notes',
  subtitle: '在星海般散落的句读之间，安放每一次灵光与共鸣。',
};

// 友链（Friends）与多星归结中转页（Relay）配置
export const FRIENDS_CONFIG = {
  title: 'Quasar Friends',
  subtitle: '穿过代码与网络的荒野，记录那些保有温度、真实与独立思考的个人站点。',
  relay: {
    text: '开往 · 友链接力计划',
    type: 'js' as 'js' | 'html',
    jsUrl: 'https://www.travellings.cn/assets/js/go.js',
    htmlUrl: 'https://www.travellings.cn/go.html',
    pageTitle: '正在接收下一个星系信号...',
    pageSubtitle: '随机拜访一位闪烁着思想温度的数字邻居',
  },
  exchange: {
    tag: '// EXCHANGE',
    title: '交换星系坐标？',
    description: '如果你也在数字荒野中营建着属于自己的独立星球，欢迎随时发送信号建立连接。',
    buttonText: '发送信号',
    link: 'mailto:hello@example.com',
  },
  siteInfoTag: '// 本站信息',
  siteInfo: {
    url: 'example.com',
    avatar: '/pwa-192.png',
  },
};

// 关于页（About）六大叙事章节配置
export const ABOUT_CONFIG = {
  name: 'Quasar',
  manifesto: '在宇宙的尺度里保持谦逊，在代码的细节中追求极致。',

  // 第一章：六维能力雷达图
  skills: [
    { title: 'Architecture', sub: '架构设计' },
    { title: 'Performance', sub: '性能工程' },
    { title: 'Aesthetics', sub: '视觉审美' },
    { title: 'Typography', sub: '排版细节' },
    { title: 'Accessibility', sub: '无障碍' },
    { title: 'Craft', sub: '打磨精神' },
  ],

  // 第二章：可拖拽灵感标签矩阵
  mosaicHeader: {
    title: 'Vibe Check · 主题特征切片',
    subtitle: '关于 Quasar 2.0 的设计理念与技术偏好。',
  },
  mosaicMatrix: [
    { title: '🚀 Astro v7', tag: 'Framework', rotate: '-3deg' },
    { title: '🏝️ Islands', tag: 'Architecture', rotate: '4deg' },
    { title: '🌍 WebGL Earth', tag: 'Three.js', rotate: '-4deg' },
    { title: '📐 KaTeX Math', tag: 'Markdown', rotate: '5deg' },
    { title: '💎 Liquid Glass', tag: 'Visual', rotate: '-2deg' },
    { title: '🎵 CC0 Audio', tag: 'Music Room', rotate: '3deg' },
    { title: '🛰️ Offline PWA', tag: 'Resilience', rotate: '-5deg' },
    { title: '⚡ Lighthouse 100', tag: 'Speed', rotate: '2deg' },
  ],

  // 第三章：核心支柱卡片
  deepDives: {
    sectionHeader: 'Core Pillars · 主题底层设计支柱',
    sectionSub: '在不牺牲视觉表达与动画质感的前提下，把性能与可维护性做到极致。',
    pillars: [
      {
        title: '就近自治的孤岛架构',
        desc: '告别庞杂的全局脚本与框架运行时。每个交互模块都在 src/islands/ 下独立维护模板、样式与按需水合引擎，切页自动回收副作用。',
      },
      {
        title: '克制而通透的视觉秩序',
        desc: '深浅双模式无缝切换，黑曜石液态毛玻璃与流畅的 View Transitions 相互呼应，让内容阅读与空间感达成自然平衡。',
      },
      {
        title: '面向真实网络的工程韧性',
        desc: '从程序化蓝星着色器底纹到中英文字体分离加载，从离线拾星小游戏到单文件抗压 403 页面，每一处细节都为真实访问体验服务。',
      },
    ],
  },

  // 第四章：机械翻页时间沙盒倒计时
  retirement: {
    title: 'Time Sandbox · 时间刻度',
    subtitle: '不急不躁，在机械翻页的律动中记录每一个值得铭记的里程碑。',
    leftTitle: 'Time Sandbox / 时间沙盒',
    description: '你可以在 src/config.ts 中自由设定起始日期与目标日期，用于建站纪念、项目里程碑或个人时间倒数。',
    startDate: '2024-01-01T00:00:00',
    targetDate: '2035-01-01T00:00:00',
    clockCaption: 'MECHANICAL FLIP TICKER · 听，时间落下的声音',
    labels: {
      year: 'Years Left / 剩余年岁',
      month: 'Months Left / 剩余月份',
      day: 'Days Left / 剩余天数',
    },
  },

  // 第五章：双卡技术栈展台
  techStack: {
    title: 'Digital Construction · 技术选型',
    subtitle: '以轻量、现代的 Web 标准技术栈，支撑流畅的内容创作与交互体验。',
    leftCard: {
      tag: 'FRAMEWORK',
      title: 'Astro v7',
      subTitle: '静态优先框架',
      framework: 'Astro · 同构孤岛架构',
      question: '为什么选择 Astro？',
      contentLines: [
        '博客不该被沉重的前端运行时拖累。Astro 让绝大多数页面以纯 HTML 极速直出，仅在需要交互的瞬间按需激活对应孤岛。',
      ],
    },
    rightCard: {
      tag: 'GRAPHICS & MOTION',
      title: 'Three.js + GSAP',
      subTitle: '图形与动效引擎',
      framework: '按需分包 · 帧率自适应',
      question: '如何兼顾酷炫与性能？',
      contentLines: [
        '通过精准代码分包、开屏揭幕同步挂载与帧率守护降级机制，让 3D 地球与电影级动效在桌面端与移动端都能保持轻盈顺滑。',
      ],
    },
  },

  // 第六章：联系方式与赞赏卡片
  contact: {
    title: 'Connect · 保持联系',
    subtitle: '欢迎在 GitHub 提交 Issue、PR 或分享你基于 Quasar 搭建的独立博客。',
    wechatRewardImg: '', // 留空自动展示优雅占位；如需启用可填 "/images/reward.webp"
    links: [
      {
        name: 'GitHub',
        url: 'https://github.com/SingyanLabs/Quasar-Astro-Theme',
        iconSvg: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M9 19c-5 1.5-5-2.5-7-3m14 6v-3.87a3.37 3.37 0 0 0-.94-2.61c3.14-.35 6.44-1.54 6.44-7A5.44 5.44 0 0 0 20 4.77 5.07 5.07 0 0 0 19.91 1S18.73.65 16 2.48a13.38 13.38 0 0 0-7 0C6.27.65 5.09 1 5.09 1A5.07 5.07 0 0 0 5 4.77a5.44 5.44 0 0 0-1.5 3.78c0 5.42 3.3 6.61 6.44 7A3.37 3.37 0 0 0 9 18.13V22"></path></svg>`,
      },
      {
        name: 'Astro',
        url: 'https://astro.build',
        iconSvg: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="10"></circle><path d="M12 6l4 10-4-2-4 2 4-10z"></path></svg>`,
      },
      {
        name: 'Email',
        url: 'mailto:hello@example.com',
        iconSvg: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M4 4h16c1.1 0 2 .9 2 2v12c0 1.1-.9 2-2 2H4c-1.1 0-2-.9-2-2V6c0-1.1.9-2 2-2z"></path><polyline points="22,6 12,13 2,6"></polyline></svg>`,
      },
    ],
  },

  // 关于页底部悬浮 Dock 快速锚点
  dockLabels: [
    { label: '能力雷达', target: '0' },
    { label: '特征切片', target: '1' },
    { label: '设计支柱', target: '2' },
    { label: '时间刻度', target: '3' },
    { label: '技术选型', target: '4' },
    { label: '保持联系', target: '5' },
  ],
};

// Cloudflare R2 存储桶根目录落地页配置（由 scripts/sync-r2.mjs 构建时自动生成并上传为 index.html）
export const BUCKET_CONFIG = {
  pageTitle: 'Edge Node | Quasar Blog',
  tag: 'QUASAR · EDGE NODE',
  title: '星轨之外，静默流转',
  subtitle: '此域仅用于边缘分发，暂不提供公开浏览。',
  actionText: '前往 Quasar Blog',
  actionUrl: 'https://example.com/',
};

// 开屏字母弹跳动画配置
export const INTRO_CONFIG = {
  enabled: true,
  word: 'Quasar',
  dotColor: '',
  bgColor: '#030303',
  bounce1Index: 2,
  bounce2Index: 5,
  stemIndex: 1,
};

// 站点自定义 SEO Meta 与站长验证文件配置
export const SEO_CONFIG = {
  metaTags: [],
  verifyFiles: [],
};
