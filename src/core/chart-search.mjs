import { beatValue, fromNumber, parseBeat } from './beat.mjs';
import { EVENT_TYPES, EXTENDED_TYPES, NOTE_NAMES, noteIsAbove } from './chart.mjs';
import { compileExpression } from './batch-script.mjs';
import { NOISE_TRACKS } from './noise-areas.mjs';
import { GUIDE_LINES_KEY, changeGuideLine } from './guide-lines.mjs';
import { rebaseCustomEventValues, withStandardEasing } from './event-easing.mjs';
import { shaderEvents, shaderIdentity, shaderParameterTrack, alignShaderParameters } from './shader-events.mjs';
import { t } from '../i18n.mjs';

export const searchKinds = ['all', 'notes', ...Object.values(NOTE_NAMES), 'events', ...EVENT_TYPES,
  ...EXTENDED_TYPES, 'shaderParameter', 'trajectory', 'noise', 'area', 'noiseEvents', 'activeIntervals', 'global', 'guide', 'marker', 'line', 'bpm', 'control'];
export const searchFields = ['auto', 'text', 'name', 'value', 'start', 'end', 'beat', 'endBeat', 'length',
  'type', 'x', 'speed', 'size', 'alpha', 'yOffset', 'visibleTime', 'above', 'fake', 'hitsound',
  'easing', 'easingLeft', 'easingRight', 'group', 'inst', 'color', 'texture', 'shader',
  'factor', 'zOrder', 'bpm', 'time', 'invert', 'readyFlash', 'left', 'bottom', 'right', 'top', 'controlX', 'controlValue'];
const noteFields = { type: 'type', x: 'positionX', speed: 'speed', size: 'size', alpha: 'alpha', yOffset: 'yOffset', visibleTime: 'visibleTime', above: 'above', fake: 'isFake', hitsound: 'hitsound' };
const eventFields = { start: 'start', end: 'end', easing: 'easingType', easingLeft: 'easingLeft', easingRight: 'easingRight', group: 'linkgroup', inst: 'inst', readyFlash: 'readyFlash', shader: 'shader' };
const fields = {
  notes: noteFields, events: eventFields, noiseEvents: eventFields, guide: eventFields, global: eventFields, shaderParameter: eventFields,
  marker: { name: 'name', time: 'time' }, line: { name: 'Name', texture: 'Texture', factor: 'bpmfactor', zOrder: 'zOrder' },
  bpm: { bpm: 'bpm' }, area: { name: 'Name', invert: 'isInvert', left: 'bottomLeft.x', bottom: 'bottomLeft.y', right: 'topRight.x', top: 'topRight.y' },
  control: { controlX: 'x', controlValue: 'controlValue' },
};
const defaults = { speed: 1, size: 1, alpha: 255, yOffset: 0, visibleTime: 999999, above: 1, fake: 0,
  easing: 1, easingLeft: 0, easingRight: 1, group: 0, inst: 0, factor: 1, zOrder: 0, invert: 0, readyFlash: .5 };
const booleanFields = new Set(['above', 'fake', 'invert', 'inst']);
const numeric = /^[+-]?(?:\d+\.?\d*|\.\d+)(?:e[+-]?\d+)?$/i;
const fraction = /^-?(?:\d+:)?\d+\/\d+$/;
const invalid = () => { throw Error(t('find.invalid')); };
export function searchNumber(input) {
  const text = String(input).trim();
  if (numeric.test(text) && Number.isFinite(Number(text))) return Number(text);
  if (fraction.test(text)) {
    if (text.includes(':')) return beatValue(parseBeat(text));
    const [top, bottom] = text.split('/').map(Number);
    if (bottom > 0) return top / bottom;
  }
  return invalid();
}

export function* chartTracks(chart, { skipNotes = false, kind = 'all' } = {}) {
  const lines = chart.judgeLineList;
  for (const [line, data] of lines.entries()) {
    const prefix = ['judgeLineList', line];
    yield { family: 'line', line, path: ['judgeLineList'], rows: [data], index: line };
    if (!skipNotes && data.notes?.length) yield { family: 'notes', line, path: [...prefix,'notes'], rows: data.notes };
    for (const [layer, events] of (data.eventLayers ?? []).entries()) for (const type of EVENT_TYPES) {
      if (events?.[type]?.length) yield { family: 'events', type, line, layer, path: [...prefix,'eventLayers',layer,type], rows: events[type] };
    }
    for (const type of EXTENDED_TYPES) if (type !== 'paintEvents' && data.extended?.[type]?.length)
      yield { family: 'events', type, line, extended: true, path: [...prefix,'extended',type], rows: data.extended[type] };
    if (['all','events','paintEvents','shaderParameter'].includes(kind) &&
      (data.extended?.paintEvents?.length || chart.effects?.length || chart.shaderEvents?.length || chart.META?.effects?.length)) {
      const effects = shaderEvents(chart,line);
      const path = [...prefix,'extended','paintEvents'];
      if (kind !== 'shaderParameter') yield { family: 'events', type: 'paintEvents', line, extended: true, path, rows: effects, effects };
      else for (const [effectIndex, effect] of effects.entries()) for (const property of Object.keys(effect.vars ?? {})) {
        const rows = shaderParameterTrack(effect,property);
        yield { family: 'shaderParameter', type: 'shaderParameter', line, extended: true, path, property, effectIndex, effects, rows };
      }
    }
    for (const property of ['alpha','pos','size','skew','y']) {
      const key = property + 'Control';
      if (data[key]?.length) yield { family: 'control', line, property, path: [...prefix,key], rows: data[key] };
    }
  }
  for (const [family, key] of [['bpm','BPMList'],['marker','markers'],['guide',GUIDE_LINES_KEY],['area','blockAreaList']])
    if (chart[key]?.length) yield { family, path: [key], rows: chart[key] };
  for (const [area, data] of (chart.blockAreaList ?? []).entries()) for (const [type] of NOISE_TRACKS)
    if (data[type]?.length) yield { family: 'noiseEvents', area, type, path: ['blockAreaList',area,type], rows: data[type] };
  for (const [globalType, type] of Object.entries(chart.globalEvents?.types ?? {})) for (const [globalColumn, column] of Object.entries(type.columns)) {
    if (column.events?.length) yield { family: 'global', globalType, globalColumn, columnName: column.name,
      path: ['globalEvents','types',globalType,'columns',globalColumn,'events'], rows: column.events };
  }
}

function times(item, family) {
  const start = family === 'area' ? 'appearTime' : 'startTime', end = family === 'area' ? 'disappearTime' : 'endTime';
  const beat = item[start] ? beatValue(item[start]) : undefined;
  const endBeat = item[end] ? beatValue(item[end]) : undefined;
  return { beat, endBeat, length: endBeat === undefined ? undefined : endBeat - beat };
}

function readField(row, track, field, clock) {
  const { family } = track;
  if (Object.hasOwn(clock, field)) return clock[field];
  if (track.type === 'paintEvents') return field === 'shader' ? shaderIdentity(row) : undefined;
  if (field === 'readyFlash' && track.type !== 'activeIntervals') return;
  if (track.type === 'activeIntervals' && field !== 'readyFlash') return;
  if (field === 'controlValue') return row[track.property];
  if (field === 'above') return Number(noteIsAbove(row));
  if (field === 'factor') return 1 / (row.bpmfactor ?? 1);
  if (field === 'inst' && ['activeIntervals','paintEvents'].includes(track.type)) return;
  if (['easing','easingLeft','easingRight'].includes(field) && (track.type === 'activeIntervals' || track.type === 'paintEvents' || row.trajectory)) return;
  const key = fields[family][field];
  const value = key.includes('.') ? key.split('.').reduce((parent, child) => parent?.[child], row) : row[key];
  if (booleanFields.has(field)) return Number(Boolean(value));
  if (field === 'easing' && (row.bezier || row.customEasing)) return;
  if (field === 'hitsound') return value ?? '';
  if (field === 'name') return value ?? '';
  if (field === 'texture') return value ?? 'line.png';
  if (Array.isArray(value) && value.every(Number.isFinite)) return value.join(',');
  if (typeof value === 'string' || Number.isFinite(value)) return value;
  return defaults[field];
}

const scopeNames = new Set(['value','line','layer','index','count','beat','endBeat','length','type','x','speed','size','alpha','yOffset','visibleTime','above','fake','start','end','easing','group','inst','bpm','time','factor','zOrder','invert','readyFlash','left','right','top','bottom','easingLeft','easingRight','controlX','controlValue']);
function expression(text) {
  const variables = new Set();
  const evaluate = compileExpression(text, { variables });
  for (const name of variables) if (!scopeNames.has(name)) throw Error(t('batch-script.s19d7972', { p0: name }));
  return { variables, evaluate };
}
function scopeFor(row, track, index, count, clock, variables) {
  const result = { line: track.line ?? -1, layer: track.layer ?? -1, index, count, ...clock };
  for (const name of variables) {
    if (name === 'value') continue;
    if (Object.hasOwn(fields[track.family], name)) result[name] = readField(row, track, name, clock);
    if (!Number.isFinite(result[name])) return null;
  }
  return result;
}

const timeFields = ['beat','endBeat','length'];
function available(track, field) {
  const schema = fields[track.family];
  if (field === 'auto') return [...Object.keys(schema), ...timeFields];
  if (field === 'text') return ['name','start','end','hitsound','shader','texture'].filter(key => Object.hasOwn(schema,key));
  if (field === 'color') return track.type === 'colorEvents' ? ['start','end'] : [];
  if (field === 'value') return ['start','end','controlValue','bpm'].filter(key => Object.hasOwn(schema,key));
  return timeFields.includes(field) || Object.hasOwn(schema,field) ? [field] : [];
}

export function compileChartSearch(query) {
  const { field = 'auto', kind = 'all', exact = false, matchCase = false } = query;
  if (!searchFields.includes(field) || !searchKinds.includes(kind)) invalid();
  const text = String(query.text ?? ''), trimmed = text.trim();
  const condition = query.expression ? expression(trimmed) : null;
  const wildcard = !condition && trimmed === '*';
  const number = !condition && (numeric.test(trimmed) || fraction.test(trimmed)) ? searchNumber(trimmed) : null;
  const tolerance = query.tolerance === '' || query.tolerance == null ? 0 : searchNumber(query.tolerance);
  const lower = query.from == null || query.from === '' ? -Infinity : searchNumber(query.from);
  const upper = query.to == null || query.to === '' ? Infinity : searchNumber(query.to);
  if (!text || tolerance < 0 || lower > upper) invalid();
  const normalize = value => matchCase ? value : value.toLowerCase();
  const needle = normalize(text);
  const lines = query.lines && new Set(query.lines);
  const layers = query.layers && new Set(query.layers);
  const textMatch = value => exact ? normalize(value) === needle : normalize(value).includes(needle);
  const matcher = track => {
    const { family, type, line, layer } = track;
    if (lines && !lines.has(line)) return null;
    if (layers && !(track.extended ? layers.has('extended') : layers.has(layer))) return null;
    if (query.layer != null && query.layer !== '' && layer !== Number(query.layer)) return null;
    const noteKind = family === 'notes' && Object.values(NOTE_NAMES).includes(kind);
    if (kind !== 'all' && kind !== family && kind !== type && !noteKind &&
        !(kind === 'noise' && ['area','noiseEvents'].includes(family)) && !(kind === 'trajectory' && type === 'moveXEvents')) return null;
    const candidates = available(track,field);
    if (!candidates.length) return null;
    return (row, index, count = 1) => {
      if (noteKind && NOTE_NAMES[row.type] !== kind || kind === 'trajectory' && !row.trajectory) return;
      if (query.fake !== '' && query.fake != null && (family !== 'notes' || Number(Boolean(row.isFake)) !== Number(query.fake))) return;
      if (query.side !== '' && query.side != null && (family !== 'notes' || Number(noteIsAbove(row)) !== Number(query.side))) return;
      const clock = times(row, family);
      if ((lower !== -Infinity || upper !== Infinity) && !(clock.beat >= lower && clock.beat <= upper)) return;
      const scope = condition && scopeFor(row, track, index, count, clock, condition.variables);
      if (condition && !scope) return;
      const typeName = family === 'notes' ? NOTE_NAMES[row.type] : row.trajectory ? 'trajectory' : type ?? family;
      const matched = [];
      if (field === 'auto' && (wildcard || condition && !condition.variables.has('value'))) {
        if (condition && !condition.evaluate(scope)) return;
        return { clock, typeName, matched: [{ field: 'object', value: typeName }] };
      }
      for (const key of candidates) {
        const value = readField(row,track,key,clock);
        if (value === undefined || field === 'text' && typeof value !== 'string' || field === 'value' && typeof value !== 'number') continue;
        const hit = wildcard || (condition ? typeof value === 'number' && condition.evaluate({ ...scope, value })
          : typeof value === 'number' ? number !== null && Math.abs(value - number) <= tolerance + Number.EPSILON * Math.max(1, Math.abs(number), Math.abs(value)) * 2 : textMatch(value));
        if (hit) matched.push({ field: key, value });
      }
      if (!matched.length && field === 'auto' && !condition && number === null &&
        [typeName, track.columnName, t('find.' + typeName)].some(label => label && textMatch(label))) matched.push({ field: 'object', value: typeName });
      if (matched.length) return { clock, typeName, matched };
    };
  };
  return { matcher, text, matchCase, exact, wildcard, condition, field };
}

const integerFields = new Set(['type','alpha','easing','group','zOrder','above','fake','inst','invert']);
const nonNegative = new Set(['length','size','visibleTime','group','readyFlash']);
const bounded = new Set(['easingLeft','easingRight']);

function setValue(item, track, clock, field, value) {
  const { family, type } = track;
  const target = { ...item };
  if (timeFields.includes(field)) {
    const first = family === 'area' ? 'appearTime' : 'startTime';
    const last = family === 'area' ? 'disappearTime' : 'endTime';
    if (field === 'beat') {
      target[first] = fromNumber(value);
      if (item[last]) target[last] = fromNumber(value + clock.length);
    } else {
      const end = field === 'length' ? clock.beat + value : value;
      if (end < clock.beat || family === 'notes' && item.type !== 2 && end !== clock.beat) invalid();
      target[last] = fromNumber(end);
    }
    return type === 'paintEvents' && field === 'beat' ? alignShaderParameters(target) : target;
  }
  if (field === 'controlValue') return { ...item, [track.property]: value };
  if (field === 'factor') return { ...item, bpmfactor: 1 / value };
  if (field === 'easing') return withStandardEasing(item, value);
  if (field === 'type') {
    if (!NOTE_NAMES[value] || item.type === 2 && value !== 2 && clock.length !== 0) invalid();
    if (!noteIsAbove(item)) target.above = value === 2 ? 0 : 2;
  }
  if (field === 'above') return { ...item, above: value ? 1 : item.type === 2 ? 0 : 2 };
  if (field === 'invert') target.isInvert = Boolean(value);
  else if (field === 'inst') {
    target.inst = typeof item.inst === 'boolean' ? Boolean(value) : value;
    if (value) target.end = structuredClone(item.start);
  } else {
    const key = fields[family][field];
    if (!key) invalid();
    if (key.includes('.')) {
      const [parent, child] = key.split('.');
      target[parent] = { ...item[parent], [child]: value };
    } else target[key] = value;
  }
  if (['start','end'].includes(field)) {
    if (type === 'alphaEvents' && !Number.isInteger(value)) invalid();
    if (item.inst) target[field === 'end' ? 'start' : 'end'] = structuredClone(value);
  }
  return target;
}

export function compileChartReplacement(search, input) {
  const raw = String(input);
  let formula;
  const literal = !search.condition && !search.wildcard && !search.exact
    ? new RegExp(search.text.replace(/[.*+?^$\{\}()|[\]\\]/g, '\\$&'), search.matchCase ? 'g' : 'gi') : null;
  return (row, track, index, result, count = 1) => {
    let next = row;
    for (const { field, value } of result.matched) {
      if (field === 'object' || search.field === 'auto' && typeof value === 'number') throw Error(t('find.pickField'));
      if (field === 'shader' || field === 'texture' || field === 'hitsound' || row.trajectory && ['start','end'].includes(field)) throw Error(t('find.resource'));
      let replacement;
      if (Array.isArray(row[field]) && ['start','end'].includes(field)) {
        replacement = raw.split(',').map(searchNumber);
        if (replacement.length !== row[field].length || track.type === 'colorEvents' && replacement.some(component => component < 0 || component > 255)) invalid();
      } else if (typeof value === 'string') {
        replacement = literal ? value.replace(literal, () => raw) : raw;
        if (field === 'name' && track.family === 'marker' && !replacement.trim()) invalid();
      } else {
        if (!formula && raw.trimStart().startsWith('=')) formula = expression(raw.trimStart().slice(1));
        const scope = formula && scopeFor(row, track, index, count, result.clock, formula.variables);
        if (formula && !scope) invalid();
        replacement = formula ? formula.evaluate({ ...scope, value }) : searchNumber(raw);
        if (integerFields.has(field) && !Number.isSafeInteger(replacement) ||
            nonNegative.has(field) && replacement < 0 || bounded.has(field) && (replacement < 0 || replacement > 1) ||
            booleanFields.has(field) && ![0,1].includes(replacement) ||
            field === 'easing' && (replacement < 1 || replacement > 29) ||
            field === 'alpha' && (replacement < 0 || replacement > 255) ||
            ['factor','bpm'].includes(field) && !(replacement > 0 && Number.isFinite(1 / replacement))) invalid();
      }
      if (value !== replacement) next = setValue(next, track, result.clock, field, replacement);
    }
    if (next === row) return row;
    if (track.family === 'guide') return changeGuideLine(row, next);
    return rebaseCustomEventValues(row, next);
  };
}

export function makeSearchPage(query, options = {}) {
  const search = compileChartSearch(query);
  const replace = options.replacement === undefined ? null : compileChartReplacement(search, options.replacement);
  const offset = Math.max(0, Math.floor(options.offset || 0)), limit = 64;
  const page = { offset, total: 0, count: 0, changed: 0, matches: [] };
  const forTrack = track => {
    const match = search.matcher(track);
    if (!match) return null;
    return (row, index, copies = 1) => {
      const result = match(row, index, copies);
      if (!result) return row;
      const ordinal = page.total++;
      page.count += copies;
      options.collect?.(track,row,index,result);
      if (replace) {
        if (options.only != null && ordinal !== options.only) return row;
        const next = replace(row, track, index, result, copies);
        if (next !== row) page.changed += copies;
        return next;
      }
      if (ordinal >= offset && ordinal < offset + limit) {
        const { family, type, line, layer, extended, area, globalType, globalColumn, property } = track;
        const first = result.matched[0];
        page.matches.push({ family, type, line, layer, extended, area, globalType, globalColumn, property,
          index, copies, beat: result.clock.beat, time: row.time, id: row.id, typeName: result.typeName, effectIndex: track.effectIndex,
          field: first.field, value: String(first.value).slice(0, 90), fields: result.matched.length });
      }
      return row;
    };
  };
  return { forTrack, page };
}
