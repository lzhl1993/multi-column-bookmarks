const FAVICON_BASE = chrome.runtime.getURL('/_favicon/');
const FOLDER_ICON =
  'data:image/svg+xml;utf8,' +
  encodeURIComponent(
    '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 16 16"><path fill="#434fcf" d="M1.5 3.5h4.2l1.5 1.6h7.3v7.4h-13z"/></svg>'
  );
const DEFAULT_ICON =
  'data:image/svg+xml;utf8,' +
  encodeURIComponent(
    '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 16 16"><circle cx="8" cy="8" r="6" fill="none" stroke="%239aa0a6" stroke-width="1.4"/><path d="M2 8h12M8 2c2 2 2 10 0 12M8 2c-2 2-2 10 0 12" fill="none" stroke="%239aa0a6" stroke-width="1"/></svg>'
  );

const els = {
  sidebar: document.getElementById('sidebar'),
  sidebarResizer: document.getElementById('sidebar-resizer'),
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
  webdavDialog: document.getElementById('webdav-dialog'),
  wdUrl: document.getElementById('wd-url'),
  wdUser: document.getElementById('wd-user'),
  wdPass: document.getElementById('wd-pass'),
  wdKeep: document.getElementById('wd-keep'),
  wdAuto: document.getElementById('wd-auto'),
  wdStatus: document.getElementById('wd-status'),
  wdList: document.getElementById('wd-list'),
  wdRefresh: document.getElementById('wd-refresh'),
  wdClose: document.getElementById('wd-close'),
  wdSave: document.getElementById('wd-save'),
  wdBackup: document.getElementById('wd-backup'),
  wdTest: document.getElementById('wd-test'),
  wdConnDot: document.getElementById('wd-conn-dot'),
  wdConnText: document.getElementById('wd-conn-text'),
  localBackup: document.getElementById('local-backup'),
  localRestore: document.getElementById('local-restore'),
  fileRestoreJson: document.getElementById('file-restore-json'),
};

let categories = []; // 全部书签 + 所有文件夹（包括 书签栏/其他书签 等根节点）
let allItems = [];
let allGroups = []; // 「全部书签」视图下按文件夹分组的书签
let folderOptions = []; // 所有真实文件夹（根节点 + 子文件夹），用于下拉选择和路径
let catsById = new Map();
let childrenByParent = new Map();
let rootFolders = []; // 书签栏、其他书签 等
let selectedId = 'all';
let globalView = 'horizontal'; // 全局文件夹视图：horizontal | vertical
let onlineFavicons = false; // 可选：直接从网站联网获取 /favicon.ico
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

function remoteFaviconUrl(url) {
  try {
    const u = new URL(url);
    if (u.protocol === 'http:' || u.protocol === 'https:') return u.origin + '/favicon.ico';
  } catch (_) {}
  return '';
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
    title: '首页',
    items: allItems,
    depth: 0,
    pathArr: [{ id: 'all', title: '首页' }],
    isAll: true,
  };
  const allVerticalCat = {
    id: 'all-v',
    title: '首页',
    items: allItems,
    depth: 0,
    pathArr: [{ id: 'all-v', title: '首页' }],
    isAll: true,
    isVertical: true,
  };
  categories.push(allCat);
  catsById.set('all', allCat);
  categories.push(allVerticalCat);
  catsById.set('all-v', allVerticalCat);

  // 递归遍历所有文件夹（树结构），根节点（书签栏等）也是可选分类
  function walk(node, depth, parentPath) {
    const title = node.title || (rootFolderIds.has(node.id) ? rootTitle(node) : '(未命名文件夹)');
    const pathArr = parentPath.concat({ id: node.id, title });
    const items = [];
    collect(node, pathArr.map((p) => p.title), items);
    const folderChildren = (node.children || []).filter((c) => !c.url);
    const directItems = [];
    for (const c of node.children || []) {
      if (!c.url) continue;
      directItems.push({
        id: c.id,
        title: (c.title || c.url).trim(),
        url: c.url,
        index: c.index ?? 0,
        folderPath: pathArr.map((p) => p.title).join(' / '),
        parentId: node.id,
      });
    }

    const cat = {
      id: node.id,
      title,
      items,
      directItems,
      childFolders: [],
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

    for (const child of folderChildren) {
      const childCat = walk(child, depth + 1, pathArr);
      if (childCat) cat.childFolders.push(childCat);
    }
    return cat;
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
  if (allCat) addSideRow(allCat, true);
  for (const rf of rootFolders) addSideRow(rf, false);

  function addSideRow(cat, isHome) {
    const isActive = isHome
      ? selectedId === 'all' || selectedId === 'all-v'
      : cat.id === selectedId;
    const div = document.createElement('div');
    div.className = 'side-item' + (isActive ? ' active' : '');
    div.title = cat.folderPath || cat.title;
    div.style.paddingLeft = 3 + cat.depth * 10 + 'px';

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
      arrow.className = 'side-arrow placeholder';
    }

    const name = document.createElement('span');
    name.className = 'side-name';
    name.textContent = cat.title;

    const count = document.createElement('span');
    count.className = 'side-count';
    count.textContent = String(cat.items.length);

    div.append(arrow, name, count);

    div.addEventListener('click', async () => {
      if (isHome) {
        const view = await getHomeDefaultView();
        selectCategory(view === 'vertical' ? 'all-v' : 'all');
      } else {
        selectCategory(cat.id);
      }
    });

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
      : [{ id: 'all', title: '首页' }, ...base];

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

function makeFolderTileEl(folder, container) {
  const div = document.createElement('div');
  div.className = 'bm folder-tile';
  div.title = (folder.folderPath ? folder.folderPath + '\n' : '') + folder.title;

  const img = document.createElement('img');
  img.className = 'bm-favicon';
  img.width = 16;
  img.height = 16;
  img.alt = '';
  img.src = FOLDER_ICON;

  const span = document.createElement('span');
  span.className = 'bm-title';
  span.textContent = folder.title;

  const count = document.createElement('span');
  count.className = 'folder-tile-count';
  count.textContent = String(folder.items.length);

  div.append(img, span, count);
  div.addEventListener('click', () => selectCategory(folder.id));
  div.addEventListener('contextmenu', (e) => {
    e.preventDefault();
    showFolderMenu(e, folder);
  });
  container.appendChild(div);
}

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

  // 图标候选链：开启联网获取时先试站点 /favicon.ico，再回退到浏览器本地 favicon，最后用默认图标
  const candidates = [];
  const pushCandidate = (u) => {
    if (u && !candidates.includes(u)) candidates.push(u);
  };
  if (onlineFavicons) pushCandidate(remoteFaviconUrl(b.url));
  pushCandidate(faviconUrl(b.url));
  pushCandidate(DEFAULT_ICON);
  let candidateIndex = 0;
  img.src = candidates[0];
  img.addEventListener('error', () => {
    candidateIndex++;
    if (candidateIndex < candidates.length) img.src = candidates[candidateIndex];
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
  const activeCat = selectedCategory();
  let items;

  if (query) {
    items = allItems.filter(
      (b) => b.title.toLowerCase().includes(query) || b.url.toLowerCase().includes(query)
    );
  } else {
    items = activeCat ? activeCat.items : [];
  }

  const isFolderView = !query && activeCat && activeCat.isFolder;
  const folderChildren = isFolderView ? activeCat.childFolders || [] : [];
  const directBookmarks = isFolderView ? activeCat.directItems || [] : [];

  els.bookmarks.textContent = '';

  setStatus(
    query
      ? `全局搜索 “${els.search.value.trim()}”：${items.length} 个书签`
      : `${activeCat ? activeCat.folderPath || activeCat.title : ''} · ${items.length} 个书签`
  );

  const isHomeView = selectedId === 'all' || selectedId === 'all-v';
  const isVertical = isHomeView ? selectedId === 'all-v' : globalView === 'vertical';
  els.bookmarks.classList.toggle('vertical', isVertical);

  if (!items.length) {
    els.empty.hidden = false;
    return;
  }
  els.empty.hidden = true;

  const frag = document.createDocumentFragment();

  const groupedAll =
    !query && (selectedId === 'all' || selectedId === 'all-v') && allGroups.length;

  if (groupedAll) {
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

      if (isVertical) {
        const section = document.createElement('section');
        section.className = 'v-group';
        const list = document.createElement('div');
        list.className = 'v-items';
        for (const b of group.items) makeBookmarkEl(b, list);
        section.append(heading, list);
        frag.appendChild(section);
      } else {
        frag.appendChild(heading);
        for (const b of group.items) makeBookmarkEl(b, frag);
      }
    }
  } else if (isFolderView) {
    // 文件夹视图：先显示子文件夹，再显示本层书签
    let container = frag;
    if (isVertical) {
      container = document.createElement('div');
      container.className = 'v-items';
      frag.appendChild(container);
    }
    for (const child of folderChildren) makeFolderTileEl(child, container);
    for (const b of directBookmarks) makeBookmarkEl(b, container);
  } else if (isVertical) {
    const list = document.createElement('div');
    list.className = 'v-items';
    for (const b of items) makeBookmarkEl(b, list);
    frag.appendChild(list);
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
    item.addEventListener('click', (e) => {
      e.stopPropagation();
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

async function getHomeDefaultView() {
  try {
    const d = await chrome.storage.local.get('homeDefaultView');
    return d.homeDefaultView === 'vertical' ? 'vertical' : 'horizontal';
  } catch (_) {
    return 'horizontal';
  }
}

async function getGlobalView() {
  try {
    const d = await chrome.storage.local.get('globalView');
    return d.globalView === 'vertical' ? 'vertical' : 'horizontal';
  } catch (_) {
    return 'horizontal';
  }
}

async function setHomeDefaultView(view) {
  try {
    await chrome.storage.local.set({ homeDefaultView: view });
  } catch (_) {}
  // 如果当前正停在首页视图，立即切换
  if (selectedId === 'all' || selectedId === 'all-v') {
    selectCategory(view === 'vertical' ? 'all-v' : 'all', false);
  }
  setStatus(view === 'vertical' ? '首页视图已设为竖版' : '首页视图已设为横版');
}

async function setGlobalView(view) {
  globalView = view === 'vertical' ? 'vertical' : 'horizontal';
  try {
    await chrome.storage.local.set({ globalView });
  } catch (_) {}
  // 当前若正在看某个文件夹，立即切换视图
  if (selectedId !== 'all' && selectedId !== 'all-v') {
    render();
  }
  setStatus(globalView === 'vertical' ? '全局视图已设为竖版' : '全局视图已设为横版');
}

async function setOnlineFavicons(enabled) {
  onlineFavicons = !!enabled;
  try {
    await chrome.storage.local.set({ onlineFavicons });
  } catch (_) {}
  faviconCache.clear();
  render();
  setStatus(
    onlineFavicons
      ? '已开启联网获取图标（直接从网站请求 /favicon.ico）'
      : '已关闭联网获取图标（仅使用浏览器本地缓存）'
  );
}

async function showViewMenu(x, y) {
  const hv = await getHomeDefaultView();
  const gv = await getGlobalView();
  const mark = (cur, v) => (cur === v ? ' ✓' : '');
  showMenu(x, y, [
    {
      label: '首页视图设置：横版' + mark(hv, 'horizontal'),
      action: () => setHomeDefaultView('horizontal'),
    },
    {
      label: '首页视图设置：竖版' + mark(hv, 'vertical'),
      action: () => setHomeDefaultView('vertical'),
    },
    '-',
    {
      label: '全局视图设置：横版' + mark(gv, 'horizontal'),
      action: () => setGlobalView('horizontal'),
    },
    {
      label: '全局视图设置：竖版' + mark(gv, 'vertical'),
      action: () => setGlobalView('vertical'),
    },
  ]);
}

function openDedupeTab(mode) {
  const url = chrome.runtime.getURL('dedupe.html') + (mode === 'exact' ? '?mode=exact' : '');
  chrome.tabs.create({ url });
}


async function showMainMenu(anchor) {
  const rect = anchor.getBoundingClientRect();
  const x = rect.left;
  const y = rect.bottom + 2;
  showMenu(x, y, [
    { label: '添加新书签', action: () => openBookmarkDialog(null, defaultParentId()) },
    { label: '添加新文件夹', action: () => openFolderDialog(null, defaultParentId()) },
    '-',
    { label: '视图设置', action: () => showViewMenu(x, y) },
    {
      label: '联网获取图标：' + (onlineFavicons ? '已开启 ✓' : '已关闭'),
      action: () => setOnlineFavicons(!onlineFavicons),
    },
    '-',
    { label: '导入书签…', action: () => els.fileImport.click() },
    { label: '导出书签', action: exportBookmarks },
    { label: '去重（完全匹配）…', action: () => openDedupeTab('exact') },
    { label: '去重（按主域名）…', action: () => openDedupeTab() },
    '-',
    { label: '备份与恢复…', action: openWebdavDialog },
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

function confirmDelete(message, action, opts = {}) {
  els.confirmText.textContent = message;
  els.confirmOk.textContent = opts.label || '删除';
  els.confirmOk.className = 'btn ' + (opts.danger === false ? 'primary' : 'danger');
  els.confirmOk.onclick = async () => {
    els.confirmDialog.close();
    try {
      await action();
      refreshSoon();
    } catch (err) {
      setStatus('操作失败：' + err.message);
    }
  };
  els.confirmDialog.showModal();
}

els.confirmCancel.addEventListener('click', () => els.confirmDialog.close());

/* ---------------- WebDAV 备份与恢复 ---------------- */

function sendBg(msg) {
  return new Promise((resolve) => {
    try {
      chrome.runtime.sendMessage(msg).then(
        (res) => resolve(res || { ok: false, error: '后台无响应' }),
        (err) => resolve({ ok: false, error: err.message })
      );
    } catch (err) {
      resolve({ ok: false, error: err.message });
    }
  });
}

function setWdStatus(text, kind) {
  els.wdStatus.textContent = text;
  els.wdStatus.className = 'wd-status' + (kind ? ' ' + kind : '');
}

function setWdConn(state, text) {
  els.wdConnDot.className = 'conn-dot' + (state ? ' ' + state : '');
  els.wdConnText.textContent = text;
}

function formatTime(ts) {
  const d = new Date(ts);
  const p = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}`;
}

async function openWebdavDialog() {
  const d = await chrome.storage.local.get([
    'webdavUrl',
    'webdavUser',
    'webdavPass',
    'webdavKeep',
    'webdavAuto',
    'lastWebdavBackupAt',
    'lastWebdavBackupName',
    'lastWebdavBackupError',
  ]);
  els.wdUrl.value = d.webdavUrl || '';
  els.wdUser.value = d.webdavUser || '';
  els.wdPass.value = d.webdavPass || '';
  els.wdKeep.value = d.webdavKeep || 10;
  els.wdAuto.checked = !!d.webdavAuto;

  if (d.lastWebdavBackupError) {
    setWdStatus('上次自动备份失败：' + d.lastWebdavBackupError, 'error');
  } else if (d.lastWebdavBackupAt) {
    setWdStatus(
      `上次备份：${formatTime(d.lastWebdavBackupAt)}${d.lastWebdavBackupName ? '（' + d.lastWebdavBackupName + '）' : ''}`,
      'ok'
    );
  } else {
    setWdStatus('未配置或尚未备份');
  }

  setWdConn('', '连通性未检测');
  els.wdList.textContent = '';
  els.webdavDialog.showModal();
  if (d.webdavUrl) {
    testWebdav(false);
    refreshWebdavList();
  }
}

async function saveWebdavSettings(requestPermission) {
  const url = els.wdUrl.value.trim();
  if (!url) {
    setWdStatus('请填写 WebDAV 服务器地址', 'error');
    return false;
  }
  let origin;
  try {
    origin = new URL(url).origin;
  } catch (_) {
    setWdStatus('服务器地址格式不正确（需以 http:// 或 https:// 开头）', 'error');
    return false;
  }
  if (requestPermission && chrome.permissions) {
    try {
      const granted = await chrome.permissions.request({ origins: [origin + '/*'] });
      if (!granted) {
        setWdStatus('未授予访问该服务器的权限，无法连接', 'error');
        return false;
      }
    } catch (err) {
      setWdStatus('申请服务器访问权限失败：' + err.message, 'error');
      return false;
    }
  }

  const keep = Math.max(1, Math.min(50, parseInt(els.wdKeep.value, 10) || 10));
  await chrome.storage.local.set({
    webdavUrl: url,
    webdavUser: els.wdUser.value.trim(),
    webdavPass: els.wdPass.value,
    webdavKeep: keep,
    webdavAuto: els.wdAuto.checked,
  });
  await sendBg({ type: 'webdavConfigChanged' });
  return true;
}

async function testWebdav(saveFirst = true) {
  if (saveFirst && !(await saveWebdavSettings(true))) return;
  setWdConn('testing', '检测中…');
  const res = await sendBg({ type: 'webdavTest' });
  if (!res.ok) {
    setWdConn('err', '连接失败：' + res.error);
    return;
  }
  setWdConn('ok', '连接正常');
  setWdStatus('WebDAV 连通性正常', 'ok');
  if (saveFirst) refreshWebdavList();
}

async function refreshWebdavList() {
  els.wdList.textContent = '';
  const msg = document.createElement('div');
  msg.className = 'wd-empty';
  msg.textContent = '正在读取远端备份列表…';
  els.wdList.appendChild(msg);

  const res = await sendBg({ type: 'webdavList' });
  els.wdList.textContent = '';

  if (!res.ok) {
    const err = document.createElement('div');
    err.className = 'wd-empty';
    err.textContent = '读取列表失败：' + res.error;
    els.wdList.appendChild(err);
    return;
  }
  if (!res.list.length) {
    const err = document.createElement('div');
    err.className = 'wd-empty';
    err.textContent = '远端还没有备份文件';
    els.wdList.appendChild(err);
    return;
  }

  for (const name of res.list) {
    const row = document.createElement('div');
    row.className = 'wd-file';
    const label = document.createElement('span');
    label.className = 'wd-file-name';
    label.textContent = name;
    label.title = name;
    const actions = document.createElement('div');
    actions.className = 'wd-file-actions';

    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'btn small';
    btn.textContent = '恢复';
    btn.addEventListener('click', () => restoreFromWebdav(name));

    const delBtn = document.createElement('button');
    delBtn.type = 'button';
    delBtn.className = 'btn small danger-text';
    delBtn.textContent = '删除';
    delBtn.addEventListener('click', () => {
      confirmDelete(
        `确定删除远端备份「${name}」吗？此操作不可撤销。`,
        async () => {
          const r = await sendBg({ type: 'webdavDelete', name });
          if (!r.ok) throw new Error(r.error);
          setWdStatus(`已删除远端备份：${name}`, 'ok');
          await refreshWebdavList();
        },
        { label: '删除' }
      );
    });

    actions.append(btn, delBtn);
    row.append(label, actions);
    els.wdList.appendChild(row);
  }
}

function backupNodeToItems(node) {
  const items = [];
  for (const child of node.children || []) {
    if (child.url) {
      items.push({ type: 'bookmark', title: child.title || child.url, url: child.url });
    } else {
      items.push({
        type: 'folder',
        title: child.title || '文件夹',
        children: backupNodeToItems(child),
      });
    }
  }
  return items;
}

async function importBackupObject(data) {
  if (!data || data.format !== 'multi-column-bookmarks-backup' || !data.tree) {
    throw new Error('备份文件格式不匹配');
  }
  const items = backupNodeToItems(data.tree);
  const total = countImportItems(items);
  if (!total && !items.some((it) => it.type === 'folder')) {
    throw new Error('备份里没有书签');
  }

  // 恢复前把当前书签树存一份本地快照，以便出问题时可回溯
  try {
    const current = await chrome.bookmarks.getTree();
    await chrome.storage.local.set({
      preRestoreBackup: JSON.stringify({
        format: 'multi-column-bookmarks-backup',
        version: 1,
        exportedAt: new Date().toISOString(),
        tree: current[0],
      }),
      preRestoreBackupAt: Date.now(),
    });
  } catch (_) {}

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
  return count;
}

function restoreFromWebdav(name) {
  confirmDelete(
    `将把备份「${name}」中的书签导入到「书签栏 › 已导入」，不会删除或覆盖现有书签。确定恢复吗？`,
    async () => {
      setWdStatus('正在下载备份…');
      const res = await sendBg({ type: 'webdavGet', name });
      if (!res.ok) throw new Error(res.error);
      let data;
      try {
        data = JSON.parse(res.text);
      } catch (_) {
        throw new Error('备份文件不是有效的 JSON');
      }
      const count = await importBackupObject(data);
      setWdStatus(`已恢复 ${count} 个书签到「已导入」`, 'ok');
      await refreshWebdavList();
    },
    { label: '恢复', danger: false }
  );
}

async function localBackup() {
  setWdStatus('正在生成本地备份…');
  const res = await sendBg({ type: 'backupExport' });
  if (!res.ok) {
    setWdStatus('本地备份失败：' + res.error, 'error');
    return;
  }
  const blob = new Blob([res.json], { type: 'application/json;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = res.filename || 'bookmark-backup.json';
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 10000);
  setWdStatus('已导出本地备份：' + a.download, 'ok');
}

els.fileRestoreJson.addEventListener('change', async () => {
  const file = els.fileRestoreJson.files && els.fileRestoreJson.files[0];
  els.fileRestoreJson.value = '';
  if (!file) return;

  let data;
  try {
    data = JSON.parse(await file.text());
  } catch (_) {
    setWdStatus('本地恢复失败：不是有效的 JSON 文件', 'error');
    return;
  }
  if (!data || data.format !== 'multi-column-bookmarks-backup' || !data.tree) {
    setWdStatus('本地恢复失败：备份文件格式不匹配', 'error');
    return;
  }

  confirmDelete(
    `将把本地备份「${file.name}」中的书签导入到「书签栏 › 已导入」，不会删除或覆盖现有书签。确定恢复吗？`,
    async () => {
      const count = await importBackupObject(data);
      setWdStatus(`已恢复 ${count} 个书签到「已导入」`, 'ok');
    },
    { label: '恢复', danger: false }
  );
});

els.wdSave.addEventListener('click', async () => {
  if (!(await saveWebdavSettings(true))) return;
  setWdStatus('设置已保存', 'ok');
});

els.wdBackup.addEventListener('click', async () => {
  if (!(await saveWebdavSettings(true))) return;
  setWdStatus('正在备份到 WebDAV…');
  const res = await sendBg({ type: 'webdavBackup' });
  if (!res.ok) {
    setWdStatus('备份失败：' + res.error, 'error');
    return;
  }
  const r = res.result;
  setWdConn('ok', '连接正常');
  setWdStatus(
    `备份成功：${r.name}` + (r.removed ? `（已清理 ${r.removed} 份旧备份）` : ''),
    'ok'
  );
  await refreshWebdavList();
});

els.wdTest.addEventListener('click', () => testWebdav(true));
els.wdRefresh.addEventListener('click', () => refreshWebdavList());
els.wdClose.addEventListener('click', () => els.webdavDialog.close());
els.localBackup.addEventListener('click', localBackup);
els.localRestore.addEventListener('click', () => els.fileRestoreJson.click());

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
    if (els.bookmarks.classList.contains('vertical')) return;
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

/* ---------------- 侧栏宽度可拖动调整 ---------------- */

const SIDEBAR_DEFAULT_WIDTH = 212;

function applySidebarWidth(w) {
  const width = Math.max(130, Math.min(520, Math.round(w || SIDEBAR_DEFAULT_WIDTH)));
  els.sidebar.style.width = width + 'px';
  els.sidebar.style.flexBasis = width + 'px';
}

els.sidebarResizer.addEventListener('mousedown', (e) => {
  e.preventDefault();
  document.body.classList.add('resizing');

  const onMove = (ev) => {
    const left = els.sidebar.getBoundingClientRect().left;
    applySidebarWidth(ev.clientX - left);
  };
  const onUp = () => {
    document.body.classList.remove('resizing');
    window.removeEventListener('mousemove', onMove);
    window.removeEventListener('mouseup', onUp);
    const w = Math.round(els.sidebar.getBoundingClientRect().width);
    chrome.storage.local.set({ sidebarWidth: w }).catch(() => {});
  };
  window.addEventListener('mousemove', onMove);
  window.addEventListener('mouseup', onUp);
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
      const scrollTop = els.bookmarks.scrollTop;
      const sideScroll = els.sidebar.scrollTop;
      await load();
      els.bookmarks.scrollLeft = scrollLeft;
      els.bookmarks.scrollTop = scrollTop;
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
(async () => {
  let view = 'horizontal';
  let width = SIDEBAR_DEFAULT_WIDTH;
  try {
    const d = await chrome.storage.local.get([
      'homeDefaultView',
      'globalView',
      'sidebarWidth',
      'onlineFavicons',
    ]);
    if (d.homeDefaultView === 'vertical') view = 'vertical';
    if (d.globalView === 'vertical') globalView = 'vertical';
    else globalView = 'horizontal';
    onlineFavicons = !!d.onlineFavicons;
    if (typeof d.sidebarWidth === 'number') width = d.sidebarWidth;
  } catch (_) {}
  selectedId = view === 'vertical' ? 'all-v' : 'all';
  applySidebarWidth(width);
  await load();
})().catch((err) => {
  setStatus('加载书签失败：' + err.message);
});
