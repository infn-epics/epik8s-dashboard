/**
 * Device lists of the epik8s displays: which rows a display shows for a device group,
 * zone, type and function. A port of conf_to_dev() in epik8s-opi/Scripts/epik8sutil.py;
 * keep the two in step.
 */
const has = (o, k) => o != null && Object.hasOwn(o, k);
const listOf = (v) => (Array.isArray(v) ? v.map(String) : [String(v ?? '')]);

const FUNCTION_BY_NAME = {
  mag: [[/HCV|HCOR|VCOR|HCR|VCR|CHH|CVV/, 'COR'], [/QUA|QSK/, 'QUA'], [/DIP|DPL|DHS|DHR|DHP|DVR|DHY|SPT/, 'DIP'], [/SOL/, 'SOL'], [/SEX|SXP/, 'SEX'], [/UFS/, 'UFS']],
  mot: [[/SLT/, 'SLT'], [/FLG/, 'FLG'], [/MIR/, 'MIR'], [/HMOT/, 'HMOT'], [/VMOT/, 'VMOT'], [/^/, 'MOT']],
};
/** Vacuum displays use the function as an index into a list of symbols. */
const FUNCTION_INDEX = { ion: '0', pig: '1', ccg: '2' };

const isMap = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
/** Merge as helm does with several value files: maps recursively, anything else replaced. */
const deepMerge = (a, b) => {
  const out = { ...a };
  for (const [k, v] of Object.entries(b)) out[k] = isMap(v) && isMap(out[k]) ? deepMerge(out[k], v) : v;
  return out;
};
const facilityOf = (o, fallback) => (has(o, 'facilities') ? o.facilities : has(o, 'facility') ? o.facility : fallback);

/** Each IOC remembers its file and its file's facility, which a merge would lose. */
function tagIocs(data, facility, source) {
  const iocs = data?.epicsConfiguration?.iocs;
  if (!isMap(iocs)) return data;
  const own = facilityOf(data, facility);
  const tagged = Object.fromEntries(Object.entries(iocs).map(([k, ioc]) => [k, isMap(ioc)
    ? { ...ioc, _source: source, ...(own != null && ioc.facilities == null && ioc.facility == null ? { facility: own } : {}) } : ioc]));
  return { ...data, epicsConfiguration: { ...data.epicsConfiguration, iocs: tagged } };
}

/**
 * Configuration as the chart deploys it: values.yaml with its sibling values-*.yaml merged in.
 * Naming one of the siblings gives only its own IOCs, with the defaults of values.yaml.
 * @param read      (path) => parsed YAML
 * @param siblings  (folder) => names of the values files in it
 */
export async function loadConfiguration(path, read, siblings) {
  const cut = path.lastIndexOf('/') + 1;
  const [dir, name] = [path.slice(0, cut), path.slice(cut)];
  let data = await read(path);
  if (!isMap(data)) return data;
  if (/^values-.*\.yaml$/.test(name)) {
    const base = await read(`${dir}values.yaml`).catch(() => null);
    if (!isMap(base)) return data;
    if (data.facility == null && data.facilities == null) {
      if (base.facilities != null) data = { ...data, facilities: base.facilities };
      else if (base.facility != null) data = { ...data, facility: base.facility };
    }
    return base.iocDefaults ? { ...data, iocDefaults: deepMerge(base.iocDefaults, data.iocDefaults || {}) } : data;
  }
  if (name !== 'values.yaml') return data;
  const facility = data.facilities ?? data.facility;
  const root = { ...(data.facility != null ? { facility: data.facility } : {}), ...(data.facilities != null ? { facilities: data.facilities } : {}) };
  data = tagIocs(data, facility, name);
  for (const extra of (await siblings(dir)).filter((n) => /^values-.*\.yaml$/.test(n)).sort()) {
    const more = await read(dir + extra);
    if (isMap(more)) data = deepMerge(data, tagIocs(more, facility, extra));
  }
  return { ...data, ...root };
}

function iocsOf(config) {
  const iocs = config?.epicsConfiguration?.iocs;
  const list = Array.isArray(iocs) ? iocs : Object.values(iocs || {});
  return list.filter(Boolean).map((ioc) => ({ ...(config.iocDefaults?.[ioc.template || ioc.devtype || ''] || {}), ...ioc }));
}

/** Name usable inside loc://…, whose names stop at the first other character: QUAA*001 → QUAA.x2A.001 */
export const locSafe = (s) => String(s).replace(/[^-A-Za-z0-9:_]/g, (c) => `.x${c.charCodeAt(0).toString(16).toUpperCase()}.`);
export const locUnsafe = (s) => String(s).replace(/\.x([0-9A-F]+)\./g, (_, h) => String.fromCharCode(parseInt(h, 16)));

/**
 * Rows as macro sets { NAME, R, P, FUNC, TYPE, ZONE, FACILITY, OPI?, OPI_DEBUG? }, in beam order where `geo` is given.
 * `zone` may name several zones; `sources` limits the rows to some of the merged files.
 */
export function deviceRows(config, { group, zone = 'ALL', type = 'ALL', func = 'ALL', facility = 'ALL', sources = null, opi: forced } = {}) {
  const rows = [];
  const everywhere = facilityOf(config, 'ALL');
  const wanted = zone && zone !== 'ALL' ? zone.split(',').map((z) => z.trim()) : null;
  const site = String(facility || 'ALL').trim();
  for (const ioc of iocsOf(config)) {
    if (!ioc.iocprefix || (ioc.devgroup || '') !== group || String(ioc.disable).toLowerCase() === 'true') continue;
    if (sources && !sources.includes(ioc._source)) continue;
    // As in the original, a device's own panel also serves the devices after it that name none.
    let { opi = '', opi_debug: debug = '' } = ioc;
    for (const dev of ioc.devices || []) {
      if (!dev?.name) continue;
      const name = String(dev.name);
      let devtype = has(ioc, 'devtype') ? ioc.devtype : 'ALL';
      let f = ioc.devfunc || '';
      if (!has(ioc, 'devfunc')) {
        f = FUNCTION_BY_NAME[group]?.find(([re, v]) => re.test(name) || (v === 'MIR' && re.test(ioc.iocprefix)))?.[1] || devtype;
        if (group === 'vac' && name.includes('SIP')) f = 'ion';
      }
      const zones = listOf(dev.zones || (has(ioc, 'zones') ? ioc.zones : 'ALL'));
      const facilities = facilityOf(dev, facilityOf(ioc, everywhere));
      if (has(dev, 'opi')) opi = dev.opi;
      if (has(dev, 'opi_debug')) debug = dev.opi_debug;
      if (has(dev, 'devtype')) devtype = dev.devtype;
      if (has(dev, 'devfunc')) f = dev.devfunc;
      const sites = facilities == null ? [] : listOf(facilities);
      if (site !== 'ALL' && !sites.some((s) => s.trim().toUpperCase() === site.toUpperCase())) continue;
      if (wanted && !wanted.some((z) => zones.includes(z))) continue;
      if (type && type !== 'ALL' && type !== devtype) continue;
      if (func && func !== 'ALL' && func !== f) continue;
      const row = {
        NAME: String(dev.alias ?? name),
        R: ioc.iocroot ? `${ioc.iocroot}:${name}` : name,
        P: String(dev.prefix ?? ioc.iocprefix),
        FUNC: String(FUNCTION_INDEX[f] ?? f),
        TYPE: String(devtype),
        ZONE: zones.join(','),
        FACILITY: sites.join(','),
      };
      if (forced || opi) row.OPI = String(forced || opi);
      if (debug) row.OPI_DEBUG = String(debug);
      rows.push({ geo: dev.geo ?? null, row });
    }
  }
  return rows.map((r, i) => ({ ...r, i }))
    .sort((a, b) => (a.geo === null) - (b.geo === null) || (a.geo !== null ? a.geo - b.geo : 0) || a.i - b.i)
    .map((r) => r.row);
}

/** Distinct zones, types and functions in a list of rows, each with ALL first. */
export function choicesOf(rows) {
  const uniq = (xs) => ['ALL', ...[...new Set(xs.filter(Boolean))].filter((x) => x !== 'ALL').sort()];
  return {
    zones: uniq(rows.flatMap((r) => r.ZONE.split(',').map((z) => z.trim()))),
    types: uniq(rows.map((r) => r.TYPE)),
    funcs: uniq(rows.map((r) => r.FUNC)),
  };
}
