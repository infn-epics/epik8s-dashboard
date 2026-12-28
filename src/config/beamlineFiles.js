/**
 * The configuration files of a beamline repository.
 *
 * A beamline may split its values over several files. Which of them are deployed, and in
 * which order they are merged, is written in the Argo CD Application of its deploy folder
 * (deploy/templates/epik8.yaml, `valueFiles`). Reading that list, instead of guessing from
 * file names, gives the dashboard the same configuration the chart gets.
 */
import yaml from 'js-yaml';

export const isMap = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);

/** Merge as helm does with several value files: maps recursively, anything else replaced. */
export const mergeValues = (a, b) => {
  const out = { ...a };
  for (const [k, v] of Object.entries(b || {})) out[k] = isMap(v) && isMap(out[k]) ? mergeValues(out[k], v) : v;
  return out;
};

/** json: a repeated key takes its last value, as in Helm and Phoebus, instead of failing the whole file. */
export const parseValues = (text) => yaml.load(text, { json: true });

/** Names the Application has in the beamline repositories, for readers that cannot list a folder. */
const TEMPLATE_NAMES = ['epik8.yaml', 'epik8s.yaml'];
const unquote = (s) => s.replace(/^(['"])(.*)\1$/, '$2');

/**
 * Paths in the first `valueFiles` of an Application, relative to the repository root, or null
 * when it has none. The file is a Helm template, not YAML, so it is read line by line.
 */
export function parseValueFiles(text) {
  const lines = String(text).split(/\r?\n/);
  const at = lines.findIndex((l) => /^\s*valueFiles:\s*(#.*)?$/.test(l));
  if (at < 0) return null;
  const indent = lines[at].search(/\S/);
  const out = [];
  for (const line of lines.slice(at + 1)) {
    if (/^\s*(#.*)?$/.test(line) || /^\s*\{\{.*\}\}\s*$/.test(line)) continue;
    const m = /^(\s*)-\s+(.+?)\s*$/.exec(line);
    if (!m || m[1].length < indent) break;
    const item = unquote(m[2].replace(/\s+#.*$/, ''));
    // "$beamline/deploy/values.yaml": the name of another source of the Application, then the path in it.
    if (!item.includes('{{')) out.push(item.replace(/^\$[\w-]+\//, '').replace(/^\/+/, ''));
  }
  return out.length ? out : null;
}

/**
 * Value files that are deployed from `dir`, in merge order.
 * @param dir   folder with a trailing slash, or '' for the root
 * @param read  (path) => text; rejects with status 404 for a file that does not exist
 * @param list  (folder) => file names; optional
 * @returns {{ template: string, paths: string[] } | null} null when no Application is found
 */
export async function deployedFiles({ dir, read, list = null }) {
  const folder = `${dir}templates/`;
  const names = list ? (await list(folder)).filter((n) => /\.ya?ml$/.test(n)) : TEMPLATE_NAMES;
  for (const name of names) {
    let text;
    try { text = await read(folder + name); } catch (e) { if (e.status === 404) continue; throw e; }
    if (!/^kind:\s*Application\s*$/m.test(text)) continue;
    // Without a list, the Application passes on the values of the folder's own chart: values.yaml.
    return { template: folder + name, paths: parseValueFiles(text) || [`${dir}values.yaml`] };
  }
  return null;
}

/**
 * Every deployed value file of `dir` with its text. Listed files that do not exist are
 * named in `missing`, and skipped as Argo CD does (ignoreMissingValueFiles).
 * @param read  (path) => { text, ...rest }; rest is kept on the file
 */
export async function readDeployed({ dir, read, list = null }) {
  const main = `${dir}values.yaml`;
  const found = await deployedFiles({ dir, list, read: async (p) => (await read(p)).text });
  const paths = found?.paths || [main];
  const missing = [];
  const files = await Promise.all(paths.map(async (path) => {
    try {
      return { path, name: path.slice(path.lastIndexOf('/') + 1), ...(await read(path)) };
    } catch (e) {
      if (e.status !== 404 || path === main) throw e;
      missing.push(path);
      return null;
    }
  }));
  return { template: found?.template || null, files: files.filter(Boolean), missing };
}
