import { beatValue } from '../core/beat.mjs';
import { NOISE_TRACKS, createNoiseArea, validateNoiseAreas } from '../core/noise-areas.mjs';

function validNoiseClipboard(noise) {
  if (!Number.isFinite(noise?.start) || !Array.isArray(noise.entries) || !noise.entries.length) return false;
  const area = createNoiseArea();
  for (const { type, value } of noise.entries) {
    if (type === 'area') {
      if (!Number.isFinite(value.editorPositionX)) return false;
      validateNoiseAreas([value]);
    } else {
      if (!NOISE_TRACKS.some(([key]) => key === type)) return false;
      area[type].push(value);
    }
  }
  validateNoiseAreas([area]);
  return true;
}

export class ClipboardHistory extends EventTarget {
  constructor(limit = 20) {
    super(); this.limit = limit; this.entries = []; this.enabled = true; this.revision = 0;
    this.current = { notes: [], noteLines: [], events: [], eventLines: [] }; this.activeId = null;
  }

  changed(persist = true, reason = '') { this.revision++; const event = new Event('change'); event.persist = persist; event.reason = reason; this.dispatchEvent(event); }

  restore(entries) {
    if (this.revision || !Array.isArray(entries)) return;
    const ids = new Set();
    this.entries = entries.filter(entry => {
      if (!entry || typeof entry.id !== 'string' || ids.has(entry.id) || !Array.isArray(entry.notes) || !Array.isArray(entry.events)) return false;
      try {
        if (entry.noise ? entry.notes.length || entry.events.length || !validNoiseClipboard(entry.noise) : !entry.notes.length && !entry.events.length) return false;
        for (const item of [...entry.notes, ...entry.events.map(entry => entry.event)]) { beatValue(item.startTime); beatValue(item.endTime); }
      } catch { return false; }
      ids.add(entry.id); return true;
    }).slice(0, this.limit).map(entry => ({ ...structuredClone(entry), pinned: Boolean(entry.pinned) }));
    this.dispatchEvent(new Event('change'));
  }

  remember(session) {
    this.current = structuredClone({ notes: session.clipboard, noteLines: session.clipboardNoteLines ?? [], events: session.eventClipboard, eventLines: session.eventClipboardLines ?? [], lineOrder: session.clipboardLineOrder ?? [], ...(session.clipboardBounds ? { bounds: session.clipboardBounds } : {}) });
    this.record(session, this.current);
  }

  rememberNoise(session, noise) {
    this.record(session, { notes: [], events: [], noise });
  }

  record(session, payload) {
    this.activeId = null;
    if (this.enabled && (payload.noise || payload.notes.length + payload.events.length)) {
      const signature = JSON.stringify(payload);
      const previous = this.entries.find(entry => JSON.stringify(entry.noise ? { notes: [], events: [], noise: entry.noise }
        : { notes: entry.notes, noteLines: entry.noteLines ?? [], events: entry.events, eventLines: entry.eventLines ?? [], lineOrder: entry.lineOrder ?? [], ...(entry.bounds ? { bounds: entry.bounds } : {}) }) === signature);
      if (previous) this.entries = this.entries.filter(entry => entry !== previous);
      const entry = { ...structuredClone(payload), id: previous?.id ?? crypto.randomUUID(), pinned: previous?.pinned ?? false,
        name: previous?.name ?? '', source: session.chart.META.name || '未命名谱面', line: session.lineIndex, created: Date.now() };
      if (this.entries.length >= this.limit) {
        const oldest = this.entries.findLastIndex(entry => !entry.pinned);
        if (oldest >= 0) this.entries.splice(oldest, 1);
      }
      if (this.entries.length < this.limit) { this.entries.unshift(entry); this.activeId = entry.id; }
    }
    this.changed(this.enabled && this.activeId !== null);
  }

  attach(session) {
    session.clipboard = structuredClone(this.current.notes); session.clipboardNoteLines = structuredClone(this.current.noteLines ?? session.clipboard.map(() => session.lineIndex));
    session.eventClipboard = structuredClone(this.current.events); session.eventClipboardLines = structuredClone(this.current.eventLines ?? session.eventClipboard.map(() => session.lineIndex));
    session.clipboardLineOrder = structuredClone(this.current.lineOrder ?? []);
    session.clipboardBounds = structuredClone(this.current.bounds ?? null);
    session.clipboardVisible = Boolean(this.current.notes.length + this.current.events.length);
  }

  use(session, id) {
    if (!this.enabled) return false;
    const entry = this.entries.find(entry => entry.id === id); if (!entry || entry.noise) return false;
    this.current = structuredClone({ notes: entry.notes, noteLines: entry.noteLines ?? [], events: entry.events, eventLines: entry.eventLines ?? [], lineOrder: entry.lineOrder ?? [], ...(entry.bounds ? { bounds: entry.bounds } : {}) }); this.activeId = id;
    this.attach(session); this.changed(false); return true;
  }

  clearCurrent(session) { this.current = { notes: [], noteLines: [], events: [], eventLines: [] }; this.activeId = null; this.attach(session); this.changed(false); }
  useNoise(id) {
    const entry = this.entries.find(item => item.id === id);
    if (!this.enabled || !entry?.noise) return null;
    this.activeId = id; this.changed(false);
    return structuredClone(entry.noise);
  }
  clearNoise() {
    if (!this.entries.find(item => item.id === this.activeId)?.noise) return;
    this.activeId = null; this.changed(false);
  }
  pin(id) { const entry = this.entries.find(entry => entry.id === id); if (entry) { entry.pinned = !entry.pinned; this.changed(); } }
  rename(id, name) { const entry = this.entries.find(entry => entry.id === id); if (entry) { entry.name = String(name).trim().slice(0, 40); this.changed(true, 'rename'); } }
  remove(id) { this.entries = this.entries.filter(entry => entry.id !== id); if (this.activeId === id) this.activeId = null; this.changed(); }
  clearUnpinned() { this.entries = this.entries.filter(entry => entry.pinned); if (!this.entries.some(entry => entry.id === this.activeId)) this.activeId = null; this.changed(); }
}
