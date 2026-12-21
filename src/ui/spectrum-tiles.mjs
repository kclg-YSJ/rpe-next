import { spectrumSamples, spectrumBlock, SPECTRUM_ROWS } from '../core/audio-spectrum.mjs';

export class SpectrumTiles {
  constructor(redraw) {
    this.redraw = redraw;
    this.tiles = new Map();
    this.wanted = new Map();
  }

  reset() {
    this.worker?.terminate();
    this.worker = null;
    this.layers = null;
    this.pending = null;
    this.tiles.clear();
    this.wanted.clear();
  }

  begin(layers, hop) {
    if (this.layers !== layers || this.hop !== hop) this.reset();
    this.layers = layers;
    this.hop = hop;
    this.wanted.clear();
  }

  visible(layer, start, end, paint) {
    const { buffer } = layer;
    const seconds = this.hop / buffer.sampleRate;
    const total = Math.ceil(buffer.length / this.hop);
    const first = Math.floor(start / seconds / SPECTRUM_ROWS) * SPECTRUM_ROWS;
    for (let row = first; row < end / seconds && row < total; row += SPECTRUM_ROWS) {
      const key = layer.id + ':' + row;
      const frameCount = Math.min(SPECTRUM_ROWS, total - row);
      this.wanted.set(key, { key, layer, row, frameCount });
      const tile = this.tiles.get(key);
      if (!tile) continue;
      const from = Math.max(start, row * seconds), to = Math.min(end, (row + frameCount) * seconds);
      paint(tile, from, to, from / seconds - row, (to - from) / seconds);
    }
  }

  end() {
    for (const key of this.tiles.keys()) if (!this.wanted.has(key)) this.tiles.delete(key);
    this.next();
  }

  next() {
    if (this.pending) return;
    const request = [...this.wanted.values()].find(item => !this.tiles.has(item.key));
    if (!request) return;
    const { layer, row, frameCount, key } = request;
    const samples = spectrumSamples(layer.buffer, row, frameCount, this.hop);
    const task = { samples, frameCount, hop: this.hop, bands: layer.data.bands, peak: layer.data.peak };
    this.pending = request;
    const finish = spectrum => {
      if (request !== this.pending) return;
      this.pending = null;
      if (this.wanted.has(key)) {
        this.tiles.set(key, { spectrum, frameCount, bands: task.bands });
        this.redraw();
      }
      this.next();
    };
    if (!this.local && typeof Worker === 'function') {
      try {
        this.worker ??= new Worker(new URL('../platform/audio-spectrum-worker.mjs', import.meta.url), { type: 'module' });
        this.worker.onmessage = event => finish(event.data);
        this.worker.onerror = () => {
          if (request !== this.pending) return;
          this.worker.terminate(); this.worker = null; this.local = true; this.pending = null; this.next();
        };
        this.worker.postMessage(task, [samples.buffer]);
        return;
      } catch { this.local = true; }
    }
    setTimeout(() => { if (request === this.pending) finish(spectrumBlock(task)); }, 0);
  }
}
