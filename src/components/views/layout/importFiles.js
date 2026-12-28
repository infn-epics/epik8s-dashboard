/** What the user picked for import, read and sorted: beam models, layout files, dashboards. */
import { isBeamModel, readBeamModels } from '../../../beamModel/read.js';

/** Dashboard widgets as labels, so an old dashboard export can still be looked at here. */
function dashboardToLayout(data) {
  return {
    layout: data.name,
    connections: [],
    elements: data.widgets.map((w, i) => ({
      id: `dw-${w.id || i}`, type: 'annotation', annotationType: 'label',
      label: w.config?.text || w.config?.title || w.type || `Widget ${i + 1}`,
      fontSize: w.config?.fontSize || 14, color: w.config?.foreground || '#e1e4ed',
      x: (w.layout?.x || 0) * 120, y: (w.layout?.y || 0) * 70,
      width: (w.layout?.w || 2) * 110, height: (w.layout?.h || 1) * 60,
    })),
  };
}

/** @param {Array<{name: string, text: string}>} files */
export function sortImportFiles(files) {
  const models = [];
  let layout = null;
  for (const { name, text } of files) {
    let data;
    try { data = JSON.parse(text); } catch { throw new Error(`${name} is not a JSON file.`); }
    if (isBeamModel(data)) models.push(...readBeamModels(data));
    else if (Array.isArray(data?.elements)) layout = data;
    else if (Array.isArray(data?.widgets)) layout = dashboardToLayout(data);
    else throw new Error(`${name} is neither a beam model (argus.beam-model) nor a layout file.`);
  }
  if (!models.length && !layout?.elements.length) throw new Error('There is nothing to draw in this file.');
  return { models, layout };
}
