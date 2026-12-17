export const ALL = '__all__';

function esc(s) {
  return String(s ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function normalizeUrl(url) {
  try {
    const u = new URL(url);
    let host = u.hostname.toLowerCase().replace(/^www\./, '');
    let path = u.pathname.replace(/\/+$/, '');
    return host + path + u.search;
  } catch (e) {
    return String(url).trim();
  }
}

export class BookmarkStore {
  constructor() {
    this.tree = null;
    this.folders = new Map();
    this.nodes = new Map();
    this.bookmarks = [];
    this._listeners = [];
  }

  async load() {
    if (!globalThis.chrome || !chrome.bookmarks) throw new Error('no-api');
    const [root] = await chrome.bookmarks.getTree();
    this._index(root);
    this._bindEvents();
  }

  _index(root) {
    this.tree = root;
    this.folders = new Map();
    this.nodes = new Map();
    this.bookmarks = [];

    const walk = (node, pathIds, pathTitles) => {
      if (node.children) {
        this.nodes.set(node.id, node);
        const ids = node.id === '0' ? [] : pathIds.concat(node.id);
        const titles = node.id === '0' ? [] : pathTitles.concat(node.title);
        if (node.id !== '0') {
          this.folders.set(node.id, {
            id: node.id,
            title: node.title,
            parentId: node.parentId,
            pathIds: ids,
            pathTitles: titles,
          });
        }
        for (const c of node.children) walk(c, ids, titles);
      } else {
        this.bookmarks.push({
          id: node.id,
          title: node.title,
          url: node.url,
          parentId: node.parentId,
          dateAdded: node.dateAdded,
          ancestorIds: pathIds,
          pathTitles,
        });
      }
    };

    walk(root, [], []);
  }

  _bindEvents() {
    const reload = async () => {
      const [root] = await chrome.bookmarks.getTree();
      this._index(root);
      this.emit();
    };
    chrome.bookmarks.onCreated.addListener(reload);
    chrome.bookmarks.onRemoved.addListener(reload);
    chrome.bookmarks.onChanged.addListener(reload);
    chrome.bookmarks.onMoved.addListener(reload);
    chrome.bookmarks.onChildrenReordered.addListener(reload);
  }

  onChange(fn) {
    this._listeners.push(fn);
  }

  emit() {
    for (const fn of this._listeners) fn();
  }

  bookmarksIn(folderId) {
    if (folderId === ALL) return this.bookmarks.slice();
    return this.bookmarks.filter((b) => b.ancestorIds.includes(folderId));
  }

  countIn(folderId) {
    return this.bookmarksIn(folderId).length;
  }

  folder(id) {
    return this.folders.get(id);
  }

  node(id) {
    return this.nodes.get(id);
  }

  bookmark(id) {
    return this.bookmarks.find((b) => b.id === id);
  }

  async createBookmark(parentId, title, url) {
    await chrome.bookmarks.create({ parentId, title, url });
  }

  async createFolder(parentId, title) {
    return chrome.bookmarks.create({ parentId, title });
  }

  async move(id, parentId) {
    await chrome.bookmarks.move(id, { parentId });
  }

  async update(id, changes) {
    await chrome.bookmarks.update(id, changes);
  }

  async remove(id) {
    await chrome.bookmarks.remove(id);
  }

  duplicates() {
    const groups = new Map();
    for (const b of this.bookmarks) {
      const key = normalizeUrl(b.url);
      if (!key) continue;
      if (!groups.has(key)) groups.set(key, []);
      groups.get(key).push(b);
    }
    return [...groups.values()].filter((g) => g.length > 1);
  }
}

function serializeNode(node, depth) {
  const pad = '    '.repeat(depth);
  if (node.children) {
    const add = node.dateAdded ? Math.floor(node.dateAdded / 1000) : 0;
    const mod = node.dateGroupModified ? Math.floor(node.dateGroupModified / 1000) : add;
    let s = `${pad}<DT><H3 ADD_DATE="${add}" LAST_MODIFIED="${mod}">${esc(node.title)}</H3>\n`;
    s += `${pad}<DL><p>\n`;
    s += node.children.map((c) => serializeNode(c, depth + 1)).join('');
    s += `${pad}</DL><p>\n`;
    return s;
  }
  const add = node.dateAdded ? Math.floor(node.dateAdded / 1000) : 0;
  return `${pad}<DT><A HREF="${esc(node.url)}" ADD_DATE="${add}">${esc(node.title)}</A>\n`;
}

export function toNetscape(root) {
  const head = [
    '<!DOCTYPE NETSCAPE-Bookmark-file-1>',
    '<!-- This is an automatically generated file. It will be read and overwritten. DO NOT EDIT! -->',
    '<META HTTP-EQUIV="Content-Type" CONTENT="text/html; charset=UTF-8">',
    '<TITLE>Bookmarks</TITLE>',
    '<H1>Bookmarks</H1>',
    '<DL><p>',
  ].join('\n');
  const body = (root.children || []).map((c) => serializeNode(c, 1)).join('');
  return head + '\n' + body + '</DL><p>\n';
}

function parseList(dl) {
  const items = [];
  for (const node of dl.children) {
    if (node.tagName !== 'DT') continue;
    const h3 = node.querySelector('h3');
    if (h3) {
      let childDl = null;
      for (const n of node.children) {
        if (n.tagName === 'DL') {
          childDl = n;
          break;
        }
      }
      items.push({
        type: 'folder',
        title: h3.textContent.trim(),
        children: childDl ? parseList(childDl) : [],
      });
    } else {
      const a = node.querySelector('a');
      if (a) {
        items.push({
          type: 'bookmark',
          title: a.textContent.trim(),
          url: a.getAttribute('href') || '',
        });
      }
    }
  }
  return items;
}

export function parseNetscape(html) {
  const doc = new DOMParser().parseFromString(html, 'text/html');
  const rootDl = doc.querySelector('dl');
  if (!rootDl) return [];
  return parseList(rootDl);
}

export async function importItems(parentId, items) {
  for (const it of items) {
    if (it.type === 'folder') {
      const created = await chrome.bookmarks.create({ parentId, title: it.title });
      await importItems(created.id, it.children);
    } else if (it.url) {
      await chrome.bookmarks.create({ parentId, title: it.title, url: it.url });
    }
  }
}