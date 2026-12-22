import { t } from '../i18n.mjs';
import { Preview } from './preview.mjs';
import { makePlaytest } from '../application/playtest-package.mjs';
import { timeLabel, parseTime } from '../core/playtest-clip.mjs';
import { beatValue, parseBeat, fromNumber, formatBeat } from '../core/beat.mjs';
import { qrcode } from '../core/vendor/qrcode.mjs';

const label = key => t('trial.'+key);
const clamp = (value,low,high) => Math.max(low,Math.min(high,value));
const call = (action,value) => window.rpenPlaytest.call(action,value);
function node(parent, tag, name, text='') {
  const control = document.createElement(tag);
  if (name) control.className = 'trial-'+name;
  control.textContent = text;
  parent.append(control);
  return control;
}
function action(parent,key,run,text=label(key)) {
  const button = node(parent,'button',key,text);
  button.type = 'button'; button.onclick = run; button.title = label(key);
  return button;
}
function drawCode(canvas,url) {
  const image = qrcode(0,'M');
  image.addData(url); image.make();
  const size = image.getModuleCount();
  canvas.width = canvas.height = (size+8)*4;
  const context = canvas.getContext('2d');
  context.fillStyle = '#fff'; context.fillRect(0,0,canvas.width,canvas.height);
  context.fillStyle = '#10141b';
  for (let row=0;row<size;row++) for (let col=0;col<size;col++) {
    if (image.isDark(row,col)) context.fillRect((col+4)*4,(row+4)*4,4,4);
  }
}
export function createPlaytestPanel(button,source) {
  const panel = node(document.body,'section','panel');
  panel.hidden = true; panel.setAttribute('role','dialog'); panel.setAttribute('aria-label',label('title'));
  const bar = node(panel,'div','bar');
  node(bar,'strong','',label('title'));
  const connection = node(bar,'span','connection');
  action(bar,'close',hide,'×');
  const pairing = node(panel,'div','pairing');
  const qr = node(pairing,'canvas','qr');
  const instructions = node(pairing,'div','instructions');
  node(instructions,'div','hint',label('hint'));
  const network = node(instructions,'select','network');
  network.setAttribute('aria-label',label('address'));
  const startService = action(instructions,'start',()=>manage('start',network.value));
  const url = node(instructions,'div','url');
  const monitor = node(panel,'div','monitor');
  const feedback = node(monitor,'div','feedback');
  const previous = node(monitor,'small','previous');
  const track = node(panel,'div','track');
  const wave = node(track,'canvas','wave');
  const region = node(track,'div','range');
  const left = node(region,'i','left'), right = node(region,'i','right');
  const clock = node(track,'i','clock');
  const scale = node(panel,'div','scale');
  const fields = node(panel,'div','fields');
  const begin = node(fields,'input','begin'), finish = node(fields,'input','end');
  fields.insertBefore(document.createTextNode('—'),finish);
  begin.setAttribute('aria-label',label('begin')); finish.setAttribute('aria-label',label('end'));
  const unit = action(fields,'seconds',()=>{ beats=!beats; display(); });
  const span = node(fields,'span','length');
  const presets = node(panel,'div','presets');
  action(presets,'current',()=>setStart(source().audio.time));
  for (const seconds of [15,30,60]) action(presets,'duration',()=>setRange(start,Math.min(duration,start+seconds)),seconds+'s');
  const loop = action(presets,'loop',()=>{
    const state = source();
    if (state.loop) setRange(state.tempo.seconds(state.loop.start)+offset(),state.tempo.seconds(state.loop.end)+offset());
  });
  action(presets,'whole',()=>setRange(0,duration));
  const bottom = node(panel,'div','bottom');
  const stop = action(bottom,'stop',()=>manage('stop'));
  const message = node(bottom,'span','message');
  const send = action(bottom,'send',sendClip);
  const hover = node(document.body,'div','hover');
  const stage = node(hover,'div','stage');
  const canvas = node(stage,'canvas','preview');
  const hoverTime = node(hover,'div','time');
  hover.hidden = monitor.hidden = qr.hidden = true;
  let state = {}, owner, duration, start, end, beats=false, drag, selection, poll, request, render, thumbnail;
  let code, busy, view=0, width, frame, lastPoint, epoch=0;
  const offset = () => Number(source().session.chart.META.offset ?? 0)/1000;
  const fraction = value => (value-view)/width;
  const at = event => {
    const rect = track.getBoundingClientRect();
    return view + width*clamp((event.clientX-rect.left)/rect.width,0,1);
  };
  function place(x=panel.offsetLeft,y=panel.offsetTop) {
    panel.style.left = clamp(x,5,innerWidth-panel.offsetWidth-5)+'px';
    panel.style.top = clamp(y,5,innerHeight-panel.offsetHeight-5)+'px';
  }
  function setRange(first,last) {
    first = clamp(first,0,duration); last = clamp(last,0,duration);
    if (!Number.isFinite(first+last) || last-first < .01) { message.textContent=label('invalid'); display(); return; }
    start = first; end = last; message.textContent = '';
    if (end<=view || start>=view+width) view=clamp(start-width*.1,0,duration-width);
    display();
  }
  function setStart(value) {
    const first = clamp(value,0,Math.max(0,duration-.01));
    setRange(first,Math.min(duration,first+end-start));
  }
  function display() {
    const format = value => beats ? formatBeat(fromNumber(source().tempo.beat(value-offset()))) : timeLabel(value);
    begin.value = format(start); finish.value = format(end);
    unit.textContent = label(beats?'beats':'seconds');
    span.textContent = (end-start).toFixed(2)+' s';
    region.style.left = fraction(start)*100+'%'; region.style.width = (end-start)/width*100+'%';
    clock.style.left = fraction(source().audio.time)*100+'%';
    loop.disabled = !source().loop;
    if (wave.dataset.range === view+':'+width) return;
    wave.dataset.range = view+':'+width;
    scale.replaceChildren();
    for (let index=0;index<=4;index++) node(scale,'span','',timeLabel(view+width*index/4).slice(0,-3));
    const data = source().audio.buffer?.getChannelData(0);
    wave.width = 1000; wave.height = 124;
    const context = wave.getContext('2d');
    context.fillStyle = '#8897a5';
    for (let index=0;index<500;index++) {
      let peak = .025;
      if (data) for(let sample=0;sample<32;sample++) {
        const position = (view+width*(index+sample/32)/500)/duration;
        peak = Math.max(peak,Math.abs(data[Math.floor(position*data.length)] ?? 0));
      }
      context.fillRect(index*2,62-peak*60,1.6,peak*120);
    }
  }
  for (const input of [begin,finish]) {
    input.onchange = () => {
      try {
        const value = beats ? source().tempo.seconds(beatValue(parseBeat(input.value)))+offset() : parseTime(input.value);
        if (value<0 || value>duration+.005) throw Error();
        setRange(input===begin?value:start,input===finish?value:end);
      } catch { message.textContent=label('invalid'); display(); }
    };
    input.onkeydown = event => { if (event.key==='Enter') input.blur(); };
  }
  bar.onpointerdown = event => {
    if (event.target.closest('button') || event.button!==0) return;
    event.preventDefault(); bar.setPointerCapture(event.pointerId);
    drag={x:panel.offsetLeft,y:panel.offsetTop,clientX:event.clientX,clientY:event.clientY};
  };
  bar.onpointermove = event => { if (drag) place(drag.x+event.clientX-drag.clientX,drag.y+event.clientY-drag.clientY); };
  bar.onlostpointercapture = () => { drag=null; };
  track.onpointerdown = event => {
    if (event.button!==0) return;
    event.preventDefault(); track.setPointerCapture(event.pointerId);
    const time = at(event), near = 9*width/track.clientWidth;
    const side = event.target===left || Math.abs(time-start)<near && Math.abs(time-start)<Math.abs(time-end) ? 'left'
      : event.target===right || Math.abs(time-end)<near ? 'right' : time>=start && time<=end ? 'move' : 'new';
    selection={time,side,start,end,clientX:event.clientX};
  };
  track.onpointermove = event => {
    const time = at(event);
    if (selection && (selection.moved || Math.abs(selection.clientX-event.clientX)>2)) {
      selection.moved=true;
      if (selection.side==='move') {
        const length=selection.end-selection.start;
        const first=clamp(selection.start+time-selection.time,0,duration-length);
        setRange(first,first+length);
      } else if (selection.side==='left') setRange(Math.min(end-.01,time),end);
      else if (selection.side==='right') setRange(start,Math.max(start+.01,time));
      else setRange(Math.min(time,selection.time),Math.max(time,selection.time));
    }
    lastPoint = {x:event.clientX,time};
    if (!frame) frame=requestAnimationFrame(showPreview);
  };
  track.onpointerup = () => { if (selection && !selection.moved && ['new','move'].includes(selection.side)) setStart(selection.time); selection=null; };
  track.onlostpointercapture = () => { selection=null; };
  track.onpointerleave = clearHover;
  track.onwheel = event => {
    event.preventDefault();
    const time=at(event), pivot=fraction(time);
    width=clamp(width*Math.exp(event.deltaY*.002),Math.min(1,duration),duration);
    view=clamp(time-pivot*width,0,duration-width); display(); clearHover();
  };
  function clearHover() {
    lastPoint=null; hover.hidden=true; cancelAnimationFrame(frame); frame=null;
  }
  function showPreview() {
    frame=null;
    if (!lastPoint || panel.hidden) return;
    const point=lastPoint, state=source(), seconds=point.time-offset();
    hover.hidden=false;
    const rect=track.getBoundingClientRect();
    hover.style.left=clamp(point.x-hover.offsetWidth/2,4,innerWidth-hover.offsetWidth-4)+'px';
    hover.style.top=(rect.top>hover.offsetHeight+8?rect.top-hover.offsetHeight-6:rect.bottom+6)+'px';
    hoverTime.textContent=timeLabel(point.time);
    thumbnail ??= new Preview(canvas);
    const instance=thumbnail;
    render = () => { if (!frame && lastPoint) frame=requestAnimationFrame(showPreview); };
    Object.assign(instance,{visible:true,skin:state.skin,images:state.images,aspectRatio:state.preview.aspectRatio,
      viewDivisor:state.preview.viewDivisor,noteSize:state.preview.noteSize,showHitEffects:false,invalidate:render});
    instance.noisePreview.getAssets=()=>state.assets;
    instance.noisePreview.invalidate=render;
    try {
      instance.draw(state.session.chart,state.tempo,seconds,0);
    } catch (error) { hoverTime.textContent=error.message; }
  }
  function refresh(value) {
    state=value;
    const {connected,active,online,summary}=state;
    stop.textContent=label(connected?'stop':'cancelWait');
    stop.title=stop.textContent;
    connection.textContent=connected ? (online?'● ':'○ ')+state.peer : label(active?'waiting':'idle');
    connection.classList.toggle('online',Boolean(online));
    pairing.hidden=connected; monitor.hidden=!connected; stop.hidden=!active;
    send.disabled=!online || Boolean(busy);
    send.textContent=label(busy?'cancel':summary?'resend':'send');
    if (busy) send.disabled=false;
    if (connected) {
      feedback.textContent=label(!online?'offline':state.phase || 'connected')+(state.phase==='receiving'?' '+state.progress+'%':'');
      previous.textContent=summary ? timeLabel(summary.start)+' — '+timeLabel(summary.end)+' · '+summary.count+' Notes' : '';
    } else {
      network.hidden=startService.hidden=Boolean(active);
      qr.hidden=url.hidden=!active;
      if (active && code!==state.key) {
        code=state.key; drawCode(qr,state.url+'/#'+code);
        url.textContent=state.url+'\n'+label('code')+'  '+state.code;
      }
      if (!active && network.dataset.items!==state.addresses.join(',')) {
        network.dataset.items=state.addresses.join(',');
        network.replaceChildren(...state.addresses.map(address=>new Option(address,address)));
        startService.disabled=!state.addresses.length;
        if (!state.addresses.length) network.add(new Option(label('noNetwork'),''));
      }
    }
    button.classList.toggle('connected',Boolean(online));
    if(!panel.hidden) place();
  }
  async function manage(action,value) {
    const token=++epoch;
    if (action==='stop') { busy?.abort(); busy=null; }
    try {
      const result=await call(action,value);
      if (token===epoch) refresh(result);
    } catch { message.textContent=label('networkError'); }
  }
  async function sendClip() {
    if (busy) { busy.abort(); return; }
    const task=busy=new AbortController();
    const first=start,last=end;
    refresh(state); message.textContent=label('preparing');
    try {
      const data=await makePlaytest(source(),first,last,task.signal,percent=>{ message.textContent=label('preparing')+' '+percent+'%'; });
      task.signal.throwIfAborted();
      await manage('send',data);
    } catch (error) { message.textContent=task.signal.aborted?'':error.message; }
    finally {
      if (busy===task) { busy=null; refresh(state); }
      if (message.textContent.startsWith(label('preparing'))) message.textContent='';
    }
  }
  function hide() {
    panel.hidden=true; button.setAttribute('aria-expanded','false');
    clearInterval(poll); clearHover(); thumbnail?.dispose(); thumbnail=null; drag=selection=null;
    window.removeEventListener('resize',fit);
  }
  function fit() { place(); }
  function toggle() {
    if (!panel.hidden) return hide();
    const current=source();
    duration=Number.isFinite(current.audio.duration)?Math.max(.01,current.audio.duration):600;
    if (owner!==current.session) {
      owner=current.session; start=clamp(current.audio.time,0,duration-.01); end=Math.min(duration,start+30);
      message.textContent=''; beats=false;
    }
    view=0; width=duration; wave.dataset.range='';
    panel.hidden=false; button.setAttribute('aria-expanded','true');
    setRange(Math.min(start,duration-.01),Math.min(end,duration));
    if (!panel.style.left) place((innerWidth-panel.offsetWidth)/2,(innerHeight-panel.offsetHeight)/2);
    refresh(state.addresses?state:{addresses:[]});
    manage('status'); poll=setInterval(()=>manage('status'),1200);
    window.addEventListener('resize',fit);
  }
  function handleKey(event) {
    if (panel.hidden || document.querySelector('dialog[open]') || event.isComposing) return false;
    if (event.key==='Escape' && (drag || selection || panel.contains(event.target) || !document.querySelector('#chart-find'))) {
      event.preventDefault(); event.stopImmediatePropagation();
      if (drag) { place(drag.x,drag.y); drag=null; }
      else if (selection) { setRange(selection.start,selection.end); selection=null; }
      else hide();
      return true;
    }
    return panel.contains(event.target) && event.target.matches('input,select');
  }
  function reset() { busy?.abort(); owner=null; hide(); }
  return {toggle,hide,reset,handleKey};
}
