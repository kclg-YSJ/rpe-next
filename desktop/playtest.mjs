import { createServer } from 'node:http';
import { networkInterfaces } from 'node:os';
import { randomBytes, randomInt, createHash } from 'node:crypto';
import { readFile, realpath } from 'node:fs/promises';
import { resolve, sep } from 'node:path';

const secret = () => randomBytes(24).toString('base64url');
const local = address => /^(?:10\.|192\.168\.|172\.(?:1[6-9]|2\d|3[01])\.|169\.254\.|127\.)/.test(address);
export function addresses() {
  return [...new Set(Object.values(networkInterfaces()).flat().filter(item => item.family === 'IPv4' && !item.internal && local(item.address)).map(item => item.address))];
}
const formats = { html:'text/html; charset=utf-8', css:'text/css', mjs:'text/javascript', png:'image/png', ogg:'audio/ogg' };
const phases = new Set(['receiving','ready','playing','paused','finished','failed','declined']);
async function readMessage(request) {
  let value = '';
  for await (const chunk of request) {
    value += chunk;
    if (value.length > 1024) throw Error('size');
  }
  return JSON.parse(value);
}
export class PlaytestHost {
  constructor(root) { this.root = root; this.serial = 0; }
  status() {
    const active = Boolean(this.server?.listening);
    const connected = Boolean(this.peer);
    return { active, addresses: active ? [this.address] : addresses(), connected, url: active ? this.url : '',
      code: active && !connected ? this.code : '', key: active && !connected ? this.key : '',
      peer: this.peer?.label, online: connected && Date.now() - this.peer.seen < 9000,
      phase: this.offer?.phase, summary: this.offer?.summary, progress: this.offer?.progress };
  }
  async start(address, test = false) {
    if (this.server) return this.status();
    if (!(test && address === '127.0.0.1') && !addresses().includes(address)) throw Error('address');
    this.address = address;
    this.reset();
    const server = this.server = createServer({requestTimeout:10000, headersTimeout:8000}, (request,response) => {
      this.handle(request, response).catch(() => { if (!response.headersSent) response.writeHead(400); response.end(); });
    });
    server.maxConnections = 32;
    try {
      await new Promise((accept,reject) => { server.once('error',reject); server.listen(0,address,accept); });
      if (this.server !== server) { server.close(); throw Error('closed'); }
      this.url = 'http://' + address + ':' + server.address().port;
      return this.status();
    } catch (error) { if (this.server === server) this.stop(); throw error; }
  }
  reset() {
    this.peer = null; this.offer = null; this.attempts = 0;
    this.key = secret(); this.code = String(randomInt(100000,1000000));
  }
  stop() {
    this.server?.close(); this.server?.closeAllConnections(); this.server = null;
    this.reset(); return this.status();
  }
  publish({ summary, files }) {
    if (!this.peer || !this.status().online) throw Error('offline');
    const data = new Map();
    let size = 0;
    if (!Array.isArray(files) || files.length > 2048 || !files.length) throw Error('size');
    const list = files.map(({ name, bytes }) => {
      if (!(bytes instanceof Uint8Array) || typeof name !== 'string' || name.length > 2048) throw Error('file');
      size += bytes.length;
      if (size > 96 * 1024 ** 2) throw Error('size');
      const hash = createHash('sha256').update(bytes).digest('hex');
      data.set(hash, bytes);
      return { name, hash, size: bytes.length };
    });
    this.offer = { summary: { ...summary, version:1, id:++this.serial, size }, list, data, phase:'pending', progress:0 };
    return this.status();
  }
  async handle(request, response) {
    const send = (status, body, mime = 'application/json') => {
      response.writeHead(status, {'Content-Type':mime, 'Cache-Control': mime === 'application/json' || mime === 'application/octet-stream' ? 'no-store' : 'private, max-age=600',
        'Referrer-Policy':'no-referrer', 'X-Content-Type-Options':'nosniff', 'Cross-Origin-Resource-Policy':'same-origin',
        'Content-Security-Policy':"default-src 'self'; img-src 'self' blob: data:; media-src 'self' blob:; style-src 'self' 'unsafe-inline'; frame-ancestors 'none'; base-uri 'none'" });
      response.end(body instanceof Uint8Array ? body : JSON.stringify(body));
    };
    if (!local(request.socket.remoteAddress) || 'http://' + request.headers.host !== this.url ||
        request.headers.origin && request.headers.origin !== this.url) return send(403,{});
    const path = request.url;
    const post = request.method === 'POST';
    if (!post && request.method !== 'GET') return send(405,{});
    if (!path.startsWith('/v1/')) {
      if (path === '/') { response.writeHead(302, {Location:'/src/ui/playtest-phone.html'}); return response.end(); }
      const file = path.slice(1);
      if (post || !/^(?:src\/(?:[a-z-]+\/)*[\w.-]+\.mjs|src\/ui\/playtest-phone\.css|src\/ui\/playtest-phone\.html|assets\/rpe\/Texture\/[\w-]+\.png|assets\/rpe\/SE\/(?:tap|drag|flick)\.ogg)$/.test(file)) return send(404,{});
      const target = await realpath(resolve(this.root,file)).catch(()=>null);
      if (!target?.startsWith(this.root+sep)) return send(404,{});
      return send(200,await readFile(target),formats[file.split('.').at(-1)]);
    }
    const body = post ? await readMessage(request) : null;
    if (post && path === '/v1/pair') {
      if (this.peer) return send(409,{});
      if (body.key !== this.key && body.key !== this.code) {
        if (++this.attempts >= 6) this.reset();
        return send(403,{});
      }
      this.peer = { token:secret(), label:String(body.label || 'Mobile').slice(0,48), seen:Date.now() };
      return send(200,{ version:1, token:this.peer.token });
    }
    if (!this.peer || request.headers.authorization !== 'Bearer '+this.peer.token) return send(401,{});
    this.peer.seen = Date.now();
    if (post && path === '/v1/leave') { this.reset(); return send(200,{}); }
    const offer = this.offer;
    if (!post && path === '/v1/status') return send(200,{ version:1, offer:offer?.summary ?? null, phase:offer?.phase });
    if (!offer || !path.startsWith('/v1/'+offer.summary.id+'/')) return send(409,{});
    const part = path.split('/').slice(3).join('/');
    if (post && part === 'accept' && offer.phase !== 'declined') {
      offer.phase = 'receiving'; offer.progress = 0;
      return send(200,{ ...offer.summary, files:offer.list });
    }
    if (post && part === 'state' && phases.has(body.phase) && offer.phase !== 'declined' &&
        (offer.phase !== 'pending' || body.phase === 'declined')) {
      offer.phase = body.phase;
      offer.progress = Math.max(0,Math.min(100,Number(body.progress)||0));
      if (body.phase === 'declined') offer.data.clear();
      return send(200,{});
    }
    if (!post && offer.phase !== 'pending' && offer.data.has(part)) return send(200,offer.data.get(part),'application/octet-stream');
    return send(403,{});
  }
}

export function installPlaytest({ ipcMain, root, window, origin }) {
  const host = new PlaytestHost(root);
  ipcMain.handle('rpen-playtest', async (event, action, value) => {
    if (event.sender !== window()?.webContents || event.senderFrame !== event.sender.mainFrame || !event.senderFrame.url.startsWith(origin+'/')) throw Error('origin');
    if (action === 'status') return host.status();
    if (action === 'start') return host.start(value);
    if (action === 'stop') return host.stop();
    if (action === 'send') return host.publish(value);
    throw Error('action');
  });
  return () => host.stop();
}
