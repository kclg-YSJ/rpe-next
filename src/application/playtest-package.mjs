import { clipChart, sampleRate, maxBytes, encodeMusic } from '../core/playtest-clip.mjs';
import { chartShaderFiles } from '../core/shader-assets.mjs';
import { assetPath, resourceReferences } from '../platform/files.mjs';
import { createRenderMusic } from '../platform/render-audio.mjs';
import { t } from '../i18n.mjs';

export async function makePlaytest(source,start,end,signal,progress) {
  const { session, audio, chartName } = source;
  if (session.largeDocument) throw Error(t('trial.unsupported'));
  const assets = new Map(source.assets);
  const original = session.chart, revision = audio.loadRevision;
  const files = [];
  let size = 0;
  const add = (name,bytes) => {
    size += bytes.byteLength;
    if (size > maxBytes || files.length>=2048) throw Error(t('trial.large'));
    files.push({name,bytes});
  };
  const check = () => {
    signal.throwIfAborted();
    if (original !== session.chart || revision !== audio.loadRevision) throw Error(t('trial.changed'));
  };
  if (audio.loading) throw Error(t('trial.loading'));
  const musicAvailable = Boolean(audio.buffer || audio.mediaUrl);
  const frames = Math.round((end-start)*sampleRate);
  if (musicAvailable && frames*4 > maxBytes) throw Error(t('trial.large'));
  check();
  const {chart,count} = clipChart(original,start,end);
  const refs = resourceReferences(original,assets,chartName);
  const song = assetPath(assets,refs.song,chartName);
  const paths = new Set(chartShaderFiles(chart,assets,chartName));
  const collect = name => { if (name) { const path = assetPath(assets,name,chartName); if (path) paths.add(path); } };
  chart.META.background = refs.background || '';
  collect(refs.background);
  for (const line of chart.judgeLineList) {
    collect(line.Texture);
    for (const note of line.notes) collect(note.hitsound || note.hitSound);
  }
  for (const layer of chart.noiseAreaLayers ?? []) {
    if (layer.skin) for (const path of assets.keys()) if (path.startsWith(layer.skin+'/')) paths.add(path);
  }
  for (const path of paths) {
    const bytes = assets.get(path);
    if (!bytes || path === song) continue;
    if (bytes instanceof Blob && bytes.size+size > maxBytes) throw Error(t('trial.large'));
    add('assets/'+path, bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes instanceof Blob ? await bytes.arrayBuffer() : bytes));
  }
  const settings = Object.fromEntries(['aspectRatio','noteSize','lineScale','backgroundAlpha','backgroundBlur','viewDivisor','highlight','applyShaders'].map(key=>[key,source.preview[key]]));
  add('chart.json',new TextEncoder().encode(JSON.stringify({chart,chartName,settings})));
  if (musicAvailable) {
    const music = await createRenderMusic({project:{chart:original,assets,chartName},buffer:audio.buffer,url:audio.mediaUrl,signal});
    try {
      for (let index=0;index<frames;index+=sampleRate*4) {
        check();
        const length = Math.min(sampleRate*4,frames-index);
        const at = start+index/sampleRate;
        const pieces = await music.read(at,at+length/sampleRate,signal);
        add('audio/'+index,encodeMusic(pieces,at,length));
        progress(Math.round((index+length)/frames*100));
        await new Promise(resolve=>setTimeout(resolve,0));
      }
    } finally { music.dispose(); }
  }
  check();
  return {summary:{name:chart.META.name,level:chart.META.level,start,end,count,frames:musicAvailable?frames:0,sampleRate,format:'s16le-stereo'},files};
}
