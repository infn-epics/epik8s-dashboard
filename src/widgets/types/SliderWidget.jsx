import { usePv } from '../../hooks/usePv.js';
import { useWriteAccess } from '../../context/writeAccess.js';

/**
 * SliderWidget — Slider control to write a numeric PV.
 * Phoebus equivalent: Slider
 *
 * Config: { pv_name, min, max, step, showValue, showLimits, foreground, fontSize }
 */
export default function SliderWidget({ config, client }) {
  const { allowed, reason } = useWriteAccess();
  const pv = usePv(client, config.pv_name);
  const val = pv?.value;
  const numVal = typeof val === 'number' ? val : parseFloat(val);
  const min = config.min ?? 0;
  const max = config.max ?? 100;
  const step = config.step ?? 1;

  const write = (v) => {
    if (client && config.pv_name) client.put(config.pv_name, v);
  };

  return (
    <div className="phoebus-slider">
      {config.showLimits !== false && (
        <span className="slider-limit slider-limit--min">{min}</span>
      )}
      <input
        type="range"
        className="slider-input"
        disabled={!allowed}
        title={reason || undefined}
        min={min}
        max={max}
        step={step}
        value={!isNaN(numVal) ? numVal : min}
        onChange={(e) => write(parseFloat(e.target.value))}
      />
      {config.showLimits !== false && (
        <span className="slider-limit slider-limit--max">{max}</span>
      )}
      {config.showValue !== false && (
        <span className="slider-value">
          {!isNaN(numVal) ? numVal.toFixed(2) : '---'}
        </span>
      )}
    </div>
  );
}
