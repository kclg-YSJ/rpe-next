import { t } from '../i18n.mjs';

const LAYOUT_KEY = 'rpe-next-mobile-layout';
const TOOL_VALUES = { select: '0', tap: '1', hold: '2', flick: '3', drag: '4' };
const clamp = (value, min, max) => Math.max(min, Math.min(max, value));

const formatTime = seconds => {
  const safe = Math.max(0, Number(seconds) || 0);
  const minutes = Math.floor(safe / 60);
  return `${String(minutes).padStart(2, '0')}:${(safe - minutes * 60).toFixed(3).padStart(6, '0')}`;
};

const beatValue = value => Array.isArray(value)
  ? (Number(value[0]) || 0) + (Number(value[1]) || 0) / (Number(value[2]) || 1)
  : Number(value) || 0;

function element(tag, className, html) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (html !== undefined) node.innerHTML = html;
  return node;
}

function icon(path) {
  return `<img src="${path}" alt="">`;
}

const ICONS = {
  cursor: '<svg viewBox="0 0 24 24"><path d="M5 3l13 8-6 1.6L9.2 19 5 3z"/></svg>',
  undo: '<svg viewBox="0 0 24 24"><path d="M9 7L4 12l5 5"/><path d="M4 12h9a6 6 0 010 12"/></svg>',
  redo: '<svg viewBox="0 0 24 24"><path d="M15 7l5 5-5 5"/><path d="M20 12h-9a6 6 0 000 12"/></svg>',
  play: '<svg viewBox="0 0 24 24"><path d="M8 5l11 7-11 7z"/></svg>',
  pause: '<svg viewBox="0 0 24 24"><path d="M7 5h4v14H7zM14 5h4v14h-4z"/></svg>',
  save: '<svg viewBox="0 0 24 24"><path d="M5 4h12l2 2v14H5z"/><path d="M8 4v6h8V4M8 20v-6h8v6"/></svg>',
  layout: '<svg viewBox="0 0 24 24"><rect x="3" y="4" width="18" height="16" rx="2"/><path d="M9 4v16M15 4v16"/></svg>',
};

/**
 * Touch-first shell for the Android port. It reuses the editor's own canvases,
 * timeline, undo stack and inspector; it only replaces the desktop chrome.
 */
export function createMobileUI(api) {
  const params = new URLSearchParams(location.search);
  const forced = params.get('mobile');
  if (forced === '0') return null;
  const coarse = matchMedia('(pointer: coarse)').matches || navigator.maxTouchPoints > 0;
  const enabled = forced === '1'
    || Boolean(window.__RPEN_ANDROID_SHELL__)
    || (coarse && location.hostname === 'localhost');
  if (!enabled) return null;

  const body = document.body;
  const stage = document.querySelector('.stage');
  const home = document.getElementById('home');
  if (!stage || !home) return null;

  body.classList.add('mobile-ui');

  // ---------- left rail ----------
  const railLeft = element('aside', 'm-rail m-rail-left');
  railLeft.setAttribute('aria-label', t('markup.text.b97076f'));
  railLeft.innerHTML = `
    <div class="m-ruler" id="m-ruler">
      <div class="m-measures" id="m-measures"></div>
      <canvas class="m-wave" id="m-wave"></canvas>
      <div class="m-playhead" id="m-playhead"></div>
    </div>
    <div class="m-foot">
      <div class="m-time" id="m-time">00:00.000</div>
      <div class="m-total" id="m-total">00:00.000</div>
      <div class="m-bpm" id="m-bpm">120 <small>BPM</small></div>
    </div>
    <button class="m-play" id="m-play" type="button" aria-label="${t('markup.text.2192535')}">${ICONS.play}</button>`;

  // ---------- right rail ----------
  const railRight = element('aside', 'm-rail m-rail-right');
  railRight.setAttribute('aria-label', t('markup.aria.c0844ce'));
  railRight.innerHTML = `
    <button class="m-tool active" type="button" data-m-tool="select" aria-label="${t('markup.text.70b2082')}">${ICONS.cursor}</button>
    <button class="m-tool" type="button" data-m-tool="tap" aria-label="Tap"><img class="m-note-img" src="./assets/rpe/Texture/Tap2.png" alt=""></button>
    <button class="m-tool" type="button" data-m-tool="hold" aria-label="Hold"><span class="m-hold"><img src="./assets/rpe/Texture/HoldHead.png" alt=""><i></i></span></button>
    <button class="m-tool" type="button" data-m-tool="flick" aria-label="Flick"><img class="m-note-img" src="./assets/rpe/Texture/Flick2.png" alt=""></button>
    <button class="m-tool" type="button" data-m-tool="drag" aria-label="Drag"><img class="m-note-img" src="./assets/rpe/Texture/Drag2.png" alt=""></button>
    <div class="m-sep"></div>
    <button class="m-tool" type="button" data-m-action="lines" aria-label="${t('markup.text.b97076f')}">${icon('./assets/rpe/Texture/icon/tree.png')}</button>
    <button class="m-tool" type="button" data-m-action="properties" aria-label="${t('mobile-ui.properties')}">${icon('./assets/rpe/Texture/icon/setting.png')}</button>
    <div class="m-spacer"></div>
    <button class="m-tool" type="button" data-m-action="undo" aria-label="${t('markup.text.9fcefd8')}">${ICONS.undo}</button>
    <button class="m-tool" type="button" data-m-action="redo" aria-label="${t('markup.text.1238f0d')}">${ICONS.redo}</button>
    <button class="m-tool" type="button" data-m-action="export" aria-label="${t('mobile-ui.export')}">${icon('./assets/rpe/Texture/icon/jump.png')}</button>
    <button class="m-tool" type="button" data-m-action="layout" aria-label="${t('mobile-ui.layout')}">${ICONS.layout}</button>`;

  // ---------- chrome over the canvas ----------
  const chrome = element('div', 'm-chrome');
  chrome.id = 'm-chrome';
  chrome.innerHTML = `
    <div class="m-top">
      <div class="m-doc"><i></i><span id="m-doc-name"></span><em id="m-save-state"></em></div>
      <span class="m-chip"><span>${t('markup.text.b97076f')}</span> <b id="m-line">1</b></span>
      <span class="m-chip m-notes-chip"><b id="m-note-count">0</b> notes</span>
      <div class="m-view" role="tablist">
        <button type="button" data-m-view="notes" class="active">${t('markup.text.7ac3289')}</button>
        <button type="button" data-m-view="events">${t('markup.text.550e328')}</button>
      </div>
      <button class="m-icon" type="button" id="m-save" aria-label="${t('markup.text.fadf24d')}">${ICONS.save}</button>
      <button class="m-icon" type="button" id="m-library" aria-label="${t('markup.text.3f84dd4')}"><svg viewBox="0 0 24 24"><path d="M3 6h6l2 2h10v11H3z"/></svg></button>
      <button class="m-icon m-settings" type="button" id="m-settings" aria-label="${t('markup.title.1c25a96')}"><img src="./assets/rpe/Texture/icon/setting.png" alt=""></button>
    </div>
    <div class="m-selection" id="m-selection"></div>
    <div class="m-bottom">
      <div class="m-scrub" id="m-scrub" role="slider" tabindex="0" aria-label="${t('markup.aria.7a5c0fd')}">
        <div class="m-scrub-fill" id="m-fill"></div>
        <div class="m-scrub-knob" id="m-knob"></div>
      </div>
      <span class="m-scrub-time" id="m-scrub-time">00:00.000</span>
      <div class="m-zoom">
        <button type="button" id="m-zoom-out" aria-label="${t('markup.text.e9f0921')}">−</button>
        <span id="m-zoom">100%</span>
        <button type="button" id="m-zoom-in" aria-label="${t('markup.text.e9f0921')}">＋</button>
      </div>
    </div>
    <div class="m-layout-menu" id="m-layout-menu" hidden>
      <button type="button" data-m-layout="auto">${t('mobile-ui.auto')}</button>
      <button type="button" data-m-layout="phone">${t('mobile-ui.phone')}</button>
      <button type="button" data-m-layout="tablet">${t('mobile-ui.tablet')}</button>
    </div>`;
  stage.append(chrome);

  const panelClose = element('button', 'm-panel-close', '×');
  panelClose.type = 'button';
  panelClose.id = 'm-panel-close';
  panelClose.setAttribute('aria-label', t('mobile-ui.close'));
  body.append(panelClose);

  body.append(railLeft, railRight);

  const $ = selector => document.querySelector(selector);
  const $$ = selector => [...document.querySelectorAll(selector)];
  const state = {
    layout: localStorage.getItem(LAYOUT_KEY) || 'auto',
    view: 'notes',
    panel: null,
    measureStart: 0,
    measureCount: 0,
    chart: null,
    counts: null,
    totalBeats: 0,
    lastBeat: -1,
    dirty: false,
    playing: null,
    noteTotal: 0,
    forceMeasures: false,
    railDragged: false,
  };

  // ---------- layout presets ----------
  const resolveLayout = () => state.layout === 'auto' ? (innerHeight <= 720 ? 'phone' : 'tablet') : state.layout;
  function applyLayout() {
    const resolved = resolveLayout();
    body.classList.toggle('mobile-layout-phone', resolved === 'phone');
    body.classList.toggle('mobile-layout-tablet', resolved === 'tablet');
    body.dataset.mobileLayout = resolved;
    for (const button of $$('#m-layout-menu [data-m-layout]')) button.classList.toggle('active', button.dataset.mLayout === state.layout);
    for (const button of $$('[data-m-action="layout"]')) button.classList.toggle('active', state.layout !== 'auto');
    scheduleMeasureRender(true);
  }
  function setLayout(layout, persist = true) {
    state.layout = layout;
    if (persist) { try { localStorage.setItem(LAYOUT_KEY, layout); } catch { /* private mode */ } }
    applyLayout();
    requestAnimationFrame(() => { window.dispatchEvent(new Event('resize')); api.render?.(); });
  }

  // ---------- view ----------
  function setView(view) {
    state.view = view;
    body.classList.toggle('mobile-view-events', view === 'events');
    try { api.raw.session.focus = view; } catch { /* older session */ }
    for (const button of $$('[data-m-view]')) button.classList.toggle('active', button.dataset.mView === view);
    api.render?.();
  }

  // ---------- inspector sheet ----------
  function openPanel(pane) {
    state.panel = pane || 'notes';
    body.classList.add('mobile-panel-open');
    try { api.activatePane?.(state.panel); } catch { /* pane may be unavailable */ }
    requestAnimationFrame(() => { window.dispatchEvent(new Event('resize')); api.render?.(); });
  }
  function closePanel() {
    state.panel = null;
    body.classList.remove('mobile-panel-open');
    requestAnimationFrame(() => { window.dispatchEvent(new Event('resize')); api.render?.(); });
  }

  // ---------- measure rail ----------
  const measureBox = $('#m-measures');
  const wave = $('#m-wave');
  const waveContext = wave.getContext('2d');

  function buildCounts(chart) {
    let maximum = 0;
    const notes = [];
    for (const line of chart.judgeLineList ?? []) {
      for (const note of line.notes ?? []) {
        const start = beatValue(note.startTime ?? note.start);
        const end = Math.max(start, beatValue(note.endTime ?? note.end ?? start));
        maximum = Math.max(maximum, end);
        notes.push(start);
        if (notes.length > 250000) break;
      }
    }
    for (const line of chart.judgeLineList ?? []) {
      for (const layer of line.eventLayers ?? []) {
        if (!layer) continue;
        for (const key of ['moveXEvents', 'moveYEvents', 'rotateEvents', 'alphaEvents', 'speedEvents', 'scaleXEvents', 'scaleYEvents', 'colorEvents', 'paintEvents', 'textEvents', 'inclineEvents', 'gifEvents']) {
          for (const event of layer[key] ?? []) {
            maximum = Math.max(maximum, beatValue(event.endTime ?? event.startTime ?? event.end ?? event.start));
          }
        }
      }
    }
    try { maximum = Math.max(maximum, api.raw.tempo.beat(api.audio.duration || 0)); } catch { /* no audio */ }
    const count = Math.max(48, Math.ceil(maximum / 4) + 20);
    const counts = new Uint32Array(count);
    for (const beat of notes) {
      const index = Math.floor(beat / 4);
      if (index >= 0 && index < count) counts[index]++;
    }
    state.noteTotal = notes.length;
    state.totalBeats = Math.max(4, count * 4);
    return counts;
  }

  function density(index) {
    const counts = state.counts;
    if (!counts || index < 0 || index >= counts.length) return [];
    const count = counts[index];
    if (!count) return [];
    const bars = Math.max(1, Math.min(7, Math.ceil(count / 8)));
    const heights = [];
    for (let bar = 0; bar < bars; bar++) heights.push(3 + Math.min(13, 3 + (count % 11) + bar * 2));
    return heights;
  }

  function measureRows() {
    const row = parseFloat(getComputedStyle(railLeft).getPropertyValue('--m-row-h')) || 46;
    return row;
  }

  function scheduleMeasureRender(force = false) {
    state.forceMeasures = force || state.forceMeasures;
  }

  function renderMeasures(center) {
    if (!state.counts) return;
    const windowSize = 44;
    let start = Math.max(0, center - Math.floor(windowSize / 2));
    start = Math.min(start, Math.max(0, state.counts.length - windowSize));
    if (!state.forceMeasures && start === state.measureStart && measureBox.childElementCount) return;
    state.forceMeasures = false;
    state.measureStart = start;
    const fragment = document.createDocumentFragment();
    for (let index = start; index < Math.min(state.counts.length, start + windowSize); index++) {
      const row = element('div', 'm-measure');
      row.dataset.m = String(index);
      const number = element('span', 'm-num', String(index + 1));
      const ticks = element('span', 'm-ticks');
      for (const height of density(index)) {
        const tick = document.createElement('i');
        tick.style.height = `${height}px`;
        ticks.append(tick);
      }
      row.append(number, ticks);
      row.addEventListener('click', () => { if (state.railDragged) return; api.seekBeat?.(index * 4); });
      fragment.append(row);
    }
    measureBox.replaceChildren(fragment);
    drawWave();
  }

  function drawWave() {
    const width = wave.clientWidth;
    const height = wave.clientHeight;
    if (!width || !height) return;
    const ratio = Math.min(2, window.devicePixelRatio || 1);
    if (wave.width !== Math.round(width * ratio) || wave.height !== Math.round(height * ratio)) {
      wave.width = Math.round(width * ratio);
      wave.height = Math.round(height * ratio);
    }
    waveContext.setTransform(ratio, 0, 0, ratio, 0, 0);
    waveContext.clearRect(0, 0, width, height);
    if (!state.counts) return;
    const row = measureRows();
    const centerY = height * 0.52;
    const start = state.measureStart;
    for (let index = start; index < Math.min(state.counts.length, start + 44); index++) {
      const y = centerY + (index + 0.5 - (state.lastBeat / 4 + 0.5)) * row;
      if (y < -row || y > height + row) continue;
      const count = state.counts[index];
      const amplitude = Math.min(1, 0.12 + Math.log2(1 + count) / 5);
      const half = width * 0.45 * amplitude;
      waveContext.fillStyle = index === Math.floor(state.lastBeat / 4) ? 'rgba(99,227,255,.8)' : 'rgba(255,111,174,.38)';
      waveContext.fillRect(width / 2 - half, y - 1, half * 2, 2);
    }
  }

  function updateMeasureScroll() {
    const row = measureRows();
    const centerY = $('#m-ruler').clientHeight * 0.52;
    const offset = centerY - (state.lastBeat / 4 - state.measureStart) * row;
    measureBox.style.transform = `translateY(${offset}px)`;
    for (const rowElement of measureBox.children) {
      const index = Number(rowElement.dataset.m);
      const current = index === Math.floor(state.lastBeat / 4);
      rowElement.classList.toggle('current', current);
      rowElement.classList.toggle('past', index < Math.floor(state.lastBeat / 4) - 1);
    }
  }

  // ---------- readouts ----------
  function sync() {
    const chart = api.raw?.chart;
    if (!chart) return;
    if (chart !== state.chart) {
      state.chart = chart;
      state.counts = buildCounts(chart);
      state.forceMeasures = true;
    }
    const beat = Number(api.currentBeat?.() || 0);
    state.lastBeat = beat;
    const currentMeasure = Math.max(0, Math.floor(beat / 4));
    if (currentMeasure < state.measureStart || currentMeasure > state.measureStart + 40 || state.forceMeasures) renderMeasures(currentMeasure);
    updateMeasureScroll();
    drawWave();

    const seconds = Number(api.chartSeconds?.() || 0);
    const duration = Number(api.audio?.duration || 0);
    $('#m-time').textContent = formatTime(seconds);
    $('#m-total').textContent = formatTime(duration);
    $('#m-scrub-time').textContent = formatTime(seconds);
    const totalBeats = Math.max(4, state.totalBeats);
    const ratio = clamp(beat / totalBeats, 0, 1);
    $('#m-fill').style.width = `${ratio * 100}%`;
    $('#m-knob').style.left = `${ratio * 100}%`;

    const bpmText = document.getElementById('bpm-display')?.textContent?.trim() || '120 BPM';
    $('#m-bpm').innerHTML = bpmText.replace(/\s*BPM\s*$/i, '') + ' <small>BPM</small>';
    $('#m-zoom').textContent = `${Math.round((api.timeline?.scale || 500) / 500 * 100)}%`;

    const lineIndex = Number(api.raw?.session?.lineIndex || 0) + 1;
    $('#m-line').textContent = String(lineIndex);
    const noteCount = state.noteTotal || 0;
    $('#m-note-count').textContent = String(noteCount);
    const docName = document.getElementById('document-name')?.textContent?.trim() || api.raw?.chart?.META?.name || 'chart';
    $('#m-doc-name').textContent = docName;
    const dirty = Boolean(api.raw?.session?.history?.dirty);
    $('#m-save-state').textContent = dirty ? t('mobile-ui.unsaved') : t('mobile-ui.saved');
    $('#m-save-state').classList.toggle('dirty', dirty);

    const selection = document.getElementById('selection-info')?.textContent?.trim() || '';
    $('#m-selection').textContent = selection || t('mobile-ui.beat', { p0: (beat / 4 + 1).toFixed(2) });

    const playing = Boolean(api.audio?.playing);
    const playButton = $('#m-play');
    if (state.playing !== playing) {
      state.playing = playing;
      playButton.classList.toggle('playing', playing);
      playButton.innerHTML = playing ? ICONS.pause : ICONS.play;
    }

    const activeTool = document.querySelector('[data-tool].active')?.dataset.tool;
    if (activeTool !== undefined) {
      for (const button of $$('[data-m-tool]')) {
        const value = TOOL_VALUES[button.dataset.mTool];
        button.classList.toggle('active', value === activeTool);
      }
    }
  }

  let lastSync = 0;
  function frame(now) {
    if (now - lastSync > 66) { lastSync = now; try { sync(); } catch (error) { console.error('[mobile-ui]', error); } }
    requestAnimationFrame(frame);
  }

  // ---------- events ----------
  $('#m-play').addEventListener('click', () => {
    if (api.audio?.playing) api.pause?.();
    else api.play?.()?.catch?.(() => {});
  });
  $('#m-save').addEventListener('click', () => {
    Promise.resolve(api.save?.()).catch(error => api.notify?.(String(error?.message || error), 'error'));
  });
  $('#m-library').addEventListener('click', () => document.getElementById('library')?.click());
  $('#m-settings').addEventListener('click', () => document.getElementById('preferences')?.click());
  $('#m-panel-close').addEventListener('click', closePanel);

  for (const button of $$('[data-m-tool]')) {
    button.addEventListener('click', () => {
      const value = TOOL_VALUES[button.dataset.mTool];
      document.querySelector(`[data-tool="${value}"]`)?.click();
      for (const item of $$('[data-m-tool]')) item.classList.toggle('active', item === button);
    });
  }
  for (const button of $$('[data-m-action]')) {
    button.addEventListener('click', () => {
      const action = button.dataset.mAction;
      if (action === 'undo') document.getElementById('undo')?.click();
      else if (action === 'redo') document.getElementById('redo')?.click();
      else if (action === 'export') document.getElementById('export')?.click();
      else if (action === 'lines') openPanel('lines');
      else if (action === 'properties') openPanel(state.view === 'events' ? 'events' : 'notes');
      else if (action === 'layout') {
        const menu = $('#m-layout-menu');
        menu.hidden = !menu.hidden;
      }
    });
  }
  for (const button of $$('[data-m-view]')) {
    button.addEventListener('click', () => setView(button.dataset.mView));
  }
  for (const button of $$('#m-layout-menu [data-m-layout]')) {
    button.addEventListener('click', () => {
      setLayout(button.dataset.mLayout);
      $('#m-layout-menu').hidden = true;
    });
  }

  // measure rail drag: drag down for earlier, up for later (same direction as the canvas pan)
  const ruler = $('#m-ruler');
  let railDrag = null;
  ruler.addEventListener('pointerdown', event => {
    if (event.pointerType === 'mouse' && event.button !== 0) return;
    railDrag = { y: event.clientY, beat: state.lastBeat, moved: false };
    ruler.setPointerCapture(event.pointerId);
    ruler.classList.add('dragging');
  });
  ruler.addEventListener('pointermove', event => {
    if (!railDrag) return;
    const dy = event.clientY - railDrag.y;
    if (Math.abs(dy) > 4) railDrag.moved = true;
    if (!railDrag.moved) return;
    api.seekBeat?.(clamp(railDrag.beat - dy / measureRows() * 4, 0, state.totalBeats), false);
  });
  const endRailDrag = () => {
    if (!railDrag) return;
    const moved = railDrag.moved;
    railDrag = null;
    ruler.classList.remove('dragging');
    if (moved) {
      state.railDragged = true;
      setTimeout(() => { state.railDragged = false; }, 260);
    }
  };
  ruler.addEventListener('pointerup', endRailDrag);
  ruler.addEventListener('pointercancel', endRailDrag);

  // scrub
  const scrub = $('#m-scrub');
  let scrubbing = false;
  const seekTo = event => {
    const rect = scrub.getBoundingClientRect();
    const ratio = clamp((event.clientX - rect.left) / Math.max(1, rect.width), 0, 1);
    api.seekBeat?.(ratio * state.totalBeats, false);
  };
  scrub.addEventListener('pointerdown', event => {
    scrubbing = true;
    scrub.setPointerCapture(event.pointerId);
    seekTo(event);
  });
  scrub.addEventListener('pointermove', event => { if (scrubbing) seekTo(event); });
  scrub.addEventListener('pointerup', () => { scrubbing = false; });

  // zoom
  function zoom(factor) {
    const scale = clamp((api.timeline?.scale || 500) * factor, 20, 2000);
    const input = document.getElementById('y-scale');
    if (input) {
      input.value = String(scale);
      input.dispatchEvent(new Event('change', { bubbles: true }));
    } else if (api.timeline) {
      api.timeline.scale = scale;
      api.render?.();
    }
  }
  $('#m-zoom-in').addEventListener('click', () => zoom(1.25));
  $('#m-zoom-out').addEventListener('click', () => zoom(0.8));

  // home visibility
  const updateHome = () => {
    const atHome = !home.hidden;
    body.classList.toggle('mobile-home', atHome);
    if (atHome) closePanel();
    requestAnimationFrame(() => {
      window.dispatchEvent(new Event('resize'));
      api.render?.();
    });
  };
  new MutationObserver(updateHome).observe(home, { attributes: true, attributeFilter: ['hidden'] });
  updateHome();

  applyLayout();
  setView('notes');
  sync();
  requestAnimationFrame(() => {
    window.dispatchEvent(new Event('resize'));
    api.render?.();
    requestAnimationFrame(frame);
  });

  window.addEventListener('resize', () => { drawWave(); });
  window.__rpeMobileUI = { setLayout, setView, openPanel, closePanel, state };
  return { setLayout, setView, openPanel, closePanel };
}
