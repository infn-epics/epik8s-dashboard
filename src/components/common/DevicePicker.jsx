/** Choose the devices an assistant is told about. */
import { useMemo, useState } from 'react';

export default function DevicePicker({ catalog, paths, picked, onChange }) {
  const [query, setQuery] = useState('');
  const [group, setGroup] = useState('');
  const [zone, setZone] = useState('');
  const zones = useMemo(() => [...new Set(catalog.devices.filter((d) => !group || d.group === group).flatMap((d) => d.zones))].filter((z) => z !== 'ALL').sort(), [catalog, group]);
  const groups = useMemo(() => [...new Set(catalog.devices.map((d) => d.group))], [catalog]);
  const words = query.toLowerCase().split(/\s+/).filter(Boolean);
  const list = catalog.devices.filter((d) => (!group || d.group === group) && (!zone || d.zones.includes(zone)) && words.every((w) => `${d.name} ${d.id} ${d.type}`.toLowerCase().includes(w)));
  const chosen = new Set(picked);
  const toggle = (id) => onChange(chosen.has(id) ? picked.filter((x) => x !== id) : [...picked, id]);
  return (
    <details className="opib-picker">
      <summary>{picked.length ? `${picked.length} device${picked.length > 1 ? 's' : ''} chosen` : 'Devices: the ones the request names'}</summary>
      {paths.length > 0 && (
        <label className="ui-label">Beam path
          <select className="search-input" value="" onChange={(e) => { const p = paths.find((x) => x.id === e.target.value); if (p) onChange(p.devices); }}>
            <option value="">Take the devices of a path…</option>
            {paths.map((p) => <option key={p.id} value={p.id}>{p.name} ({p.devices.length})</option>)}
          </select>
        </label>
      )}
      <div className="opib-filters">
        <select className="search-input" aria-label="Device group" value={group} onChange={(e) => { setGroup(e.target.value); setZone(''); }}><option value="">All groups</option>{groups.map((g) => <option key={g}>{g}</option>)}</select>
        <select className="search-input" aria-label="Zone" value={zone} onChange={(e) => setZone(e.target.value)}><option value="">All zones</option>{zones.map((z) => <option key={z}>{z}</option>)}</select>
      </div>
      <input type="search" className="search-input" placeholder="Find a device" aria-label="Find a device" value={query} onChange={(e) => setQuery(e.target.value)} />
      <ul className="opib-devices">
        {list.slice(0, 300).map((d) => <li key={d.id}><label title={d.id}><input type="checkbox" checked={chosen.has(d.id)} onChange={() => toggle(d.id)} /> {d.name} <small>{d.group} {d.zones.filter((z) => z !== 'ALL').join(', ')}</small></label></li>)}
        {!list.length && <li className="opi-empty">No device matches.</li>}
      </ul>
      <div className="opib-filters">
        <button type="button" className="bl-btn" disabled={!list.length} onClick={() => onChange([...new Set([...picked, ...list.map((d) => d.id)])])}>Add these {list.length}</button>
        <button type="button" className="bl-btn" disabled={!picked.length} onClick={() => onChange([])}>Clear</button>
      </div>
    </details>
  );
}
