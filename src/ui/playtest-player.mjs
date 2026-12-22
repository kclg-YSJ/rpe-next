import { Preview } from './preview.mjs';
import { RpeSkin } from './skin.mjs';
import { ProjectImages } from '../platform/images.mjs';
import { PracticeJudge } from '../core/playtest-judge.mjs';
import { TempoMap } from '../core/tempo.mjs';
import { assetUrl } from '../core/asset-url.mjs';
import { assetBytes } from '../platform/files.mjs';
import { timeLabel } from '../core/playtest-clip.mjs';
import { t } from '../i18n.mjs';

const element = id => document.getElementById(id);
const skin = new RpeSkin(()=>{});
const skinReady = skin.load();
const color = { Perfect:'#ffe19a', Good:'#98d2ff', Bad:'#fe9d84', Miss:'#e98888' };
const sounds = ['','tap','tap','flick','drag'];

export async function createPlayer(manifest,files,audio,report) {
  const {chart,chartName,settings}=JSON.parse(new TextDecoder().decode(files.get('chart.json')));
  const tempo=new TempoMap(chart.BPMList);
  const duration=manifest.end-manifest.start, from=manifest.start-(chart.META.offset ?? 0)/1000;
  const assets=new Map(), hits=new Map();
  const music=manifest.frames?audio.createBuffer(2,manifest.frames,manifest.sampleRate):null;
  for (const [name,bytes] of files) {
    if (name.startsWith('assets/')) assets.set(name.slice(7),bytes);
    if (name.startsWith('audio/')) {
      const index=Number(name.slice(6)), view=new DataView(bytes.buffer,bytes.byteOffset,bytes.length);
      for (let channel=0;channel<2;channel++) {
        const target=music.getChannelData(channel);
        for (let frame=0;frame<bytes.length/4;frame++) target[index+frame]=view.getInt16(frame*4+channel*2,true)/32768;
      }
    }
  }
  const names=new Set(sounds.filter(Boolean));
  for (const line of chart.judgeLineList) for (const note of line.notes) {
    const name=note.hitsound || note.hitSound;
    if (name) names.add(name);
  }
  for (const name of names) {
    try {
      const data=assetBytes(assets,name,chartName);
      if (!data && !sounds.includes(name)) continue;
      const buffer=data ? data.slice().buffer : await (await fetch(assetUrl('rpe/SE/'+name+'.ogg'))).arrayBuffer();
      hits.set(name,await audio.decodeAudioData(buffer));
    } catch {}
  }
  const stage=element('stage'), canvas=element('screen'), touch=element('touch'), controls=element('controls'), seek=element('seek');
  const preview=new Preview(canvas);
  const images=new ProjectImages(()=>{ if (!running && !stage.hidden && judge) draw(); });
  let position=0, playingAt, rate=1, running=false, node, frame, judge, gradeAt=0, disposed=false;
  await Promise.all([images.load(chart,assets,chartName),skinReady]);
  preview.noisePreview.getAssets=()=>assets;
  preview.noisePreview.invalidate=()=>{ if (!running && judge) draw(); };
  Object.assign(preview,settings,{skin,images,visible:true,showHitEffects:false,showGameUI:false,viewportOverflow:false});
  preview.scene.compile(chart,tempo);
  const gain=audio.createGain(); gain.gain.value=.5; gain.connect(audio.destination);
  function feedback(grade,point,note,delta,sound) {
    const badge=element('grade');
    badge.textContent=grade+(grade==='Good'?(delta<0?' · Early':' · Late'):'');
    badge.style.color=color[grade]; gradeAt=performance.now();
    if (!point || !sound) return;
    const buffer=hits.get(note.hitsound || note.hitSound) ?? hits.get(sounds[note.type]);
    if (buffer && element('volume').checked) {
      const hit=audio.createBufferSource(); hit.buffer=buffer; hit.connect(gain); hit.start();
    }
    if (stage.querySelectorAll('.spark').length<28) {
      const spark=document.createElement('i'); spark.className='spark';
      spark.style.cssText='color:'+color[grade]+';left:'+(50+100*point.x*preview.viewScale/canvas.width)+'%;top:'+(50+100*point.y*preview.viewScale/canvas.height)+'%';
      stage.append(spark);
      const effect=spark.animate([{opacity:1,transform:'translate(-50%,-50%) scale(.35)'},{opacity:0,transform:'translate(-50%,-50%) scale(1.8)'}],270);
      effect.onfinish=()=>spark.remove();
    }
  }
  judge=new PracticeJudge(preview.scene,from,from+duration,preview.aspectRatio,feedback);
  const current=()=>Math.min(duration,running?position+Math.max(0,audio.currentTime-playingAt)*rate:position);
  const judgeTime=seconds=>from+seconds-Math.max(-300,Math.min(300,Number(element('delay').value)||0))/1000;
  function draw() {
    if (disposed || stage.hidden) return;
    const seconds=current();
    preview.playtestHits=judge.hidden;
    preview.draw(chart,tempo,from+seconds,0);
    element('bar').style.width=(seconds/duration*100)+'%';
    element('combo').textContent=judge.stats.combo || '';
    if (performance.now()-gradeAt>500) element('grade').textContent='';
    if (!running) {
      seek.value=String(seconds);
      element('time').textContent=timeLabel(manifest.start+seconds)+' / '+timeLabel(manifest.end);
      element('stats').textContent=Object.entries(judge.stats).filter(([key])=>key!=='combo').map(([key,value])=>key+' '+value).join(' · ');
    }
  }
  function stop() {
    position=current(); running=false; cancelAnimationFrame(frame);
    if (node) { node.stop(); node.disconnect(); node=null; }
    judge.touches.clear();
  }
  function pause(phase='paused') {
    stop(); controls.hidden=false;
    element('phase').textContent=t('trial.'+phase);
    report(phase); draw();
  }
  function reset(value) {
    position=Math.max(0,Math.min(duration,value));
    judge.reset(from+position);
    element('grade').textContent='';
    draw();
  }
  function animate() {
    if (!running) return;
    const time=current();
    if (time>=duration) {
      judge.finish(); pause('finished');
      if (element('repeat').checked) play(true);
      return;
    }
    judge.advance(judgeTime(time)); draw();
    frame=requestAnimationFrame(animate);
  }
  function play(restart=false) {
    if (disposed || running) return;
    audio.resume().catch(()=>{});
    if (stage.hidden) {
      element('receiver').hidden=true; stage.hidden=false;
      document.documentElement.requestFullscreen?.().catch(()=>{});
    }
    controls.hidden=true;
    if (restart || position>=duration-.001) reset(0);
    seek.max=String(duration);
    rate=Number(element('speed').value);
    playingAt=audio.currentTime+.07;
    if (music) {
      node=audio.createBufferSource(); node.buffer=music; node.playbackRate.value=rate;
      node.connect(audio.destination); node.start(playingAt,position);
    }
    running=true; report('playing'); animate();
  }
  function lobby() {
    if (!stage.hidden) {
      stop(); stage.hidden=true; element('receiver').hidden=false;
      if (document.fullscreenElement) document.exitFullscreen().catch(()=>{});
    }
  }
  function handle(event) {
    event.preventDefault();
    if (!running || current()>=duration) return;
    if (event.type==='pointerdown') touch.setPointerCapture(event.pointerId);
    const rect=canvas.getBoundingClientRect();
    const point={x:((event.clientX-rect.left)/rect.width-.5)*canvas.width/preview.viewScale,
      y:((event.clientY-rect.top)/rect.height-.5)*canvas.height/preview.viewScale};
    const type=event.type==='pointerdown'?'down':event.type==='pointermove'?'move':'up';
    if (type==='move' && !judge.touches.has(event.pointerId)) return;
    judge.input(type,event.pointerId,point,judgeTime(current()),event.timeStamp);
  }
  touch.onpointerdown=touch.onpointermove=touch.onpointerup=touch.onpointercancel=handle;
  touch.oncontextmenu=event=>event.preventDefault();
  element('pause').onclick=()=>pause();
  element('resume').onclick=()=>play();
  element('restart').onclick=()=>play(true);
  element('lobby').onclick=lobby;
  element('back').onclick=()=>reset(position-2);
  element('forward').onclick=()=>reset(position+2);
  seek.oninput=()=>reset(Number(seek.value));
  const visibility=()=>{if(document.hidden && running) pause();};
  document.addEventListener('visibilitychange',visibility);
  window.addEventListener('resize',draw);
  return { play, lobby, dispose() {
    disposed=true; stop(); preview.dispose(); images.clear(); gain.disconnect();
    window.removeEventListener('resize',draw); document.removeEventListener('visibilitychange',visibility);
  } };
}
