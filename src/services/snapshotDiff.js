/** What restoring a snapshot would change: pure functions behind the Save & Restore page. */

const isNumber = (v) => typeof v === 'number' && Number.isFinite(v);
const labels = (v) => v?.enum?.labels || v?.display?.choices;

/** A stored or live value as text, with the name of a state instead of its number. */
export function showValue(v, { units = true } = {}) {
  if (v?.value === undefined || v?.value === null) return '';
  const x = v.value;
  if (Array.isArray(x)) return `[${x.slice(0, 4).join(', ')}${x.length > 4 ? `, … ${x.length} values` : ''}]`;
  const name = labels(v)?.[x];
  if (name !== undefined) return name;
  const text = isNumber(x) ? String(Number(x.toPrecision(8))) : String(x);
  return units && v.display?.units ? `${text} ${v.display.units}` : text;
}

/** stored - live, or null when they are not two numbers. */
export function change(row) {
  const [a, b] = [row.live?.value, row.stored?.value];
  return isNumber(a) && isNumber(b) && !labels(row.stored) ? b - a : null;
}

/** Is the difference within what the person chose to ignore? tolerance: { amount, unit: 'abs' | '%' } */
export function isClose(row, { amount = 0, unit = 'abs' } = {}) {
  const d = change(row);
  if (d === null || !(amount > 0)) return false;
  // A percentage of zero would be zero, so take the larger of the two values.
  return Math.abs(d) <= (unit === '%' ? (amount / 100) * Math.max(Math.abs(row.live.value), Math.abs(row.stored.value)) : amount);
}

/** Why somebody should look twice before this value is written, else null. */
export function caution(row) {
  if (row.state === 'silent') return 'does not answer now';
  if (row.state !== 'differs') return null;
  if (labels(row.stored)) return `changes from ${showValue(row.live)} to ${showValue(row.stored)}`;
  const d = change(row);
  if (d === null) return null;
  const [now, then] = [row.live.value, row.stored.value];
  if (now * then < 0) return 'changes sign';
  if (now === 0 || then === 0) return then === 0 ? 'goes to zero' : 'starts from zero';
  return Math.abs(d) > 0.5 * Math.abs(now) ? `changes by ${Math.round((100 * Math.abs(d)) / Math.abs(now))} %` : null;
}

export const canRestore = (row) => !row.readOnly && row.stored !== null && row.state !== 'silent';

/** Rows sorted into what the page shows. */
export function groupRows(rows, tolerance) {
  const differ = rows.filter((r) => r.state === 'differs' && !isClose(r, tolerance));
  return { differ, close: rows.filter((r) => r.state === 'differs' && isClose(r, tolerance)), silent: rows.filter((r) => r.state === 'silent'), same: rows.filter((r) => r.state === 'same'), nothing: rows.filter((r) => r.state === 'nothing') };
}

/** The same as a Markdown table, for the logbook. */
export function diffTable(rows, max = 40) {
  const cell = (t) => String(t).replace(/\|/g, '\\|');
  return ['| PV | Now | Stored |', '| --- | --- | --- |', ...rows.slice(0, max).map((r) => `| ${cell(r.pv)} | ${cell(showValue(r.live) || 'no answer')} | ${cell(showValue(r.stored) || 'nothing')} |`),
    ...(rows.length > max ? [`\n… and ${rows.length - max} more`] : [])].join('\n');
}
