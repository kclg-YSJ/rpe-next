import { chartTracks, makeSearchPage } from '../core/chart-search.mjs';
import { assertChart } from '../core/chart.mjs';
import { followGuideNote, GUIDE_LINES_KEY } from '../core/guide-lines.mjs';
import { replaceShaderEvents } from '../core/shader-events.mjs';
import { createMatchIndex } from './chart-find-marks.mjs';
import { t } from '../i18n.mjs';

export const searchKey = (path, index) => JSON.stringify([...path, index]);

export function captureFindSelection(session, noise, globalEvents, guide) {
  const keys = [...(session.matchExtras ?? [])], notes = [];
  for (const [layer,lines] of session.matchLayers ?? []) for (const [line,events] of lines) for (const key of events) {
    const [type,index] = key.split(':');
    keys.push(searchKey(['judgeLineList',line,...(layer === 'extended' ? ['extended'] : ['eventLayers',layer]),type],Number(index)));
  }
  const put = (path, index) => keys.push(searchKey(path, index));
  if (noise?.active) {
    for (const key of noise.selection) {
      const [type, index] = key.split(':');
      put(type === 'area' ? ['blockAreaList'] : ['blockAreaList',noise.selected,type], Number(index));
    }
  } else if (globalEvents?.active) {
    for (const key of globalEvents.selection) {
      const [type, index] = key.split(':');
      const column = globalEvents.document.columns.find(entry => entry.key === type);
      if (column) put(['globalEvents','types',column.type.id,'columns',column.column.id,'events'],Number(index));
    }
  } else if (guide?.selected) {
    put([GUIDE_LINES_KEY],session.chart[GUIDE_LINES_KEY]?.findIndex(item => item.id === guide.selected));
  } else {
    const multi = session.multiLineActive, disk = session.largeDocument;
    const lines = multi && (session.multiLineMode === 'notes' || session.matchMixed) ? session.multiLineSelection : [[session.lineIndex, session.selection]];
    if (!disk?.logicalSelection) for (const [line, selected] of lines) for (const index of selected) {
      const note = session.chart.judgeLineList[line]?.notes?.[index];
      if (disk && note?._rpenLargeRef) notes.push([note._rpenLargeRef.id,disk.quantity(note)]);
      else put(['judgeLineList',line,'notes'],index);
    }
    const events = multi && (session.multiLineMode === 'events' || session.matchMixed) ? session.multiEventSelection : [[session.lineIndex,session.eventSelection]];
    for (const [line, selected] of events) for (const key of selected) {
      const [type, index] = key.split(':');
      const path = type === 'paintEvents' || session.chart.judgeLineList[line]?.extended?.[type] ? ['extended',type] : ['eventLayers',session.eventLayer,type];
      put(['judgeLineList',line,...path],Number(index));
    }
    if (disk?.logicalSelection) return { keys, token: disk.logicalSelection.token };
  }
  return { keys, notes };
}

export async function scanChart(chart, query, options = {}) {
  const marks = options.replacement === undefined && options.overview > 0
    ? createMatchIndex(chart,options.overview,options.skipNotes) : null;
  const search = makeSearchPage(query, { ...options, collect:marks?.collect });
  if (marks) search.page.marks = marks.data;
  const selected = query.selection && new Set(query.selection.keys);
  const changedGuides = [];
  let next = chart, visited = 0;
  const copies = new WeakMap();
  const copy = source => {
    if (!copies.has(source)) copies.set(source, Array.isArray(source) ? source.slice() : { ...source });
    return copies.get(source);
  };
  const write = (path, index, value) => {
    let source = chart, parent = next = copy(chart);
    for (const key of path) {
      const original = source[key];
      if (parent[key] === original) parent[key] = copy(original);
      source = original;
      parent = parent[key];
    }
    parent[index] = value;
  };
  const checkpoint = async () => {
    if (options.checkpoint) await options.checkpoint();
    else if (globalThis.scheduler?.yield) await globalThis.scheduler.yield();
    else await new Promise(resolve => setTimeout(resolve, 0));
    options.signal?.throwIfAborted();
  };
  const changedEffects = new Map();
  for (const track of chartTracks(chart, { skipNotes: options.skipNotes, kind: query.kind })) {
    const visit = search.forTrack(track);
    if (!visit) continue;
    for (let position = 0; position < track.rows.length; position++) {
      if (++visited % 2048 === 0) await checkpoint();
      const index = track.index ?? position;
      if (selected && !selected.has(searchKey(track.path, track.effectIndex ?? index))) continue;
      const row = track.rows[position], result = visit(row, index);
      if (result === row) continue;
      if (track.effects) {
        if (!changedEffects.has(track.line)) changedEffects.set(track.line, track.effects.slice());
        const effects = changedEffects.get(track.line);
        if (track.family === 'shaderParameter') {
          const effect = effects[track.effectIndex];
          const segments = copy(track.rows);
          segments[index] = result;
          const original = track.effects[track.effectIndex].vars[track.property];
          const value = typeof original === 'number' && result.start === result.end &&
            result.startTime === row.startTime && result.endTime === row.endTime ? result.start : segments;
          effects[track.effectIndex] = { ...effect, vars: { ...effect.vars, [track.property]: value } };
        } else effects[index] = result;
      } else write(track.path, index, result);
      if (track.family === 'guide' && row.keepSnapped !== false) changedGuides.push([row, result]);
    }
  }
  if (!options.skipNotes && changedGuides.length) {
    for (const [line, data] of chart.judgeLineList.entries()) for (const [index, original] of (data.notes ?? []).entries()) {
      if (++visited % 2048 === 0) await checkpoint();
      for (const [before, after] of changedGuides) {
        const note = followGuideNote(original, before, after);
        if (note !== original) { write(['judgeLineList',line,'notes'],index,note); break; }
      }
    }
  }
  for (const [line, effects] of changedEffects) next = replaceShaderEvents(next,line,effects);
  if (next !== chart) assertChart(next);
  return { ...search, chart: next, changedGuides };
}

export async function searchSession(session, query, options = {}) {
  const disk = session.largeDocument;
  const label = t('find.transaction');
  const { signal, only, replacement, offset = 0 } = options;
  signal?.throwIfAborted();
  if (disk) {
    if (disk.busy || disk.disposed) throw Error(t('find.changed'));
    const job = crypto.randomUUID();
    const cancel = () => disk.call('findCancel',disk.summary.id,{ job }).catch(() => {});
    signal?.addEventListener('abort',cancel,{ once: true });
    try {
      const request = { query, job, offset, overview: options.overview, revision: disk.revision };
      if (replacement === undefined) return await disk.call('findChart',disk.summary.id,request);
      const quantity = only != null && !query.selection ? disk.editCount : 'all';
      return await disk.replaceMatches({ ...request, only, replacement, label, quantity });
    } finally { signal?.removeEventListener('abort',cancel); }
  }
  const original = session.chart;
  const { chart, page } = await scanChart(original,query,options);
  signal?.throwIfAborted();
  if (session.chart !== original) throw Error(t('find.changed'));
  if (chart !== original && session.commit(label,chart) === false) throw Error(t('find.changed'));
  return page;
}
