/*
 * Node regression test for app-shell/native-bridge.js (no browser needed).
 *
 * Simulates the two Android save entry points:
 *  1. window.rpenChartExport.save(name, bytes) — the path saveChartExport() prefers
 *  2. a click on <a download href="blob:..."> — the path every other export uses
 * and asserts that the fake native bridge receives the exact bytes.
 *
 * Run: node tools/probe-bridge.mjs
 */
import { readFile } from 'node:fs/promises';
import { createContext, runInContext } from 'node:vm';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = resolve(fileURLToPath(new URL('../', import.meta.url)));
const source = await readFile(resolve(here, 'app-shell/native-bridge.js'), 'utf8');

const saves = [];
const listeners = [];
const toasts = [];

const fakeElement = (tag, attributes = {}) => ({
  tagName: tag.toUpperCase(),
  nodeType: 1,
  attributes,
  hasAttribute: name => name in attributes,
  getAttribute: name => attributes[name] ?? null,
  closest(selector) {
    if (selector === 'a[download]' && this.tagName === 'A' && 'download' in attributes) return this;
    return null;
  },
  appendChild() {},
  set textContent(value) { this._text = value; },
  get textContent() { return this._text; },
  style: {},
  id: ''
});

const document = {
  body: fakeElement('body'),
  createElement: tag => fakeElement(tag),
  getElementById: () => null,
  addEventListener: (type, handler, capture) => { if (type === 'click' && capture) listeners.push(handler); }
};

const window = {
  setTimeout,
  clearTimeout,
  setInterval,
  clearInterval,
  addEventListener() {},
  RpenNativeSave: {
    begin(name, mime) {
      const entry = { name, mime, chunks: [] };
      saves.push(entry);
      return 'token-' + (saves.length - 1);
    },
    append(token, base64) {
      saves[Number(token.slice(6))].chunks.push(Buffer.from(base64, 'base64'));
      return true;
    },
    finish(token) {
      const entry = saves[Number(token.slice(6))];
      entry.bytes = Buffer.concat(entry.chunks);
      return '下载/RePhiEditNext/' + entry.name;
    },
    abort() {}
  }
};

const context = createContext({
  window,
  document,
  console,
  setTimeout,
  clearTimeout,
  setInterval,
  clearInterval,
  btoa: value => Buffer.from(value, 'binary').toString('base64'),
  Uint8Array,
  ArrayBuffer,
  Blob,
  URL,
  fetch: (...args) => fetch(...args),
  Element: class Element {},
  Promise,
  Error,
  String,
  Number,
  Math,
  JSON
});
context.globalThis = context;
window.rpenChartExport = undefined;

runInContext(source, context);

if (typeof window.rpenChartExport?.save !== 'function') throw new Error('rpenChartExport was not installed');

// 1) chart export path: 1.2 MB of pseudo-random bytes.
const chartBytes = new Uint8Array(1_200_000);
for (let index = 0; index < chartBytes.length; index++) chartBytes[index] = (index * 31 + 7) & 255;
const chartResult = await window.rpenChartExport.save('test chart.pez', chartBytes);
if (!chartResult.ok) throw new Error('chart save failed: ' + chartResult.error);
const chartSave = saves.at(-1);
if (chartSave.name !== 'test chart.pez') throw new Error('wrong name: ' + chartSave.name);
if (chartSave.mime !== 'application/zip') throw new Error('wrong mime: ' + chartSave.mime);
if (Buffer.compare(chartSave.bytes, Buffer.from(chartBytes)) !== 0) throw new Error('chart bytes differ');
console.log('chart export ok:', chartResult.result, chartSave.bytes.length, 'bytes');

// 2) anchor-click path: blob URL, JSON payload.
const payload = JSON.stringify({ judgeLineList: [{ notes: [{ startTime: [1, 0, 1] }] }] });
const blob = new Blob([payload], { type: 'application/json' });
const url = URL.createObjectURL(blob);
const anchor = fakeElement('a', { href: url, download: 'chart.json' });
const event = {
  target: anchor,
  defaultPrevented: false,
  preventDefault() { this.defaultPrevented = true; },
  stopImmediatePropagation() {},
  composedPath: () => [anchor]
};
for (const listener of listeners) listener(event);
await new Promise(done => setTimeout(done, 300));
const clickSave = saves.at(-1);
if (clickSave.name !== 'chart.json') throw new Error('click save name: ' + clickSave.name);
if (clickSave.bytes.toString('utf8') !== payload) throw new Error('click bytes differ');
if (!event.defaultPrevented) throw new Error('click was not intercepted');
console.log('anchor export ok:', clickSave.name, clickSave.bytes.length, 'bytes');

// 3) empty payload must be rejected before creating a native row.
const empty = await window.rpenChartExport.save('empty.json', new Uint8Array(0));
if (empty.ok !== false || !/0 字节/.test(empty.error)) throw new Error('empty payload was not rejected: ' + JSON.stringify(empty));
console.log('empty payload rejected:', empty.error);

console.log('bridge tests passed');
