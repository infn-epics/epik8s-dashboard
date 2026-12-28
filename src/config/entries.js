/** IOCs and services of several value files, each entry with the file it is written in. */
import { isMap } from './beamlineFiles.js';
import { checkValues } from './editValues.js';

export const SECTIONS = { ioc: 'iocs', service: 'services' };

/** A file of the editor: `text` is what is shown, `original` what the repository has. */
export function openFile({ path, name, text, ref = null }) {
  return { path, name, ref, original: text, text, ...checkValues(text) };
}
export const withText = (file, text) => ({ ...file, text, ...checkValues(text) });
export const isChanged = (file) => file.text !== file.original;

const rowsOf = (all) => (Array.isArray(all) ? all.map((v) => [String(v?.name ?? ''), v]) : Object.entries(isMap(all) ? all : {}));

/**
 * One row per definition. An IOC written in several files has a row for each, because each is
 * edited on its own; `files` names them all in merge order, where the later ones win.
 * @returns {{ id, key, file, value, data, files: string[] }[]} `data` always carries the name
 */
export function entriesOf(files, section) {
  const rows = [];
  const where = new Map();
  for (const file of files) {
    const own = new Map(rowsOf(file.data?.epicsConfiguration?.[section]).filter(([k]) => k));
    for (const [key, value] of own) {
      if (!where.has(key)) where.set(key, []);
      where.get(key).push(file.path);
      const data = isMap(value) ? value : {};
      rows.push({ id: `${file.path}#${key}`, key, file: file.path, value, data: section === 'iocs' ? { ...data, name: data.name ?? key } : data, files: where.get(key) });
    }
  }
  return rows;
}

/** What to write for an IOC edited as `data`: no `name` where the entry had none, as its key says it. */
export function iocToWrite(entry, data) {
  if (entry && isMap(entry.value) && !Object.hasOwn(entry.value, 'name')) {
    const { name, ...rest } = data;
    return rest;
  }
  return data;
}

/** Key of an IOC after an edit. An entry whose key and name already differ keeps its key until the name is changed. */
export const keyAfter = (entry, name) => (name === entry.data.name ? entry.key : name);

/** Problems that stop a commit, and remarks that do not. */
export function reviewFiles(files) {
  const errors = [];
  const warnings = [];
  const add = (list, file, text) => list.push({ file: file?.path || null, text });
  for (const f of files) {
    if (f.error) { add(errors, f, f.error); continue; }
    f.warnings.forEach((w) => add(warnings, f, w));
    const { iocs, services } = f.data.epicsConfiguration || {};
    if (iocs != null && typeof iocs !== 'object') add(errors, f, 'epicsConfiguration.iocs must be a mapping keyed by IOC name');
    if (services != null && !isMap(services)) add(errors, f, 'epicsConfiguration.services must be a mapping');
    if (Array.isArray(iocs)) {
      const seen = new Set();
      iocs.forEach((ioc, i) => {
        if (!ioc?.name) add(errors, f, `IOC #${i + 1} has no name`);
        else if (seen.has(ioc.name)) add(errors, f, `There are two IOCs “${ioc.name}”`);
        else seen.add(ioc.name);
      });
      if (files.some((o) => o !== f && o.data?.epicsConfiguration?.iocs)) add(warnings, f, 'The IOCs are a list here. Helm does not merge lists: the last file with IOCs replaces the others');
    } else if (isMap(iocs)) {
      for (const [key, ioc] of Object.entries(iocs)) {
        if (!isMap(ioc)) add(errors, f, `IOC “${key}” must be a mapping`);
        else if (ioc.name && ioc.name !== key) add(warnings, f, `IOC “${key}” is named “${ioc.name}” inside`);
      }
    }
  }
  if (files.length && !files.some((f) => f.error)) {
    for (const key of ['beamline', 'namespace', 'epicsConfiguration']) {
      if (!files.some((f) => f.data[key])) add(errors, files[0], `“${key}” is missing`);
    }
  }
  return { errors, warnings };
}
