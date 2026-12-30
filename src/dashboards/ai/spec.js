/**
 * The dashboard description the AI writes, and the user refines: titled sections holding items, in reading order.
 * It names devices and PVs, never widgets with their settings; build.js turns it into a dashboard and back.
 *
 *   { title, reply?, sections: [ { title, items: [ { type, …, width?: 1-12, height?: 1-12 } ] } ] }
 *
 * The prompt in k8s-backend/dashboard-ai.js explains the same format to the model: keep the two in step
 * (tests/dashboardAi.test.js reads the example in the prompt with this file). Fields: ../../opi/ai/spec.js.
 */
import { readSpec } from '../../opi/ai/spec.js';

const SIZE = { width: 'number', height: 'number' };
export const ITEMS = {
  device: { device: 'text!', view: 'text', ...SIZE },
  value: { pv: 'pv!', label: 'text', precision: 'number', units: 'text', format: 'text', ...SIZE },
  light: { pv: 'pv!', label: 'text', on: 'text', ...SIZE },
  gauge: { pv: 'pv!', label: 'text', min: 'number', max: 'number', ...SIZE },
  trend: { pvs: 'pvs!', label: 'text', minutes: 'number', ...SIZE },
  input: { pv: 'pv!', label: 'text', ...SIZE },
  slider: { pv: 'pv!', label: 'text', min: 'number', max: 'number', step: 'number', ...SIZE },
  switch: { pv: 'pv!', label: 'text', on_label: 'text', off_label: 'text', ...SIZE },
  choice: { pv: 'pv!', label: 'text', options: 'options!', ...SIZE },
  button: { pv: 'pv!', label: 'text', value: 'text!', confirm: 'text', ...SIZE },
  text: { text: 'text!', ...SIZE },
};

/** { spec, problems } of what a model answered. */
export const readDashboardSpec = (raw) => readSpec(raw, ITEMS);
