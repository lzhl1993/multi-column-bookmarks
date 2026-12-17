chrome.sidePanel.setPanelBehavior({ openPanelOnActionClick: false }).catch(() => {});

// 点击扩展按钮时，直接在新标签页打开完整面板
chrome.action.onClicked.addListener(() => {
  chrome.tabs.create({ url: chrome.runtime.getURL('panel.html') });
});

// 关闭指定标签页上的侧边栏（由面板在“最大化”后请求）
chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
  if (!msg || msg.type !== 'closeSidePanel') return;
  (async () => {
    const tabId = msg.tabId ?? sender.tab?.id;
    let ok = false;

    // 1) 新版 Chrome 提供的 close()
    try {
      if (chrome.sidePanel && typeof chrome.sidePanel.close === 'function') {
        await chrome.sidePanel.close(tabId != null ? { tabId } : undefined);
        ok = true;
      }
    } catch (_) {}

    // 2) 旧版没有 close() 时，禁用该标签页的侧边栏，它会被自动收起
    if (!ok) {
      try {
        if (chrome.sidePanel && chrome.sidePanel.setOptions && tabId != null) {
          await chrome.sidePanel.setOptions({ tabId, enabled: false });
          ok = true;
        }
      } catch (_) {}
    }

    sendResponse({ ok });
  })();
  return true;
});
