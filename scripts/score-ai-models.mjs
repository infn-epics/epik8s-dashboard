/**
 * Compare models for the AI display builder, on screens that already exist in a beamline.
 *
 *   AI_BASE_URL=https://gateway.example/v1 AI_API_KEY=… \
 *     node scripts/score-ai-models.mjs --site ../epik8-sparc --cases 8 model-a model-b
 *
 * Each case takes a display drawn by hand, describes it in words and asks for it again. Reported per model:
 *   usable    answers that became a display
 *   clean     of those, displays that pass every check
 *   first     clean at the first answer, without correction
 *   signals   share of the original's signals that the new display shows, panels included
 *   seconds   average time per display
 * Only names of devices and PVs are sent to the gateway. No PV is read or written.
 */
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import yaml from 'js-yaml';
import { createDirStore } from '../k8s-backend/opi-files.js';
import { complete, messagesFor, readJson } from '../k8s-backend/opi-ai.js';
import { createCatalog, signalsIn } from '../src/opi/ai/catalog.js';
import { draftDisplay } from '../src/opi/ai/draft.js';
import { barePv, pvsOf } from '../src/opi/ai/spec.js';
import { loadConfiguration } from '../src/opi/devices.js';
import { createOpiFiles } from '../src/opi/files.js';

const args = process.argv.slice(2);
const option = (name, fallback) => { const i = args.indexOf(name); return i < 0 ? fallback : args.splice(i, 2)[1]; };
const site = option('--site', '.');
const limit = Number(option('--cases', 8));
if (!args.length || !process.env.AI_BASE_URL) { console.error('Give AI_BASE_URL and one or more model names. See the top of this file.'); process.exit(2); }

const store = createDirStore({ dir: site });
const files = createOpiFiles('http://local', () => null, async (address) => {
  const url = new URL(address);
  if (url.pathname.endsWith('/tree')) return { ok: true, json: () => store.tree() };
  try { const { body } = await store.read(url.searchParams.get('path')); return { ok: true, text: async () => Buffer.from(body).toString('utf8') }; } catch (e) { return { ok: false, status: e.status || 500, json: async () => ({ error: e.message }) }; }
});
const deploy = join(site, 'deploy/');
const config = await loadConfiguration('values.yaml', async (p) => yaml.load(readFileSync(deploy + p, 'utf8'), { json: true }), async () => readdirSync(deploy));
const catalog = await createCatalog({ files, config });

/** Existing displays that show signals of 2 to 12 devices of the beamline. */
async function cases() {
  const out = [];
  for (const file of catalog.bobs) {
    const display = await files.display(file).catch(() => null);
    if (!display) continue;
    const pvs = new Set([...signalsIn(display, {}).keys()]);
    const devices = catalog.devices.filter((d) => [...pvs].some((pv) => pv.startsWith(`${d.id}:`)));
    const wanted = [...pvs].filter((pv) => devices.some((d) => pv.startsWith(`${d.id}:`)));
    if (devices.length < 2 || devices.length > 12 || wanted.length < 3) continue;
    const kinds = [...new Set(wanted.map((pv) => pv.split(':').pop()))].slice(0, 10);
    const names = devices.map((d) => d.name).join(', ');
    // Copies of one display would count it twice.
    if (!out.some((c) => c.names === names)) out.push({ file, names, devices, wanted, request: `An operator display for ${names}. It must show these signals of each device that has them: ${kinds.join(', ')}.` });
  }
  const step = Math.max(1, out.length / limit);
  return Array.from({ length: Math.min(limit, out.length) }, (_, i) => out[Math.floor(i * step)]);
}

const list = await cases();
console.log(`${catalog.devices.length} devices, ${list.length} cases from ${site}`);
const rows = [];
for (const model of args) {
  const sum = { usable: 0, clean: 0, first: 0, signals: 0, seconds: 0 };
  for (const c of list) {
    const started = Date.now();
    try {
      const made = await draftDisplay({
        request: c.request, picked: c.devices.map((d) => d.id), catalog, files, path: 'dashboard/displays/score.bob', lookup: async () => null,
        ask: async (body) => { const { reply, ...spec } = readJson((await complete({ url: process.env.AI_BASE_URL, key: process.env.AI_API_KEY, model, messages: messagesFor(body), signal: AbortSignal.timeout(300000) })).text); return { spec, reply, model }; },
      });
      if (!made.spec) throw new Error(made.errors[0] || 'nothing usable');
      const shown = new Set();
      for (const it of made.spec.sections.flatMap((s) => s.items)) {
        for (const p of pvsOf(it)) shown.add(barePv(p.pv));
        if (it.type === 'panel') { const d = catalog.find(it.device); for (const pv of signalsIn(await files.display(d.panel), d.macros).keys()) shown.add(pv); }
      }
      const share = c.wanted.filter((pv) => shown.has(pv)).length / c.wanted.length;
      sum.usable += 1; sum.signals += share;
      if (!made.errors.length) { sum.clean += 1; if (made.rounds === 1) sum.first += 1; }
      console.log(`  ${model}  ${c.file}: ${made.errors.length} errors, ${made.rounds} round(s), ${Math.round(share * 100)}% of signals`);
    } catch (e) { console.log(`  ${model}  ${c.file}: FAILED ${e.message}`); }
    sum.seconds += (Date.now() - started) / 1000;
  }
  const n = list.length || 1;
  rows.push({ model, usable: `${sum.usable}/${n}`, clean: `${sum.clean}/${n}`, first: `${sum.first}/${n}`, signals: `${Math.round((100 * sum.signals) / (sum.usable || 1))}%`, seconds: (sum.seconds / n).toFixed(1) });
}
console.table(rows);
