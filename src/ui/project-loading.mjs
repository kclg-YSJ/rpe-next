import { t } from '../i18n.mjs';

export class ProjectLoading {
  constructor(element) {
    this.element = element;
    this.tasks = new Map();
  }

  clear() {
    clearTimeout(this.timer);
    this.timer = null;
    this.tasks.clear();
    this.element.hidden = true;
    this.element.textContent = '';
  }

  render() {
    if (!this.tasks.size) return this.clear();
    const stage = this.tasks.has('music') ? 'music' : this.tasks.has('cover') ? 'cover' : 'chart';
    this.element.textContent = t('project-loading.' + stage);
    this.element.hidden = false;
  }

  async track(stage, promise) {
    this.tasks.set(stage, promise);
    if (!this.element.hidden) this.render();
    else if (!this.timer) this.timer = setTimeout(() => this.render(), 160);
    try { return await promise; }
    finally {
      if (this.tasks.get(stage) === promise) {
        this.tasks.delete(stage);
        if (!this.tasks.size || !this.element.hidden) this.render();
      }
    }
  }
}
