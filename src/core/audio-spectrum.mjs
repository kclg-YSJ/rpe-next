export const FFT_SIZE = 1024;
export const SPECTRUM_ROWS = 256;
export const spectrumHop = value => Number.isFinite(value) ? Math.round(Math.max(128, Math.min(FFT_SIZE, value))) : FFT_SIZE / 2;

export function spectrumSamples(buffer, firstFrame, frameCount, hop) {
  const channels = buffer.numberOfChannels || 1;
  const start = firstFrame * hop + Math.floor(hop / 2) - FFT_SIZE / 2;
  const samples = new Float32Array((frameCount - 1) * hop + FFT_SIZE);
  const left = Math.max(0, start), right = Math.min(start + samples.length, buffer.length);
  for (let channel = 0; channel < channels; channel++) {
    const input = buffer.getChannelData(channel);
    for (let index = left; index < right; index++) samples[index - start] += input[index] / channels;
  }
  return samples;
}

const frameSize = FFT_SIZE;
const hamming = Float64Array.from({ length: frameSize }, (_, index) => .54 - .46 * Math.cos(2 * Math.PI * index / (frameSize - 1)));
const cosines = Float64Array.from({ length: frameSize / 2 }, (_, index) => Math.cos(-2 * Math.PI * index / frameSize));
const sines = Float64Array.from({ length: frameSize / 2 }, (_, index) => Math.sin(-2 * Math.PI * index / frameSize));
const reverse = new Uint16Array(frameSize);
for (let index = 1; index < frameSize; index++) reverse[index] = (reverse[index >> 1] >> 1) | ((index & 1) * (frameSize >> 1));

export function spectrumBlock({ samples, frameCount, hop, bands, peak }) {
  const real = new Float64Array(frameSize), imaginary = new Float64Array(frameSize);
  const spectrum = new Float32Array(frameCount * bands);
  const reference = peak || 1;
  for (let frame = 0; frame < frameCount; frame++) {
    for (let index = 0; index < frameSize; index++) real[index] = samples[frame * hop + index] * hamming[index];
    imaginary.fill(0);
    for (let index = 1; index < frameSize; index++) if (index < reverse[index]) {
      [real[index], real[reverse[index]]] = [real[reverse[index]], real[index]];
      [imaginary[index], imaginary[reverse[index]]] = [imaginary[reverse[index]], imaginary[index]];
    }
    for (let size = 2; size <= frameSize; size <<= 1) {
      const half = size >> 1; const step = frameSize / size;
      for (let startIndex = 0; startIndex < frameSize; startIndex += size) for (let offset = 0; offset < half; offset++) {
        const cosine = cosines[offset * step]; const sine = sines[offset * step];
        const target = startIndex + offset; const paired = target + half;
        const pairedReal = real[paired] * cosine - imaginary[paired] * sine;
        const pairedImaginary = real[paired] * sine + imaginary[paired] * cosine;
        real[paired] = real[target] - pairedReal; imaginary[paired] = imaginary[target] - pairedImaginary;
        real[target] += pairedReal; imaginary[target] += pairedImaginary;
      }
    }
    for (let band = 0; band < bands; band++) {
      const low = Math.max(1, Math.floor(Math.pow(band / bands, 2.2) * (frameSize / 2 - 1)));
      const high = Math.max(low + 1, Math.min(frameSize / 2, Math.ceil(Math.pow((band + 1) / bands, 2.2) * (frameSize / 2 - 1) + 1)));
      let energy = 0;
      let count = 0;
      for (let bin = low; bin < high; bin++) {
        energy += real[bin] ** 2 + imaginary[bin] ** 2;
        count++;
      }
      const value = Math.sqrt(energy / count) / (frameSize * 0.5 * reference);
      spectrum[frame * bands + band] = Math.max(0, Math.min(1, 1 + Math.log10(value) / 4.5));
    }
  }
  return spectrum;
}
