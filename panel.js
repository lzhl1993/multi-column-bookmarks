const FAVICON_BASE = chrome.runtime.getURL('/_favicon/');
const DEFAULT_ICON =
  'data:image/svg+xml;utf8,' +
  encodeURIComponent(
    '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 16 16"><circle cx="8" cy="8" r="6" fill="none" stroke="%239aa0a6" stroke-width="1.4"/><path d="M2 8h12M8 2c2 2 2 10 0 12M8 2c-2 2-2 10 0 12" fill="none" stroke="%239aa0a6" stroke-width="1"/></svg>'
  );

const els = {
  sidebar: document.getElementById('sidebar'),
  bookmarks: document.getElementById('bookmarks'),
  status: document.getElementById('status'),
  empty: document.getElementById('empty'),
  search: document.getElementById('search'),
  toggle: document.getElementById('sidebar-toggle'),
  menuBtn: document.getElementById('menu-btn'),
  openTab: document.getElementById('open-tab'),
  breadcrumb: document.getElementById('breadcrumb'),
  main: document.getElementById('main'),
  menu: document.getElementById('ctx-menu'),
  formDialog: document.getElementById('form-dialog'),
  form: document.getElementById('form'),
  formTitle: document.getElementById('form-title'),
  rowTitle: document.getElementById('row-title'),
  rowUrl: document.getElementById('row-url'),
  rowParent: document.getElementById('row-parent'),
  fTitle: document.getElementById('f-title'),
  fUrl: document.getElementById('f-url'),
  fParent: document.getElementById('f-parent'),
  formCancel: document.getElementById('form-cancel'),
  confirmDialog: document.getElementById('confirm-dialog'),
  confirmText: document.getElementById('confirm-text'),
  confirmCancel: document.getElementById('confirm-cancel'),
  confirmOk: document.getElementById('confirm-ok'),
  fileImport: document.getElementById('file-import'),
};

let categories = []; // 全部书签 + 所有文件夹（包括 书签栏/其他书签 等根节点）
let allItems = [];
let allGroups = []; // 「全部书签」视图下按文件夹分组的书签
let folderOptions = []; // 所有真实文件夹（根节点 + 子文件夹），用于下拉选择和路径
let catsById = new Map();
let childrenByParent = new Map();
let rootFolders = []; // 书签栏、其他书签 等
let selectedId = 'all';
let expandedIds = new Set(); // 侧栏展开的文件夹
let expandInitialized = false;
let editing = null; // { kind, mode, node }
let pendingSelectId = null; // 导入完成后要定位到的文件夹
let dragState = null;
let reloadTimer = 0;

const faviconCache = new Map();

function faviconUrl(url) {
  if (faviconCache.has(url)) return faviconCache.get(url);
  if (!url || !/^(https?|file):/i.test(url)) return DEFAULT_ICON;
  const u = FAVICON_BASE + '?pageUrl=' + encodeURIComponent(url) + '&size=32';
  faviconCache.set(url, u);
  return u;
}

function collect(node, path, out) {
  if (node.url) {
    out.push({
      id: node.id,
      title: (node.title || node.url).trim(),
      url: node.url,
      index: node.index ?? 0,
      folderPath: path.join(' / '),
      parentId: node.parentId,
    });
    return;
  }
  const nextPath = node.title ? path.concat(node.title) : path;
  for (const child of node.children || []) collect(child, nextPath, out);
}

function rootTitle(node) {
  return node.title || (node.id === '1' ? '书签栏' : node.id === '2' ? '其他书签' : '书签');
}

function setStatus(text) {
  els.status.textContent = text;
}

function selectedCategory() {
  return catsById.get(selectedId) || catsById.get('all');
}

async function load() {
  const [root] = await chrome.bookmarks.getTree();

  categories = [];
  folderOptions = [];
  allItems = [];
  allGroups = [];
  catsById = new Map();
  childrenByParent = new Map();
  rootFolders = [];

  const rootChildren = root.children || [];
  const rootFolderIds = new Set(rootChildren.map((c) => c.id));

  for (const rc of rootChildren) collect(rc, [], allItems);

  const allCat = {
    id: 'all',
    title: '全部书签',
    items: allItems,
    depth: 0,
    pathArr: [{ id: 'all', title: '全部书签' }],
    isAll: true,
  };
  categories.push(allCat);
  catsById.set('all', allCat);

  // 递归遍历所有文件夹（树结构），根节点（书签栏等）也是可选分类
  function walk(node, depth, parentPath) {
    const title = node.title || (rootFolderIds.has(node.id) ? rootTitle(node) : '(未命名文件夹)');
    const pathArr = parentPath.concat({ id: node.id, title });
    const items = [];
    collect(node, pathArr.map((p) => p.title), items);
    const folderChildren = (node.children || []).filter((c) => !c.url);

    const cat = {
      id: node.id,
      title,
      items,
      depth,
      parentId: node.parentId,
      folderPath: pathArr.map((p) => p.title).join(' / '),
      pathArr,
      isFolder: true,
      isRoot: depth === 0,
      hasChildren: folderChildren.length > 0,
    };
    categories.push(cat);
    catsById.set(cat.id, cat);
    folderOptions.push({ id: node.id, title, depth, pathArr });

    if (rootFolderIds.has(node.id)) rootFolders.push(cat);
    else {
      if (!childrenByParent.has(node.parentId)) childrenByParent.set(node.parentId, []);
      childrenByParent.get(node.parentId).push(cat);
    }

    for (const child of folderChildren) walk(child, depth + 1, pathArr);
  }

  for (const rc of rootChildren) walk(rc, 0, []);

  // 按文件夹分组，供「全部书签」页面显示文件夹大标题
  function collectGroups(node, parentPath) {
    const title = node.title || rootTitle(node);
    const myPath = parentPath.concat({ id: node.id, title });
    const direct = [];
    for (const c of node.children || []) {
      if (c.url) {
        direct.push({
          id: c.id,
          title: (c.title || c.url).trim(),
          url: c.url,
          index: c.index ?? 0,
          folderPath: myPath.map((p) => p.title).join(' / '),
          parentId: node.id,
        });
      }
    }
    if (direct.length) {
      allGroups.push({
        folderId: node.id,
        title: node.title || title,
        pathArr: myPath,
        items: direct,
      });
    }
    for (const c of node.children || []) {
      if (!c.url) collectGroups(c, myPath);
    }
  }
  for (const rc of rootChildren) collectGroups(rc, []);

  if (!expandInitialized) {
    // 默认展开所有文件夹
    for (const cat of categories) {
      if (cat.isFolder) expandedIds.add(cat.id);
    }
    expandInitialized = true;
  }

  if (pendingSelectId && catsById.has(pendingSelectId)) {
    selectedId = pendingSelectId;
    pendingSelectId = null;
  }
  if (!catsById.has(selectedId)) selectedId = 'all';
  const sel = catsById.get(selectedId);
  if (sel && sel.isFolder) {
    for (const p of sel.pathArr) expandedIds.add(p.id);
  }

  renderSidebar();
  renderBreadcrumb();
  render();
}

function buildFolderSelect(selected) {
  els.fParent.textContent = '';
  for (const f of folderOptions) {
    const opt = document.createElement('option');
    opt.value = f.id;
    opt.textContent = '\u3000'.repeat(f.depth) + f.title;
    if (f.id === selected) opt.selected = true;
    els.fParent.appendChild(opt);
  }
}

function defaultParentId() {
  const cat = selectedCategory();
  if (cat?.isFolder) return cat.id;
  return rootFolders[0]?.id || folderOptions[0]?.id || '1';
}

function selectCategory(id, clearSearch = true) {
  if (id !== 'all' && !catsById.has(id)) return;
  selectedId = id;
  const cat = catsById.get(id);
  if (cat?.isFolder) {
    for (const p of cat.pathArr) expandedIds.add(p.id);
  }
  if (clearSearch) els.search.value = '';
  renderSidebar();
  renderBreadcrumb();
  render();
}

function focusFolder(id) {
  const f = folderOptions.find((o) => o.id === id);
  if (f) {
    for (const p of f.pathArr) expandedIds.add(p.id);
    if (catsById.has(id)) selectedId = id;
    els.search.value = '';
  }
  renderSidebar();
  renderBreadcrumb();
  render();
}

/* ---------------- 左侧文件夹树 ---------------- */

function renderSidebar() {
  els.sidebar.textContent = '';
  const allCat = catsById.get('all');
  if (allCat) addSideRow(allCat);
  for (const rf of rootFolders) addSideRow(rf);

  function addSideRow(cat) {
    const div = document.createElement('div');
    div.className = 'side-item' + (cat.id === selectedId ? ' active' : '');
    div.title = cat.folderPath || cat.title;
    if (cat.depth > 0 || !cat.isAll) div.style.paddingLeft = 5 + cat.depth * 14 + 'px';

    // 展开/折叠箭头
    const arrow = document.createElement('span');
    if (cat.isFolder && cat.hasChildren) {
      arrow.className = 'side-arrow';
      arrow.textContent = expandedIds.has(cat.id) ? '▾' : '▸';
      arrow.addEventListener('click', (e) => {
        e.stopPropagation();
        if (expandedIds.has(cat.id)) expandedIds.delete(cat.id);
        else expandedIds.add(cat.id);
        renderSidebar();
      });
    } else {
      arrow.className = 'side-arrow empty';
    }

    const name = document.createElement('span');
    name.className = 'side-name';
    name.textContent = cat.title;

    const count = document.createElement('span');
    count.className = 'side-count';
    count.textContent = String(cat.items.length);

    div.append(arrow, name, count);

    div.addEventListener('click', () => selectCategory(cat.id));

    if (cat.isFolder) {
      div.addEventListener('contextmenu', (e) => {
        e.preventDefault();
        showFolderMenu(e, cat);
      });

      if (!cat.isRoot) {
        div.draggable = true;
        div.addEventListener('dragstart', (e) =>
          onDragStart(e, { type: 'folder', id: cat.id, parentId: cat.parentId }, div)
        );
        div.addEventListener('dragend', () => onDragEnd(div));
      }

      div.addEventListener('dragover', (e) => {
        if (!dragState) return;
        const ok =
          (dragState.type === 'bookmark') ||
          (dragState.type === 'folder' && cat.id !== dragState.id);
        if (!ok) return;
        e.preventDefault();
        e.dataTransfer.dropEffect = 'move';
        div.classList.add('drop-target');
      });
      div.addEventListener('dragleave', () => div.classList.remove('drop-target'));
      div.addEventListener('drop', async (e) => {
        e.preventDefault();
        div.classList.remove('drop-target');
        await handleDropOnFolder(cat);
      });
    }

    els.sidebar.appendChild(div);

    if (cat.isFolder && cat.hasChildren && expandedIds.has(cat.id)) {
      for (const child of childrenByParent.get(cat.id) || []) addSideRow(child);
    }
  }
}

/* ---------------- 面包屑 ---------------- */

function childFoldersOf(cat) {
  if (!cat || cat.isAll) return rootFolders;
  return childrenByParent.get(cat.id) || [];
}

function showCrumbFolderMenu(anchor, cat) {
  const folders = childFoldersOf(cat);
  if (!folders.length) return;
  const rect = anchor.getBoundingClientRect();
  showMenu(
    rect.left,
    rect.bottom + 2,
    folders.map((f) => ({ label: f.title, action: () => selectCategory(f.id) }))
  );
}

function renderBreadcrumb() {
  const cat = selectedCategory();
  // 面包屑始终以「全部书签」开头，方便一路往上点
  const base = cat?.pathArr || [];
  const path =
    cat?.isAll || base[0]?.id === 'all'
      ? base
      : [{ id: 'all', title: '全部书签' }, ...base];

  function draw(hiddenCount) {
    els.breadcrumb.textContent = '';

    if (hiddenCount > 0) {
      const ell = document.createElement('span');
      ell.className = 'crumb-item';
      ell.textContent = '…';
      ell.title = path
        .slice(0, hiddenCount)
        .map((p) => p.title)
        .join(' › ');
      const target = path[hiddenCount - 1];
      ell.addEventListener('click', () => selectCategory(target.id));
      els.breadcrumb.appendChild(ell);

      const sep = document.createElement('span');
      sep.className = 'crumb-sep';
      sep.textContent = '›';
      els.breadcrumb.appendChild(sep);
    }

    for (let i = hiddenCount; i < path.length; i++) {
      const p = path[i];
      if (i > hiddenCount) {
        const sep = document.createElement('span');
        sep.className = 'crumb-sep';
        sep.textContent = '›';
        els.breadcrumb.appendChild(sep);
      }
      const item = document.createElement('span');
      const isLast = i === path.length - 1;
      item.className = 'crumb-item' + (isLast ? ' current' : '');
      item.textContent = p.title;
      item.title = p.title;
      if (!isLast) {
        item.title = '切换到 ' + p.title;
        item.addEventListener('click', () => selectCategory(p.id));
      } else {
        // 当前文件夹：点击弹出其子文件夹菜单（“全部书签”则列出顶层分类）
        const targetCat = catsById.get(p.id) || cat;
        const hasSub = childFoldersOf(targetCat).length > 0;
        item.title = hasSub ? '点击选择子文件夹' : p.title;
        if (hasSub) {
          item.classList.add('clickable');
          item.addEventListener('click', (e) => {
            e.stopPropagation();
            showCrumbFolderMenu(item, targetCat);
          });
        }
      }
      els.breadcrumb.appendChild(item);
    }
  }

  let hidden = 0;
  draw(hidden);
  while (
    els.breadcrumb.scrollWidth > els.breadcrumb.clientWidth + 1 &&
    hidden < path.length - 1
  ) {
    hidden++;
    draw(hidden);
  }
}

/* ---------------- 书签列表 ---------------- */

function makeBookmarkEl(b, frag) {
  const a = document.createElement('a');
  a.className = 'bm';
  a.href = b.url;
  a.target = '_blank';
  a.rel = 'noopener noreferrer';
  a.draggable = true;
  a.title = (b.folderPath ? b.folderPath + '\n' : '') + b.title + '\n' + b.url;

  const img = document.createElement('img');
  img.className = 'bm-favicon';
  img.width = 16;
  img.height = 16;
  img.loading = 'lazy';
  img.alt = '';
  img.referrerPolicy = 'no-referrer';
  img.src = faviconUrl(b.url);
  img.addEventListener('error', () => {
    img.src = DEFAULT_ICON;
  });

  const span = document.createElement('span');
  span.className = 'bm-title';
  span.textContent = b.title;

  a.append(img, span);

  a.addEventListener('contextmenu', (e) => {
    e.preventDefault();
    showBookmarkMenu(e, b);
  });

  a.addEventListener('dragstart', (e) => onDragStart(e, { type: 'bookmark', id: b.id, parentId: b.parentId }, a));
  a.addEventListener('dragend', () => onDragEnd(a));

  a.addEventListener('dragover', (e) => {
    if (dragState?.type !== 'bookmark' || dragState.id === b.id) return;
    e.preventDefault();
    e.dataTransfer.dropEffect = 'move';
    a.classList.add('drop-before');
  });
  a.addEventListener('dragleave', () => a.classList.remove('drop-before'));
  a.addEventListener('drop', async (e) => {
    e.preventDefault();
    a.classList.remove('drop-before');
    await handleDropOnBookmark(b);
  });

  frag.appendChild(a);
}

function render() {
  const query = els.search.value.trim().toLowerCase();
  let items;

  if (query) {
    items = allItems.filter(
      (b) => b.title.toLowerCase().includes(query) || b.url.toLowerCase().includes(query)
    );
  } else {
    const cat = selectedCategory();
    items = cat ? cat.items : [];
  }

  els.bookmarks.textContent = '';

  const activeCat = selectedCategory();
  setStatus(
    query
      ? `全局搜索 “${els.search.value.trim()}”：${items.length} 个书签`
      : `${activeCat ? activeCat.folderPath || activeCat.title : ''} · ${items.length} 个书签`
  );

  if (!items.length) {
    els.empty.hidden = false;
    return;
  }
  els.empty.hidden = true;

  const frag = document.createDocumentFragment();

  // 「全部书签」视图：按文件夹分组，并给每个文件夹加大标题
  if (!query && selectedId === 'all' && allGroups.length) {
    for (const group of allGroups) {
      const heading = document.createElement('div');
      heading.className = 'folder-heading';
      heading.title = group.pathArr.map((p) => p.title).join(' / ');

      const name = document.createElement('span');
      name.className = 'folder-heading-name';
      name.textContent = group.title;

      const count = document.createElement('span');
      count.className = 'folder-heading-count';
      count.textContent = String(group.items.length);

      heading.append(name, count);
      heading.addEventListener('click', () => {
        if (group.folderId && catsById.has(group.folderId)) {
          selectCategory(group.folderId);
        }
      });
      frag.appendChild(heading);

      for (const b of group.items) makeBookmarkEl(b, frag);
    }
  } else {
    for (const b of items) makeBookmarkEl(b, frag);
  }

  els.bookmarks.appendChild(frag);
}

/* ---------------- 拖拽移动 ---------------- */

function onDragStart(e, payload, el) {
  dragState = payload;
  el.classList.add('dragging');
  e.dataTransfer.effectAllowed = 'move';
  try {
    e.dataTransfer.setData('text/plain', JSON.stringify(payload));
  } catch (_) {}
}

function onDragEnd(el) {
  el.classList.remove('dragging');
  dragState = null;
  document.querySelectorAll('.drop-target, .drop-before').forEach((n) => {
    n.classList.remove('drop-target', 'drop-before');
  });
}

async function isDescendant(folderId, possibleAncestorId) {
  if (folderId === possibleAncestorId) return true;
  const [subtree] = await chrome.bookmarks.getSubTree(possibleAncestorId);
  const ids = new Set();
  (function walk(node) {
    ids.add(node.id);
    for (const c of node.children || []) walk(c);
  })(subtree);
  return ids.has(folderId);
}

async function handleDropOnFolder(cat) {
  const payload = dragState;
  if (!payload) return;
  try {
    if (payload.type === 'bookmark') {
      await chrome.bookmarks.move(payload.id, { parentId: cat.id });
    } else if (payload.type === 'folder') {
      if (cat.id === payload.id) return;
      if (await isDescendant(cat.id, payload.id)) {
        setStatus('不能把文件夹移动到它自己或其子文件夹里');
        return;
      }
      await chrome.bookmarks.move(payload.id, { parentId: cat.id });
    }
  } catch (err) {
    setStatus('移动失败：' + err.message);
  }
}

async function handleDropOnBookmark(target) {
  const payload = dragState;
  if (!payload) return;
  try {
    if (payload.type === 'bookmark') {
      if (payload.id === target.id) return;
      const children = await chrome.bookmarks.getChildren(target.parentId);
      const index = children.findIndex((c) => c.id === target.id);
      await chrome.bookmarks.move(payload.id, {
        parentId: target.parentId,
        index: index >= 0 ? index : undefined,
      });
    }
  } catch (err) {
    setStatus('移动失败：' + err.message);
  }
}

/* ---------------- 右键菜单 ---------------- */

function hideMenu() {
  els.menu.hidden = true;
}

function showMenu(x, y, entries) {
  els.menu.textContent = '';
  for (const entry of entries) {
    if (entry === '-') {
      const sep = document.createElement('div');
      sep.className = 'ctx-sep';
      els.menu.appendChild(sep);
      continue;
    }
    const item = document.createElement('div');
    item.className = 'ctx-item' + (entry.danger ? ' danger' : '');
    item.textContent = entry.label;
    item.addEventListener('click', () => {
      hideMenu();
      entry.action();
    });
    els.menu.appendChild(item);
  }
  els.menu.hidden = false;
  const rect = els.menu.getBoundingClientRect();
  els.menu.style.left = Math.max(4, Math.min(x, window.innerWidth - rect.width - 4)) + 'px';
  els.menu.style.top = Math.max(4, Math.min(y, window.innerHeight - rect.height - 4)) + 'px';
}

function showFolderMenu(e, cat) {
  const entries = [
    { label: '添加新书签', action: () => openBookmarkDialog(null, cat.id) },
    { label: '添加新文件夹', action: () => openFolderDialog(null, cat.id) },
  ];
  if (!cat.isRoot) {
    entries.push('-');
    entries.push({ label: '重命名', action: () => openFolderDialog(cat) });
    entries.push({
      label: '删除文件夹',
      danger: true,
      action: () =>
        confirmDelete(`确定删除文件夹「${cat.title}」及其中所有书签吗？`, () =>
          chrome.bookmarks.removeTree(cat.id)
        ),
    });
  }
  showMenu(e.clientX, e.clientY, entries);
}

function showBookmarkMenu(e, b) {
  showMenu(e.clientX, e.clientY, [
    { label: '打开', action: () => window.open(b.url, '_blank', 'noopener') },
    { label: '编辑', action: () => openBookmarkDialog(b, b.parentId) },
    '-',
    {
      label: '删除',
      danger: true,
      action: () =>
        confirmDelete(`确定删除书签「${b.title}」吗？`, () => chrome.bookmarks.remove(b.id)),
    },
  ]);
}

function showMainMenu(anchor) {
  const rect = anchor.getBoundingClientRect();
  showMenu(rect.left, rect.bottom + 2, [
    { label: '添加新书签', action: () => openBookmarkDialog(null, defaultParentId()) },
    { label: '添加新文件夹', action: () => openFolderDialog(null, defaultParentId()) },
    '-',
    { label: '导入书签…', action: () => els.fileImport.click() },
    { label: '导出书签', action: exportBookmarks },
  ]);
}

/* ---------------- 导入 / 导出书签 ---------------- */

function escapeHtml(s) {
  return String(s)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

async function exportBookmarks() {
  try {
    const [root] = await chrome.bookmarks.getTree();
    const lines = [
      '<!DOCTYPE NETSCAPE-Bookmark-file-1>',
      '<META HTTP-EQUIV="Content-Type" CONTENT="text/html; charset=UTF-8">',
      '<TITLE>Bookmarks</TITLE>',
      '<H1>Bookmarks</H1>',
      '<DL><p>',
    ];

    function walk(node, depth) {
      const pad = '    '.repeat(depth);
      for (const child of node.children || []) {
        if (child.url) {
          const date = child.dateAdded ? ` ADD_DATE="${Math.floor(child.dateAdded / 1000)}"` : '';
          lines.push(`${pad}<DT><A HREF="${escapeHtml(child.url)}"${date}>${escapeHtml(child.title || child.url)}</A>`);
        } else {
          const date = child.dateAdded ? ` ADD_DATE="${Math.floor(child.dateAdded / 1000)}"` : '';
          lines.push(`${pad}<DT><H3${date}>${escapeHtml(child.title || '')}</H3>`);
          lines.push(`${pad}<DL><p>`);
          walk(child, depth + 1);
          lines.push(`${pad}</DL><p>`);
        }
      }
    }

    walk(root, 1);
    lines.push('</DL><p>');

    const html = lines.join('\n');
    const blob = new Blob([html], { type: 'text/html;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    const d = new Date();
    const stamp = `${d.getFullYear()}${String(d.getMonth() + 1).padStart(2, '0')}${String(d.getDate()).padStart(2, '0')}`;
    a.href = url;
    a.download = `bookmarks_${stamp}.html`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 10000);
    setStatus('已导出书签文件');
  } catch (err) {
    setStatus('导出失败：' + err.message);
  }
}

// 解析浏览器通用的 Netscape 书签 HTML 文件
function parseBookmarkHtml(text) {
  const doc = new DOMParser().parseFromString(text, 'text/html');
  const topDls = Array.from(doc.querySelectorAll('dl')).filter((dl) => !dl.parentElement?.closest('dl'));

  function convertDL(dl) {
    const out = [];
    const nodes = Array.from(dl.children);
    for (let i = 0; i < nodes.length; i++) {
      const el = nodes[i];
      if (el.tagName !== 'DT') continue;

      let a = null;
      let h3 = null;
      let subDl = null;
      for (const c of el.children) {
        if (c.tagName === 'A') a = c;
        else if (c.tagName === 'H3') h3 = c;
        else if (c.tagName === 'DL') subDl = c;
      }

      if (a) {
        const href = (a.getAttribute('href') || '').trim();
        if (!href) continue;
        const title = (a.textContent || '').trim() || href;
        out.push({ type: 'bookmark', title, url: href });
      } else if (h3) {
        const title = (h3.textContent || '').trim() || '文件夹';
        if (!subDl) {
          // Netscape 格式中文件夹的 <DL> 紧跟在 <DT> 后面作为兄弟节点
          let j = i + 1;
          while (j < nodes.length && nodes[j].tagName !== 'DL' && nodes[j].tagName !== 'DT') j++;
          if (j < nodes.length && nodes[j].tagName === 'DL') {
            subDl = nodes[j];
            i = j;
          }
        }
        out.push({ type: 'folder', title, children: subDl ? convertDL(subDl) : [] });
      }
    }
    return out;
  }

  let items = [];
  for (const dl of topDls) items = items.concat(convertDL(dl));
  return items;
}

function countImportItems(items) {
  let n = 0;
  for (const it of items) {
    if (it.type === 'folder') n += countImportItems(it.children);
    else n++;
  }
  return n;
}

async function importItems(items, parentId) {
  let count = 0;
  for (const it of items) {
    if (it.type === 'folder') {
      const created = await chrome.bookmarks.create({ parentId, title: it.title });
      count += await importItems(it.children, created.id);
    } else {
      try {
        await chrome.bookmarks.create({ parentId, title: it.title, url: it.url });
        count++;
      } catch (_) {}
    }
  }
  return count;
}

els.fileImport.addEventListener('change', async () => {
  const file = els.fileImport.files && els.fileImport.files[0];
  els.fileImport.value = '';
  if (!file) return;

  setStatus('正在导入书签…');
  try {
    const text = await file.text();
    const items = parseBookmarkHtml(text);
    const total = countImportItems(items);
    if (!total && !items.some((it) => it.type === 'folder')) {
      setStatus('没有在文件中找到可导入的书签');
      return;
    }

    // 与浏览器自带管理器一致：导入到书签栏下的「已导入」文件夹
    const rootId = rootFolders[0]?.id || (await chrome.bookmarks.getTree())[0].children?.[0]?.id;
    if (!rootId) throw new Error('找不到书签栏');
    const children = await chrome.bookmarks.getChildren(rootId);
    let importedFolder = children.find((c) => !c.url && c.title === '已导入');
    if (!importedFolder) {
      importedFolder = await chrome.bookmarks.create({ parentId: rootId, title: '已导入' });
    }

    const count = await importItems(items, importedFolder.id);
    pendingSelectId = importedFolder.id;
    refreshSoon();
    setStatus(`已导入 ${count} 个书签`);
  } catch (err) {
    setStatus('导入失败：' + err.message);
  }
});

/* ---------------- 对话框 ---------------- */

function openBookmarkDialog(node, parentId) {
  editing = { kind: 'bookmark', mode: node ? 'edit' : 'create', node };
  els.formTitle.textContent = node ? '编辑书签' : '添加新书签';
  els.rowTitle.hidden = false;
  els.rowUrl.hidden = false;
  els.rowParent.hidden = false;
  els.fTitle.value = node ? node.title : '';
  els.fUrl.value = node ? node.url : '';
  buildFolderSelect(node ? node.parentId : parentId);
  els.formDialog.showModal();
  els.fTitle.focus();
  els.fTitle.select();
}

function openFolderDialog(node, parentId) {
  editing = { kind: 'folder', mode: node ? 'edit' : 'create', node };
  els.formTitle.textContent = node ? '重命名文件夹' : '添加新文件夹';
  els.rowTitle.hidden = false;
  els.rowUrl.hidden = true;
  els.rowParent.hidden = !!node;
  els.fTitle.value = node ? node.title || '' : '';
  if (!node) buildFolderSelect(parentId);
  els.formDialog.showModal();
  els.fTitle.focus();
  els.fTitle.select();
}

function normalizeUrl(raw) {
  let url = raw.trim();
  if (!url) return '';
  if (!/^[a-z][a-z0-9+.-]*:/i.test(url)) url = 'https://' + url;
  return url;
}

els.form.addEventListener('submit', async (e) => {
  e.preventDefault();
  if (!editing) return;
  const title = els.fTitle.value.trim();
  try {
    if (editing.kind === 'bookmark') {
      const url = normalizeUrl(els.fUrl.value);
      if (!url) {
        els.fUrl.focus();
        return;
      }
      if (editing.mode === 'create') {
        const parentId = els.fParent.value || defaultParentId();
        await chrome.bookmarks.create({ parentId, title: title || url, url });
        focusFolder(parentId);
      } else {
        await chrome.bookmarks.update(editing.node.id, { title, url });
        const parentId = els.fParent.value;
        if (parentId && parentId !== editing.node.parentId) {
          await chrome.bookmarks.move(editing.node.id, { parentId });
        }
      }
    } else {
      if (!title) {
        els.fTitle.focus();
        return;
      }
      if (editing.mode === 'create') {
        const parentId = els.fParent.value || defaultParentId();
        await chrome.bookmarks.create({ parentId, title });
        focusFolder(parentId);
      } else {
        await chrome.bookmarks.update(editing.node.id, { title });
      }
    }
    els.formDialog.close();
    editing = null;
    refreshSoon();
  } catch (err) {
    setStatus('保存失败：' + err.message);
  }
});

els.formCancel.addEventListener('click', () => {
  els.formDialog.close();
  editing = null;
});

function confirmDelete(message, action) {
  els.confirmText.textContent = message;
  els.confirmOk.onclick = async () => {
    els.confirmDialog.close();
    try {
      await action();
      refreshSoon();
    } catch (err) {
      setStatus('删除失败：' + err.message);
    }
  };
  els.confirmDialog.showModal();
}

els.confirmCancel.addEventListener('click', () => els.confirmDialog.close());

/* ---------------- 顶部交互 ---------------- */

let searchTimer = 0;
els.search.addEventListener('input', () => {
  clearTimeout(searchTimer);
  searchTimer = setTimeout(render, 80);
});

// 纵向滚轮转成横向滚动，方便向右查看多列
els.bookmarks.addEventListener(
  'wheel',
  (e) => {
    if (Math.abs(e.deltaY) > Math.abs(e.deltaX) && els.bookmarks.scrollWidth > els.bookmarks.clientWidth) {
      els.bookmarks.scrollLeft += e.deltaY;
      e.preventDefault();
    }
  },
  { passive: false }
);

els.toggle.addEventListener('click', () => {
  els.sidebar.classList.toggle('hidden');
});

els.menuBtn.addEventListener('click', (e) => {
  e.stopPropagation();
  showMainMenu(els.menuBtn);
});

// 如果面板本身已经是在完整标签页里打开的，就不需要“最大化”按钮了
(async () => {
  try {
    const tab = await chrome.tabs.getCurrent();
    if (tab) {
      els.openTab.hidden = true;
      document.documentElement.dataset.mode = 'tab';
    }
  } catch (_) {}
})();

// 最大化：把当前标签页直接切换成完整面板（不新开标签页），
// 然后让后台关闭该标签页的侧边栏，避免左侧重复显示。
// 当前页不允许被替换（如 chrome:// 页面）时才回退到新开标签页。
els.openTab.addEventListener('click', async () => {
  const url = chrome.runtime.getURL('panel.html');
  let tabId = null;
  try {
    const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
    if (tab?.id != null) {
      tabId = tab.id;
      await chrome.tabs.update(tabId, { url });
    } else {
      const created = await chrome.tabs.create({ url });
      tabId = created?.id ?? null;
    }
  } catch (_) {
    try {
      const created = await chrome.tabs.create({ url });
      tabId = created?.id ?? null;
    } catch (_) {}
  }

  // 新标签页打开时侧边栏属于原标签页，这里对当前窗口也尝试关闭
  try {
    await chrome.runtime.sendMessage({ type: 'closeSidePanel', tabId });
  } catch (_) {}
});

window.addEventListener('click', hideMenu);
window.addEventListener('resize', () => {
  hideMenu();
  renderBreadcrumb();
});
window.addEventListener('blur', hideMenu);
document.addEventListener('scroll', hideMenu, true);
window.addEventListener('keydown', (e) => {
  if (e.key === 'Escape') hideMenu();
});
els.main.addEventListener('contextmenu', (e) => {
  if (e.target === els.main || e.target === els.bookmarks) {
    e.preventDefault();
    hideMenu();
  }
});

/* ---------------- 实时监听浏览器书签变化 ---------------- */

function scheduleReload() {
  clearTimeout(reloadTimer);
  reloadTimer = setTimeout(async () => {
    try {
      const scrollLeft = els.bookmarks.scrollLeft;
      const sideScroll = els.sidebar.scrollTop;
      await load();
      els.bookmarks.scrollLeft = scrollLeft;
      els.sidebar.scrollTop = sideScroll;
    } catch (err) {
      setStatus('刷新失败：' + err.message);
    }
  }, 120);
}

function refreshSoon() {
  scheduleReload();
}

for (const evt of ['onCreated', 'onRemoved', 'onChanged', 'onMoved', 'onChildrenReordered']) {
  chrome.bookmarks[evt].addListener(scheduleReload);
}
chrome.bookmarks.onImportEnded.addListener(scheduleReload);

// 打开面板时自动聚焦搜索框
els.search.focus();
load().catch((err) => {
  setStatus('加载书签失败：' + err.message);
});
