/** The one PV that says whether a device answers, and the state it is in. */
import { deviceToWidgetConfig } from './dashboard.js';

/** PV behind the status light of a widget, or null. A device's own prefix is a PV only for motors. */
export function connectionPv(config = {}, typeDef) {
  const { pv_name: pv, pvPrefix } = config;
  if (pvPrefix && typeDef?.connectionSuffix && (!pv || pv === pvPrefix)) return pvPrefix + typeDef.connectionSuffix;
  return pv || (pvPrefix ? pvPrefix + (typeDef?.connectionSuffix ?? '') : null);
}

/** Families that hold more than one kind of device: only these kinds have the PV of the family's widget. */
const KINDS = { rf: /^llrf/i, timing: /^ev[gr]/i };

/** The main value of a device, or null when nothing is known about its PVs: then it has no state. */
export function mainPv(device, typeDef) {
  if (KINDS[device.family] && !KINDS[device.family].test(device.type)) return null;
  const config = deviceToWidgetConfig(device);
  const pv = connectionPv(config, typeDef);
  return pv && pv !== device.pvPrefix ? pv : null;
}

/** 'ok' | 'minor' | 'major' | 'invalid' | 'undefined' (does not answer), from the latest update of its main value. */
export function stateOf(msg) {
  if (!msg || (msg.value === undefined && msg.text === undefined && msg.b64dbl === undefined)) return 'undefined';
  const severity = String(msg.severity || 'NONE').toLowerCase();
  return severity === 'none' || severity === 'no_alarm' ? 'ok' : ['minor', 'major', 'invalid', 'undefined'].includes(severity) ? severity : 'ok';
}

/** Worst first: what an operator has to look at. `none` is a device without a state. */
export const STATE_ORDER = ['major', 'minor', 'invalid', 'undefined', 'ok', 'none'];
export const isAlarm = (state) => state === 'major' || state === 'minor' || state === 'invalid';
