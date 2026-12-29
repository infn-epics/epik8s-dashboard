/**
 * Soft IOCs of the beamline: what each one is, whether it runs, what it is connected to and what its logic does now.
 * New ones are described in words and tried out at /softioc/new. See src/softioc/ for how they are read.
 */
import { useMemo, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { Plus, Puzzle, RefreshCw } from 'lucide-react';
import AlarmMark from '../common/AlarmMark.jsx';
import SoftIocDetail from '../softioc/SoftIocDetail.jsx';
import { useReadings } from '../softioc/hooks.js';
import { stateOf, useSoftIocs } from '../softioc/useSoftIocs.js';
import { KINDS } from '../../softioc/inventory.js';
import '../../styles/opi.css';
import '../../styles/softioc.css';

export default function SoftIOCView() {
  const [params, setParams] = useSearchParams();
  const { list, files, hub, cluster, refresh, workshop, error, reload } = useSoftIocs();
  const [query, setQuery] = useState('');
  const [kind, setKind] = useState('');
  const read = useReadings(hub, list.flatMap((s) => (s.kind === 'script' ? [] : s.devices.filter((d) => d.prefix).map((d) => `${d.prefix}:STATUS`))));
  const words = query.toLowerCase().split(/\s+/).filter(Boolean);
  const shown = useMemo(() => list.filter((s) => (!kind || s.kind === kind) && words.every((w) => `${s.name} ${s.prefix} ${s.description} ${s.type || ''} ${s.group}`.toLowerCase().includes(w))), [list, kind, query]); // eslint-disable-line react-hooks/exhaustive-deps
  const name = params.get('ioc');
  const open = list.find((s) => s.name === name) || null;
  const choose = (n) => setParams((p) => { p.set('ioc', n); return p; });
  const others = `?${new URLSearchParams([...params].filter(([k]) => k !== 'ioc'))}`;

  return (
    <div className="opi-page">
      <div className="opi-bar-top">
        <h1 className="opib-title">Soft IOCs</h1>
        <span className="opib-count">{list.length} on this beamline</span>
        <button type="button" className="ui-icon-btn" aria-label="Read again" title="Read again" onClick={reload}><RefreshCw size={16} /></button>
        <Link className="bl-btn bl-btn--primary" to={{ pathname: '/softioc/new', search: others }}><Plus size={14} aria-hidden="true" /> New soft IOC</Link>
      </div>
      <div className="opi-main sio-main">
        <nav className="opib-side sio-side" aria-label="Soft IOCs">
          <div className="sio-filter">
            <input type="search" className="search-input" placeholder="Find a soft IOC" aria-label="Find a soft IOC" value={query} onChange={(e) => setQuery(e.target.value)} />
            <select className="search-input" aria-label="Kind" value={kind} onChange={(e) => setKind(e.target.value)}><option value="">All kinds</option>{Object.entries(KINDS).map(([k, v]) => <option key={k} value={k}>{v.plural}</option>)}</select>
          </div>
          <div className="sio-list">
            {Object.entries(KINDS).map(([k, v]) => {
              const group = shown.filter((s) => s.kind === k);
              if (!group.length) return null;
              return (
                <section key={k} aria-label={v.plural}>
                  <h2 title={v.about}>{v.plural} <small>{group.length}</small></h2>
                  <ul>
                    {group.map((s) => {
                      const st = stateOf(s, cluster, read);
                      return (
                        <li key={s.id}>
                          <button type="button" className="sio-row" aria-current={open?.id === s.id || undefined} onClick={() => choose(s.name)}>
                            <span className="sio-row-name">{s.name}</span>
                            <span className="sio-row-state"><AlarmMark severity={st.severity} />{st.text}</span>
                            <small>{s.prefix}{s.type && s.type !== 'softioc' ? `, ${s.type}` : ''}</small>
                          </button>
                        </li>
                      );
                    })}
                  </ul>
                </section>
              );
            })}
            {!shown.length && <p className="opi-empty">{list.length ? 'No soft IOC matches.' : 'This beamline declares no soft IOC yet.'}</p>}
            {(error || cluster.error) && <p className="opi-empty" role="status">{error || `The state of the pods is not known: ${cluster.error}`}</p>}
          </div>
        </nav>
        <div className="opi-work">
          {open ? <SoftIocDetail key={open.id} ioc={open} state={stateOf(open, cluster, read)} hub={hub} files={files} workshop={workshop} refresh={refresh} />
            : <div className="opi-blank"><Puzzle size={28} aria-hidden="true" /><h2>{name && list.length ? `There is no soft IOC “${name}”` : 'Choose a soft IOC'}</h2><p>You see what it reads, what its rules come to now, and what it writes.</p></div>}
        </div>
      </div>
    </div>
  );
}
