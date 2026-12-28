/** Beam paths of a saved layout, as lists of device names in beam order, for choosing what goes on a display. */
import { exportBeamModel } from '../../beamModel/convert.js';
import { elementDevices, flowToLayout } from '../../beamModel/layoutFile.js';
import { placementComponent } from '../../beamModel/read.js';

/** @returns [{ id, name, devices: [catalogue id] }], without paths that hold no known device */
export function beamPaths(saved, catalog, { beamline = '', name = '' } = {}) {
  if (!saved?.nodes?.length) return [];
  const { model, layout } = exportBeamModel(flowToLayout({ beamline, name, nodes: saved.nodes, edges: saved.edges || [] }), saved.model?.doc || null);
  const byComponent = new Map(layout.elements.filter((e) => e.component).map((e) => [e.component, elementDevices(e)]));
  return (model.paths || []).map((p) => ({
    id: p.id, name: p.name || p.id,
    devices: [...new Set((p.placements || []).flatMap((pl) => byComponent.get(placementComponent(pl)) || [])
      .map((d) => catalog.find(d.pvPrefix) || catalog.find(d.name) || catalog.find(d.id)).filter(Boolean).map((d) => d.id))],
  })).filter((p) => p.devices.length);
}
