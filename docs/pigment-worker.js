// This worker receives four color values and a seed. No painting pixels are needed.
importScripts('pigment-print.js?v=1');
self.onmessage = async ({ data: { width, height, options } }) => {
  try {
    const canvas = new OffscreenCanvas(width, height);
    self.GlowPrint.draw(canvas, options);
    self.postMessage(await canvas.convertToBlob({ type: 'image/png' }));
  } catch {
    self.postMessage(null);
  }
};
