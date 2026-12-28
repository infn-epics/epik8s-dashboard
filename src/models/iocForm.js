/** Between an IOC of the configuration and the fields of its form. */
import { sameValue } from '../config/editValues.js';

const paramName = (p) => String(p?.name ?? p?.key ?? '').toLowerCase();
/** The chart reads `iocparam` as { name, value }. */
const findParam = (ioc, name) => (Array.isArray(ioc.iocparam) ? ioc.iocparam.findIndex((p) => paramName(p) === name) : -1);

/** Server and port are parameters of the IOC, or written on the IOC itself. */
function connection(ioc, name) {
  const i = findParam(ioc, name);
  return String((i >= 0 ? ioc.iocparam[i].value : ioc[name]) ?? '');
}

function setConnection(ioc, name, text) {
  const i = findParam(ioc, name);
  const typed = (old) => (typeof old === 'number' && text !== '' && !Number.isNaN(Number(text)) ? Number(text) : text);
  if (i >= 0) {
    ioc.iocparam = text === '' ? ioc.iocparam.filter((_, j) => j !== i)
      : ioc.iocparam.map((p, j) => (j === i ? { ...p, value: typed(p.value) } : p));
  } else if (ioc[name] != null) {
    if (text === '') delete ioc[name]; else ioc[name] = typed(ioc[name]);
  } else if (text !== '') ioc.iocparam = [...(ioc.iocparam || []), { name, value: text }];
}

export function iocToForm(ioc, tpl) {
  return {
    form: {
      name: ioc.name || '',
      iocprefix: ioc.iocprefix || '',
      zones: Array.isArray(ioc.zones) ? ioc.zones.join(', ') : String(ioc.zones ?? ''),
      asset: ioc.asset || '',
      _server: connection(ioc, 'server'),
      _port: connection(ioc, 'port'),
      _devtype: ioc.devtype || tpl.defaultDevtype || tpl.devtypes[0] || '',
      ...Object.fromEntries((tpl.iocExtras || []).map((f) => [f.key, ioc[f.key] ?? f.default])),
    },
    devices: structuredClone(ioc.devices || []),
  };
}

/** A device as it is written: no empty fields, and several zones as a list. */
function cleanDevice(d) {
  const out = Object.fromEntries(Object.entries(d).filter(([, v]) => v !== '' && v !== undefined));
  if (typeof out.zones === 'string' && out.zones.includes(',')) out.zones = out.zones.split(',').map((z) => z.trim()).filter(Boolean);
  return out;
}

/** `ioc` with what was changed in the form, and only that: fields the form does not know stay. */
export function applyForm(ioc, tpl, form, devices) {
  const was = iocToForm(ioc, tpl);
  const next = structuredClone(ioc);
  const changed = (k) => !sameValue(was.form[k], form[k]);
  for (const k of ['name', 'iocprefix', 'asset']) {
    if (!changed(k)) continue;
    if (form[k] === '' && k !== 'name') delete next[k]; else next[k] = form[k];
  }
  if (changed('zones')) {
    const zones = form.zones.split(',').map((z) => z.trim()).filter(Boolean);
    if (!zones.length) delete next.zones;
    else next.zones = typeof ioc.zones === 'string' && zones.length === 1 ? zones[0] : zones;
  }
  if (changed('_devtype')) next.devtype = form._devtype;
  if (changed('_server')) setConnection(next, 'server', form._server.trim());
  if (changed('_port')) setConnection(next, 'port', form._port.trim());
  for (const f of tpl.iocExtras || []) if (changed(f.key)) next[f.key] = form[f.key];
  if (!sameValue(was.devices, devices)) {
    const asBefore = (d) => was.devices.some((o) => sameValue(o, d));
    next.devices = devices.map((d) => (asBefore(d) ? d : cleanDevice(d))).filter((d) => Object.hasOwn(d, 'name') || asBefore(d));
  }
  return next;
}

/** A new IOC from its template and a filled form. */
export function newIoc(tpl, form, devices) {
  const ioc = { ...tpl.scaffold(form.name.trim(), form._devtype || tpl.defaultDevtype, form.iocprefix), devices: [] };
  return applyForm(ioc, tpl, { ...iocToForm(ioc, tpl).form, ...form, name: form.name.trim() }, devices);
}
