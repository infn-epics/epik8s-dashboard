/** A plot of ARGUS, drawn from its points. Nothing of it is run, and nothing is fetched from elsewhere. */
import { useEffect, useId, useMemo, useRef, useState } from 'react';
import { Download, ExternalLink, Maximize2, X } from 'lucide-react';
import { across, band, csv, extent, indexAt, number, path, ticks, timeTicks } from '../../services/connect/plot.js';

const NAMES = { trend: 'Trend', difference: 'Difference', scatter: 'Correlation', histogram: 'Distribution', fft: 'Spectrum' };
const moment = (t, seconds = false) => new Date(t).toLocaleString([], { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit', ...(seconds ? { second: '2-digit' } : {}) });

function useWidth(ref) {
  const [width, setWidth] = useState(0);
  useEffect(() => {
    const see = () => setWidth(Math.floor(ref.current?.clientWidth || 0));
    see();
    const o = new ResizeObserver(see);
    o.observe(ref.current);
    return () => o.disconnect();
  }, [ref]);
  return width;
}

const PAD = { top: 8, right: 10, between: 10, bottom: 20 };

export function Drawing({ plot, width, tall, at, onAt }) {
  const clip = useId();
  const { type } = plot.x;
  const [from, to] = useMemo(() => across(plot), [plot]);
  const scales = useMemo(() => plot.panels.map((p) => {
    const [low, high] = extent(p, [from, to]);
    const marks = ticks(low, high, tall > 200 ? 6 : 3, p.series[0].style === 'bars');
    return { low, high, marks: marks.at, labels: marks.at.map((v) => number(v, marks.step)) };
  }), [plot, from, to, tall]);
  const left = Math.max(28, ...scales.flatMap((s) => s.labels.map((l) => l.length * 6.2 + 8)));
  const inner = Math.max(40, width - left - PAD.right);
  const [a, b] = type === 'log' ? [Math.log10(from), Math.log10(to)] : [from, to];
  const px = (v) => left + ((type === 'log' ? Math.log10(Math.max(v, from / 10)) : v) - a) / (b - a) * inner;
  const back = (x) => { const v = a + Math.min(1, Math.max(0, (x - left) / inner)) * (b - a); return type === 'log' ? 10 ** v : v; };
  const height = PAD.top + plot.panels.length * (tall + PAD.between) + PAD.bottom + (plot.x.label ? 14 : 0);
  const below = useMemo(() => {
    if (type === 'time') return timeTicks(from, to, Math.max(2, Math.floor(inner / 75))).map(({ t, label }) => [t, label]);
    if (type === 'log') { const out = []; for (let e = Math.ceil(Math.log10(from)); e <= Math.log10(to); e += 1) out.push([10 ** e, number(10 ** e)]); return out; }
    const t = ticks(from, to, Math.max(2, Math.floor(inner / 80)));
    return t.at.map((v) => [v, number(v, t.step)]);
  }, [type, from, to, inner]);
  const cloud = plot.panels[0].series.find((s) => s.style === 'points');

  const move = (e) => {
    const box = e.currentTarget.getBoundingClientRect();
    const x = e.clientX - box.left;
    if (!cloud) { onAt({ x: back(x) }); return; }
    const y = e.clientY - box.top;
    const s = scales[0];
    let best = -1; let near = Infinity;
    cloud.x.forEach((v, i) => { if (cloud.y[i] === null) return; const d = (px(v) - x) ** 2 + (PAD.top + tall - (cloud.y[i] - s.low) / (s.high - s.low) * tall - y) ** 2; if (d < near) { near = d; best = i; } });
    onAt(best < 0 ? null : { x: cloud.x[best], point: best });
  };
  const step = (e) => {
    const by = { ArrowLeft: -1, ArrowRight: 1 }[e.key];
    if (!by) return;
    e.preventDefault();
    e.stopPropagation();
    onAt({ x: back(px(at ? at.x : to) + by * (e.shiftKey ? 40 : 6)) });
  };
  return (
    <svg className="cn-plot-svg" width={width} height={height} tabIndex={0} role="img" onPointerMove={move} onPointerDown={move} onPointerLeave={() => onAt(null)} onBlur={() => onAt(null)} onKeyDown={cloud ? undefined : step}
      aria-label={`${NAMES[plot.kind] || 'Plot'} of ${plot.panels.flatMap((p) => p.series.map((s) => s.name)).join(', ')}${type === 'time' ? `, from ${moment(from)} to ${moment(to)}` : ''}. The arrows read the values.`}>
      <defs><clipPath id={clip}><rect x={left} y={0} width={inner} height={height} /></clipPath></defs>
      {plot.panels.map((p, n) => {
        const top = PAD.top + n * (tall + PAD.between);
        const s = scales[n];
        const py = (v) => top + tall - (v - s.low) / (s.high - s.low) * tall;
        return (
          <g key={`${p.label}${n}`}>
            {s.marks.map((v, i) => <g key={v}><line className="cn-plot-grid" x1={left} x2={left + inner} y1={py(v)} y2={py(v)} /><text x={left - 5} y={py(v) + 3.5} textAnchor="end">{s.labels[i]}</text></g>)}
            {p.label && <text className="cn-plot-unit" x={left + 5} y={top + 10}>{p.label}</text>}
            <g clipPath={`url(#${CSS.escape(clip)})`}>
              {p.series.map((one) => <path key={`band ${one.name}`} className={`cn-plot-band cn-plot-${one.colour}`} d={band(one, px, py)} />)}
              {p.series.map((one) => {
                if (one.style === 'bars') {
                  const gap = (px(one.x[1]) - px(one.x[0])) > 4 && p.series.length === 1 ? 1 : 0;
                  return <path key={one.name} className={`cn-plot-bars cn-plot-${one.colour} ${p.series.length > 1 ? 'cn-plot-over' : ''}`}
                    d={one.y.map((v, i) => (v ? `M${(px(one.x[i]) + gap / 2).toFixed(1)} ${py(0).toFixed(1)}V${py(v).toFixed(1)}H${(px(one.x[i + 1]) - gap / 2).toFixed(1)}V${py(0).toFixed(1)}Z` : '')).join('')} />;
                }
                if (one.style === 'points') return <path key={one.name} className={`cn-plot-points cn-plot-${one.colour}`} d={one.x.map((x, i) => (one.y[i] === null ? '' : `M${px(x).toFixed(1)} ${py(one.y[i]).toFixed(1)}h0`)).join('')} />;
                return <path key={one.name} className={`cn-plot-line cn-plot-${one.colour} ${one.style === 'dashed' ? 'cn-plot-dashed' : ''}`} d={path(one, px, py, type === 'time' ? to : null)} />;
              })}
              {at && p.series.map((one) => {
                const i = at.point !== undefined && one.style === 'points' ? at.point : indexAt(one, at.x);
                if (one.style === 'bars' || i < 0 || one.y[i] === null || (cloud && one !== cloud)) return null;
                return <circle key={one.name} className={`cn-plot-dot cn-plot-${one.colour}`} r={4.5} cx={px(one.style === 'steps' ? at.x : one.x[i])} cy={py(one.y[i])} />;
              })}
            </g>
          </g>
        );
      })}
      {at && !cloud && <line className="cn-plot-cross" x1={px(at.x)} x2={px(at.x)} y1={PAD.top} y2={PAD.top + plot.panels.length * (tall + PAD.between) - PAD.between} />}
      {below.map(([v, label]) => { const x = px(v); return <text key={v} x={x} y={height - 5 - (plot.x.label ? 14 : 0)} textAnchor={x > left + inner - 18 ? 'end' : x < left + 18 ? 'start' : 'middle'}>{label}</text>; })}
      {plot.x.label && <text className="cn-plot-unit" x={left + inner / 2} y={height - 4} textAnchor="middle">{plot.x.label}</text>}
    </svg>
  );
}

/** Each line with its colour, and its values: where the pointer is, and otherwise over all. It says what the plot shows also without seeing it. */
export function Values({ plot, at }) {
  const all = plot.panels.flatMap((p) => p.series);
  const time = plot.x.type === 'time';
  if (all[0].style === 'bars') {
    const i = at ? indexAt(all[0], at.x) : -1;
    return (
      <table className="cn-plot-values"><tbody>{all.map((s) => (
        <tr key={s.name}><th scope="row"><i className={`cn-plot-key cn-plot-${s.colour}`} />{s.name}</th><td>{i >= 0 ? <>{number(s.x[i])} to {number(s.x[i + 1])}: <b>{s.y[i]}</b></> : <><b>{s.y.reduce((n, v) => n + (v || 0), 0)}</b> samples</>}</td></tr>
      ))}</tbody></table>
    );
  }
  if (all[0].style === 'points') {
    const s = all[0];
    return (
      <p className="cn-plot-read">{at?.point !== undefined
        ? <><span>{plot.x.label}: <b>{number(s.x[at.point])}</b></span> <span>{plot.panels[0].label}: <b>{number(s.y[at.point])}</b></span></>
        : all.map((o) => <span key={o.name}><i className={`cn-plot-key cn-plot-${o.colour}`} />{o.name}</span>)}</p>
    );
  }
  return (
    <table className="cn-plot-values">
      <thead><tr><td /><th scope="col">{at ? (time ? moment(at.x, true) : `${number(Number(at.x.toPrecision(4)))}`) : time ? 'Last' : ''}</th><th scope="col">Min</th><th scope="col">Max</th></tr></thead>
      <tbody>{all.map((s) => {
        const i = at ? indexAt(s, at.x) : s.y.length - 1;
        const low = (s.low || s.y).filter((v) => v !== null); const high = (s.high || s.y).filter((v) => v !== null);
        return (
          <tr key={s.name}><th scope="row"><i className={`cn-plot-key cn-plot-${s.colour}`} />{s.name}</th>
            <td>{(at || time) && <b>{number(s.y[i])}</b>}</td><td>{number(low.reduce((m, v) => Math.min(m, v), Infinity))}</td><td>{number(high.reduce((m, v) => Math.max(m, v), -Infinity))}</td></tr>
        );
      })}</tbody>
    </table>
  );
}

function Body({ plot, tall }) {
  const ref = useRef(null);
  const width = useWidth(ref);
  const [at, setAt] = useState(null);
  return <div ref={ref} className="cn-plot-body">{width > 0 && <Drawing plot={plot} width={width} tall={tall} at={at} onAt={setAt} />}<Values plot={plot} at={at} /></div>;
}

export default function Plot({ plot }) {
  const large = useRef(null);
  const [open, setOpen] = useState(false);
  const save = () => {
    const url = URL.createObjectURL(new Blob([csv(plot)], { type: 'text/csv' }));
    Object.assign(document.createElement('a'), { href: url, download: `${(plot.title || 'plot').replace(/[^\w.-]+/g, '_').slice(0, 100)}.csv` }).click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  };
  useEffect(() => { if (open && !large.current.open) large.current.showModal(); }, [open]);
  const head = (
    <figcaption className="cn-plot-head">
      <strong>{NAMES[plot.kind] || plot.title || 'Plot'}</strong>
      {plot.x.type === 'time' && plot.x.from && <small>{moment(plot.x.from)} to {moment(plot.x.to)}</small>}
      <span className="cn-plot-tools">
        {plot.url && <a className="ui-icon-btn" href={plot.url} target="_blank" rel="noopener noreferrer" aria-label="Open in the archiver" title="Open in the archiver"><ExternalLink size={14} /></a>}
        <button type="button" className="ui-icon-btn" onClick={save} aria-label="Save the values (CSV)" title="Save the values (CSV)"><Download size={14} /></button>
        {open ? <button type="button" className="ui-icon-btn" onClick={() => large.current.close()} aria-label="Close" title="Close"><X size={14} /></button>
          : <button type="button" className="ui-icon-btn" onClick={() => setOpen(true)} aria-label="Larger" title="Larger"><Maximize2 size={14} /></button>}
      </span>
    </figcaption>
  );
  return (
    <>
      <figure className="cn-plot">{!open && head}<Body plot={plot} tall={plot.panels.length > 1 ? 90 : 130} /></figure>
      {open && (
        // Escape closes this, and not the panel behind it.
        <dialog ref={large} className="cn-plot-large" aria-label="Plot" onClose={() => setOpen(false)} onKeyDown={(e) => { if (e.key === 'Escape') e.stopPropagation(); }}
          onClick={(e) => { if (e.target === large.current) large.current.close(); }}>
          <figure className="cn-plot">{head}<Body plot={plot} tall={Math.max(140, Math.floor((window.innerHeight * 0.62) / plot.panels.length))} /></figure>
        </dialog>
      )}
    </>
  );
}
