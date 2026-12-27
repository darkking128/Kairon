// 和外層的程式溝通：電腦版是 WebView2，iOS 版是 WKWebView。在一般瀏覽器 host 是 null
const webview = globalThis.chrome?.webview;
const pending = new Map();
let nextId = 1e9; // 信件頁的編號從 1 開始，錯開才不會收錯回覆
webview?.addEventListener('message', ({ data: m }) => {
  const p = pending.get(m.id);
  pending.delete(m.id);
  if (p) m.ok ? p.ok(m.data) : p.fail(new Error(m.error));
});
const ios = globalThis.webkit?.messageHandlers?.kairon;
export const win = !!webview;
export const host = webview ? (cmd, args = {}) => new Promise((ok, fail) => {
  pending.set(++nextId, { ok, fail });
  webview.postMessage({ id: nextId, cmd, args });
}) : ios ? (cmd, args = {}) => ios.postMessage({ cmd, args }).catch(e => { throw new Error(e?.message || String(e)); }) : null;
