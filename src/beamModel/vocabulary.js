/**
 * Beam model vocabulary: how the layout editor's glyphs and the component
 * types of the ARGUS beam model (`argus.beam-model/2`) correspond.
 *
 * Source of truth for the types: argus-knowledge-hub docs/beam-model-format.md § 5.
 */

export const SCHEMA_V1 = 'argus.beam-model/1';
export const SCHEMA_V2 = 'argus.beam-model/2';
export const BUNDLE_V1 = 'argus.beam-model-bundle/1';
export const BUNDLE_V2 = 'argus.beam-model-bundle/2';

/** Spellings the format normalises on read. */
const TYPE_ALIASES = {
  bend: 'dipole', rbend: 'dipole', sbend: 'dipole', blm: 'beam_loss_monitor', cavity: 'rf_cavity',
  rfcavity: 'rf_cavity', dcct: 'dc_current_transformer', dump: 'beam_dump', hkicker: 'corrector',
  vkicker: 'corrector', ict: 'current_transformer', instrument: 'generic_monitor', monitor: 'generic_monitor',
  ip: 'interaction_point', otr: 'screen', yag: 'screen', slm: 'synchrotron_light_monitor',
  source: 'generic_source', valve: 'gate_valve', wcm: 'wall_current_monitor',
};

export function normaliseType(type) {
  const t = String(type || '').trim().toLowerCase().replace(/[\s-]+/g, '_');
  return TYPE_ALIASES[t] || t;
}

/**
 * Glyph → component type. `null` means the glyph is equipment the beam model
 * leaves to the control system (a power supply, an I/O box): it stays in the
 * layout file only.
 */
const GLYPH_TO_TYPE = {
  generic: 'generic',
  'electron-gun': 'electron_source', gun: 'electron_source',
  'rf-cavity': 'rf_cavity', 'acc-struct': 'accelerating_structure', rf: 'rf_cavity', cavity: 'rf_cavity',
  undulator: 'undulator', wiggler: 'wiggler', 'bunch-compressor': 'generic', modulator: null,
  quadrupole: 'quadrupole', mag: 'generic_magnet', dipole: 'dipole', 'bending-magnet': 'dipole',
  solenoid: 'solenoid', sextupole: 'sextupole', kicker: 'kicker', corrector: 'corrector',
  ps: null, 'power-supply': null,
  'mirror-flat': 'mirror', 'mirror-toroid': 'mirror', 'kb-mirror': 'mirror',
  dcm: 'optical_crystal', 'multilayer-mono': 'optical_crystal', 'analyzer-crystal': 'optical_crystal',
  'zone-plate': 'lens', crl: 'lens', capillary: 'lens', slits: 'aperture', attenuator: 'optical_filter',
  bpm: 'bpm', 'stripline-bpm': 'bpm', camera: 'camera', cam: 'camera', adcamera: 'camera',
  screen: 'screen', flag: 'screen', ict: 'current_transformer', bcm: 'current_transformer',
  'faraday-cup': 'faraday_cup', 'wire-scanner': 'wire_scanner', 'loss-monitor': 'beam_loss_monitor',
  'emittance-meter': 'emittance_meter', 'ion-chamber': 'generic_monitor',
  'detector-area': 'generic_monitor', 'detector-point': 'generic_monitor', 'fluorescence-det': 'generic_monitor',
  'vacuum-valve': 'gate_valve', valve: 'gate_valve', 'ion-pump': 'pump_port', 'turbo-pump': 'pump_port',
  'vacuum-gauge': 'gauge_port', vac: 'gauge_port', vacuum: 'gauge_port',
  'beam-stop': 'beam_stopper', shutter: 'beam_stopper', beam: 'beam_pipe',
  'sample-stage': 'translation_stage', cryostat: 'generic', motor: 'translation_stage', mot: 'translation_stage',
  cooling: null, cool: null, io: null, mps: null, synch: null, tektronix: null,
};

/** Component type → the glyph that draws it. Types not listed use FAMILY_GLYPH, then `generic`. */
const TYPE_TO_GLYPH = {
  dipole: 'dipole', quadrupole: 'quadrupole', sextupole: 'sextupole', octupole: 'sextupole',
  multipole: 'quadrupole', solenoid: 'solenoid', corrector: 'corrector', kicker: 'kicker', septum: 'dipole',
  undulator: 'undulator', wiggler: 'wiggler', generic_magnet: 'quadrupole',
  rf_cavity: 'rf-cavity', accelerating_structure: 'rf-cavity', buncher: 'rf-cavity',
  decelerating_structure: 'rf-cavity', rf_deflector: 'rf-cavity', crab_cavity: 'rf-cavity',
  rf_gun: 'electron-gun', generic_rf: 'rf-cavity',
  bpm: 'bpm', screen: 'screen', profile_monitor: 'screen', wire_scanner: 'wire-scanner',
  current_transformer: 'ict', dc_current_transformer: 'ict', wall_current_monitor: 'ict',
  faraday_cup: 'faraday-cup', beam_loss_monitor: 'loss-monitor', emittance_meter: 'emittance-meter',
  camera: 'camera', synchrotron_light_monitor: 'camera', photodiode: 'detector-point',
  power_meter: 'detector-point', wavefront_sensor: 'detector-area', spectrometer: 'dipole',
  collimator: 'slits', scraper: 'slits', mask: 'slits', absorber: 'beam-stop', beam_stopper: 'beam-stop',
  beam_dump: 'beam-stop', beam_destination: 'beam-stop', target: 'beam-stop', experimental_target: 'sample-stage',
  beam_pipe: 'beam', vacuum_chamber: 'beam', bellows: 'beam', gate_valve: 'vacuum-valve', fast_valve: 'vacuum-valve',
  pump_port: 'ion-pump', gauge_port: 'vacuum-gauge',
  mirror: 'mirror-flat', lens: 'crl', aperture: 'slits', iris: 'slits', optical_filter: 'attenuator',
  optical_crystal: 'dcm', crystal: 'dcm',
  electron_source: 'electron-gun', positron_source: 'electron-gun', ion_source: 'electron-gun',
  proton_source: 'electron-gun', laser_source: 'electron-gun', photon_source: 'electron-gun',
  generic_source: 'electron-gun',
  mover: 'motor', translation_stage: 'motor', rotation_stage: 'motor',
};

/** Model-only types: no box on the canvas unless the layout already draws them. */
export const UNDRAWN_TYPES = new Set([
  'drift', 'marker', 'reference_point', 'observation_point', 'fiducial', 'alignment_reference', 'girder', 'support',
]);

export const KNOWN_TYPES = new Set([...Object.keys(TYPE_TO_GLYPH), ...UNDRAWN_TYPES,
  'interaction_point', 'thin_lens', 'generic', 'generic_monitor', 'generic_vacuum', 'generic_optical',
  'generic_material', 'bunch_length_monitor', 'beam_arrival_monitor', 'optical_spectrometer', 'stripping_foil',
  'injection_foil', 'injection_element', 'extraction_element', 'protection_block', 'flange', 'transition',
  'vacuum_window', 'differential_pumping_section', 'foil', 'window', 'wire', 'converter', 'gas_target', 'gas_jet',
  'beam_splitter', 'polarizer', 'waveplate', 'grating', 'prism', 'optical_amplifier']);

/** Component type of a glyph, or null when it is not part of a beam model. */
export function typeOfGlyph(glyph) {
  if (!glyph) return 'generic';
  return Object.hasOwn(GLYPH_TO_TYPE, glyph) ? GLYPH_TO_TYPE[glyph] : 'generic';
}

const GLYPH_TAG = 'glyph:';

/** Glyph for a component: the one it was exported with (a tag), else the one for its type. */
export function glyphOfComponent(component, type = component?.type) {
  const tag = (component?.tags || []).find(t => typeof t === 'string' && t.startsWith(GLYPH_TAG));
  return tag ? tag.slice(GLYPH_TAG.length) : glyphOfType(type);
}

export function glyphOfType(type) {
  return TYPE_TO_GLYPH[normaliseType(type)] || 'generic';
}

/** Tags of a component drawn with `glyph`: names the glyph only where the type alone would not give it back. */
export function tagsWithGlyph(tags, glyph, type) {
  const rest = (tags || []).filter(t => !(typeof t === 'string' && t.startsWith(GLYPH_TAG)));
  return glyph && glyphOfType(type) !== glyph ? [...rest, `${GLYPH_TAG}${glyph}`] : rest;
}
