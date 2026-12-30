/** Draws a display file: its widgets, containers and embedded displays. */
import { Component, memo, useCallback, useContext, useEffect, useMemo, useReducer, useRef, useState, useSyncExternalStore } from 'react';
import { actionLabel, css, isSupported, readable, resolveProps, walk } from '../display.js';
import { mergeMacros } from '../macros.js';
import { onValueScript, scriptName, buttonScript } from '../scripts.js';
import { Instance, runAction, textCss, bg, useRules, usePv, useRuntime } from './runtime.jsx';
import { VIEWS } from './widgets.jsx';
import { DataBrowser, ImageView, StripChart, XYPlot } from './plots.jsx';
import { offered, offerMenu, pvMenuItems } from '../../services/pageMenu.js';

const MAX_DEPTH = 12;

/** One open copy of a display: where it is and what scripts changed in it. */
class DisplayInstance {
  constructor(path, macros, depth) { this.path = path; this.macros = macros; this.depth = depth; this.over = new Map(); this.listeners = new Set(); }
  setProps(name, props) { this.over.set(name, { ...this.over.get(name), ...props }); for (const cb of this.listeners) cb(); }
  /** Widgets a script added inside another one, by the name of the container. */
  addChildren(name, children) { this.setProps(name, { $children: children }); }
  listen(cb) { this.listeners.add(cb); return () => this.listeners.delete(cb); }
}

function useOverrides(inst, name) {
  const [, redraw] = useReducer((n) => n + 1, 0);
  const seen = useRef();
  useEffect(() => {
    const check = () => { if (inst.over.get(name) !== seen.current) redraw(); };
    check();
    return inst.listen(check);
  }, [inst, name]);
  seen.current = inst.over.get(name);
  return seen.current;
}

/** Runs the native replacement of a widget's scripts when it opens and when their PVs change. */
function Scripts({ w, props, scope, name }) {
  const rt = useRuntime();
  const inst = useContext(Instance);
  const [error, setError] = useState(null);
  useEffect(() => {
    const offs = w.scripts.map((s) => {
      const run = onValueScript(s);
      if (!run) return null;
      const pvs = s.pvs.map((n) => props.expand(n).trim());
      let live = true; let timer;
      const go = () => {
        clearTimeout(timer);
        timer = setTimeout(async () => {
          try {
            await run({
              hub: rt.hub, files: rt.files, from: inst.path, macros: scope, pvs, widget: props,
              setProps: (n, p) => live && inst.setProps(n, p),
              addChildren: (c) => live && inst.addChildren(name, c),
              find: (n) => { for (const x of walk(inst.root)) if (x.props.name === n) return x; return null; },
              embedded: ({ macros, ...p }) => ({ type: 'embedded', props: { ...EMBEDDED, ...p }, own: {}, macros, rules: [], scripts: [], children: [] }),
            });
            if (live) setError(null);
          } catch (e) { if (live) setError(e.message); }
        }, 50);
      };
      const subs = pvs.map((n, i) => rt.hub.subscribe(n, s.triggers[i] ? go : () => {}));
      go();
      return () => { live = false; clearTimeout(timer); subs.forEach((off) => off()); };
    });
    return () => offs.forEach((off) => off?.());
  }, [w, props, scope, rt.hub, rt.files, inst, name]);
  return error ? <div className="opi-script-error" role="alert">{error}</div> : null;
}
const EMBEDDED = { visible: true, actions: [], tooltip: '', resize: 0, group_name: '', transparent: true, border_width: 0 };

const SEVERITY_TEXT = { MINOR: 'Minor alarm', MAJOR: 'Major alarm', INVALID: 'Invalid', UNDEFINED: 'Not connected' };

/** Alarm outline as in Phoebus: a different line style per severity, so that colour is not the only sign. */
function Frame({ p, children, scope, className = '' }) {
  const rt = useRuntime();
  const inst = useContext(Instance);
  const pv = usePv(p.pv_name);
  const alarm = p.pv_name && p.border_alarm_sensitive !== false && pv.severity !== 'NONE' ? pv.severity : null;
  const actions = p.actions || [];
  const tip = p.tooltip && !/^\s*\$\(pv_name\)\s*\$\(pv_value\)/.test(p.tooltip) ? p.tooltip.replaceAll('$(pv_value)', '').trim() : '';
  const title = [tip, p.pv_name && !tip.includes(p.pv_name) ? p.pv_name : '', alarm ? SEVERITY_TEXT[alarm] : ''].filter(Boolean).join('\n') || undefined;
  return (
    <div
      className={`opi-w ${className}${alarm ? ` opi-alarm-${alarm}` : ''}`} data-name={p.name}
      style={{ left: p.x, top: p.y, width: p.width, height: p.height }} title={title}
      onContextMenu={p.pv_name || actions.length ? (e) => {
        if (offered(e)) return; // the widget inside this one was meant
        const own = pvMenuItems(p.pv_name);
        offerMenu(e, { about: p.pv_name && !/^(loc|sim|eq):|^=/.test(p.pv_name) ? { pv: p.pv_name } : null, items: [...actions.map((a) => ({ label: actionLabel(a), run: () => runAction(a, { rt, inst, scope, props: p, index: rt.live && actions.indexOf(a) }) })), ...own] });
      } : undefined}
    >
      {children}
    </div>
  );
}

export const Widget = memo(function Widget({ w, macros }) {
  const inst = useContext(Instance);
  const rt = useRuntime();
  const scope = useMemo(() => mergeMacros(macros, w.macros), [macros, w.macros]);
  const base = useMemo(() => resolveProps(w, scope), [w, scope]);
  const ruled = useRules(w.rules, base);
  const over = useOverrides(inst, base.name);
  const p = over ? { ...ruled, ...over } : ruled;
  const scripts = w.scripts.some(onValueScript) ? <Scripts w={w} props={base} scope={scope} name={base.name} /> : null;
  if (!p.visible) return scripts;

  const Box = CONTAINERS[w.type];
  if (Box) return <><Box w={w} p={p} scope={scope} macros={macros} />{scripts}</>;
  const View = VIEWS[w.type] || PLOTS[w.type];
  const run = (e) => {
    const list = p.actions;
    if (!list.length) return;
    const go = (a, ask) => runAction(a, { rt, inst, scope, props: p, ask, index: rt.live && list.indexOf(a) });
    if (rt.live && p.execute_all) { rt.live.act({ do: 'click', widget: p.$id }); return; }
    if (list.length === 1) { go(list[0]); return; }
    if (p.execute_all) { (async () => { for (const [i, a] of list.entries()) await go(a, i === 0); })(); return; }
    const r = e.currentTarget.getBoundingClientRect();
    rt.menu({ x: r.left, y: r.bottom, actions: list.map((a) => ({ label: actionLabel(a), run: () => go(a) })) });
  };
  // A picture or symbol may act as a button.
  const clickable = w.type === 'symbol' && p.run_actions_on_mouse_click && p.actions.length > 0;
  return (
    <>
      <Frame p={p} scope={scope} className={isSupported(w.type) ? '' : 'opi-w--unknown'}>
        {View ? <View p={p} inst={inst} run={run} /> : <div className="opi-note">{w.type}</div>}
        {clickable && <button type="button" className="opi-cover" aria-label={p.name} onClick={run} />}
      </Frame>
      {scripts}
    </>
  );
});

/** One widget that fails must not take the display, or the dashboard, down with it. */
class Guard extends Component {
  constructor(props) { super(props); this.state = { error: null }; }
  static getDerivedStateFromError(error) { return { error }; }
  componentDidCatch(error) { console.error(`[opi] ${this.props.w.type} "${this.props.w.props.name}":`, error.message); }
  render() {
    if (!this.state.error) return this.props.children;
    const { x, y, width, height, name } = this.props.w.props;
    return <div className="opi-w" style={{ left: x, top: y, width, height }}><div className="opi-note opi-note--error" title={this.state.error.message}>{name || this.props.w.type}: cannot be drawn</div></div>;
  }
}

const Children = ({ list, macros }) => list.map((c, i) => <Guard key={c.id ?? i} w={c}>{c.id === undefined ? <Widget w={c} macros={macros} /> : <LiveWidget w={c} />}</Guard>);

const NO_MACROS = Object.freeze({});
/** A widget of a display that runs on the server, which has replaced its macros and sends every change. */
function LiveWidget({ w }) {
  const { live } = useRuntime();
  const subscribe = useCallback((cb) => live.watch(w.id, cb), [live, w.id]);
  const now = useSyncExternalStore(subscribe, () => live.widget(w.id) || w);
  return <Widget w={now} macros={NO_MACROS} />;
}

/** What an embedded display, navigation tab or template shows, already expanded by the server. */
function LiveContent({ w, p, transparent, className = '', style }) {
  const inst = useContext(Instance);
  const inner = useMemo(() => new DisplayInstance(p.live_path, NO_MACROS, inst.depth + 1), [p.live_path, inst.depth]);
  if (p.live_width === undefined) return null;
  return (
    <Instance.Provider value={inner}>
      <div className={`opi-display ${className}`} style={{ width: Number(p.live_width), height: Number(p.live_height), background: transparent ? undefined : css(p.live_background), ...style }}>
        <Children list={w.children} macros={NO_MACROS} />
      </div>
    </Instance.Provider>
  );
}

function Group({ w, p, scope }) {
  const inset = 2 + Math.trunc(1.2 * p.font.size);
  // Space the border takes from the content: Group, Title, Line, None.
  const [ix, iy] = [[inset, inset], [1, inset + 1], [1, 1], [0, 0]][p.style] || [0, 0];
  return (
    <div className="opi-w opi-group" data-name={p.name} style={{ left: p.x, top: p.y, width: p.width, height: p.height, background: bg(p) }}>
      {p.style < 3 && <div className="opi-group-line" style={{ inset: p.style === 0 ? inset / 2 : 0, borderColor: css(p.line_color) }} />}
      {p.style === 0 && <span className="opi-group-name" style={{ ...textCss(p), left: inset, background: p.transparent ? undefined : css(p.background_color) }}>{p.name}</span>}
      {p.style === 1 && <span className="opi-group-title" style={{ ...textCss({ ...p, foreground_color: readable(p.foreground_color, p.line_color) }), height: inset, background: css(p.line_color) }}>{p.name}</span>}
      <div className="opi-group-in" style={{ left: ix, top: iy }}><Children list={w.children} macros={scope} />{p.$children && <Children list={p.$children} macros={scope} />}</div>
    </div>
  );
}

function Embedded({ w, p, scope }) {
  const inst = useContext(Instance);
  const { live } = useRuntime();
  const [loaded, setSize] = useState(null);
  const size = live ? (p.live_width === undefined ? null : { w: Number(p.live_width), h: Number(p.live_height) }) : loaded;
  const fit = size && (p.resize === 1 ? Math.min(p.width / size.w, p.height / size.h) : null);
  const transform = !size ? undefined : p.resize === 1 ? `scale(${fit})` : p.resize === 3 ? `scale(${p.width / size.w}, ${p.height / size.h})` : undefined;
  const grow = p.resize === 2 && size;
  return (
    <div className="opi-w opi-embedded" data-name={p.name}
      style={{
        left: p.x, top: p.y, width: grow ? size.w : p.width, height: grow ? size.h : p.height,
        overflow: p.resize === 0 ? 'auto' : 'hidden', outline: p.border_width > 0 ? `${p.border_width}px solid ${css(p.border_color)}` : undefined,
      }}>
      {(live || p.file) && (
        <div style={{ transform, transformOrigin: '0 0', width: transform ? size.w : undefined }}>
          {live ? <LiveContent w={w} p={p} transparent={p.transparent} />
            : <OpiDisplay file={p.file} from={inst.path} macros={scope} depth={inst.depth + 1} group={p.group_name} transparent={p.transparent} onSize={setSize} />}
        </div>
      )}
    </div>
  );
}

/** Shows the picked tab at once, and tells the server when the display runs there. */
function usePickTab(p, setActive) {
  const { live } = useRuntime();
  return (i) => { setActive(i); live?.act({ do: 'tab', widget: p.$id, value: i }); };
}

function Tabs({ p, scope }) {
  const [active, setActive] = useState(Math.min(p.active_tab, p.tabs.length - 1));
  // Rules may switch the tab.
  useEffect(() => { setActive(Math.max(0, Math.min(p.active_tab, p.tabs.length - 1))); }, [p.active_tab, p.tabs.length]);
  const pick = usePickTab(p, setActive);
  const side = p.direction === 1;
  const tab = p.tabs[active];
  const bar = Math.max(p.tab_height, Math.ceil(p.font.size * 1.4) + 4);
  return (
    <div className={`opi-w opi-tabs${side ? ' opi-tabs--side' : ''}`} data-name={p.name} style={{ left: p.x, top: p.y, width: p.width, height: p.height, background: css(p.background_color) }}>
      <div role="tablist" aria-orientation={side ? 'vertical' : 'horizontal'} style={side ? { width: bar } : { height: bar }}>
        {p.tabs.map((t, i) => <button key={i} type="button" role="tab" aria-selected={i === active} style={textCss(p)} onClick={() => pick(i)}>{t.name}</button>)}
      </div>
      <div role="tabpanel" className="opi-tab-body">{tab && <Children key={active} list={tab.children} macros={scope} />}</div>
    </div>
  );
}

function NavTabs({ w, p, scope }) {
  const inst = useContext(Instance);
  const { live } = useRuntime();
  const [active, setActive] = useState(Math.min(p.active_tab, p.tabs.length - 1));
  const pick = usePickTab(p, setActive);
  useEffect(() => { if (live) setActive(Math.max(0, Math.min(p.active_tab, p.tabs.length - 1))); }, [live, p.active_tab, p.tabs.length]);
  const side = p.direction === 1;
  const tab = p.tabs[active];
  const own = useMemo(() => (tab ? mergeMacros(scope, tab.macros) : scope), [tab, scope]);
  return (
    <div className={`opi-w opi-navtabs${side ? ' opi-navtabs--side' : ''}`} data-name={p.name} style={{ left: p.x, top: p.y, width: p.width, height: p.height }}>
      <div role="tablist" aria-orientation={side ? 'vertical' : 'horizontal'} style={{ gap: p.tab_spacing }}>
        {p.tabs.map((t, i) => (
          <button key={i} type="button" role="tab" aria-selected={i === active} onClick={() => pick(i)}
            style={{ ...textCss(p), width: p.tab_width, height: p.tab_height, background: css(i === active ? p.selected_color : p.deselected_color) }}>{t.name}</button>
        ))}
      </div>
      <div role="tabpanel" className="opi-navtab-body">
        {live && <LiveContent w={w} p={p} />}
        {!live && tab?.file && <OpiDisplay key={active} file={tab.file} from={inst.path} macros={own} depth={inst.depth + 1} group={tab.group_name} />}
      </div>
    </div>
  );
}

function Template({ w, p, scope }) {
  const inst = useContext(Instance);
  const { live } = useRuntime();
  const [size, setSize] = useState({ w: 100, h: 30 });
  if (live) return <div className="opi-w" data-name={p.name} style={{ left: p.x, top: p.y, width: p.width, height: p.height }}><LiveContent w={w} p={p} transparent /></div>;
  return (
    <div className="opi-w" data-name={p.name} style={{ left: p.x, top: p.y, width: p.width, height: p.height }}>
      {p.instances.map((m, i) => {
        const wrap = p.wrap_count > 0 ? p.wrap_count : Infinity;
        const [a, b] = [i % wrap, wrap === Infinity ? 0 : Math.floor(i / wrap)];
        const [col, row] = p.horizontal ? [a, b] : [b, a];
        return (
          <div key={i} style={{ position: 'absolute', left: col * (size.w + p.gap), top: row * (size.h + p.gap) }}>
            <InstanceOf file={p.file} from={inst.path} scope={scope} own={m} depth={inst.depth + 1} onSize={i === 0 ? setSize : undefined} />
          </div>
        );
      })}
    </div>
  );
}
function InstanceOf({ scope, own, ...rest }) {
  const macros = useMemo(() => mergeMacros(scope, own), [scope, own]);
  return <OpiDisplay {...rest} macros={macros} transparent />;
}

const CONTAINERS = { group: Group, embedded: Embedded, tabs: Tabs, navtabs: NavTabs, template: Template };
const PLOTS = { xyplot: XYPlot, stripchart: StripChart, databrowser: DataBrowser, image: ImageView };

/** What this display needs from Phoebus: scripts without a replacement, unknown widgets. */
export function issuesOf(display) {
  const out = display.warnings.map((text) => ({ widget: '', text }));
  for (const w of walk(display.widget)) {
    const name = w.props.name || w.type;
    for (const s of w.scripts) if (!onValueScript(s)) out.push({ widget: name, text: `Runs a script (${scriptName(s)})` });
    for (const a of w.props.actions) {
      if (a.type === 'execute' && !buttonScript(a.script, { locals: () => [] })) out.push({ widget: name, text: `Button runs a script (${a.script ? scriptName(a.script) : 'none'})` });
      else if (a.type === 'command' || a.type === 'open_file' || a.type === 'open_sar_filter') out.push({ widget: name, text: `Button uses “${a.type}”` });
    }
  }
  return out;
}

/**
 * @param file   path as written in the display `from`
 * @param macros macros passed in; the display's own win over them, as in Phoebus
 * @param group  draw only the group with this name
 */
export default function OpiDisplay({ file, from = '', macros, depth = 0, group = '', transparent = false, onSize, onLoad }) {
  const { files, report } = useRuntime();
  const path = useMemo(() => files.resolve(file, from), [files, file, from]);
  const [state, setState] = useState({});
  useEffect(() => {
    let live = true;
    if (!path || /^https?:/i.test(path)) { setState({ path, error: path ? 'Displays on other web servers are not opened here' : 'Path leaves the display folder' }); return undefined; }
    if (depth > MAX_DEPTH) { setState({ path, error: 'Embedded too deeply: does it embed itself?' }); return undefined; }
    files.display(path).then(
      (display) => { if (live) { setState({ path, display }); report?.(path, issuesOf(display)); } },
      (e) => { if (live) { setState({ path, error: e.message }); report?.(path, [{ widget: '', text: e.message, missing: true }]); } },
    );
    return () => { live = false; };
  }, [files, path, depth, report]);

  const ready = state.path === path ? state.display : null;
  const root = ready?.widget;
  const scope = useMemo(() => (root ? mergeMacros(macros, root.macros) : macros), [root, macros]);
  const inst = useMemo(() => { const i = new DisplayInstance(path, scope, depth); i.root = root; return i; }, [path, scope, depth, root]);
  const base = useMemo(() => (root ? resolveProps(root, scope) : null), [root, scope]);
  const pick = root && group ? root.children.find((c) => c.type === 'group' && c.props.name === group) : null;
  const list = useMemo(() => (pick ? [{ ...pick, props: { ...pick.props, x: 0, y: 0, style: 3 } }] : root?.children || []), [pick, root]);
  const added = useOverrides(inst, ROOT)?.$children;
  const [w, h] = root ? (pick ? [pick.props.width, pick.props.height] : [root.props.width, root.props.height]) : [0, 0];
  const height = added?.length ? Math.max(h, added.at(-1).props.y + added.at(-1).props.height) : h;

  useEffect(() => { if (w) onSize?.({ w, h: height }); }, [w, height, onSize]);
  useEffect(() => { if (ready) onLoad?.({ path, title: base.name, width: w, height, macros: scope }); }, [ready, path, base, w, height, scope, onLoad]);

  if (state.error && state.path === path) return <div className="opi-note opi-note--error" title={path}>{file}: {state.error}</div>;
  if (!root) return <div className="opi-note" aria-busy="true">Loading…</div>;
  return (
    <Instance.Provider value={inst}>
      <div className="opi-display" style={{ width: w, height, background: transparent ? undefined : css(root.props.background_color) }}>
        <Children list={list} macros={scope} />
        {added && <Children list={added} macros={scope} />}
        {root.scripts.length > 0 && <Scripts w={root} props={base} scope={scope} name={ROOT} />}
      </div>
    </Instance.Provider>
  );
}
const ROOT = '$display';

/** Draws a LiveDisplay (opi/engine.js), once it is open. The Runtime above must carry it as `live`. */
export function LiveView({ live, onLoad }) {
  const state = useSyncExternalStore(live.subscribe, () => live.state);
  const root = state.display?.widget;
  const inst = useMemo(() => new DisplayInstance(state.path, NO_MACROS, 0), [state.path]);
  const { width, height, background_color: back } = root?.props || {};
  useEffect(() => { if (width) onLoad?.({ path: state.path, title: state.title, width, height, macros: NO_MACROS }); }, [width, height, state.path, state.title, onLoad]);
  if (!root) return null;
  return (
    <Instance.Provider value={inst}>
      <div className="opi-display" style={{ width, height, background: css(back) }}><Children list={root.children} macros={NO_MACROS} /></div>
    </Instance.Provider>
  );
}
