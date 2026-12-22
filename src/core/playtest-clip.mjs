import { LineRuntime } from './scene.mjs';
import { TempoMap } from './tempo.mjs';
import { mixRenderPcm } from './render-audio-mix.mjs';
import { t } from '../i18n.mjs';

export const maxGroups = 60000;
export const maxBytes = 96 * 1024 ** 2;
export const sampleRate = 44100;
export const timeLabel = seconds => {
  const centis = Math.round(Math.max(0,seconds)*100);
  return String(Math.floor(centis/6000)).padStart(2,'0') + ':' + (centis%6000/100).toFixed(2).padStart(5,'0');
};
export function parseTime(text) {
  const match = /^(?:(\d+):)?(\d+(?:\.\d+)?)$/.exec(text.trim());
  return match && (!match[1] || Number(match[2]) < 60) ? Number(match[1]||0)*60 + Number(match[2]) : NaN;
}

function clipTrack(events, seconds, start, end, type) {
  if (!Array.isArray(events) || !events.length) return events;
  let last = null, first = null, trajectory = null;
  const selected = [];
  for (const event of events) {
    const time = seconds(event.startTime);
    if (time <= start && (!last || time >= last.time)) last = {event,time};
    if (!first || time < first.time) first = {event,time};
    if (event.trajectory && time <= start && (!trajectory || time >= trajectory.time)) trajectory = {event,time};
    if (time > start && time <= end) selected.push(event);
  }
  if (last) selected.unshift(last.event);
  else if (!selected.length && first) selected.push(first.event);
  if (type === 'moveXEvents' && trajectory && trajectory.event !== last?.event) selected.unshift(trajectory.event);
  return selected;
}

export function clipChart(source, start, end, tempo = new TempoMap(source.BPMList)) {
  const offset = Number(source.META.offset ?? 0)/1000;
  const from = start-offset, until = end-offset;
  if (!Number.isFinite(from) || !Number.isFinite(until) || from >= until) throw Error(t('trial.invalid'));
  let count = 0, groups = 0;
  const lines = source.judgeLineList.map(line => {
    const seconds = beat => tempo.seconds(beat,line.bpmfactor ?? 1);
    const notes = [];
    let last = until;
    const runtime = new LineRuntime({...line,notes:[]},tempo);
    let low = Math.min(runtime.floor(from),runtime.floor(until)), high = Math.max(runtime.floor(from),runtime.floor(until));
    for (const track of runtime.activeSpeeds) for (const entry of track.events) {
      for (const time of [entry.start,entry.end,(entry.start+entry.end)/2]) if (time>from && time<until) {
        const distance = runtime.floor(time);
        low = Math.min(low,distance); high = Math.max(high,distance);
      }
    }
    for (const note of line.notes ?? []) {
      const head = seconds(note.startTime), tail = note.type === 2 ? seconds(note.endTime) : head;
      if (tail < from || head >= until && head-until > (note.visibleTime ?? 999999)) continue;
      if (head >= until && !runtime.hasYControl && note.speed !== 0) {
        const margin = 3200/Math.abs(note.speed ?? 1), shift = note.yOffset ?? 0;
        const first = runtime.floor(head)+shift, final = runtime.floor(tail)+shift;
        if (Math.min(first,final)>high+margin || Math.max(first,final)<low-margin) continue;
      }
      if (++groups > maxGroups) throw Error(t('trial.large'));
      if (head >= from && head < until && !note.isFake) count++;
      last = Math.max(last,tail);
      notes.push(note);
    }
    const trim = (layer,extended=false) => layer && Object.fromEntries(Object.entries(layer).map(([type,events]) => {
      if (!(extended ? /^(?:scaleX|scaleY|color|text|incline)Events$/ : /^(?:moveX|moveY|rotate|alpha|speed)Events$/).test(type)) return [type,events];
      if (type === 'speedEvents') {
        const retained = events?.filter(event=>seconds(event.startTime)<=Math.max(last,0));
        return [type,retained?.length ? retained : clipTrack(events,seconds,from,last,type)];
      }
      return [type,clipTrack(events,seconds,from,until,type)];
    }));
    return {...line, notes, numOfNotes:notes.length, eventLayers:line.eventLayers?.map(layer=>trim(layer)), extended:trim(line.extended,true)};
  });
  const meta = source.META;
  const chart = { META:{RPEVersion:meta.RPEVersion, name:meta.name, level:meta.level, background:meta.background, offset:meta.offset ?? 0, effects:meta.effects},
    BPMList:source.BPMList, judgeLineList:lines };
  if (source.blockAreaList) chart.blockAreaList=source.blockAreaList.filter(area=>
    (!area.appearTime || tempo.seconds(area.appearTime)<=until) && (!area.disappearTime || tempo.seconds(area.disappearTime)>=from));
  for (const field of ['noiseAreaLayers','globalEvents','effects','shaderEvents','animationCurves']) {
    if (source[field] !== undefined) chart[field] = source[field];
  }
  return {chart,count};
}

export function encodeMusic(music,start,frames) {
  const data = mixRenderPcm({start,frames,sampleRate,music});
  const bytes = new Uint8Array(frames*4);
  const view = new DataView(bytes.buffer);
  for (let index=0; index<frames; index++) {
    for (let channel=0;channel<2;channel++) view.setInt16(index*4+channel*2,Math.round(Math.max(-1,Math.min(1,data[index+channel*frames]))*32767),true);
  }
  return bytes;
}
