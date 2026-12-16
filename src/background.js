// Bindy's service worker: the only channel between the frames of a tab.
//
// Content scripts in different frames can't message each other directly, and
// page scripts can't reach chrome.runtime at all, so nothing relayed here can
// be forged or read by a website. Child frames may only talk to the top frame;
// only the top frame may tell child frames to act.

function toTopFrame(tabId, msg) {
  return chrome.tabs.sendMessage(tabId, msg, { frameId: 0 });
}

chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
  if (!msg || typeof msg.type !== "string") return;

  if (msg.type === "bindy-open-settings") {
    chrome.runtime.openOptionsPage();
    return;
  }

  const tabId = sender.tab?.id;
  if (tabId === undefined) return;
  const fromTop = sender.frameId === 0;

  switch (msg.type) {
    // Child frame -> top frame, tagged with the frame it really came from.
    case "bindy-key":
    case "bindy-picked":
    case "bindy-hello-ack":
      if (fromTop) return;
      toTopFrame(tabId, { ...msg, frameId: sender.frameId }).catch(() => {});
      return;

    // Child frame asks the top frame which hotkeys are live on this page.
    case "bindy-get-keys":
      if (fromTop) return;
      toTopFrame(tabId, { type: "bindy-get-keys" }).then(
        (keys) => sendResponse(keys ?? null),
        () => sendResponse(null),
      );
      return true;

    // Top frame -> one child frame. Responds with whether it was delivered.
    case "bindy-dispatch":
      if (!fromTop || !Number.isInteger(msg.frameId) || msg.frameId === 0) return;
      chrome.tabs.sendMessage(tabId, msg, { frameId: msg.frameId }).then(
        () => sendResponse(true),
        () => sendResponse(false),
      );
      return true;

    // Top frame -> every frame in the tab.
    case "bindy-bind-mode":
    case "bindy-keys":
      if (!fromTop) return;
      chrome.tabs.sendMessage(tabId, msg).catch(() => {});
      return;
  }
});
