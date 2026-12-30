import { ArrowDown, ArrowRight, Binary, Braces, Calculator, ChevronDown, Clock3, Code2, createElement, Crop, FileImage, FileStack, FileText, Fingerprint, Image, Images, KeyRound, Link, ListOrdered, Minimize2, RotateCw, Scissors, Search, Star, Text, Type } from 'lucide';
import spider from './assets/spider-wave.svg';
import { toolsForFilename } from '@toolknit-desktop/features/workbench/launcher-core.js';

export const tools = [
  { id: 'pdf-merge', title: 'PDF 合并', description: '按文件顺序合并多个 PDF', keywords: '文档 merge', category: 'pdf', icon: FileStack },
  { id: 'pdf-split', title: 'PDF 页面提取', description: '选取页面，保存为一份新 PDF', keywords: '拆分 分割 split', category: 'pdf', icon: Scissors },
  { id: 'pdf-rotate', title: 'PDF 旋转', description: '旋转全部或指定页面', keywords: '方向 rotate', category: 'pdf', icon: RotateCw },
  { id: 'pdf-page-number', title: 'PDF 加页码', description: '指定起始编号、位置和页码范围', keywords: '编号 页脚 页眉 编页码', category: 'pdf', icon: ListOrdered },
  { id: 'pdf-crop', title: 'PDF 裁剪', description: '对指定页按比例裁边', keywords: '裁切 空白 页边距', category: 'pdf', icon: Crop },
  { id: 'pdf-text-markdown', title: 'PDF 文字提取', description: '选页提取文字并保存 TXT 或 Markdown', keywords: '复制 文本 markdown', category: 'pdf', icon: Text },
  { id: 'pdf-to-image', title: 'PDF 转图片', description: '按页导出 PNG、JPEG 或 ZIP', keywords: '图像 栅格化 JPG', category: 'pdf', icon: FileImage },
  { id: 'pdf-to-scan', title: 'PDF 转扫描件', description: '选页生成彩色或灰度扫描版 PDF', keywords: '栅格化 扫描件', category: 'pdf', icon: FileImage },
  { id: 'pdf-to-ppt', title: 'PDF 转 PPT', description: '按页生成图像版 PPTX', keywords: '幻灯片 Office', category: 'pdf', icon: FileStack },
  { id: 'pdf-compress', title: 'PDF 压缩', description: '压缩对象结构并保留可选文字', keywords: '减小 文件大小', category: 'pdf', icon: Minimize2 },
  { id: 'pdf-redact', title: 'PDF 遮盖', description: '选区域遮盖后重建并校验 PDF', keywords: '脱敏 打码 隐私', category: 'pdf', icon: Crop },
  { id: 'pdf-editor', title: 'PDF 编辑器', description: '插页、调整顺序和插入标注', keywords: '编辑 旋转 删除 页面', category: 'pdf', icon: FileText },
  { id: 'pdf-to-excel', title: 'PDF 转 Excel', description: '识别文字或扫描表格，按页导出 XLSX', keywords: '表格 OCR xlsx', category: 'pdf', icon: FileStack },
  { id: 'ppt-images', title: 'PPT 图片提取', description: '按幻灯片提取图片并保存 ZIP', keywords: 'pptx 课件 图片', category: 'files', icon: Images },
  { id: 'ppt-compress', title: 'PPT 压缩', description: '保留幻灯片和文字，压缩图片资源', keywords: 'pptx 压缩', category: 'files', icon: Minimize2 },
  { id: 'file-search', title: '文件快速搜索', description: '搜索已授权目录的名称和拼音', keywords: '文件名 目录 拼音', category: 'files', icon: Search },
  { id: 'content-search', title: '文档内容搜索', description: '本地索引 TXT、Markdown 和文字 PDF', keywords: '全文 搜索 目录', category: 'files', icon: FileText },
  { id: 'batch-rename', title: '批量重命名', description: '预览序号、日期和查找替换方案', keywords: '批处理 文件名 正则', category: 'files', icon: ListOrdered },
  { id: 'tool-workflows', title: '工具串联', description: '运行图片转 PDF、PDF 合并后加页码等流程', keywords: '步骤 批量 自动化', category: 'files', icon: FileStack },
  { id: 'clipboard-history', title: '剪贴板历史', description: '手动保存、收藏和搜索常用语', keywords: '粘贴 常用语 剪切板', category: 'text', icon: Text },
  { id: 'image-to-pdf', title: '图片转 PDF', description: '多张图片按顺序生成 PDF', keywords: '相册 照片 A4', category: 'image', icon: FileImage },
  { id: 'image-convert', title: '图片格式转换', description: 'JPEG、PNG 和 WebP 互转', keywords: '图像 JPG 格式', category: 'image', icon: Image },
  { id: 'image-compress', title: '图片压缩', description: '调整质量和最长边', keywords: '照片 缩小 大小', category: 'image', icon: Minimize2 },
  { id: 'image-crop', title: '图片裁剪', description: '按比例裁剪图片中央区域', keywords: '图像 裁切 正方形', category: 'image', icon: Crop },
  { id: 'image-stitch', title: '长图拼接', description: '横向或纵向拼接多张图片', keywords: '照片 合并 拼图', category: 'image', icon: Images },
  { id: 'image-color-replace', title: '图片颜色替换', description: '从图片取样并替换指定颜色', keywords: '换色 容差 透明', category: 'image', icon: Images },
  { id: 'icon-gen', title: '图标生成', description: '多尺寸 PNG 和 ICO 图标包', keywords: 'icon favicon 图标', category: 'image', icon: Image },
  { id: 'logo-design', title: 'Logo 设计', description: '编辑文字与图形，导出 PNG 或 SVG', keywords: '标志 图标 品牌', category: 'image', icon: Image },
  { id: 'ocr-editor', title: 'OCR 改字', description: '识别图片文字并修改，保存 PNG 和可搜索 PDF', keywords: '文字识别 图片 改字', category: 'image', icon: Type },
  { id: 'table-scan', title: '表格扫描', description: '识别照片表格，逐格校对并保存 XLSX', keywords: 'OCR 扫描 Excel', category: 'image', icon: FileStack },
  { id: 'quick-screenshot', title: '快速截图', description: '导入截图后标注、打码或提取文字', keywords: '截屏 箭头 矩形 OCR', category: 'image', icon: Crop },
  { id: 'bg-removal', title: '图片背景移除', description: '离线人像和物品抠图，保存透明 PNG', keywords: '去背景 抠图 人像 模型', category: 'image', icon: Images },
  { id: 'text-stats', title: '文本统计', description: '统计字符、英文单词和行数', keywords: '字数 中文 words', category: 'text', icon: Text },
  { id: 'text-format', title: '文本格式化', description: '清理空白、去重、排序和调整大小写', keywords: '文字 清理 全角 半角 格式', category: 'text', icon: Type },
  { id: 'markdown-editor', title: 'Markdown 编辑', description: '编辑、预览并保存本地草稿', keywords: 'md 公式 图表 Mermaid', category: 'text', icon: FileText },
  { id: 'document-compare', title: '文档对比', description: '比较两段文字或 UTF-8 文档的行差异', keywords: 'diff 文本 新增 删除', category: 'text', icon: FileStack },
  { id: 'teleprompter', title: '提词器', description: '导入台词，全屏滚动和镜像显示', keywords: '台词 滚动 演讲', category: 'text', icon: Text },
  { id: 'subtitle-workbench', title: '字幕工作台', description: '编辑 SRT/VTT 字幕与偏移时间', keywords: '字幕 srt vtt', category: 'text', icon: ListOrdered },
  { id: 'audio-clip', title: '音频剪辑', description: '查看波形、试听并导出选段', keywords: '声音 剪切 裁剪 wav mp3', category: 'media', icon: Scissors },
  { id: 'audio-extract', title: '音频提取', description: '从视频提取音轨', keywords: '音轨 mp4 音乐', category: 'media', icon: FileStack },
  { id: 'convert', title: '音频转换', description: '批量转换 WAV、MP3、M4A 和 FLAC', keywords: '采样率 编码', category: 'media', icon: RotateCw },
  { id: 'video-frame', title: '视频单帧', description: '按时间点提取 PNG 或 JPEG', keywords: '截图 帧 jpg', category: 'media', icon: Image },
  { id: 'video-gif', title: '视频转 GIF', description: '按区间和帧率生成 GIF', keywords: '动图 动画 gif', category: 'media', icon: Images },
  { id: 'video-convert', title: '视频转换', description: '转换 MP4 和 WebM 并调整分辨率', keywords: '视频 转码 h264 vp9', category: 'media', icon: RotateCw },
  { id: 'bpm-detect', title: 'BPM 测速', description: '分析文件的每分钟节拍', keywords: '音频 节拍 速度 tempo', category: 'media', icon: Clock3 },
  { id: 'transcription', title: '音视频转文字', description: '安装离线中英模型后转写并导出字幕', keywords: '讲话 语音 转录 Whisper', category: 'media', icon: Text },
  { id: 'meeting-notes', title: '会议录音与纪要', description: '录音、恢复草稿、转写和生成纪要', keywords: '语音 麦克风 会议 minutes', category: 'media', icon: Clock3 },
  { id: 'ai-polish', title: 'AI 文字润色', description: '提交文字润色，比较并编辑结果', keywords: '改写 文字', category: 'ai', icon: Type },
  { id: 'ai-translate', title: 'AI 智能翻译', description: '分段提交中英文翻译', keywords: '中文 英文 译文', category: 'ai', icon: Text },
  { id: 'ai-doc', title: 'AI 文档生成', description: '生成并编辑正文，保存 DOCX', keywords: 'Word 文档 生成', category: 'ai', icon: FileText },
  { id: 'ai-table', title: 'AI 表格生成', description: '生成可编辑表格数据和 XLSX', keywords: 'Excel 工作表', category: 'ai', icon: ListOrdered },
  { id: 'pdf-ai-markdown', title: 'PDF AI 转 Markdown', description: '选页提取正文并提交 Markdown 转换', keywords: '大模型 文字 转 Markdown', category: 'ai', icon: FileText },
  { id: 'ppt-text', title: 'PPT AI 文本提取', description: '提取幻灯片文字，按需提交整理', keywords: 'pptx 提取 幻灯片', category: 'ai', icon: FileText },
  { id: 'ppt-outline', title: 'PPT AI 大纲', description: '生成多页可编辑演示大纲', keywords: 'pptx 大纲 幻灯片', category: 'ai', icon: ListOrdered },
  { id: 'ppt-draft', title: 'PPT AI 草稿', description: '生成并导出可编辑的 PPTX', keywords: 'pptx 演示 生成', category: 'ai', icon: FileStack },
  { id: 'color-extractor', title: '配色提取', description: '从图片提取配色并点按取色', keywords: '色卡 调色板 palette', category: 'image', icon: Image },
  { id: 'color-space-compare', title: '颜色空间对比', description: '预览并转换 HEX、RGB、HSL、OKLCH 等色值', keywords: '调色 色彩 rgb lab cmyk', category: 'image', icon: Image },
  { id: 'timestamp-calc', title: '时间戳转换', description: 'Unix 秒、毫秒和本地日期互转', keywords: 'UTC Unix 时间戳 timestamp', category: 'utility', icon: Clock3 },
  { id: 'password-gen', title: '密码生成器', description: '按长度和字符类型生成随机密码', keywords: '口令 password', category: 'utility', icon: KeyRound },
  { id: 'interest-calc', title: '利息计算', description: '计算单利、复利和定投，导出明细', keywords: '本金 计息 利率 csv', category: 'utility', icon: Calculator },
  { id: 'mortgage-calc', title: '房贷计算', description: '比较等额本息和等额本金还款', keywords: '月供 贷款 年利率', category: 'utility', icon: Calculator },
  { id: 'bmi-calc', title: 'BMI / 体脂计算', description: '根据身高、体重及围度估算', keywords: '身体质量指数 体脂率 基础代谢', category: 'utility', icon: Calculator },
  { id: 'json-tools', title: 'JSON 格式化', description: '校验、格式化和压缩 JSON', keywords: '文本 开发者 format', category: 'developer', icon: Braces },
  { id: 'xml-tools', title: 'XML 格式化', description: '格式化和压缩 XML，保留混合文本', keywords: 'CDATA 校验 format', category: 'developer', icon: Code2 },
  { id: 'base64', title: 'Base64 编解码', description: '双向转换 UTF-8 文本', keywords: '编码 解码 UTF-8', category: 'developer', icon: Binary },
  { id: 'url-codec', title: 'URL 编解码', description: '转换 URL 参数或路径片段', keywords: '链接 URI 百分号', category: 'developer', icon: Link },
  { id: 'jwt', title: 'JWT 查看', description: '读取 Header、Payload 和到期时间', keywords: 'token 令牌', category: 'developer', icon: Code2 },
  { id: 'hash-crypto', title: 'Hash & Crypto', description: '文本与文件哈希，AES-GCM 文本加解密', keywords: 'SHA-256 SHA-512 加密 哈希 摘要', category: 'developer', icon: KeyRound },
  { id: 'uuid', title: 'UUID 生成器', description: '批量生成随机 UUID v4', keywords: 'GUID 唯一标识', category: 'developer', icon: Fingerprint }
];

const categories = [
  { id: 'pdf', title: 'PDF 工具', icon: FileText },
  { id: 'image', title: '图片工具', icon: Image },
  { id: 'text', title: '文本工具', icon: Type },
  { id: 'utility', title: '实用计算', icon: Calculator },
  { id: 'developer', title: '开发者工具', icon: Code2 },
  { id: 'files', title: '文件与效率', icon: FileStack },
  { id: 'media', title: '音视频', icon: Images },
  { id: 'ai', title: 'AI 工具', icon: Braces }
];

export function icon(node, className = '') {
  return createElement(node, { 'aria-hidden': 'true', class: className }).outerHTML;
}

export function renderLibrary(page, isFavorite, toggleFavorite) {
  page.innerHTML = `
    <section class="hero" aria-labelledby="hero-title">
      <div class="hero-copy"><h1 id="hero-title">你的日常工具箱</h1><p>让琐事变简单。</p></div>
      <img src="${spider}" class="mascot" width="76" height="76" alt="">
      <button class="primary library-jump" type="button">打开工具库 ${icon(ArrowDown)}</button>
    </section>
    <label class="search">${icon(Search)}<input id="search" type="search" placeholder="搜索工具" aria-label="搜索工具" autocomplete="off"></label>
    <section id="saved-tools" class="library-section" aria-labelledby="saved-title">
      <h2 id="saved-title">我的收藏夹 <span id="saved-count" class="section-count"></span></h2>
      <div id="favorites" class="favorites"></div>
    </section>
    <section id="tool-library" class="library-section" aria-labelledby="library-title">
      <h2 id="library-title" tabindex="-1">工具库</h2>
      <div id="tools"></div>
    </section>`;

  const queryInput = page.querySelector('#search');
  const list = page.querySelector('#tools');
  const savedSection = page.querySelector('#saved-tools');
  const savedList = page.querySelector('#favorites');
  const openCategories = new Set(['pdf', 'image', 'developer']);

  function makeCard(tool, compact = false) {
    const favorite = isFavorite(tool.id);
    const categoryName = categories.find(category => category.id === tool.category).title;
    const card = document.createElement('article');
    card.className = compact ? 'tool-card favorite-card' : 'tool-card';
    card.innerHTML = `
      <a href="#${tool.id}">
        <span class="tool-icon">${icon(tool.icon)}</span>
        <span class="tool-copy"><strong>${tool.title}</strong><small>${compact ? categoryName : tool.description}</small></span>
        ${compact ? '' : icon(ArrowRight, 'tool-arrow')}
      </a>
      <button class="icon-button star" type="button" aria-pressed="${favorite}" aria-label="${favorite ? '取消收藏' : '收藏'}${tool.title}">${icon(Star)}</button>`;
    card.querySelector('.star').addEventListener('click', () => {
      toggleFavorite(tool.id);
      display();
      if (!compact) {
        list.querySelector(`a[href="#${tool.id}"] + .star`)?.focus({ preventScroll: true });
      } else {
        const next = savedList.querySelector('a') || queryInput;
        next.focus({ preventScroll: true });
      }
    });
    return card;
  }

  function display() {
    const query = queryInput.value.trim().toLowerCase();
    savedSection.hidden = Boolean(query);
    page.querySelector('#library-title').textContent = query ? '搜索结果' : '工具库';
    list.replaceChildren();
    if (query) {
      const suggested = toolsForFilename(query).map(id => id === 'audio-convert' ? 'convert' : id);
      for (const tool of tools) {
        const category = categories.find(item => item.id === tool.category);
        if (suggested.includes(tool.id) || `${tool.title} ${tool.description} ${tool.keywords} ${category.title}`.toLowerCase().includes(query)) list.append(makeCard(tool));
      }
      if (!list.childElementCount) list.innerHTML = '<p class="library-empty">未找到工具，试试 PDF 或 JSON。</p>';
      return;
    }

    const saved = tools.filter(tool => isFavorite(tool.id));
    page.querySelector('#saved-count').textContent = `${saved.length} 个`;
    savedList.replaceChildren();
    if (!saved.length) savedList.innerHTML = '<p class="library-empty">点击工具旁的星标，收藏常用工具。</p>';
    else savedList.append(...saved.map(tool => makeCard(tool, true)));

    for (const category of categories) {
      const entries = tools.filter(tool => tool.category === category.id);
      if (!entries.length) continue;
      const group = document.createElement('details');
      group.className = 'tool-category';
      group.open = openCategories.has(category.id);
      group.innerHTML = `<summary><span class="category-icon">${icon(category.icon)}</span><strong>${category.title}</strong><span class="category-count">${entries.length} 个工具</span>${icon(ChevronDown, 'category-arrow')}</summary>`;
      group.append(...entries.map(tool => makeCard(tool)));
      group.addEventListener('toggle', () => {
        if (group.open) openCategories.add(category.id);
        else openCategories.delete(category.id);
      });
      list.append(group);
    }
  }

  page.querySelector('.library-jump').addEventListener('click', () => {
    const heading = page.querySelector('#library-title');
    heading.focus({ preventScroll: true });
    heading.scrollIntoView({ block: 'start' });
  });
  queryInput.addEventListener('input', display);
  display();
}
