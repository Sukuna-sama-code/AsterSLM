import React from 'react';
import { PlotData } from '../types';

interface PlotViewerProps {
  plot: PlotData;
}

export const PlotViewer: React.FC<PlotViewerProps> = ({ plot }) => {
  if (!plot || !Array.isArray(plot.x) || !Array.isArray(plot.y) || plot.x.length !== plot.y.length) {
    return (
      <figure className="mt-4 rounded-3xl clay-panel p-4 text-xs text-[#7E7682]">
        Plot unavailable: invalid sample data.
      </figure>
    );
  }

  const points: ([number, number] | null)[] = plot.x.map((x, i) => {
    const y = plot.y[i];
    return typeof x === 'number' && Number.isFinite(x) && typeof y === 'number' && Number.isFinite(y)
      ? [x, y]
      : null;
  });

  const valid = points.filter((p): p is [number, number] => p !== null);
  if (valid.length < 2) {
    return (
      <figure className="mt-4 rounded-3xl clay-panel p-4 text-xs text-[#7E7682]">
        Plot unavailable: fewer than two finite real samples on this interval.
      </figure>
    );
  }

  const scaleX = Math.max(1, ...valid.map(([x]) => Math.abs(x)));
  const scaleY = Math.max(1, ...valid.map(([, y]) => Math.abs(y)));
  const xs = valid.map(([x]) => x / scaleX);
  const ys = valid.map(([, y]) => y / scaleY);

  let xmin = Math.min(...xs);
  let xmax = Math.max(...xs);
  let ymin = Math.min(...ys);
  let ymax = Math.max(...ys);

  if (xmin === xmax) {
    xmin -= 0.1;
    xmax += 0.1;
  }
  if (ymin === ymax) {
    ymin -= 0.1;
    ymax += 0.1;
  }

  const yrange = ymax - ymin;
  ymin -= yrange * 0.08;
  ymax += yrange * 0.08;

  const px = (x: number) => 66 + ((x / scaleX - xmin) / (xmax - xmin)) * 550;
  const py = (y: number) => 276 - ((y / scaleY - ymin) / (ymax - ymin)) * 246;

  const axisX = Math.max(66, Math.min(616, px(0)));
  const axisY = Math.max(30, Math.min(276, py(0)));

  const fmt = (n: number) => (Number.isFinite(n) ? Number(n.toPrecision(4)).toString() : '');

  const actualXMin = Math.min(...valid.map(([x]) => x));
  const actualXMax = Math.max(...valid.map(([x]) => x));
  const actualYMin = Math.min(...valid.map(([, y]) => y));
  const actualYMax = Math.max(...valid.map(([, y]) => y));

  const steps: number[] = [];
  for (let i = 1; i < points.length; i++) {
    const curr = points[i];
    const prev = points[i - 1];
    if (curr && prev) {
      steps.push(Math.abs(curr[1] / scaleY - prev[1] / scaleY));
    }
  }
  steps.sort((a, b) => a - b);
  const typicalStep = steps.length ? steps[Math.floor(steps.length / 2)] : 0;

  let d = '';
  let previous: [number, number] | null = null;
  points.forEach((point) => {
    if (!point) {
      previous = null;
      return;
    }
    const [x, y] = point;
    const jump = previous ? Math.abs(y / scaleY - previous[1] / scaleY) : 0;
    const discontinuity =
      previous && (x <= previous[0] || (jump > yrange * 0.2 && jump > typicalStep * 12));
    const mappedX = px(x);
    const mappedY = py(y);
    if (!Number.isFinite(mappedX) || !Number.isFinite(mappedY)) {
      previous = null;
      return;
    }
    d += `${!previous || discontinuity ? 'M' : 'L'}${mappedX.toFixed(2)},${mappedY.toFixed(2)} `;
    previous = point;
  });

  return (
    <figure className="mt-4 rounded-[26px] clay-surface p-5">
      <div className="rounded-2xl clay-inset p-3">
        <svg viewBox="0 0 650 322" role="img" className="w-full h-auto max-h-[340px]">
          <desc>
            {plot.label}. Approximate numerical plot with {valid.length} finite samples.
          </desc>
          <line x1="66" y1={axisY} x2="616" y2={axisY} stroke="#BFAEA9" strokeWidth="1.2" />
          <line x1={axisX} y1="30" x2={axisX} y2="276" stroke="#BFAEA9" strokeWidth="1.2" />
          <text x="66" y="298" textAnchor="start" fill="#7E7682" className="font-mono text-[11px]">
            {fmt(actualXMin)}
          </text>
          <text x="616" y="298" textAnchor="end" fill="#7E7682" className="font-mono text-[11px]">
            {fmt(actualXMax)}
          </text>
          <text x="60" y="276" textAnchor="end" fill="#7E7682" className="font-mono text-[11px]">
            {fmt(actualYMin)}
          </text>
          <text x="60" y="40" textAnchor="end" fill="#7E7682" className="font-mono text-[11px]">
            {fmt(actualYMax)}
          </text>
          <text x="630" y={axisY + 4} textAnchor="middle" fill="#7E7682" className="font-mono text-[11px]">
            x
          </text>
          <text x={axisX} y="18" textAnchor="middle" fill="#7E7682" className="font-mono text-[11px]">
            y
          </text>
          <path d={d} fill="none" stroke="#5A87B0" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round" />
        </svg>
      </div>
      <figcaption className="mt-3 text-[11px] text-[#7E7682] font-mono">
        f(x) = {plot.label} · {valid.length}/401 finite samples plotted · Discontinuities &amp; poles broken automatically
      </figcaption>
    </figure>
  );
};
