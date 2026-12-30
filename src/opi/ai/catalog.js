/**
 * What the AI may use: the devices of the beamline, their ready-made panels, their detailed
 * displays, and the signals those panels show. Read from the values files and the display
 * folder, the same way the displays themselves find their devices.
 */
import { deviceRows, locSafe } from '../devices.js';
import { walk } from '../display.js';
import { expand, mergeMacros, unresolved } from '../macros.js';

const WRITERS = new Set(['textentry', 'spinner', 'combo', 'bool_button', 'slide_button', 'checkbox', 'choice', 'radio', 'scaledslider', 'scrollbar']);
const plain = (pv) => pv.trim().replace(/^(ca|pva):\/\//, '');
const isRemote = (pv) => pv && !/^(loc:|sim:|=|\s*$)/.test(pv);

/** PVs of a display under the given macros: Map(name → is it written). Those with macros left are skipped. */
export function signalsIn(display, macros) {
  const out = new Map();
  const add = (text, scope, write) => {
    const pv = plain(expand(text || '', (n) => scope[n]));
    if (isRemote(text?.trim()) && isRemote(pv) && !unresolved(pv).length && !/[\s`'"()$]/.test(pv)) out.set(pv, out.get(pv) || write);
  };
  const visit = (w, outer) => {
    const scope = mergeMacros(outer, w.macros);
    add(w.props.pv_name, scope, WRITERS.has(w.type));
    for (const r of w.rules) for (const pv of r.pvs) add(pv, scope, false);
    for (const t of w.props.traces || []) { add(t.y_pv, scope, false); add(t.x_pv, scope, false); }
    for (const a of w.props.actions) if (a.type === 'write_pv') add(a.pv_name.replace('$(pv_name)', w.props.pv_name || ''), scope, true);
    for (const c of w.children) visit(c, scope);
    if (w.type === 'tabs') for (const t of w.props.tabs) for (const c of t.children) visit(c, scope);
  };
  visit(display.widget, macros);
  return out;
}

/** Words people use for device groups and functions, in English and Italian. */
const WORDS = {
  group: {
    mag: /\b(mag(net|nets|neti|nete)?|power suppl\w*|alimentator\w*|quad\w*|dipol\w*|corre(ctor|ctors|ttor\w*)|steer\w*|solenoid\w*|sextupol\w*|sestupol\w*)\b/,
    vac: /\b(vac(uum)?|vuoto|pressur\w*|pression\w*|pumps?|pomp\w*|vacuum gauges?)\b/,
    mot: /\b(mot(or|ors|ori|ore)?|flags?|mirrors?|specch\w*|slits?|stages?)\b/,
    cam: /\b(cam(era|eras|ere)?|telecamer\w*|images?|immagin\w*|screens? camera)\b/,
    cool: /\b(cool(ing)?|chillers?|raffreddament\w*|water|acqua)\b/,
    bpm: /\b(bpms?|orbit\w*|beam positions?|traiettori\w*|trajector\w*)\b/,
    rf: /\b(rf|llrf|modulators?|modulator\w*|klystrons?|cavit\w*)\b/,
    timing: /\b(timing|triggers?|delays?)\b/,
    diag: /\b(diag(nostics?|nostica)?|charges?|carica|toroids?|bcm|ict|spectrometers?)\b/,
    io: /\b(io|i\/o|interlocks?|digital|analog)\b/,
  },
  func: { QUA: /\bquad\w*/, DIP: /\bdipol\w*/, COR: /\b(corre(ctor|ttor)\w*|steer\w*)/, SOL: /\bsolenoid\w*/, SEX: /\b(sextupol|sestupol)\w*/, FLG: /\bflags?\b/, MIR: /\b(mirrors?|specch\w*)\b/, SLT: /\bslits?\b/ },
};
const escapeRe = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/** Devices a request is about: those it names, else those of the kinds and zones it mentions. */
export function matchDevices(devices, request) {
  let text = ` ${request.toLowerCase()} `;
  const has = (s) => s.length > 1 && new RegExp(`(^|[^a-z0-9])${escapeRe(s.toLowerCase())}($|[^a-z0-9])`).test(text);
  const byName = devices.filter((d) => has(d.name) || has(d.id));
  // QUAD02 names one device, not the quadrupoles.
  for (const d of byName) for (const n of [d.id, d.name]) text = text.replaceAll(n.toLowerCase(), ' ');
  const groups = new Set([...new Set(devices.map((d) => d.group))].filter((g) => has(g) || WORDS.group[g]?.test(text)));
  const funcs = new Set(Object.keys(WORDS.func).filter((f) => WORDS.func[f].test(text)));
  const zones = new Set([...new Set(devices.flatMap((d) => d.zones))].filter((z) => z !== 'ALL' && has(z)));
  if (!groups.size && !zones.size) return byName;
  const typed = devices.some((d) => funcs.has(d.func));
  const byKind = devices.filter((d) => (!groups.size || groups.has(d.group))
    && (!typed || !devices.some((o) => o.group === d.group && funcs.has(o.func)) || funcs.has(d.func))
    && (!zones.size || d.zones.some((z) => zones.has(z))));
  return [...new Set([...byName, ...byKind])];
}

/** Names closest to a wrong one, best first. */
export function closest(name, names, n = 3) {
  const grams = (s) => { const t = s.toUpperCase(); return new Set(Array.from({ length: Math.max(1, t.length - 1) }, (_, i) => t.slice(i, i + 2))); };
  const a = grams(name);
  return [...names].map((x) => { const b = grams(x); let same = 0; for (const g of a) if (b.has(g)) same += 1; return [x, (2 * same) / (a.size + b.size)]; })
    .filter(([, s]) => s > 0.45).sort((x, y) => y[1] - x[1]).slice(0, n).map(([x]) => x);
}

/**
 * @param files    display files (../files.js)
 * @param config   beamline configuration, as loadConfiguration() gives it
 * @param cameras  [{ name, pvPrefix }] of the dashboard
 * @param extra    [{ name, pvPrefix, group, type, zones }] devices to know besides, without panel or display
 */
export async function createCatalog({ files, config, cameras = [], extra = [] }) {
  const tree = await files.tree();
  const bobs = tree.files.filter((f) => f.endsWith('.bob'));
  const shortest = (list) => [...list].sort((a, b) => a.length - b.length || a.localeCompare(b))[0] || null;
  const endingIn = (p) => shortest(bobs.filter((f) => f === p || f.endsWith(`/${p}`)));
  const iocs = config?.epicsConfiguration?.iocs || {};
  const groups = [...new Set((Array.isArray(iocs) ? iocs : Object.values(iocs)).map((i) => i?.devgroup).filter(Boolean))].sort();

  const devices = groups.flatMap((group) => {
    const panel = endingIn(`uni${group}-opi/${group}_channel.bob`) || endingIn(`${group}_channel.bob`);
    return deviceRows(config, { group }).map((row) => ({
      id: `${row.P}:${row.R}`, name: row.NAME, group, type: row.TYPE, func: row.FUNC, zones: row.ZONE.split(',').map((z) => z.trim()).filter(Boolean),
      panel, detail: row.OPI ? (bobs.includes(`${tree.root}/${row.OPI}`) ? `${tree.root}/${row.OPI}` : endingIn(row.OPI)) : null,
      macros: { ...row, RL: locSafe(row.R) },
    }));
  });
  const camera = endingIn('unicam-opi/Camera_Main.bob') || endingIn('Camera_Main.bob');
  for (const c of cameras) {
    const cut = c.pvPrefix?.lastIndexOf(':') ?? -1;
    if (cut < 1 || devices.some((d) => d.id === c.pvPrefix)) continue;
    const [P, R] = [c.pvPrefix.slice(0, cut), c.pvPrefix.slice(cut + 1)];
    devices.push({ id: c.pvPrefix, name: c.name || R, group: 'cam', type: c.type || 'camera', func: 'CAM', zones: [].concat(c.zones || c.zone || 'ALL').map(String), panel: null, detail: camera, macros: { P, R, DEVICE: P, CAM: R, NAME: c.name || R }, image: `pva://${c.pvPrefix}:PVA:OUTPUT` });
  }

  for (const x of extra) devices.push({ id: x.pvPrefix, name: x.name, group: x.group, type: x.type || '', func: '', zones: x.zones || [], panel: null, detail: null, macros: { R: x.name } });

  // Two IOCs may list the same device.
  const byId = new Map();
  for (const d of devices) if (!byId.has(d.id)) byId.set(d.id, d);
  devices.splice(0, devices.length, ...byId.values());
  const byName = new Map();
  for (const d of devices) for (const key of new Set([d.name, d.macros.R])) byName.set(key, [...(byName.get(key) || []), d]);

  const catalog = {
    devices, groups, bobs, root: tree.root,
    /** A device by full prefix, or by name when only one has it. */
    find: (ref) => byId.get(ref) || (byName.get(ref)?.length === 1 ? byName.get(ref)[0] : null),
    ambiguous: (ref) => (!byId.has(ref) && byName.get(ref)?.length > 1 ? byName.get(ref).map((d) => d.id) : null),
    /** Signals of a device: Map(PV → written), from its panel and its detailed display. */
    async signals(d) {
      const all = new Map();
      for (const f of [d.panel, d.detail]) {
        if (!f) continue;
        const display = await files.display(f).catch(() => null);
        if (display) for (const [pv, write] of signalsIn(display, d.macros)) if (pv.startsWith(`${d.id}:`)) all.set(pv, all.get(pv) || write);
      }
      if (d.image) all.set(plain(d.image), false);
      return all;
    },
    async panelSize(d) {
      const { props } = (await files.display(d.panel)).widget;
      return { width: props.width, height: props.height };
    },
  };
  return catalog;
}

/** Words of a request that say nothing about which display it means. */
const STOP = new Set(['with', 'show', 'display', 'displays', 'screen', 'page', 'panel', 'panels', 'button', 'open', 'launcher', 'main', 'overview', 'control', 'from', 'that', 'this', 'della', 'delle', 'degli', 'pagina', 'pannello']);
const MAX_DEVICES = 150;
const MAX_SIGNALS = 45;

/**
 * The part of the catalogue a request needs, as text for the model, and the PVs it may use.
 * @param picked  ids chosen by the user; when empty the request's own words choose
 * @param keep    ids already on the display being changed
 * @param panels  whether to name ready-made panels and display files
 */
export async function describe(catalog, { beamline = '', request = '', picked = [], keep = [], panels = true }) {
  const chosen = picked.length ? picked.map((id) => catalog.find(id)).filter(Boolean) : matchDevices(catalog.devices, request);
  const all = [...new Set([...keep.map((id) => catalog.find(id)).filter(Boolean), ...chosen])];
  const devices = all.slice(0, MAX_DEVICES);
  const known = new Map();
  const kinds = new Map();
  const lines = [];
  for (const d of devices) {
    const signals = await catalog.signals(d);
    for (const [pv, write] of signals) known.set(pv, known.get(pv) || write);
    const text = [...signals].slice(0, MAX_SIGNALS).map(([pv, write]) => `${pv.slice(d.id.length + 1)}${write ? ' (write)' : ''}`).join(', ') || 'none known';
    if (!kinds.has(text)) kinds.set(text, `S${kinds.size + 1}`);
    lines.push([d.name, d.id, `${d.group} ${d.type}${d.func && d.func !== d.type && !/^\d$/.test(d.func) ? ` ${d.func}` : ''}`, d.zones.join(','), ...(panels ? [d.panel ? 'yes' : 'no', d.detail ? 'yes' : 'no'] : []), kinds.get(text)].join(' | '));
  }
  const tally = catalog.groups.map((g) => { const l = catalog.devices.filter((d) => d.group === g); const z = [...new Set(l.flatMap((d) => d.zones))].filter((x) => x !== 'ALL'); return l.length ? `${g} ${l.length}${z.length ? ` (zones ${z.slice(0, 20).join(', ')})` : ''}` : null; }).filter(Boolean);
  const words = request.toLowerCase().split(/[^a-z0-9]+/).filter((w) => w.length > 3 && !STOP.has(w));
  const links = catalog.bobs.filter((f) => f === `${catalog.root}/Launcher.bob` || words.some((w) => f.split('/').pop().toLowerCase().includes(w))).slice(0, 30);
  const text = [
    `Beamline: ${beamline}`,
    `Device groups on it: ${tally.join('; ') || 'none'}${catalog.devices.some((d) => d.group === 'cam') ? `; cam ${catalog.devices.filter((d) => d.group === 'cam').length}` : ''}`,
    '',
    devices.length ? `Devices for this ${panels ? 'display' : 'dashboard'}, one per line: name | PV prefix | group, type, function | zones | ${panels ? 'has panel | has detailed display | ' : ''}signal set` : 'No device matches the request. Say so in "reply" and ask which devices are meant.',
    ...lines,
    ...(all.length > devices.length ? [`(${all.length - devices.length} more devices match and are not listed. Say in "reply" that the request should be narrower.)`] : []),
    '',
    'Signal sets. A PV is the PV prefix, a colon, and the signal:',
    ...[...kinds].map(([k, v]) => `${v}: ${k}`),
    ...(panels && links.length ? ['', 'Displays that "open" may link to with "file":', ...links] : []),
  ].join('\n');
  return { text, devices, known, omitted: all.length - devices.length };
}
