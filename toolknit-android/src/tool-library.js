import { ArrowDown, ArrowRight, Braces, ChevronDown, Code2, createElement, FileStack, FileText, Search, Star } from 'lucide';
import spider from './assets/spider-wave.svg';

export const tools = [
  { id: 'pdf-merge', title: 'PDF 合并', description: '按文件顺序合并多个 PDF', keywords: '文档 merge', category: 'pdf', icon: FileStack },
  { id: 'json-tools', title: 'JSON 格式化', description: '校验、格式化和压缩 JSON', keywords: '文本 开发者 format', category: 'developer', icon: Braces }
];

const categories = [
  { id: 'pdf', title: 'PDF 工具', icon: FileText },
  { id: 'developer', title: '开发者工具', icon: Code2 }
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
  const openCategories = new Set(categories.map(category => category.id));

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
      for (const tool of tools) {
        const category = categories.find(item => item.id === tool.category);
        if (`${tool.title} ${tool.description} ${tool.keywords} ${category.title}`.toLowerCase().includes(query)) list.append(makeCard(tool));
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
