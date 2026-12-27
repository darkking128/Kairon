// node cdp.mjs <js 檔>：在 app 頁面執行；node cdp.mjs --shot out.png
import fs from 'node:fs';

const list = await (await fetch('http://127.0.0.1:9333/json')).json();
const ws = new WebSocket(list.find(t => t.url.startsWith('https://app.litemail')).webSocketDebuggerUrl);
await new Promise(r => ws.onopen = r);
let n = 0;
const waiting = new Map();
ws.onmessage = e => { const m = JSON.parse(e.data); waiting.get(m.id)?.(m); };
const send = (method, params) => new Promise(r => { waiting.set(++n, r); ws.send(JSON.stringify({ id: n, method, params })); });
if (process.argv[2] === '--shot') {
  const r = await send('Page.captureScreenshot', {});
  fs.writeFileSync(process.argv[3], Buffer.from(r.result.data, 'base64'));
} else {
  const r = await send('Runtime.evaluate', { expression: fs.readFileSync(process.argv[2], 'utf8'), awaitPromise: true, returnByValue: true });
  console.log(JSON.stringify(r.result.exceptionDetails?.exception?.description ?? r.result.result.value, null, 1));
}
ws.close();
