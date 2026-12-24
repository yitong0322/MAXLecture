// The demo of the guide: a sine wave with two sliders. One file with nothing from outside, as the demos AI makes are
// (src/server/pipeline/interactiveService.ts).
import type { GuideWords } from './words';

const slider = (id: string, label: string, min: number, max: number, value: number) =>
  `<label for="${id}">${label}</label><input id="${id}" type="range" min="${min}" max="${max}" step="0.1" value="${value}"><output id="${id}-now" for="${id}"></output>`;

export const guideDemo = ({ title, amplitude, frequency }: GuideWords['demo'], lang: string): string => `<!DOCTYPE html>
<html lang="${lang}">
<head>
<meta charset="utf-8">
<title>${title}</title>
<style>
  html, body { height: 100%; margin: 0; }
  body { box-sizing: border-box; padding: 20px; display: flex; flex-direction: column; gap: 16px; font: 15px -apple-system, "PingFang SC", sans-serif; color: #1d1d1f; background: #fff; }
  canvas { flex: 1; min-height: 0; width: 100%; }
  .controls { display: grid; grid-template-columns: auto 1fr 2.5em; gap: 12px; align-items: center; }
  input { width: 100%; accent-color: #0a84ff; }
  output { text-align: right; font-variant-numeric: tabular-nums; }
</style>
</head>
<body>
<canvas id="wave"></canvas>
<div class="controls">${slider('a', amplitude, 0.2, 2, 1)}${slider('f', frequency, 0.5, 5, 2)}</div>
<script>
  const by = (id) => document.getElementById(id);
  const canvas = by('wave');
  const pen = canvas.getContext('2d');
  function draw() {
    const scale = window.devicePixelRatio || 1;
    const w = canvas.clientWidth, h = canvas.clientHeight;
    canvas.width = w * scale;
    canvas.height = h * scale;
    pen.scale(scale, scale);
    const a = Number(by('a').value), f = Number(by('f').value);
    by('a-now').value = a.toFixed(1);
    by('f-now').value = f.toFixed(1);
    pen.strokeStyle = '#d2d2d7';
    pen.beginPath(); pen.moveTo(0, h / 2); pen.lineTo(w, h / 2); pen.stroke();
    pen.strokeStyle = '#0a84ff';
    pen.lineWidth = 3;
    pen.beginPath();
    for (let x = 0; x <= w; x++) pen.lineTo(x, h / 2 - (a / 2) * (h / 2 - 8) * Math.sin((2 * Math.PI * f * x) / w));
    pen.stroke();
  }
  by('a').oninput = by('f').oninput = draw;
  new ResizeObserver(draw).observe(canvas);
</script>
</body>
</html>`;
