/*
 * Re:PhiEdit Next — Android save bridge.
 *
 * The editor exports charts and videos by creating an <a download href="blob:..."> and clicking it.
 * A WebView cannot save a blob: URL, so this shim streams the bytes to the native side in chunks
 * (RpenNativeSave), which writes them under 下载/RePhiEditNext/.
 *
 * Two entry points:
 *  - window.rpenChartExport (same interface as the Electron preload): used by saveChartExport(),
 *    so chart exports surface failures in the export dialog instead of failing silently.
 *  - capture-phase click interception + window.__rpenAndroidDownload: covers every other
 *    download (PEZ/ZIP library backup, video, skins, ...) and WebView's DownloadListener.
 *
 * Loaded as a classic script before the editor module, and inert in a normal browser.
 */
(function () {
  'use strict';

  // The editor uses this flag to switch to the touch-first mobile shell even before the
  // RpenNativeSave interface becomes visible.
  window.__RPEN_ANDROID_SHELL__ = true;

  var CHUNK = 512 * 1024;
  var installed = false;

  function api() {
    var bridge = window.RpenNativeSave;
    return bridge && typeof bridge.begin === 'function' ? bridge : null;
  }

  function toBase64(bytes) {
    var parts = [];
    for (var offset = 0; offset < bytes.length; offset += 0x8000) {
      parts.push(String.fromCharCode.apply(null, bytes.subarray(offset, offset + 0x8000)));
    }
    return btoa(parts.join(''));
  }

  function toast(message, failed) {
    var host = document.getElementById('rpen-android-toast');
    if (!host) {
      host = document.createElement('div');
      host.id = 'rpen-android-toast';
      host.style.cssText = 'position:fixed;left:50%;bottom:32px;transform:translateX(-50%);z-index:2147483647;'
        + 'max-width:78vw;padding:10px 16px;border-radius:8px;font:13px/1.5 system-ui,sans-serif;'
        + 'box-shadow:0 4px 18px #0009;pointer-events:none;transition:opacity .2s;white-space:pre-wrap';
      document.body.appendChild(host);
    }
    host.style.background = failed ? '#5c2222' : '#24402c';
    host.style.color = '#f2f2f2';
    host.style.opacity = '1';
    host.textContent = message;
    clearTimeout(host.__timer);
    host.__timer = setTimeout(function () { host.style.opacity = '0'; }, failed ? 6000 : 3500);
  }

  function mimeFor(name, fallback) {
    var extension = String(name || '').split('.').pop().toLowerCase();
    if (extension === 'json') return 'application/json';
    if (extension === 'pez' || extension === 'zip') return 'application/zip';
    return fallback || 'application/octet-stream';
  }

  function begin(name, mime) {
    var bridge = api();
    if (!bridge) throw new Error('原生保存接口未就绪，请稍后重试');
    var token = bridge.begin(name, mime);
    if (!token || token.charAt(0) === '!') throw new Error(String(token || '无法开始保存').slice(1));
    return token;
  }

  function finish(token) {
    var bridge = api();
    var where = bridge.finish(token);
    if (typeof where === 'string' && where.charAt(0) === '!') throw new Error(where.slice(1));
    return where;
  }

  function abort(token) {
    try { api() && api().abort(token); } catch (ignored) { /* already finished */ }
  }

  // Writes an already-materialised byte array. Yields between chunks so a large PEZ/video does not
  // freeze the editor's UI thread.
  async function saveBytes(name, bytes, mime) {
    if (!bytes || !bytes.byteLength) throw new Error('导出内容为空（0 字节），请检查谱面数据');
    if (!api()) throw new Error('原生保存接口未就绪，请稍后重试');
    var token = begin(name, mime);
    try {
      for (var offset = 0; offset < bytes.byteLength; offset += CHUNK) {
        var chunk = bytes.subarray(offset, Math.min(offset + CHUNK, bytes.byteLength));
        if (!api().append(token, toBase64(chunk))) throw new Error('写入失败，存储空间可能不足');
        if (offset + CHUNK < bytes.byteLength) await new Promise(function (resolve) { setTimeout(resolve, 0); });
      }
      return finish(token);
    } catch (error) {
      abort(token);
      throw error;
    }
  }

  async function saveBlob(url, name) {
    var response = await fetch(url);
    if (!response.ok) throw new Error('读取导出数据失败（' + response.status + '）');
    var blob = await response.blob();
    if (!blob.size) throw new Error('导出内容为空（0 字节），请检查谱面数据');
    var token = begin(name, blob.type || mimeFor(name));
    try {
      for (var offset = 0; offset < blob.size; offset += CHUNK) {
        var slice = blob.slice(offset, Math.min(offset + CHUNK, blob.size));
        var bytes = new Uint8Array(await slice.arrayBuffer());
        if (!api().append(token, toBase64(bytes))) throw new Error('写入失败，存储空间可能不足');
      }
      return finish(token);
    } catch (error) {
      abort(token);
      throw error;
    }
  }

  function anchorFor(event) {
    var path = typeof event.composedPath === 'function' ? event.composedPath() : [];
    for (var index = 0; index < path.length; index++) {
      var node = path[index];
      if (node && node.tagName === 'A' && typeof node.hasAttribute === 'function' && node.hasAttribute('download')) return node;
    }
    var target = event.target;
    return target instanceof Element ? target.closest('a[download]') : null;
  }

  function onClick(event) {
    var anchor = anchorFor(event);
    if (!anchor) return;
    var href = anchor.getAttribute('href') || '';
    if (href.indexOf('blob:') !== 0 && href.indexOf('data:') !== 0) return;
    event.preventDefault();
    event.stopImmediatePropagation();
    var name = anchor.getAttribute('download') || 'rpe-next-export';
    saveBlob(href, name).catch(function (error) {
      console.error('[android-save]', error);
      toast('保存失败：' + (error && error.message ? error.message : error), true);
    });
  }

  // WebView's DownloadListener fallback: it can hand us downloads that did not come from a
  // clickable <a> (for example a target="_blank" navigation to a blob URL).
  async function downloadUrl(url, name) {
    var target = name && name !== 'downloadfile.bin' ? name : 'rpe-next-export';
    try {
      var where = await saveBlob(url, target);
      toast('已保存到 ' + where);
      return where;
    } catch (error) {
      console.error('[android-save]', error);
      toast('保存失败：' + (error && error.message ? error.message : error), true);
      return '!' + (error && error.message ? error.message : error);
    }
  }

  function install() {
    if (installed || !api()) return;
    installed = true;

    // Same contract as the Electron preload bridge used by chart-export-destination.mjs.
    // saveChartExport() prefers this path, so a failure is reported inside the export dialog
    // instead of silently closing it.
    if (!window.rpenChartExport) {
      window.rpenChartExport = {
        version: 1,
        save: function (name, bytes) {
          var payload = bytes instanceof Uint8Array ? bytes
            : bytes instanceof ArrayBuffer ? new Uint8Array(bytes)
              : new Uint8Array(bytes && bytes.buffer ? bytes.buffer : bytes);
          return saveBytes(name, payload, mimeFor(name)).then(
            function (where) { return { ok: true, result: where }; },
            function (error) { return { ok: false, error: String(error && error.message ? error.message : error) }; }
          );
        }
      };
    }
    window.__rpenAndroidDownload = downloadUrl;
    document.addEventListener('click', onClick, true);
    console.log('[android-save] native bridge ready');
  }

  if (api()) {
    install();
  } else {
    // Capacitor instantiates the WebView inside super.onCreate(), and addJavascriptInterface()
    // runs right after; on a warm start the page can begin executing before the interface is
    // visible. Poll briefly instead of silently disabling every export for this page load.
    var attempts = 0;
    var timer = setInterval(function () {
      if (api()) { clearInterval(timer); install(); }
      else if (++attempts > 600) clearInterval(timer);
    }, 50);
    window.addEventListener('pageshow', function () {
      if (api() && !installed) { clearInterval(timer); install(); }
    });
  }
})();
