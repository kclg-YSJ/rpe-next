import { globalColumnKey } from '../core/global-events.mjs';
import { GUIDE_LINES_KEY } from '../core/guide-lines.mjs';
import { chartTracks } from '../core/chart-search.mjs';
import { resetMatchSelection } from './selection-history.mjs';
export { resetMatchSelection };

function add(map, key, value) {
  if (!map.has(key)) map.set(key, new Set());
  map.get(key).add(value);
}

export function collectMatches(session, timeline, marks, all, mode = 'timeline', noiseIndex = -1) {
  const scope = new Set(session.targetLineIndices);
  const notes = new Map(), layers = new Map(), noiseEvents = new Map(), global = new Set();
  const areas = new Set(), guides = new Set(), lines = new Set(), extraKeys = new Set();
  const currentLayer = timeline.extended ? 'extended' : timeline.layer;
  const chart = session.chart;
  for (const [key, indices] of marks.groups) {
    const [prefix, slot, type] = key.split(':');
    if (prefix === 'note') {
      const line = Number(slot);
      if (all || mode === 'timeline' && scope.has(line)) notes.set(line, new Set(indices));
    } else if (type && Number.isInteger(Number(prefix))) {
      const line = Number(prefix), layer = slot === 'extended' ? slot : Number(slot);
      if (!all && (mode !== 'timeline' || !scope.has(line) || layer !== currentLayer)) continue;
      if (!layers.has(layer)) layers.set(layer, new Map());
      for (const index of indices) add(layers.get(layer),line,type + ':' + index);
    } else if (prefix === 'area') {
      if (all || mode === 'noise') for (const index of indices) areas.add(index);
    } else if (slot && Number.isInteger(Number(prefix))) {
      const area = Number(prefix);
      if (all || mode === 'noise' && area === noiseIndex) for (const index of indices) add(noiseEvents,area,slot + ':' + index);
    } else if (prefix.startsWith('global_')) {
      if (all || mode === 'global') for (const index of indices) global.add(key + ':' + index);
    } else if (prefix === 'line') {
      for (const index of indices) if (all || mode === 'timeline' && scope.has(index)) lines.add(index);
    }
  }
  if (all || mode === 'timeline') for (const id of marks.guides) guides.add(id);
  for (const track of chartTracks(chart,{skipNotes:true})) {
    const { family, path, line, property } = track;
    if (family === 'control' && (all || mode === 'timeline' && scope.has(line))) {
      for (const index of marks.groups.get('control:' + line + ':' + property) ?? []) {
        extraKeys.add(JSON.stringify([...path,index])); lines.add(line);
      }
    } else if (all && ['marker','bpm'].includes(family)) {
      for (const index of marks.groups.get(family) ?? []) extraKeys.add(JSON.stringify([...path,index]));
    } else if (family === 'global' && global.size) {
      const key = globalColumnKey(track.globalType,track.globalColumn);
      for (const index of marks.groups.get(key) ?? []) extraKeys.add(JSON.stringify([...path,index]));
    }
  }
  for (const index of marks.groups.get('line') ?? []) if (lines.has(index)) extraKeys.add(JSON.stringify(['judgeLineList',index]));
  for (const index of areas) extraKeys.add(JSON.stringify(['blockAreaList',index]));
  for (const [area, keys] of noiseEvents) for (const key of keys) {
    const [type,index] = key.split(':');
    extraKeys.add(JSON.stringify(['blockAreaList',area,type,Number(index)]));
  }
  if (guides.size) (chart[GUIDE_LINES_KEY] ?? []).forEach((guide,index)=>{
    if (guides.has(guide.id)) extraKeys.add(JSON.stringify([GUIDE_LINES_KEY,index]));
  });
  const diskLines = [...marks.bands.keys()].filter(key=>key.endsWith(':notes')).map(key=>Number(key.split(':')[0]))
    .filter(line=>session.largeDocument && (all || mode === 'timeline' && scope.has(line)));
  return { notes,layers,noiseEvents,areas,global,guides,lines,extraKeys,diskLines,currentLayer };
}

export function matchCount(selection) {
  let total = selection.extraKeys.size;
  for (const indices of selection.notes.values()) total += indices.size;
  for (const layer of selection.layers.values()) for (const keys of layer.values()) total += keys.size;
  return total;
}

export function applyTimelineMatches(session, timeline, selection, diskLines = []) {
  const { notes, layers, lines, currentLayer } = selection;
  const matching = new Set([...notes.keys(),...diskLines,...lines]);
  for (const events of layers.values()) for (const line of events.keys()) matching.add(line);
  const layer = layers.has(currentLayer) ? currentLayer : layers.keys().next().value ?? currentLayer;
  const events = layers.get(layer) ?? new Map();
  const hasNotes = notes.size || diskLines.length;
  const focus = layers.size && (!hasNotes || session.focus === 'events' && !diskLines.length) ? 'events' : 'notes';
  const focusLines = focus === 'events' ? [...events.keys()] : [...notes.keys(),...diskLines,...lines];
  if (!focusLines.includes(session.lineIndex) && focusLines.length) session.lineIndex = focusLines[0];
  const missing = [...matching].filter(line=>!session.multiLineIndices.includes(line));
  if (session.multiLineActive && missing.length) {
    session.multiLineIndices = [...session.multiLineIndices,...missing]; session.multiLineExpression = '';
  } else if (!session.multiLineActive && matching.size > 1) {
    session.multiLineIndices = [...matching].sort((left,right)=>left-right);
    session.multiLineExpression = ''; session.multiLineEnabled = true;
  }
  if (session.multiLineActive) session.multiLineMode = focus;
  if (layers.size) {
    timeline.extended = layer === 'extended';
    if (!timeline.extended) session.eventLayer = timeline.layer = layer;
    timeline.indexedLayer = null;
  }
  session.focus = focus;
  session.multiSelectionIntent = focus;
  session.multiLineSelection = notes;
  session.multiEventSelection = events;
  session.selection = new Set(notes.get(session.lineIndex));
  session.eventSelection = new Set(events.get(session.lineIndex));
  const otherLayers = [...layers].filter(([key])=>key !== layer);
  session.matchLayers = otherLayers.map(([key,map])=>[key,[...map].map(([line,keys])=>[line,[...keys]])]);
  session.matchExtended = layer === 'extended';
  session.matchMixed = Boolean(hasNotes && layers.size);
  session.matchExtras = [...selection.extraKeys];
  session.matchAnchor = null;
}
