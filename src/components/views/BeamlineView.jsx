import { useEffect, useMemo, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { ChevronRight, LayoutGrid, List, Map as MapIcon, Pencil } from 'lucide-react';
import { useApp } from '../../context/AppContext.jsx';
import DashboardGrid from '../layout/DashboardGrid.jsx';
import { useLayout } from '../../hooks/useLayout.js';
import { getWidgetComponent as getWidgetComp, deviceToWidgetType, getWidgetType } from '../../widgets/registry.js';
import WidgetFrame from '../../widgets/WidgetFrame.jsx';
import { deviceToWidgetConfig } from '../../models/dashboard.js';
import { groupDevicesBy } from '../../models/device.js';
import { isAlarm, mainPv, stateOf, STATE_ORDER } from '../../models/deviceState.js';
import { useAuth } from '../../context/AuthContext.jsx';
import { useLivePvs } from '../../hooks/useLivePvs.js';
import { usePvwsStatus } from '../../hooks/usePv.js';
import { offerMenu, pvMenuItems } from '../../services/pageMenu.js';
import AlarmMark from '../common/AlarmMark.jsx';
import DeviceDialog from '../common/DeviceDetail.jsx';
import BeamlineEditor from './BeamlineEditor.jsx';
import BeamlineLayout from './BeamlineLayout.jsx';
import RoleGuard from '../common/RoleGuard.jsx';
import Icon from '../common/Icon.jsx';

const FAMILY_ICONS = { cam: 'camera', mot: 'settings', bpm: 'signal', mag: 'magnet', vac: 'vacuum', generic: 'wrench' };
const FAMILY_COLORS = { cam: '#3b82f6', mot: '#f59e0b', bpm: '#10b981', mag: '#8b5cf6', vac: '#ec4899', generic: '#6b7280' };

const VIEWS = [['summary', 'Summary'], ['grid', 'Widgets'], ['layout', 'Layout']];
const ICON = { summary: List, grid: LayoutGrid, layout: MapIcon, editor: Pencil };
const SHOWN = 14;
const WAIT_MS = 6000;
const STATE_TEXT = { major: 'major alarm', minor: 'minor alarm', invalid: 'invalid', undefined: 'not connected', ok: 'OK', none: 'without a known state' };
const PICKS = [['', 'All'], ['alarm', 'In alarm'], ['undefined', 'Not connected']];

/** State of every device, from its main value. Until the first answers are in, a silent device counts as awaited. */
function useDeviceStates(client, devices) {
  const pvs = useMemo(() => new Map(devices.map((d) => [d.id, mainPv(d, getWidgetType(deviceToWidgetType(d)))])), [devices]);
  const names = useMemo(() => [...pvs.values()].filter(Boolean), [pvs]);
  const { get, version } = useLivePvs(client, names);
  const connected = usePvwsStatus(client);
  const [waited, setWaited] = useState(false);
  useEffect(() => {
    setWaited(false);
    if (!connected) return undefined;
    const t = setTimeout(() => setWaited(true), WAIT_MS);
    return () => clearTimeout(t);
  }, [connected, names]);
  return useMemo(() => {
    const states = new Map();
    for (const [id, pv] of pvs) {
      const state = pv ? stateOf(get(pv)) : 'none';
      states.set(id, state !== 'none' && (!connected || (state === 'undefined' && !waited)) ? 'awaited' : state);
    }
    return { states, connected };
  }, [pvs, get, version, waited, connected]); // eslint-disable-line react-hooks/exhaustive-deps
}

/**
 * BeamlineView - the beamline by zones: the state of every device, their widgets, or the layout.
 * What is shown is in the address, so that a link in a ticket opens the same view.
 */
export default function BeamlineView() {
  const { devices, zones, pvwsClient } = useApp();
  const { hasRole } = useAuth();
  const [editMode, setEditMode] = useState(false);
  const [params, setParams] = useSearchParams();
  const [open, setOpen] = useState(null);
  const viewMode = ['grid', 'layout', 'editor'].includes(params.get('view')) ? params.get('view') : 'summary';
  const pick = ['alarm', 'undefined'].includes(params.get('state')) ? params.get('state') : '';
  const find = params.get('find') || '';
  const set = (part) => setParams((p) => { for (const [k, v] of Object.entries(part)) { if (v) p.set(k, v); else p.delete(k); } return p; }, { replace: true });

  const grouped = useMemo(() => groupDevicesBy(devices, 'zone'), [devices]);
  // A zone that the list of zones forgets still has its devices.
  const allZones = useMemo(() => [...new Set([...zones, ...Object.keys(grouped)])].filter((z) => grouped[z]?.length), [zones, grouped]);
  const selectedZone = allZones.includes(params.get('zone')) ? params.get('zone') : '';
  const listed = viewMode === 'summary' || viewMode === 'grid';
  const { states, connected } = useDeviceStates(viewMode === 'summary' ? pvwsClient : null, devices);

  const words = find.toLowerCase().split(/\s+/).filter(Boolean);
  const matches = (d) => words.every((w) => `${d.name} ${d.zone} ${d.family} ${d.type} ${d.iocName} ${d.pvPrefix}`.toLowerCase().includes(w));
  const picked = (d) => viewMode !== 'summary' || !pick || (pick === 'alarm' ? isAlarm(states.get(d.id)) : states.get(d.id) === 'undefined');
  const inZones = selectedZone ? grouped[selectedZone] : devices;
  const shown = (selectedZone ? [selectedZone] : allZones).map((zone) => [zone, grouped[zone].filter((d) => matches(d) && picked(d))]).filter(([, list]) => list.length);
  const count = (want) => inZones.filter((d) => (want === 'alarm' ? isAlarm(states.get(d.id)) : !want || states.get(d.id) === want)).length;

  return (
    <div className="beamline-view">
      <div className="view-toolbar">
        <h1 className="view-toolbar-title">Beamline</h1>
        <div className="toolbar-controls">
          {listed && (
            <>
              {viewMode === 'summary' && (
                <div className="toolbar-toggle-group" role="group" aria-label="State">
                  {PICKS.map(([value, label]) => <button key={value} type="button" className={`toolbar-btn ${pick === value ? 'active' : ''}`} aria-pressed={pick === value} onClick={() => set({ state: value })}>{label} ({count(value)})</button>)}
                </div>
              )}
              <input type="search" className="filter-select" placeholder="Device, IOC or PV" aria-label="Find devices" value={find} onChange={(e) => set({ find: e.target.value })} />
              <select className="filter-select" aria-label="Zone" value={selectedZone} onChange={(e) => set({ zone: e.target.value })}>
                <option value="">All zones ({allZones.length})</option>
                {allZones.map((z) => <option key={z} value={z}>{z} ({grouped[z].length})</option>)}
              </select>
            </>
          )}
          <div className="toolbar-toggle-group" role="group" aria-label="View">
            {[...VIEWS, ...(hasRole('operator') ? [['editor', 'Editor']] : [])].map(([id, label]) => {
              const Mark = ICON[id];
              return <button key={id} type="button" className={`toolbar-btn ${viewMode === id ? 'active' : ''}`} aria-pressed={viewMode === id} onClick={() => set({ view: id === 'summary' ? '' : id })}><Mark size={14} aria-hidden="true" /> {label}</button>;
            })}
          </div>
          {viewMode === 'grid' && (
            <RoleGuard require="operator">
              <button type="button" className={`toolbar-btn ${editMode ? 'active' : ''}`} onClick={() => setEditMode((e) => !e)}>
                {editMode ? <><Icon name="lock" /> Lock</> : <><Icon name="unlock" /> Edit</>}
              </button>
            </RoleGuard>
          )}
        </div>
      </div>

      {viewMode === 'editor' ? (
        <BeamlineEditor />
      ) : viewMode === 'layout' ? (
        <BeamlineLayout />
      ) : (
        <div className="view-content beamline-zones">
          {viewMode === 'summary' && !connected && <p className="zone-offline" role="status">No live values: the connection to the PV web server is missing, so the states are not known.</p>}
          {shown.map(([zone, list]) => (viewMode === 'summary' ? (
            <ZoneSummaryCard key={zone} zone={zone} devices={list} total={grouped[zone].length} states={states} onSelectZone={() => set({ zone, view: 'grid', state: '' })} onOpen={(d) => setOpen(d)} />
          ) : (
            <ZoneGridSection key={zone} zone={zone} devices={list} client={pvwsClient} editMode={editMode} />
          )))}
          {!shown.length && <p className="zone-offline">{devices.length ? 'No device matches.' : 'This beamline has no devices in its configuration.'} {(find || pick || selectedZone) && <button type="button" className="toolbar-btn" onClick={() => set({ find: '', state: '', zone: '' })}>Show all</button>}</p>}
        </div>
      )}
      {open && <DeviceDialog devices={[open]} client={pvwsClient} onClose={() => setOpen(null)} />}
    </div>
  );
}

function ZoneSummaryCard({ zone, devices, total, states, onSelectZone, onOpen }) {
  const [all, setAll] = useState(false);
  const byFamily = useMemo(() => groupDevicesBy(devices, 'family'), [devices]);
  const iocNames = [...new Set(devices.map((d) => d.iocName).filter(Boolean))];
  const rank = (d) => { const i = STATE_ORDER.indexOf(states.get(d.id)); return i < 0 ? STATE_ORDER.length : i; };
  const sorted = [...devices].sort((a, b) => rank(a) - rank(b) || a.name.localeCompare(b.name, undefined, { numeric: true }));
  const counts = STATE_ORDER.map((s) => [s, devices.filter((d) => states.get(d.id) === s).length]).filter(([, n]) => n);

  return (
    <section className="zone-card" aria-label={`Zone ${zone}`} onContextMenu={(e) => offerMenu(e, { about: { name: `Zone ${zone}` }, items: [{ label: `Widgets of ${zone}`, run: onSelectZone }] })}>
      <div className="zone-card-header">
        <button type="button" className="zone-card-name" title="Show the widgets of this zone" onClick={onSelectZone}>{zone} <ChevronRight size={16} aria-hidden="true" /></button>
        <span className="zone-card-count">{devices.length === total ? `${total} devices` : `${devices.length} of ${total} devices`}</span>
        <span className="zone-card-states">
          {counts.map(([s, n]) => <span key={s} className={`zone-state zone-state--${s}`}><AlarmMark severity={s} />{n} {STATE_TEXT[s]}</span>)}
        </span>
      </div>
      <div className="zone-card-families">
        {Object.entries(byFamily).map(([family, devs]) => (
          <span key={family} className="zone-family-badge" style={{ '--badge-color': FAMILY_COLORS[family] || FAMILY_COLORS.generic }}>
            <Icon name={FAMILY_ICONS[family] || 'wrench'} /> {family} × {devs.length}
          </span>
        ))}
      </div>
      <div className="zone-card-devices">
        {(all ? sorted : sorted.slice(0, SHOWN)).map((d) => (
          <button key={d.id} type="button" className={`zone-device-pill zone-state--${states.get(d.id)}`} title={`${d.name}: ${STATE_TEXT[states.get(d.id)] || 'waiting for an answer'}\n${d.pvPrefix}, IOC ${d.iocName}`}
            onClick={() => onOpen(d)}
            onContextMenu={(e) => offerMenu(e, { about: { ...d, state: STATE_TEXT[states.get(d.id)] }, items: [{ label: `Open ${d.name}`, run: () => onOpen(d) }, ...pvMenuItems(d.pvPrefix, 'Copy PV prefix')] })}>
            <AlarmMark severity={states.get(d.id)} />{d.name}
          </button>
        ))}
        {sorted.length > SHOWN && <button type="button" className="zone-device-pill zone-device-pill--more" aria-expanded={all} onClick={() => setAll(!all)}>{all ? 'fewer' : `${sorted.length - SHOWN} more`}</button>}
      </div>
      <div className="zone-card-iocs">
        <span className="zone-card-ioc-label">IOCs:</span>
        {iocNames.map((n) => <span key={n} className="zone-ioc-tag">{n}</span>)}
      </div>
    </section>
  );
}

function ZoneGridSection({ zone, devices, client, editMode }) {
  const { layout, onLayoutChange, resetLayout } = useLayout('beamline', zone, devices, 12);
  const byFamily = useMemo(() => groupDevicesBy(devices, 'family'), [devices]);

  return (
    <div className="zone-section">
      <div className="zone-header">
        <h3 className="zone-title">{zone}</h3>
        <div className="zone-header-badges">
          {Object.entries(byFamily).map(([family, devs]) => (
            <span key={family} className="zone-family-badge zone-family-badge--small" style={{ '--badge-color': FAMILY_COLORS[family] || FAMILY_COLORS.generic }}>
              <Icon name={FAMILY_ICONS[family] || 'wrench'} /> {devs.length}
            </span>
          ))}
        </div>
        <span className="zone-count">{devices.length} device(s)</span>
        <button className="toolbar-btn toolbar-btn--small" onClick={resetLayout} title="Reset layout">↻</button>
      </div>
      <DashboardGrid layout={layout} onLayoutChange={onLayoutChange} isDraggable={editMode} isResizable={editMode} rowHeight={50}>
        {devices.map((device) => {
          const widgetType = deviceToWidgetType(device);
            const Component = getWidgetComp(widgetType, device);
          const config = deviceToWidgetConfig(device);
          const widget = { id: device.id, type: widgetType, config };
          return (
            <div key={device.id}>
              <WidgetFrame widget={widget} editMode={editMode} client={client}>
                <Component config={config} client={client} />
              </WidgetFrame>
            </div>
          );
        })}
      </DashboardGrid>
    </div>
  );
}
