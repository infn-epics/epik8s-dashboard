/** What a merge request for a soft IOC contains, and the ZIP of a project. */
import { addEntry } from '../config/editValues.js';

const CHART = 'https://github.com/infn-epics/ioc-chart.git';
const IMAGE = 'ghcr.io/infn-epics/epik8s-softioc-mng:2.8.1';

export const validName = (s) => /^[a-z][a-z0-9-]{0,50}$/.test(s);
export const validPrefix = (s) => /^[A-Za-z0-9_-]+(:[A-Za-z0-9_-]+)*$/.test(s) && s.length <= 40;
/** LAB, vac, gun-vacuum-interlock → LAB:VAC:GUNVACUUMINTERLOCK */
export const suggestPrefix = (beamline, group, name) => [beamline, group, name].filter(Boolean).map((x) => String(x).toUpperCase().replace(/[^A-Z0-9]/g, '')).join(':').slice(0, 40);

/** The value file a new `softiocs:` entry goes to: the deployed one that has some already, else the main one. */
export function targetFile(files) {
  return files.findLast((f) => Array.isArray(f.data?.softiocs)) || files.find((f) => /(^|\/)values\.yaml$/.test(f.path)) || files[0] || null;
}

/** The `softiocs:` entry of a new box. What the beamline's softiocDefaults already say is left out. */
export function entryFor({ entry, name, prefix, repo, branch, defaults = {} }) {
  return {
    name, iocprefix: prefix, devgroup: entry.devgroup, module: entry.module, className: entry.className, description: entry.description,
    ...(defaults.charturl ? {} : { charturl: CHART }), ...(defaults.image ? {} : { image: IMAGE }),
    gitRepoConfig: { url: repo, path: `config/softiocs/${name}`, branch },
  };
}

/**
 * Files of the merge request.
 * @param existing  the soft IOC being changed (inventory.js), or null for a new one
 * @param values    { path, text } of the value file, for a new one
 */
export function filesOf({ version, name, prefix, repo, branch, defaults, existing = null, values = null }) {
  if (version.kind !== 'box') throw new Error('Only logic boxes go into the beamline repository. A device IOC is a project of its own: download it');
  if (existing) {
    // Its start script, program and entry stay as they are.
    return ['config.yaml', 'description.yaml'].map((f) => ({ path: `${existing.folder}/${f}`, content: version.files[f], ...(f === 'config.yaml' ? { exists: true } : {}) }));
  }
  const entry = entryFor({ entry: version.entry, name, prefix, repo, branch, defaults });
  return [
    ...Object.entries(version.files).map(([f, content]) => ({ path: `config/softiocs/${name}/${f}`, content })),
    { path: values.path, content: addEntry(values.text, 'softiocs', name, entry), exists: true },
  ];
}

/** The project as a ZIP, in a folder of its name. */
export async function zipOf(files, folder) {
  const { default: JSZip } = await import('jszip');
  const zip = new JSZip();
  for (const [path, text] of Object.entries(files)) zip.file(`${folder}/${path}`, text);
  return zip.generateAsync({ type: 'blob' });
}

export function saveAs(blob, name) {
  const url = URL.createObjectURL(blob);
  Object.assign(document.createElement('a'), { href: url, download: name }).click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
