import { createWorker } from 'tesseract.js';

// One local worker and a bounded page cache. No PDF data leaves the browser.
let worker;
const scans = new Map();

export function scanRegions(key, page, canvas) {
  if (scans.has(key)) return scans.get(key);
  const task = recognize(page, canvas).catch(error => {
    scans.delete(key);
    throw error;
  });
  if (scans.size >= 24) scans.delete(scans.keys().next().value);
  scans.set(key, task);
  return task;
}

async function recognize(page, canvas) {
  const { width, height } = canvas;
  const image = await new Promise(resolve => canvas.toBlob(resolve));
  if (!image) throw new Error('Could not read the scan');
  worker ??= createWorker('eng', 1, {
    workerPath: '/ocr/worker.min.js',
    corePath: '/ocr/tesseract-core-simd-lstm.wasm.js',
    langPath: '/ocr',
    workerBlobURL: false,
  }).catch(error => { worker = null; throw error; });
  const { data } = await (await worker).recognize(image, {}, { blocks: true });
  const paragraphs = (data.blocks || []).flatMap(block => block.paragraphs || []);
  const regions = [];
  for (const paragraph of paragraphs) {
    for (const line of paragraph.lines) {
      const text = line.text.trim();
      if (line.confidence < 45 || !/[a-z0-9]{2}/i.test(text)) continue;
      const { x0, y0, x1, y1 } = line.bbox;
      const letters = text.replace(/[^a-z]/gi, '');
      const heading = text.length < 110 && (letters.length >= 4 &&
        letters.replace(/[^A-Z]/g, '').length / letters.length >= 0.85
        || (y1 - y0 > height * 0.023 && text.length < 65));
      const type = heading ? 'heading' : 'text';
      const last = regions.at(-1);
      if (last && last.type === type && y0 >= last.y1 - (y1 - y0) * 0.35 && y0 - last.y1 < (y1 - y0) * 0.95
          && x0 < last.x1 && x1 > last.x0) {
        last.x0 = Math.min(last.x0, x0);
        last.x1 = Math.max(last.x1, x1);
        last.y1 = y1;
        last.text += '\n' + text;
        last.confidence = Math.min(last.confidence, line.confidence / 100);
      } else {
        regions.push({ x0, y0, x1, y1, type, text, confidence: line.confidence / 100 });
      }
    }
  }
  return regions.map(({ x0, y0, x1, y1, type, text, confidence }, i) => ({
    id: 'scan-' + page + '-' + i, type, text, confidence, page, readingOrder: i,
    label: type === 'heading' ? 'Scanned heading' : 'Scanned text',
    scanned: true,
    bbox: { x: x0 / width, y: y0 / height, width: (x1 - x0) / width, height: (y1 - y0) / height },
  }));
}
