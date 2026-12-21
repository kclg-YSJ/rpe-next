import { parseLineExpression } from '../application/multi-line-edit.mjs';
import { t } from '../i18n.mjs';

export function findLayers(text, chart) {
  if (!text.trim()) return undefined;
  const tokens = text.trim().split(/\s+/);
  const extended = tokens.some(token => /^(ext|extended|all)$/i.test(token));
  const count = chart.judgeLineList.reduce((maximum, line) => Math.max(maximum,line.eventLayers?.length ?? 0),0);
  const expression = tokens.filter(token => !/^(ext|extended)$/i.test(token)).join(' ');
  const layers = parseLineExpression(expression,count);
  if (extended) layers.push('extended');
  return layers;
}

export function movableFindPanel(root, editor) {
  let drag, positioned = false;
  function place(left, top) {
    root.style.left = Math.max(0,Math.min(window.innerWidth - root.offsetWidth,left)) + 'px';
    root.style.top = Math.max(0,Math.min(window.innerHeight - root.offsetHeight,top)) + 'px';
  }
  function fit() {
    if (!root.isConnected) return;
    if (positioned) place(root.offsetLeft,root.offsetTop);
    else {
      const bounds = editor.getBoundingClientRect();
      place(bounds.left + editor.clientWidth - root.offsetWidth - 10,bounds.top + 8);
    }
  }
  const observer = new ResizeObserver(fit);
  observer.observe(editor); observer.observe(root);
  window.addEventListener('resize',fit);
  fit();
  root.addEventListener('pointerdown', event => {
    if (event.button !== 0 || !event.isPrimary || event.target.closest('input,select,button,label,.find-results,.find-tip')) return;
    event.preventDefault(); event.stopPropagation();
    drag = { id:event.pointerId, left:root.offsetLeft, top:root.offsetTop, x:event.clientX, y:event.clientY, positioned };
    root.setPointerCapture(event.pointerId); root.classList.add('dragging');
  });
  root.addEventListener('pointermove', event => {
    if (drag?.id !== event.pointerId) return;
    positioned = true;
    place(drag.left + event.clientX - drag.x, drag.top + event.clientY - drag.y);
  });
  function end(cancel = false) {
    if (!drag) return false;
    const pending = drag; drag = null;
    if (cancel) { positioned = pending.positioned; place(pending.left,pending.top); }
    if (root.hasPointerCapture(pending.id)) root.releasePointerCapture(pending.id);
    root.classList.remove('dragging');
    return true;
  }
  const cancel = () => end(true);
  window.addEventListener('blur',cancel);
  root.addEventListener('pointerup',event=>{ if (event.pointerId === drag?.id) end(); });
  root.addEventListener('pointercancel',cancel);
  root.addEventListener('lostpointercapture',cancel);
  return { cancel, dispose() { end(); observer.disconnect(); window.removeEventListener('resize',fit); window.removeEventListener('blur',cancel); } };
}

export function setupFindHelp(button, tip) {
  tip.id = 'chart-find-syntax'; tip.hidden = true;
  button.setAttribute('aria-describedby',tip.id);
  const intro = document.createElement('div'); intro.textContent = t('find.expressionGuide');
  const definitions = document.createElement('div'); definitions.className = 'find-variables';
  const names = ['value','line','layer','index','count','beat','endBeat','length','start','end','type','x','speed','size','alpha','above','fake','visibleTime','yOffset','easing','easingLeft','easingRight','group','inst','factor','zOrder','bpm','time','invert','readyFlash','left','right','top','bottom','controlX','controlValue'];
  for (const name of names) {
    const row = document.createElement('div'), code = document.createElement('code');
    code.textContent = name;
    row.append(code, t(['value','line','layer','index','count','type','above','fake','inst','invert'].includes(name) ? 'find.var.'+name : 'find.'+name));
    definitions.append(row);
  }
  tip.replaceChildren(intro,definitions);
  let touchTimer;
  function hide() { clearTimeout(touchTimer); tip.hidden = true; }
  function leave() { clearTimeout(touchTimer); touchTimer = setTimeout(hide,130); }
  function show() { clearTimeout(touchTimer); tip.hidden = false; }
  button.removeAttribute('title');
  button.addEventListener('pointerenter',show);
  button.addEventListener('pointerleave',leave);
  tip.addEventListener('pointerenter',show);
  tip.addEventListener('pointerleave',leave);
  button.addEventListener('blur',leave);
  button.addEventListener('focus',()=>{ if (button.matches(':focus-visible')) show(); });
  button.onclick = event => {
    if (!event.detail || event.pointerType === 'touch') {
      show(); touchTimer = setTimeout(hide,7000);
    }
  };
  window.addEventListener('blur',hide);
  return () => { hide(); window.removeEventListener('blur',hide); };
}
