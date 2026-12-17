import { BookmarkStore, ALL, toNetscape, parseNetscape, importItems } from './bookmarkData.js';

const store = new BookmarkStore();

const state = {
  viewFolder: ALL,
  search: '',
  view: 'grid',
  selection: new Set(),
  expanded: new Set(['1', '2', '3']),
  collapsed: new Set(),
  lastAnchor: null,
  tagFilter: null,
  tags: new Map(),
};

let currentClose = null;

const $ = (sel) => document.querySelector(sel);

init();

async function init() {
  bindStaticEvents();
  try {
    await store.load();
  } catch (e) {
    renderNoApi();
    return;
  }
  await loadPrefs();
  syncViewToggle();
  store.onChange(() => render());
  render();
}

function esc(s) {
  return String(s ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function fmtDate(ms) {
  if (!ms) return '';
  const d = new Date(ms);
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

function domainOf(url) {
  try {
    return new URL(url).hostname;
  } catch (e) {
    return '';
  }
}

function favColor(s) {
  let h = 0;
  for (let i = 0; i < s.length; i++) h = (h * 31 + s.charCodeAt(i)) >>> 0;
  return `hsl(${h % 360} 42% 46%)`;
}

function favHtml(url, title) {
  const domain = domainOf(url);
  const letter = (domain.replace(/^www\./, '').charAt(0) || (title || '•').charAt(0)).toUpperCase();
  const color = favColor(domain || title || 'x');
  return `<span class="fav" style="--fav-bg:${color}">${esc(letter)}</span>`;
}

/* ---------- 静态事件 ---------- */

function bindStaticEvents() {
  $('#search').addEventListener('input', (e) => {
    state.search = e.target.value.trim();
    state.tagFilter = null;
    renderMain();
  });

  $('#viewToggle').addEventListener('click', (e) => {
    const btn = e.target.closest('[data-view]');
    if (!btn) return;
    state.view = btn.dataset.view;
    syncViewToggle();
    savePrefs();
    renderMain();
  });

  $('#expandAllBtn').addEventListener('click', () => {
    state.collapsed.clear();
    savePrefs();
    renderMain();
  });

  $('#collapseAllBtn').addEventListener('click', () => {
    store.nodes.forEach((node, id) => {
      if (id !== '0') state.collapsed.add(id);
    });
    savePrefs();
    renderMain();
  });

  $('#addBtn').addEventListener('click', showAddModal);
  $('#newFolderBtn').addEventListener('click', () => showNewFolderModal());
  $('#addFolderBtn').addEventListener('click', () => showNewFolderModal());
  $('#importBtn').addEventListener('click', () => $('#fileInput').click());
  $('#exportBtn').addEventListener('click', exportHtml);
  $('#dupBtn').addEventListener('click', showDupModal);
  $('#emptyFolderBtn').addEventListener('click', showEmptyFolderModal);
  $('#exportTagsBtn').addEventListener('click', exportTags);
  $('#importTagsBtn').addEventListener('click', () => $('#tagFileInput').click());
  $('#tagFileInput').addEventListener('change', onImportTagsFile);
  $('#tagFilterClear').addEventListener('click', () => {
    state.tagFilter = null;
    renderMain();
  });

  $('#moreBtn').addEventListener('click', (e) => {
    e.stopPropagation();
    $('#morePanel').hidden = !$('#morePanel').hidden;
  });
  $('#morePanel').addEventListener('click', (e) => {
    if (e.target.closest('.menu-item')) $('#morePanel').hidden = true;
  });
  document.addEventListener('click', (e) => {
    if (!e.target.closest('#moreMenu')) $('#morePanel').hidden = true;
  });
  $('#bulkMove').addEventListener('click', () => showMoveModal([...state.selection]));
  $('#bulkDelete').addEventListener('click', () => confirmDelete([...state.selection]));

  $('#fileInput').addEventListener('change', onImportFile);

  $('#modal').addEventListener('click', (e) => {
    if (e.target === e.currentTarget && currentClose) currentClose();
  });

  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') {
      if (currentClose) currentClose();
      $('#morePanel').hidden = true;
      return;
    }
    if (e.key === 'Delete' && !currentClose && state.selection.size && !isTyping()) {
      confirmDelete([...state.selection]);
    }
  });

  $('#list').addEventListener('click', onContentClick);
  $('#list').addEventListener('dragstart', onContentDragStart);
  $('#list').addEventListener('dragover', onContentDragOver);
  $('#list').addEventListener('dragleave', onContentDragLeave);
  $('#list').addEventListener('drop', onContentDrop);
  $('#folderTree').addEventListener('click', onTreeClick);
  $('#folderTree').addEventListener('dragover', onTreeDragOver);
  $('#folderTree').addEventListener('dragleave', onTreeDragLeave);
  $('#folderTree').addEventListener('drop', onTreeDrop);
}

function isTyping() {
  const el = document.activeElement;
  return el && (el.tagName === 'INPUT' || el.tagName === 'TEXTAREA');
}

/* ---------- 渲染 ---------- */

function render() {
  renderTree();
  renderMain();
  renderBreadcrumb();
}

function syncViewToggle() {
  document.querySelectorAll('#viewToggle [data-view]').forEach((b) => {
    b.classList.toggle('active', b.dataset.view === state.view);
  });
  $('#listHeader').hidden = state.view !== 'list';
  $('#foldControls').hidden = false;
}

function renderBreadcrumb() {
  const el = $('#breadcrumb');
  if (state.viewFolder === ALL) {
    el.textContent = '全部书签';
    return;
  }
  const f = store.folder(state.viewFolder);
  el.textContent = f ? f.pathTitles.join(' / ') : '…';
}

function renderTagFilterBar() {
  const bar = $('#tagFilterBar');
  const name = $('#tagFilterName');
  if (state.tagFilter) {
    bar.hidden = false;
    name.textContent = state.tagFilter;
  } else {
    bar.hidden = true;
    name.textContent = '';
  }
}

function renderTree() {
  const el = $('#folderTree');
  const rows = store.tree.children.map((f) => folderNodeHtml(f)).join('');
  el.innerHTML = `
    <ul class="tree">
      <li>
        <div class="tree-row all${state.viewFolder === ALL ? ' active' : ''}" data-id="${ALL}">
          <span class="tree-icon">▤</span>
          <span class="tree-name">全部书签</span>
          <span class="tree-count">${store.bookmarks.length}</span>
        </div>
      </li>
      ${rows}
    </ul>`;
}

function folderNodeHtml(node) {
  const isOpen = state.expanded.has(node.id);
  const hasChildren = node.children && node.children.some((c) => c.children);
  const count = store.countIn(node.id);
  const active = state.viewFolder === node.id ? ' active' : '';

  let s = `<li>`;
  s += `<div class="tree-row${active}" data-id="${esc(node.id)}">
      <span class="twisty${hasChildren ? '' : ' leaf'}">${hasChildren ? (isOpen ? '▾' : '▸') : ''}</span>
      <span class="tree-name">${esc(node.title)}</span>
      <span class="tree-count">${count}</span>
      <button class="tree-del" data-del="${esc(node.id)}" title="删除文件夹">×</button>
    </div>`;
  if (hasChildren && isOpen) {
    const subs = node.children.filter((c) => c.children).map(folderNodeHtml).join('');
    s += `<ul class="tree-children">${subs}</ul>`;
  }
  s += `</li>`;
  return s;
}

function filteredBookmarks() {
  let items = store.bookmarksIn(state.viewFolder);
  const q = state.search.toLowerCase();
  if (q) {
    items = items.filter(
      (b) =>
        (b.title || '').toLowerCase().includes(q) ||
        (b.url || '').toLowerCase().includes(q) ||
        b.pathTitles.join(' ').toLowerCase().includes(q) ||
        tagsOf(b.id).some((t) => t.toLowerCase().includes(q))
    );
  }
  if (state.tagFilter) {
    items = items.filter((b) => tagsOf(b.id).includes(state.tagFilter));
  }
  return items;
}

function tagsOf(id) {
  return state.tags.get(id) || [];
}

function setTagsOf(id, raw) {
  const clean = [...new Set(raw.map((t) => t.trim()).filter(Boolean))];
  if (clean.length) state.tags.set(id, clean);
  else state.tags.delete(id);
  savePrefs();
}

function tagChipsHtml(b) {
  return tagsOf(b.id)
    .map((t) => `<button class="tag-chip" data-tag="${esc(t)}" title="按此标签筛选">${esc(t)}</button>`)
    .join('');
}

function renderMain() {
  const html = buildSections(state.view);
  $('#list').innerHTML = html;
  applyEmpty(!!html, !!state.search || !!state.tagFilter);
  renderBulkbar();
  renderTagFilterBar();
}

function buildSections(mode) {
  if (state.search || state.tagFilter) {
    const items = filteredBookmarks();
    if (!items.length) return '';
    return mode === 'grid'
      ? `<div class="grid">${items.map(cardHtml).join('')}</div>`
      : items.map(rowHtml).join('');
  }
  if (state.viewFolder === ALL) {
    return store.tree.children.map((f) => sectionHtml(f, 0, mode)).join('');
  }
  const f = store.node(state.viewFolder);
  return f ? sectionHtml(f, 0, mode) : '';
}

function sectionHtml(node, depth, mode) {
  const isCollapsed = state.collapsed.has(node.id);
  const count = store.countIn(node.id);
  const children = node.children || [];
  const direct = children.filter((c) => !c.children);
  const subfolders = children.filter((c) => c.children);

  let s = `<section class="folder-section" style="--depth:${depth}">`;
  s += `<div class="folder-head${isCollapsed ? ' collapsed' : ''}" data-folder="${esc(node.id)}" title="点击折叠 / 展开，也可拖拽书签到此处">
      <span class="twisty">${isCollapsed ? '▸' : '▾'}</span>
      <span class="fh-name">${esc(node.title)}</span>
      <span class="fh-count">${count}</span>
      <button class="fh-add" data-add-folder="${esc(node.id)}" title="新建子文件夹">+ 子文件夹</button>
      <button class="fh-del" data-del-folder="${esc(node.id)}" title="删除文件夹">删除</button>
    </div>`;
  if (!isCollapsed) {
    s += `<div class="folder-body">`;
    if (direct.length) {
      s += mode === 'grid'
        ? `<div class="grid">${direct.map(cardHtml).join('')}</div>`
        : `<div class="list">${direct.map(rowHtml).join('')}</div>`;
    }
    s += subfolders.map((f) => sectionHtml(f, depth + 1, mode)).join('');
    s += `</div>`;
  }
  s += `</section>`;
  return s;
}

function cardHtml(b) {
  const sel = state.selection.has(b.id) ? ' selected' : '';
  const checked = state.selection.has(b.id) ? ' checked' : '';
  return `<div class="bm-card${sel}" data-id="${esc(b.id)}" draggable="true">
    <label class="card-check"><input type="checkbox"${checked} data-check="${esc(b.id)}"></label>
    ${favHtml(b.url, b.title)}
    <div class="bm-text">
      <a class="bm-title" href="${esc(b.url)}" target="_blank" rel="noopener" draggable="false" title="${esc(b.title || '')}">${esc(b.title || '(无标题)')}</a>
      <a class="bm-url" href="${esc(b.url)}" target="_blank" rel="noopener" draggable="false" title="${esc(b.url || '')}">${esc(b.url || '')}</a>
      ${tagChipsHtml(b) ? `<div class="bm-tags">${tagChipsHtml(b)}</div>` : ''}
    </div>
    <div class="card-actions">
      <button class="icon-btn" data-action="edit" data-id="${esc(b.id)}">编辑</button>
      <button class="icon-btn danger" data-action="delete" data-id="${esc(b.id)}">删除</button>
    </div>
  </div>`;
}

function rowHtml(b) {
  const sel = state.selection.has(b.id) ? ' selected' : '';
  const checked = state.selection.has(b.id) ? ' checked' : '';
  const path = (store.folder(b.parentId)?.pathTitles || []).join(' / ') || '—';
  return `<div class="list-row${sel}" data-id="${esc(b.id)}" draggable="true">
    <label class="col-check"><input type="checkbox"${checked} data-check="${esc(b.id)}"></label>
    <div class="col-main">
      ${favHtml(b.url, b.title)}
      <div class="main-text">
        <a class="title" href="${esc(b.url)}" target="_blank" rel="noopener" draggable="false">${esc(b.title || '(无标题)')}</a>
        <a class="url" href="${esc(b.url)}" target="_blank" rel="noopener" draggable="false">${esc(b.url || '')}</a>
        ${tagChipsHtml(b) ? `<div class="row-tags">${tagChipsHtml(b)}</div>` : ''}
      </div>
    </div>
    <div class="col-folder"><button class="folder-chip" data-folder="${esc(b.parentId)}" title="${esc(path)}">${esc(path)}</button></div>
    <div class="col-time">${fmtDate(b.dateAdded)}</div>
    <div class="col-actions">
      <button class="icon-btn" data-action="edit" data-id="${esc(b.id)}">编辑</button>
      <button class="icon-btn danger" data-action="delete" data-id="${esc(b.id)}">删除</button>
    </div>
  </div>`;
}

function applyEmpty(hasContent, isSearch) {
  const emptyEl = $('#empty');
  if (hasContent) {
    emptyEl.hidden = true;
    return;
  }
  emptyEl.hidden = false;
  if (isSearch) {
    emptyEl.innerHTML = '<p class="empty-title">没有匹配的书签</p><p class="empty-sub">换个关键词试试。</p>';
  } else if (state.viewFolder !== ALL) {
    emptyEl.innerHTML = '<p class="empty-title">这个文件夹是空的</p><p class="empty-sub">把书签拖到左侧这个文件夹，或新建书签。</p>';
  } else {
    emptyEl.innerHTML = '<p class="empty-title">这里还没有书签</p><p class="empty-sub">点击右上角「新建书签」，或把网址拖到左侧文件夹。</p>';
  }
}

function renderBulkbar() {
  const bar = $('#bulkbar');
  if (state.selection.size) {
    bar.hidden = false;
    $('#bulkCount').textContent = `已选 ${state.selection.size} 项`;
  } else {
    bar.hidden = true;
  }
}

function renderNoApi() {
  const emptyEl = $('#empty');
  emptyEl.hidden = false;
  emptyEl.innerHTML =
    '<p class="empty-title">无法访问书签</p><p class="empty-sub">此页面需要在 Chrome 扩展环境中打开。请通过工具栏扩展按钮打开，或将本目录加载为「已解压的扩展程序」。</p>';
}

/* ---------- 选择逻辑 ---------- */

function toggleSelect(id) {
  if (state.selection.has(id)) state.selection.delete(id);
  else state.selection.add(id);
}

function handleItemClick(id, e) {
  if (e.shiftKey && state.lastAnchor) {
    rangeSelect(state.lastAnchor, id);
  } else if (e.ctrlKey || e.metaKey) {
    toggleSelect(id);
  } else {
    state.selection = new Set([id]);
  }
  state.lastAnchor = id;
  renderMain();
}

function rangeSelect(a, b) {
  const items = filteredBookmarks();
  const ia = items.findIndex((x) => x.id === a);
  const ib = items.findIndex((x) => x.id === b);
  if (ia < 0 || ib < 0) return;
  const [s, e2] = ia < ib ? [ia, ib] : [ib, ia];
  for (let i = s; i <= e2; i++) state.selection.add(items[i].id);
}

/* ---------- 内容区交互（列表 + 网格） ---------- */

function onContentClick(e) {
  const edit = e.target.closest('[data-action="edit"]');
  if (edit) {
    e.stopPropagation();
    showEditModal(edit.dataset.id);
    return;
  }
  const del = e.target.closest('[data-action="delete"]');
  if (del) {
    e.stopPropagation();
    confirmDelete([del.dataset.id]);
    return;
  }
  const tag = e.target.closest('.tag-chip');
  if (tag) {
    e.stopPropagation();
    state.tagFilter = tag.dataset.tag;
    state.search = '';
    $('#search').value = '';
    renderMain();
    return;
  }
  const chip = e.target.closest('.folder-chip');
  if (chip) {
    e.stopPropagation();
    selectFolder(chip.dataset.folder);
    return;
  }
  const addFolder = e.target.closest('[data-add-folder]');
  if (addFolder) {
    e.stopPropagation();
    showNewFolderModal(addFolder.dataset.addFolder);
    return;
  }
  const delFolder = e.target.closest('.fh-del');
  if (delFolder) {
    e.stopPropagation();
    showDeleteFolderModal(delFolder.dataset.delFolder);
    return;
  }
  const head = e.target.closest('.folder-head');
  if (head) {
    e.stopPropagation();
    const id = head.dataset.folder;
    if (state.collapsed.has(id)) state.collapsed.delete(id);
    else state.collapsed.add(id);
    savePrefs();
    renderMain();
    return;
  }
  const check = e.target.closest('input[type="checkbox"]');
  if (check) {
    e.stopPropagation();
    toggleSelect(check.dataset.check);
    renderMain();
    return;
  }
  if (e.target.closest('a')) return;
  const row = e.target.closest('.list-row, .bm-card');
  if (row) handleItemClick(row.dataset.id, e);
}

function onContentDragStart(e) {
  const item = e.target.closest('.list-row, .bm-card');
  if (!item) return;
  let ids;
  if (state.selection.has(item.dataset.id)) {
    ids = [...state.selection];
  } else {
    ids = [item.dataset.id];
    state.selection = new Set(ids);
    state.lastAnchor = item.dataset.id;
    renderBulkbar();
  }
  e.dataTransfer.setData('text/plain', JSON.stringify(ids));
  e.dataTransfer.effectAllowed = 'move';
}

/* ---------- 树交互 ---------- */

function onTreeClick(e) {
  const del = e.target.closest('.tree-del');
  if (del) {
    e.stopPropagation();
    showDeleteFolderModal(del.dataset.del);
    return;
  }
  const twisty = e.target.closest('.twisty');
  const row = e.target.closest('.tree-row');
  if (!row) return;
  if (twisty && row.dataset.id !== ALL) {
    const id = row.dataset.id;
    if (state.expanded.has(id)) state.expanded.delete(id);
    else state.expanded.add(id);
    savePrefs();
    renderTree();
    return;
  }
  selectFolder(row.dataset.id);
}

let dragTarget = null;

function clearDragTarget() {
  if (dragTarget) {
    dragTarget.classList.remove('drop-target');
    dragTarget = null;
  }
}

function onTreeDragOver(e) {
  const row = e.target.closest('.tree-row');
  if (!row || row.dataset.id === ALL) return;
  e.preventDefault();
  e.dataTransfer.dropEffect = 'move';
  if (dragTarget !== row) {
    clearDragTarget();
    dragTarget = row;
    row.classList.add('drop-target');
  }
}

function onTreeDragLeave(e) {
  if (!e.target.closest('.tree-row')) clearDragTarget();
}

function onTreeDrop(e) {
  const row = e.target.closest('.tree-row');
  if (!row || row.dataset.id === ALL) return;
  e.preventDefault();
  clearDragTarget();
  moveIds(parseDrag(e.dataTransfer), row.dataset.id);
}

function onContentDragOver(e) {
  const head = e.target.closest('.folder-head');
  if (!head) return;
  e.preventDefault();
  e.dataTransfer.dropEffect = 'move';
  if (dragTarget !== head) {
    clearDragTarget();
    dragTarget = head;
    head.classList.add('drop-target');
  }
}

function onContentDragLeave(e) {
  if (!e.target.closest('.folder-head')) clearDragTarget();
}

function onContentDrop(e) {
  const head = e.target.closest('.folder-head');
  if (!head) return;
  e.preventDefault();
  clearDragTarget();
  moveIds(parseDrag(e.dataTransfer), head.dataset.folder);
}

function parseDrag(dt) {
  try {
    const arr = JSON.parse(dt.getData('text/plain'));
    return Array.isArray(arr) ? arr : [];
  } catch (e) {
    return [];
  }
}

/* ---------- 操作 ---------- */

function selectFolder(id) {
  state.viewFolder = id;
  state.search = '';
  $('#search').value = '';
  savePrefs();
  render();
}

async function moveIds(ids, folderId) {
  for (const id of ids) {
    const bm = store.bookmark(id);
    if (bm && bm.parentId !== folderId) {
      try {
        await store.move(id, folderId);
      } catch (e) {}
    }
  }
  state.selection.clear();
  render();
}

/* ---------- 弹窗 ---------- */

function mountModal(html) {
  const overlay = $('#modal');
  const box = $('#modalBox');
  box.innerHTML = html;
  overlay.hidden = false;
  const close = () => {
    overlay.hidden = true;
    box.innerHTML = '';
    currentClose = null;
  };
  currentClose = close;
  return { box, close };
}

function folderOptionsHtml(selected) {
  return [...store.folders.values()]
    .map(
      (f) =>
        `<option value="${esc(f.id)}"${f.id === selected ? ' selected' : ''}>${esc(f.pathTitles.join(' / '))}</option>`
    )
    .join('');
}

function folderPickerItemsHtml(filter = '') {
  const q = filter.toLowerCase();
  const rows = [];
  for (const f of store.folders.values()) {
    const label = f.pathTitles.join(' / ');
    if (q && !label.toLowerCase().includes(q)) continue;
    rows.push(
      `<button type="button" class="folder-pick" data-folder="${esc(f.id)}" style="--depth:${f.pathIds.length}"><span class="fp-name">${esc(label)}</span><span class="fp-count">${store.countIn(f.id)}</span></button>`
    );
  }
  return rows.join('') || '<div class="fp-empty">没有匹配的文件夹</div>';
}

function showAddModal() {
  const defaultParent = state.viewFolder !== ALL ? state.viewFolder : '1';
  const { box, close } = mountModal(`
    <h2>新建书签</h2>
    <label>标题<input id="mTitle" type="text" placeholder="名称"></label>
    <label>网址<input id="mUrl" type="text" placeholder="https://…"></label>
    <label>保存到<select id="mFolder">${folderOptionsHtml(defaultParent)}</select></label>
    <div class="modal-actions">
      <button class="btn" data-close>取消</button>
      <button class="btn primary" id="mSave">保存</button>
    </div>
  `);
  box.querySelector('[data-close]').onclick = close;
  box.querySelector('#mSave').onclick = async () => {
    const title = box.querySelector('#mTitle').value.trim();
    const url = box.querySelector('#mUrl').value.trim();
    const folderId = box.querySelector('#mFolder').value;
    if (!title) return toast('请输入标题');
    if (!url) return toast('请输入网址');
    await store.createBookmark(folderId, title, url);
    close();
  };
  box.querySelector('#mTitle').focus();
}

function showEditModal(id) {
  const bm = store.bookmark(id);
  if (!bm) return;
  const curTags = tagsOf(id).join(', ');
  const { box, close } = mountModal(`
    <h2>编辑书签</h2>
    <label>标题<input id="mTitle" type="text" value="${esc(bm.title)}"></label>
    <label>网址<input id="mUrl" type="text" value="${esc(bm.url)}"></label>
    <label>标签（用逗号分隔）<input id="mTags" type="text" value="${esc(curTags)}" placeholder="例如：工作, 学习"></label>
    <div class="modal-actions">
      <button class="btn" data-close>取消</button>
      <button class="btn primary" id="mSave">保存</button>
    </div>
  `);
  box.querySelector('[data-close]').onclick = close;
  box.querySelector('#mSave').onclick = async () => {
    const title = box.querySelector('#mTitle').value.trim();
    const url = box.querySelector('#mUrl').value.trim();
    if (!title || !url) return;
    await store.update(id, { title, url });
    setTagsOf(id, box.querySelector('#mTags').value.split(/[,，]/));
    close();
  };
}

function showNewFolderModal(parentId) {
  const defaultParent = parentId || (state.viewFolder !== ALL ? state.viewFolder : '1');
  const { box, close } = mountModal(`
    <h2>新建文件夹</h2>
    <label>名称<input id="mTitle" type="text" placeholder="文件夹名称"></label>
    <label>上级文件夹<select id="mFolder">${folderOptionsHtml(defaultParent)}</select></label>
    <div class="modal-actions">
      <button class="btn" data-close>取消</button>
      <button class="btn primary" id="mSave">创建</button>
    </div>
  `);
  box.querySelector('[data-close]').onclick = close;
  box.querySelector('#mSave').onclick = async () => {
    const title = box.querySelector('#mTitle').value.trim();
    const folderId = box.querySelector('#mFolder').value;
    if (!title) return toast('请输入名称');
    await store.createFolder(folderId, title);
    close();
  };
  box.querySelector('#mTitle').focus();
}

function showMoveModal(ids) {
  if (!ids.length) return;
  const { box, close } = mountModal(`
    <h2>移动到文件夹（${ids.length} 项）</h2>
    <input id="mSearch" type="search" placeholder="搜索文件夹…">
    <div class="folder-picker" id="mList">${folderPickerItemsHtml()}</div>
    <div class="modal-actions"><button class="btn" data-close>取消</button></div>
  `);
  const list = box.querySelector('#mList');
  const search = box.querySelector('#mSearch');
  box.querySelector('[data-close]').onclick = close;
  search.oninput = () => {
    list.innerHTML = folderPickerItemsHtml(search.value);
  };
  list.addEventListener('click', async (e) => {
    const item = e.target.closest('[data-folder]');
    if (!item) return;
    await moveIds(ids, item.dataset.folder);
    close();
  });
  search.focus();
}

function confirmDelete(ids) {
  if (!ids.length) return;
  const { box, close } = mountModal(`
    <h2>删除书签</h2>
    <p>确定删除选中的 ${ids.length} 个书签吗？此操作无法撤销。</p>
    <div class="modal-actions">
      <button class="btn" data-close>取消</button>
      <button class="btn danger" id="mDel">删除</button>
    </div>
  `);
  box.querySelector('[data-close]').onclick = close;
  box.querySelector('#mDel').onclick = async () => {
    for (const id of ids) {
      try {
        await store.remove(id);
      } catch (e) {}
    }
    state.selection.clear();
    close();
  };
}

function showDupModal() {
  const groups = store.duplicates();
  if (!groups.length) return toast('没有发现重复书签');
  const totalDup = groups.reduce((n, g) => n + g.length - 1, 0);
  const { box, close } = mountModal(`
    <h2>重复书签</h2>
    <p>发现 ${groups.length} 组重复，共 ${totalDup} 个可清理项。</p>
    <div class="dup-list">
      ${groups
        .map((g, i) => {
          const kept = g[0];
          const dups = g.slice(1);
          return `<div class="dup-group">
            <div class="dup-kept">${favHtml(kept.url, kept.title)}<span>${esc(kept.title || '(无标题)')}</span><span class="dup-url">${esc(kept.url)}</span></div>
            <div class="dup-sub">${dups.map((d) => `<span class="dup-item">${esc(d.pathTitles.join(' / '))}</span>`).join('')}</div>
            <button class="btn sm" data-dup="${i}">删除 ${dups.length} 个重复</button>
          </div>`;
        })
        .join('')}
    </div>
    <div class="modal-actions">
      <button class="btn" data-close>关闭</button>
      <button class="btn danger" id="mDelAll">删除全部重复（${totalDup}）</button>
    </div>
  `);
  box.querySelector('[data-close]').onclick = close;
  box.querySelectorAll('[data-dup]').forEach((btn) => {
    btn.onclick = async () => {
      const g = groups[+btn.dataset.dup];
      for (const d of g.slice(1)) {
        try {
          await store.remove(d.id);
        } catch (e) {}
      }
      close();
    };
  });
  box.querySelector('#mDelAll').onclick = async () => {
    for (const g of groups) {
      for (const d of g.slice(1)) {
        try {
          await store.remove(d.id);
        } catch (e) {}
      }
    }
    close();
  };
}

/* ---------- 删除文件夹 ---------- */

function showDeleteFolderModal(id) {
  const f = store.folder(id);
  if (!f) return;
  const count = store.countIn(id);
  const subCount = [...store.folders.values()].filter((x) => x.id !== id && x.pathIds.includes(id)).length;
  const detail = [];
  if (count) detail.push(`${count} 个书签`);
  if (subCount) detail.push(`${subCount} 个子文件夹`);
  const { box, close } = mountModal(`
    <h2>删除文件夹</h2>
    <p>确定要删除文件夹「${esc(f.title)}」吗？</p>
    <p>${detail.length ? '里面包含 ' + detail.join('、') + '，' : ''}删除后无法撤销。</p>
    <div class="modal-actions">
      <button class="btn" data-close>取消</button>
      <button class="btn danger" id="mDel">删除</button>
    </div>
  `);
  box.querySelector('[data-close]').onclick = close;
  box.querySelector('#mDel').onclick = async () => {
    try {
      await chrome.bookmarks.removeTree(id);
    } catch (e) {
      close();
      return toast('删除失败，请重试');
    }
    state.expanded.delete(id);
    if (state.viewFolder === id) {
      state.viewFolder = ALL;
      savePrefs();
    }
    close();
    toast('文件夹已删除');
  };
}

/* ---------- 删除空文件夹 ---------- */

function collectEmptyFolders() {
  const empties = [...store.folders.values()].filter((f) => store.countIn(f.id) === 0);
  const emptyIds = new Set(empties.map((f) => f.id));
  return empties.filter((f) => !emptyIds.has(f.parentId));
}

function showEmptyFolderModal() {
  const empties = collectEmptyFolders();
  if (!empties.length) return toast('没有空文件夹');
  const list = empties.map((f) => `<li>${esc(f.pathTitles.join(' / '))}</li>`).join('');
  const { box, close } = mountModal(`
    <h2>删除空文件夹</h2>
    <p>找到 ${empties.length} 个空文件夹。删除后无法撤销。</p>
    <ul class="empty-folder-list">${list}</ul>
    <div class="modal-actions">
      <button class="btn" data-close>取消</button>
      <button class="btn danger" id="mDelete">删除</button>
    </div>
  `);
  box.querySelector('[data-close]').onclick = close;
  box.querySelector('#mDelete').onclick = async () => {
    for (const f of empties) {
      try {
        await chrome.bookmarks.removeTree(f.id);
      } catch (e) {}
    }
    close();
    toast(`已删除 ${empties.length} 个空文件夹`);
  };
}

/* ---------- 导入导出 ---------- */

function exportHtml() {
  const html = toNetscape(store.tree);
  const blob = new Blob([html], { type: 'text/html;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `bookmarks_${new Date().toISOString().slice(0, 10)}.html`;
  document.body.appendChild(a);
  a.click();
  a.remove();
  URL.revokeObjectURL(url);
}

function countItems(items) {
  let folders = 0;
  let bookmarks = 0;
  const walk = (arr) => {
    arr.forEach((it) => {
      if (it.type === 'folder') {
        folders++;
        walk(it.children);
      } else {
        bookmarks++;
      }
    });
  };
  walk(items);
  return { folders, bookmarks };
}

async function onImportFile(e) {
  const file = e.target.files && e.target.files[0];
  e.target.value = '';
  if (!file) return;
  const text = await file.text();
  const items = parseNetscape(text);
  const counts = countItems(items);
  if (!counts.bookmarks && !counts.folders) return toast('未在该文件中解析到书签');

  const stamp = new Date().toISOString().slice(0, 10);
  const { box, close } = mountModal(`
    <h2>导入书签</h2>
    <p>已解析出 ${counts.folders} 个文件夹、${counts.bookmarks} 个书签。</p>
    <p>将导入到「书签栏」下的新文件夹「导入 ${stamp}」中。</p>
    <div class="modal-actions">
      <button class="btn" data-close>取消</button>
      <button class="btn primary" id="mImport">开始导入</button>
    </div>
  `);
  box.querySelector('[data-close]').onclick = close;
  box.querySelector('#mImport').onclick = async () => {
    const created = await store.createFolder('1', `导入 ${stamp}`);
    await importItems(created.id, items);
    close();
    toast('导入完成');
  };
}

/* ---------- 偏好设置 ---------- */

async function loadPrefs() {
  try {
    const res = await chrome.storage.local.get(['expanded', 'viewFolder', 'view', 'collapsed', 'tags']);
    if (Array.isArray(res.expanded)) state.expanded = new Set(res.expanded);
    if (Array.isArray(res.collapsed)) state.collapsed = new Set(res.collapsed);
    if (res.viewFolder) state.viewFolder = res.viewFolder;
    if (res.view) state.view = res.view;
    if (res.tags && typeof res.tags === 'object') state.tags = new Map(Object.entries(res.tags));
  } catch (e) {}
}

async function savePrefs() {
  try {
    await chrome.storage.local.set({
      expanded: [...state.expanded],
      collapsed: [...state.collapsed],
      viewFolder: state.viewFolder,
      view: state.view,
      tags: Object.fromEntries(state.tags),
    });
  } catch (e) {}
}

/* ---------- toast ---------- */

let toastTimer = null;

function toast(msg) {
  let t = $('#toast');
  if (!t) {
    t = document.createElement('div');
    t.id = 'toast';
    document.body.appendChild(t);
  }
  t.textContent = msg;
  t.classList.add('show');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => t.classList.remove('show'), 2200);
}

/* ---------- 标签导入导出 ---------- */

function tagKey(url) {
  try {
    const u = new URL(url);
    const host = u.hostname.toLowerCase().replace(/^www\./, '');
    const path = u.pathname.replace(/\/+$/, '');
    return host + path + u.search;
  } catch (e) {
    return String(url).trim();
  }
}

function exportTags() {
  const byUrl = new Map();
  for (const [id, tags] of state.tags.entries()) {
    const bm = store.bookmark(id);
    if (!bm || !bm.url) continue;
    const key = tagKey(bm.url);
    const set = byUrl.get(key) || new Set();
    tags.forEach((t) => set.add(t));
    byUrl.set(key, set);
  }
  if (!byUrl.size) return toast('还没有可导出的标签');
  const obj = { version: 1, tags: {} };
  for (const [url, set] of byUrl) obj.tags[url] = [...set];
  const blob = new Blob([JSON.stringify(obj, null, 2)], { type: 'application/json;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `bookmark_tags_${new Date().toISOString().slice(0, 10)}.json`;
  document.body.appendChild(a);
  a.click();
  a.remove();
  URL.revokeObjectURL(url);
}

async function onImportTagsFile(e) {
  const file = e.target.files && e.target.files[0];
  e.target.value = '';
  if (!file) return;
  let data;
  try {
    data = JSON.parse(await file.text());
  } catch (err) {
    return toast('标签文件解析失败');
  }
  const tags = data.tags || data;
  if (!tags || typeof tags !== 'object' || Array.isArray(tags)) return toast('标签文件格式不正确');

  let applied = 0;
  for (const bm of store.bookmarks) {
    const arr = tags[tagKey(bm.url)];
    if (!Array.isArray(arr)) continue;
    const merged = [...new Set([...tagsOf(bm.id), ...arr.map((t) => String(t).trim()).filter(Boolean)])];
    if (merged.length) {
      state.tags.set(bm.id, merged);
      applied++;
    }
  }
  savePrefs();
  renderMain();
  toast(`已导入标签，应用到 ${applied} 个书签`);
}