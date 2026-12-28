/**
 * EPICS severity as a shape, next to the value it belongs to: ▲ minor, ◆ major,
 * ✕ invalid, ○ not connected. Colour repeats it, and screen readers get the words.
 */
const MARKS = {
  minor: { text: 'Minor alarm', shape: <path d="M6 1 11.2 10.6H.8Z" /> },
  major: { text: 'Major alarm', shape: <path d="M6 .4 11.6 6 6 11.6.4 6Z" /> },
  invalid: { text: 'Invalid value', shape: <path d="M2 2l8 8M10 2l-8 8" fill="none" stroke="currentColor" strokeWidth="2.6" strokeLinecap="round" /> },
  undefined: { text: 'Not connected', shape: <circle cx="6" cy="6" r="4.4" fill="none" stroke="currentColor" strokeWidth="1.8" strokeDasharray="2.6 2" /> },
};

export default function AlarmMark({ severity }) {
  const key = String(severity || 'NONE').toLowerCase();
  const mark = Object.hasOwn(MARKS, key) ? MARKS[key] : null;
  if (!mark) return null;
  return (
    <span className={`alarm-mark alarm-mark--${key}`} title={mark.text}>
      <svg viewBox="0 0 12 12" width="0.85em" height="0.85em" fill="currentColor" aria-hidden="true">{mark.shape}</svg>
      <span className="ui-sr-only">{mark.text}</span>
    </span>
  );
}
