import test from 'node:test';
import assert from 'node:assert/strict';
import { FFT_SIZE, SPECTRUM_ROWS, spectrumBlock, spectrumHop, spectrumSamples } from '../src/core/audio-spectrum.mjs';
import { SpectrumTiles } from '../src/ui/spectrum-tiles.mjs';

const bufferOf = samples => ({ length: samples.length, sampleRate: 44100, numberOfChannels: 1, getChannelData: () => samples });

test('频谱步长按采样点计算，长谱瞬态及分块边缘与连续计算一致', () => {
  assert.equal(spectrumHop(), 512);
  assert.equal(spectrumHop(0), 128);
  assert.equal(spectrumHop(2048), FFT_SIZE);
  const samples = new Float32Array(180 * 44100);
  const center = samples.length / 2;
  samples[center] = 1;
  for (const hop of [128, 512, 1024]) {
    const first = Math.floor(center / hop);
    const block = (offset, frameCount) => spectrumBlock({ samples: spectrumSamples(bufferOf(samples), offset, frameCount, hop), bands: 16, frameCount, hop, peak: 1 });
    const whole = block(first - 3, 8);
    assert.ok(whole.some(value => value > 0));
    assert.deepEqual(whole, new Float32Array([...block(first - 3, 3), ...block(first, 5)]));
    assert.equal(spectrumSamples(bufferOf(samples), first, SPECTRUM_ROWS, hop).length, (SPECTRUM_ROWS - 1) * hop + FFT_SIZE);
  }
});

test('频谱按可见时间加载，滑动后淘汰旧块，切换步长丢弃旧请求', async () => {
  const buffer = bufferOf(new Float32Array(44100 * 12)), layers = [{ id: 'original', buffer, data: { bands: 16, peak: 1 } }];
  const tiles = new SpectrumTiles(() => {});
  const update = (hop, at) => {
    tiles.begin(layers, hop);
    tiles.visible(layers[0], at, at + .1, () => {});
    tiles.end();
  };
  update(512, 0); update(256, 8);
  await new Promise(resolve => setTimeout(resolve, 40));
  assert.equal(tiles.tiles.size, 1);
  assert.ok(!tiles.tiles.has('original:0'));
  update(256, 0);
  assert.equal(tiles.tiles.size, 0);
  tiles.reset();
  assert.equal(tiles.pending, null);
});
