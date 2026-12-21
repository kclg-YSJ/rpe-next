import { searchKinds, searchFields } from '../core/chart-search.mjs';
import { captureFindSelection, searchSession } from '../application/chart-search.mjs';
import { locateFindMatch } from './chart-find-navigation.mjs';
import { findLayers, movableFindPanel, setupFindHelp } from './chart-find-controls.mjs';
import { createFindHighlights } from './chart-find-highlights.mjs';
import { selectMatches } from './chart-find-selection.mjs';
import { t } from '../i18n.mjs';

const title = key => t('find.' + key);
const create = (tag, className) => Object.assign(document.createElement(tag), { className });
function button(name, text, action) {
  const control = create('button', 'find-' + name);
  control.type = 'button'; control.textContent = text;
  control.title = title(name); control.setAttribute('aria-label', control.title);
  control.onclick = action;
  return control;
}
function input(name) {
  const control = create('input', 'find-' + name);
  control.type = 'text'; control.autocomplete = 'off'; control.spellcheck = false;
  control.placeholder = title(name); control.setAttribute('aria-label', control.placeholder);
  return control;
}
function choices(name, values) {
  const select = create('select','find-' + name);
  select.setAttribute('aria-label',title(name)); select.title = title(name);
  for (const key of values) select.append(new Option(title(key),key));
  return select;
}

export function showChartFind(context) {
  const { session, noise, globalEvents, guide } = context;
  const root = create('section','chart-find');
  root.id = 'chart-find'; root.setAttribute('role','search'); root.setAttribute('aria-label',title('title'));
  const search = input('search'), replacement = input('replacement');
  const count = create('output','find-count'), info = create('output','find-info');
  const fields = choices('field',searchFields), kinds = choices('kind',searchKinds);
  const scope = choices('scope',['whole','current','multi','selected','custom']);
  const lines = input('lines');
  const tolerance = input('tolerance'), from = input('from'), to = input('to'), layer = input('layer');
  const side = choices('side',['anySide','up','down']), fake = choices('fake',['anyFake','real','fakeOnly']);
  const top = create('div','find-row'), replaceRow = create('div','find-row find-replace-row');
  const filters = create('div','find-filters'), advanced = create('div','find-advanced');
  const help = create('div','find-help-host');
  const tip = create('div','find-tip'); tip.setAttribute('role','tooltip');
  const expression = button('expression','ƒx',()=>toggle(expression));
  const exact = button('exact','≡',()=>toggle(exact)), matchCase = button('case','Aa',()=>toggle(matchCase));
  const helpButton = button('help','?');
  const disposeHelp = setupFindHelp(helpButton,tip);
  help.append(helpButton);
  const previous = button('previous','↑',()=>navigate(-1)), next = button('next','↓',()=>navigate(1));
  const replaceOne = button('replace',title('replace'),()=>apply(false));
  const replaceAll = button('replaceAll',title('replaceAll'),()=>apply(true));
  const expand = button('expand','›',()=>{
    replaceRow.hidden = !replaceRow.hidden;
    expand.textContent = replaceRow.hidden ? '›' : '⌄';
    expand.setAttribute('aria-expanded', String(!replaceRow.hidden));
    if (!replaceRow.hidden) replacement.focus();
    resetConfirmation();
  });
  const more = button('options','⋯',()=>{
    advanced.hidden = !advanced.hidden; more.setAttribute('aria-expanded',String(!advanced.hidden));
  });
  const closeButton = button('close','×',close);
  replaceRow.hidden = advanced.hidden = true;
  expand.setAttribute('aria-expanded','false'); more.setAttribute('aria-expanded','false');
  for (const control of [matchCase,exact,expression]) control.setAttribute('aria-pressed','false');
  const queryBox = create('div','find-query'); queryBox.append(search, count);
  const grip = create('span','find-grip'); grip.title = title('drag'); grip.setAttribute('aria-hidden','true');
  top.append(grip,expand,queryBox,previous,next,closeButton);
  replaceRow.append(replacement,replaceOne,replaceAll);
  filters.append(kinds,fields,expression,help,more);
  const labeled = (control,text) => {
    const label = create('label','find-bound'), caption = create('span','find-caption');
    caption.textContent = title(text);
    label.append(caption,control);
    return label;
  };
  const options = create('div','find-options'); options.append(labeled(scope,'scope'),labeled(lines,'lineNumbers'));
  lines.title = title('linesHint'); layer.title = title('layersHint');
  lines.placeholder = '0:3 7';
  layer.placeholder = '0:2 4 ext';
  from.placeholder = to.placeholder = title('unlimited');
  const bounds = create('div','find-bounds'); bounds.append(labeled(from,'from'),labeled(to,'to'),labeled(layer,'layer'));
  const accuracy = create('div','find-accuracy'), toleranceLabel = create('label','find-tolerance-label');
  toleranceLabel.append(title('toleranceLabel'),tolerance); tolerance.placeholder = '0'; tolerance.title = title('toleranceHint');
  accuracy.append(toleranceLabel,exact,matchCase);
  const flags = create('div','find-flags'); flags.append(side,fake);
  const reset = button('reset',title('reset'),()=>{
    for (const control of [scope,side,fake]) control.selectedIndex = 0;
    for (const control of [lines,from,to,layer,tolerance]) control.value = '';
    for (const control of [matchCase,exact]) control.setAttribute('aria-pressed','false');
    schedule();
  });
  flags.append(reset);
  const toleranceNote = create('small','find-tolerance-note'); toleranceNote.textContent = title('toleranceNote');
  advanced.append(options,bounds,flags,accuracy,toleranceNote);
  const summary = create('div','find-summary');
  const selectMenu = create('div','find-select-menu');
  selectMenu.id = 'find-select-menu';
  function showSelectMenu(open) {
    selectMenu.hidden = !open;
    selectButton.setAttribute('aria-expanded',String(open));
  }
  const selectButton = button('selectMatches',title('selectMatches'),()=>showSelectMenu(selectMenu.hidden));
  selectButton.setAttribute('aria-controls',selectMenu.id);
  selectMenu.append(button('selectVisible',title('selectVisible'),()=>select(false)),
    button('selectAll',title('selectAll'),()=>select(true)));
  showSelectMenu(false);
  const resultsToggle = button('resultsToggle','⌄',()=>{
    expanded = !expanded; renderResults();
  });
  const results = create('div','find-results');
  const rows = create('div','find-list'), paging = create('div','find-paging');
  const back = button('pageBack','‹',()=>jump(page.offset-1));
  const forward = button('pageNext','›',()=>jump(page.offset+page.matches.length));
  const range = create('span','find-page-range');
  paging.append(back,range,forward); results.append(rows,paging);
  results.id = 'chart-find-results'; resultsToggle.setAttribute('aria-controls',results.id);
  results.hidden = summary.hidden = true;
  summary.append(info,selectButton,resultsToggle);
  root.append(top,replaceRow,filters,tip,advanced,summary,selectMenu,results);
  document.body.append(root);
  const movePanel = movableFindPanel(root, document.querySelector('.workspace .editor'));

  let timer, controller, page, query, active = -1, version, closed = false, applying = false, locating = false;
  let expanded = false, renderedPage, marks;
  const pressed = control => control.getAttribute('aria-pressed') === 'true';
  const revision = () => session.largeDocument?.revision ?? session.chart;
  function highlight(index) {
    marks = index;
    context.timeline.findHighlights?.dispose();
    const painter = marks ? createFindHighlights(context,marks,query) : null;
    context.timeline.findHighlights = context.strips.findHighlights = painter;
    context.invalidate();
  }
  function toggle(control) {
    control.setAttribute('aria-pressed',String(!pressed(control)));
    if (control === expression) search.placeholder = title(pressed(control) ? 'example' : 'search');
    schedule();
  }
  function readQuery() {
    const settings = { text: search.value, field: fields.value, kind: kinds.value, expression: pressed(expression),
      exact: pressed(exact), matchCase: pressed(matchCase), from: from.value, to: to.value, layers: findLayers(layer.value,session.chart),
      tolerance: tolerance.value, side: ['',1,0][side.selectedIndex], fake: ['',0,1][fake.selectedIndex] };
    if (scope.value === 'current') settings.lines = [session.lineIndex];
    if (scope.value === 'custom') settings.lines = lines.value.trim() ? context.timeline.resolveMultiLineExpression(lines.value).indices : [];
    if (scope.value === 'multi') settings.lines = [...session.targetLineIndices];
    if (scope.value === 'selected') settings.selection = captureFindSelection(session,noise,globalEvents,guide);
    return settings;
  }
  function resetConfirmation() {
    replaceAll.textContent = title('replaceAll'); replaceAll.classList.remove('confirm');
  }
  function message(text, error = false) {
    info.textContent = text; info.hidden = !text; info.title = text;
    summary.hidden = !text;
    info.classList.toggle('invalid',error);
  }
  function describe(hit) {
    const parts = [hit.line == null ? '' : '#' + hit.line, hit.extended ? 'Ext' : hit.layer == null ? '' : 'L' + hit.layer,
      hit.area == null ? '' : title('area') + ' ' + hit.area, title(hit.typeName), hit.property,
      hit.beat == null ? (hit.time == null ? '' : hit.time + ' s') : Number(hit.beat.toFixed(5)) + ' ♩',
      hit.field === 'object' ? '' : title(hit.field) + ' ' + hit.value,
      hit.copies > 1 ? '×' + hit.copies : ''];
    return parts.filter(Boolean).join('  ·  ');
  }
  function renderResults() {
    const multiple = page?.total > 1;
    resultsToggle.hidden = !multiple;
    resultsToggle.disabled = applying;
    resultsToggle.textContent = expanded ? '⌃' : '⌄';
    resultsToggle.setAttribute('aria-expanded',String(expanded && multiple));
    results.hidden = !multiple || !expanded;
    if (results.hidden) {
      rows.replaceChildren(); renderedPage = null; return;
    }
    if (renderedPage !== page) {
      renderedPage = page;
      rows.replaceChildren(...page.matches.map((hit,index)=>{
        const ordinal = page.offset + index;
        const item = create('button','find-result');
        item.type = 'button'; item.dataset.ordinal = ordinal;
        const number = create('span','find-ordinal'), label = create('span','find-result-label');
        number.textContent = ordinal+1; label.textContent = describe(hit);
        item.title = label.textContent; item.append(number,label);
        item.onclick = () => jump(ordinal);
        return item;
      }));
      rows.scrollTop = 0;
    }
    paging.hidden = page.total <= page.matches.length;
    back.disabled = applying || !page.offset;
    forward.disabled = applying || page.offset + page.matches.length >= page.total;
    range.textContent = (page.offset+1) + '–' + (page.offset + page.matches.length) + ' / ' + page.total;
    for (const item of rows.children) {
      item.disabled = applying;
      item.setAttribute('aria-current',String(Number(item.dataset.ordinal) === Math.max(0,active)));
    }
    const selected = rows.children[Math.max(0,active)-page.offset];
    if (selected) {
      const top = selected.offsetTop;
      if (top < rows.scrollTop) rows.scrollTop = top;
      if (top + selected.offsetHeight > rows.scrollTop + rows.clientHeight) rows.scrollTop = top + selected.offsetHeight - rows.clientHeight;
    }
  }
  function update() {
    const disabled = !page?.total || applying;
    selectButton.hidden = !page?.total;
    selectButton.disabled = disabled || locating;
    if (disabled) showSelectMenu(false);
    for (const control of [previous,next,replaceOne,replaceAll]) control.disabled = disabled;
    count.textContent = page ? (page.total ? (active >= 0 ? active+1 : 1) + ' / ' + page.total : '0') : '';
    count.title = page ? t('find.count',{ count: page.count, groups: page.total }) : '';
    count.setAttribute('aria-label',count.title);
    renderResults();
    if (page && !page.total) message(title('none'));
    if (page?.total) {
      const hit = page.matches[Math.max(0,active)-page.offset];
      if (!hit) return;
      message(describe(hit));
    }
  }
  function schedule() {
    if (closed || applying) return;
    clearTimeout(timer); controller?.abort(); resetConfirmation();
    active = -1; page = null; query = null; message(''); update();
    highlight(null);
    more.classList.toggle('filtered',scope.selectedIndex || side.selectedIndex || fake.selectedIndex ||
      Boolean(from.value || to.value || layer.value || tolerance.value) || pressed(exact) || pressed(matchCase));
    if (search.value) timer = setTimeout(()=>load(0),180);
  }
  async function load(index) {
    clearTimeout(timer); controller?.abort();
    const task = controller = new AbortController();
    try {
      query ??= readQuery(); version = revision();
      count.textContent = '…';
      const result = await searchSession(session,query,{ offset: Math.floor(index/64)*64, signal: task.signal,
        overview: !page ? Math.max(.001, context.duration()) : undefined });
      if (closed || task.signal.aborted || version !== revision()) return false;
      if (result.marks) highlight(result.total ? result.marks : null);
      page = result; update(); return true;
    } catch (error) {
      if (!closed && !task.signal.aborted) { page = null; highlight(null); update(); message(error.message,true); }
      return false;
    }
  }
  async function navigate(direction) {
    if (!search.value || applying || locating) return;
    resetConfirmation();
    if ((!page || revision() !== version) && !await load(0)) return;
    if (!page?.total) return;
    const target = ((active < 0 ? direction < 0 ? page.total - 1 : 0 : active + direction) + page.total) % page.total;
    await jump(target);
  }
  async function jump(target) {
    if (closed || applying || locating || !page || target < 0 || target >= page.total) return;
    if (revision() !== version) { schedule(); return; }
    resetConfirmation();
    if ((target < page.offset || target >= page.offset + page.matches.length) && !await load(target)) return;
    if (!page || closed || !page.matches[target - page.offset]) return;
    active = target; update(); locating = true;
    try { await locateFindMatch(context,page.matches[active - page.offset], !!query.selection); }
    catch (error) { if (!closed) message(error.message,true); }
    finally { locating = false; }
  }
  async function select(all) {
    showSelectMenu(false);
    if (applying || locating || !page?.total || !marks || revision() !== version) return;
    resetConfirmation();
    const task = controller = new AbortController();
    locating = true; update();
    try {
      const selected = await selectMatches(context,marks,query,all,task.signal);
      if (!closed && !task.signal.aborted) {
        message(selected ? t('find.selectedCount',{count:selected}) : title('noLocal'));
        selectButton.blur();
      }
    } catch (error) {
      if (!closed && !task.signal.aborted) message(error.message,true);
    } finally {
      locating = false;
      selectButton.disabled = false;
    }
  }
  function dismissMenu(event) {
    if (!selectMenu.hidden && !selectButton.contains(event.target) && !selectMenu.contains(event.target)) showSelectMenu(false);
  }
  document.addEventListener('pointerdown',dismissMenu,true);
  async function apply(all) {
    if (closed || applying || locating || !search.value) return;
    if (!page && !await load(0)) return;
    if (!page.total || revision() !== version) { schedule(); return; }
    if (all && !replaceAll.classList.contains('confirm')) {
      replaceAll.classList.add('confirm'); replaceAll.textContent = title('confirm');
      message(t('find.confirmCount',{ count: page.count })); return;
    }
    resetConfirmation(); applying = true;
    const task = controller = new AbortController();
    update(); message(title('working'));
    const controls = root.querySelectorAll('input,select,button:not(.find-close)');
    for (const control of controls) control.disabled = true;
    try {
      const result = await searchSession(session,query,{ replacement:replacement.value, only:all ? null : Math.max(0,active), signal:task.signal });
      if (closed) return;
      const index = Math.max(0,active);
      active = -1; page = null;
      if (await load(0)) {
        if (!all && page.total) {
          active = Math.min(index,page.total-1);
          if (active >= page.matches.length) await load(active);
        }
        message(t('find.replaced',{ count: result.changed }));
      }
    } catch (error) { if (!closed) message(error.message,true); }
    finally {
      applying = false;
      if (!closed) {
        const text = info.textContent, invalid = info.classList.contains('invalid');
        for (const control of controls) control.disabled = false;
        update(); message(text,invalid);
      }
    }
  }
  function close() {
    if (closed) return;
    closed = true; clearTimeout(timer); controller?.abort();
    session.removeEventListener('change',changed);
    document.removeEventListener('pointerdown',dismissMenu,true);
    movePanel.dispose(); disposeHelp(); highlight(null);
    root.remove(); context.closed();
  }
  const changed = () => {
    if (closed || applying || locating) return;
    if (version !== revision() || ['selected','multi','current'].includes(scope.value)) schedule();
  };
  const focus = () => { search.focus({preventScroll:true}); search.select(); };
  session.addEventListener('change',changed);
  root.addEventListener('input',event=>{
    if (event.target === lines) scope.value = lines.value.trim() ? 'custom' : 'whole';
    if (event.target === scope && scope.value !== 'custom') lines.value = '';
    if (event.target === replacement) { resetConfirmation(); update(); return; }
    if (!event.isComposing) schedule();
  });
  root.addEventListener('compositionend',schedule);
  root.addEventListener('keydown',event=>{
    event.stopPropagation();
    if (event.isComposing) return;
    if (event.key === 'Escape') { event.preventDefault(); close(); }
    else if (event.key === 'F3' || event.key === 'Enter' && event.target.tagName === 'INPUT') {
      event.preventDefault();
      if (event.target === replacement && event.key === 'Enter') apply(false);
      else navigate(event.shiftKey ? -1 : 1);
    }
  });
  root.addEventListener('wheel',event=>event.stopPropagation(),{passive:true});
  message(''); update(); focus();
  function cancelDrag() {
    if (movePanel.cancel()) return true;
    if (selectMenu.hidden) return false;
    showSelectMenu(false); selectButton.focus(); return true;
  }
  return { close, focus, navigate, root, cancelDrag };
}
