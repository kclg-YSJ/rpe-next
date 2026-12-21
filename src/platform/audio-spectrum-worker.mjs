import { spectrumBlock } from '../core/audio-spectrum.mjs';

self.onmessage = ({ data }) => {
  const spectrum = spectrumBlock(data);
  self.postMessage(spectrum, [spectrum.buffer]);
};
