import { t, setLocale } from '../i18n.mjs';
import { timeLabel } from '../core/playtest-clip.mjs';

const element = id => document.getElementById(id);
const label = key => t('trial.'+key);
setLocale(navigator.language.startsWith('zh')?'zh-CN':'en-US');
for (const item of document.querySelectorAll('[data-label]')) {
  const text=label(item.dataset.label);
  if (item.tagName==='INPUT') { item.placeholder=text; item.setAttribute('aria-label',text); }
  else item.textContent=text;
}
document.title='RPEN · '+label('title');
const status = key => { element('status').textContent=label(key); };
const localAddress = /^(?:192\.168\.|10\.|172\.(?:1[6-9]|2\d|3[01])\.|169\.254\.|127\.)/;
if (location.protocol!=='http:' || !localAddress.test(location.hostname)) {
  element('portal').hidden=false;
  element('portal').onsubmit=event=>{
    event.preventDefault();
    const address=element('address').value.trim().replace(/^http:\/\//,'').replace(/\/$/,'');
    if (!localAddress.test(address) || !/^\d+\.\d+\.\d+\.\d+:\d{1,5}$/.test(address)) return status('networkError');
    location.assign('http://'+address+'/');
  };
} else connect();

function connect() {
  let token=sessionStorage.getItem('trial'), offer, active, player, engine, timer, receiving;
  const cache=new Map();
  let cacheBytes=0;
  const key=location.hash.slice(1);
  history.replaceState(null,'',location.pathname);
  let reports=Promise.resolve();
  const postState=(id,phase,progress=100)=>{
    reports=reports.then(()=>api(id+'/state',{phase,progress})).catch(()=>{});
    return reports;
  };
  async function api(path,data,signal) {
    const response=await fetch('/v1/'+path,{method:data?'POST':'GET',headers:token?{Authorization:'Bearer '+token}:{},
      cache:'no-store',body:data?JSON.stringify(data):undefined,signal:signal ?? AbortSignal.timeout(6000)});
    if (!response.ok) throw Object.assign(Error(String(response.status)),{status:response.status});
    return response.headers.get('Content-Type')==='application/octet-stream' ? new Uint8Array(await response.arrayBuffer()) : response.json();
  }
  function paired(value) {
    token=value;
    if (token) sessionStorage.setItem('trial',token);
    else { sessionStorage.removeItem('trial'); element('auto').checked=element('auto-start').checked=false; }
    element('pairing').hidden=Boolean(token); element('paired').hidden=!token;
    status(token?'connected':'idle');
  }
  async function pair(key) {
    try {
      const result=await api('pair',{key,label:/HarmonyOS|HUAWEI/i.test(navigator.userAgent)?'HarmonyOS':/Android/i.test(navigator.userAgent)?'Android':'Browser'});
      paired(result.token); poll();
    } catch { paired(null); status('pairError'); }
  }
  function prepare() {
    engine ??= import('./playtest-player.mjs');
    player ??= new AudioContext({latencyHint:'interactive'});
    player.resume().catch(()=>{});
  }
  element('pairing').onsubmit=event=>{ event.preventDefault(); pair(element('code').value); };
  element('auto-start').onchange=()=>{ if(element('auto-start').checked) { prepare(); element('auto').checked=true; } };
  element('auto').onchange=()=>{ if(!element('auto').checked) element('auto-start').checked=false; };
  element('leave').onclick=async()=>{
    clearTimeout(timer); receiving?.abort();
    await api('leave',{}).catch(()=>{});
    paired(null); location.reload();
  };
  element('decline').onclick=()=>{
    postState(offer.id,'declined');
    element('request').hidden=true; element('waiting').hidden=false;
    element('play').hidden=!active;
  };
  async function poll() {
    clearTimeout(timer);
    if (!token) return;
    try {
      const message=await api('status');
      status('connected');
      if (message.offer && message.offer.id!==offer?.id && message.phase!=='declined') {
        receiving?.abort(); offer=message.offer;
        element('result').textContent='';
        element('title').textContent=offer.name+'  '+(offer.level||'');
        element('details').textContent=timeLabel(offer.start)+' — '+timeLabel(offer.end)+' · '+offer.count+' Notes';
        element('waiting').hidden=element('play').hidden=true;
        element('request').hidden=false;
        active?.lobby();
        if (element('auto').checked) receive(offer);
      }
    } catch (error) {
      if (error.status===401) paired(null);
      status('offline');
    } finally { if (token) timer=setTimeout(poll,1500); }
  }
  async function download(id,file,signal) {
    const cached=cache.get(file.hash);
    if (cached) return cached;
    let data;
    for (let attempt=0;attempt<3;attempt++) {
      try {
        data=await api(id+'/'+file.hash,null,AbortSignal.any([signal,AbortSignal.timeout(30000)]));
        if (data.byteLength===file.size) break;
        throw Error('size');
      } catch (error) { if (signal.aborted || error.status===409 || attempt===2) throw error; }
    }
    if (!cache.has(file.hash) && file.size<32*1024**2) {
      while(cacheBytes+file.size>48*1024**2) {
        const first=cache.keys().next().value;
        cacheBytes-=cache.get(first).length; cache.delete(first);
      }
      cache.set(file.hash,data); cacheBytes+=file.size;
    }
    return data;
  }
  element('accept').onclick=()=>receive(offer);
  async function receive(request) {
    receiving?.abort();
    const controller=receiving=new AbortController(), signal=controller.signal;
    element('request').hidden=true;
    const report=percent=>{ element('result').textContent=label('receiving')+' '+percent+'%'; };
    try {
      prepare(); report(0);
      const manifest=await api(request.id+'/accept',{});
      if (manifest.version!==1 || manifest.size>96*1024**2) throw Error('format');
      const files=new Map(), queue=[...manifest.files];
      let received=0, reported=0;
      const worker=async()=>{
        while(queue.length) {
          signal.throwIfAborted();
          const file=queue.shift();
          const data=await download(request.id,file,signal);
          signal.throwIfAborted();
          files.set(file.name,data);
          received+=data.length;
          const percent=Math.floor(received/manifest.size*100);
          report(percent);
          if (percent-reported>=10) { reported=percent; await postState(request.id,'receiving',percent); }
        }
      };
      await Promise.all([worker(),worker(),worker()]);
      const { createPlayer }=await engine;
      signal.throwIfAborted();
      const next=await createPlayer(manifest,files,player,phase=>postState(request.id,phase));
      if (signal.aborted) { next.dispose(); return; }
      active?.dispose(); active=next;
      element('play').hidden=false;
      element('result').textContent=label('ready')+' · '+request.name+' · '+timeLabel(request.start)+' — '+timeLabel(request.end);
      await postState(request.id,'ready');
      if (!signal.aborted && element('auto-start').checked) {
        if(player.state==='running') active.play();
        else element('result').textContent=label('unlock');
      }
    } catch (error) {
      if (signal.aborted) return;
      controller.abort(); console.error(error);
      postState(request.id,'failed');
      element('result').textContent=label('failed');
      element('request').hidden=false;
      element('play').hidden=!active;
    }
  }
  element('play').onclick=()=>{ if (active) { player.resume(); active.play(); } };
  if (key) pair(key);
  else { paired(token); if(token) poll(); }
}
