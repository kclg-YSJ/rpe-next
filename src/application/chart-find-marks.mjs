import { TempoMap } from '../core/tempo.mjs';
import { globalColumnKey } from '../core/global-events.mjs';

const rows = 4096;
export function createMatchIndex(chart, duration, disk = false) {
  const tempo = new TempoMap(chart.BPMList);
  const data = { duration, groups: new Map(), bands: new Map(), guides: new Set() };
  const bin = seconds => Math.min(rows - 1, Math.max(0, Math.floor(seconds / duration * rows)));
  const collect = (track, item, index, result) => {
    const { family, line, type, layer, extended } = track;
    const notes = family === 'notes';
    const event = family === 'events' || family === 'shaderParameter';
    if (family === 'guide') { data.guides.add(item.id); return; }
    let key;
    if (notes) key = 'note:' + line;
    else if (event) key = [line, extended ? 'extended' : layer, track.effectIndex == null ? type : 'paintEvents'].join(':');
    else if (family === 'global') key = globalColumnKey(track.globalType,track.globalColumn);
    else if (family === 'area') key = 'area';
    else if (family === 'noiseEvents') key = track.area + ':' + type;
    else if (family === 'marker' || family === 'bpm') key = family;
    else if (family === 'line') key = 'line';
    else if (family === 'control') key = 'control:' + line + ':' + track.property;
    if (key && !(notes && disk)) {
      let indices = data.groups.get(key);
      if (!indices) data.groups.set(key,indices = new Set());
      indices.add(track.effectIndex ?? index);
    }
    if (!notes && !event || result.clock.beat == null) return;
    const factor = chart.judgeLineList[line]?.bpmfactor ?? 1;
    const start = tempo.seconds(result.clock.beat,factor);
    const end = result.clock.endBeat == null ? start : tempo.seconds(result.clock.endBeat,factor);
    const bandKey = line + ':' + (notes ? 'notes' : extended ? 'extended' : layer);
    let band = data.bands.get(bandKey);
    if (!band) data.bands.set(bandKey,band = new Uint8Array(rows));
    band.fill(1,bin(Math.min(start,end)),bin(Math.max(start,end)) + 1);
  };
  return { data, collect };
}

export function visibleMatchRanges(data, session, layer, extended, height, duration = data.duration) {
  const lines = session.multiLineActive ? session.multiLineIndices : [session.lineIndex];
  const covered = new Uint8Array(height);
  for (const line of lines) for (const channel of ['notes', extended ? 'extended' : layer]) {
    const band = data.bands.get(line + ':' + channel);
    if (!band) continue;
    const step = height * data.duration / duration / band.length;
    for (let row = 0; row < band.length; row++) {
      if (!band[row]) continue;
      const bottom = height - Math.floor(row * step);
      const top = height - Math.ceil((row + 1) * step);
      if (bottom < 0) break;
      covered.fill(1,Math.max(0,top - 1), Math.min(height,bottom + 1));
    }
  }
  const spans = [];
  for (let row = 0; row < height;) {
    if (!covered[row]) { row++; continue; }
    const start = row;
    while (covered[row]) row++;
    spans.push([start,row - start]);
  }
  return spans;
}
