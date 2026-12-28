/**
 * Canvas links ↔ beam paths.
 *
 * The editor draws a directed graph; the beam model wants ordered paths plus
 * explicit branch / merge / continue connections. Both functions are inverse
 * to each other on the set of links.
 */
import { placementComponent, placementKey } from './read.js';

const linkKey = (a, b) => JSON.stringify([a, b]);

/** The links a document implies, as [fromComponent, toComponent] pairs without duplicates. */
export function linksOfModel(doc) {
  const links = new Map();
  const add = (a, b) => { if (a && b && a !== b) links.set(linkKey(a, b), [a, b]); };
  const byPath = new Map((doc.paths || []).map(p => [p.id, p]));
  const resolve = (end, fallback) => {
    const pls = byPath.get(end.path)?.placements || [];
    if (!end.component) return pls.length ? placementComponent(pls.at(fallback)) : null;
    const hit = pls.find(p => placementKey(p) === end.component);
    return hit ? placementComponent(hit) : end.component;
  };
  for (const p of byPath.values()) {
    const ids = (p.placements || []).map(placementComponent);
    for (let i = 1; i < ids.length; i++) add(ids[i - 1], ids[i]);
    if (p.topology === 'closed' && ids.length > 1) add(ids.at(-1), ids[0]);
  }
  for (const c of doc.connections || []) add(resolve(c.from, -1), resolve(c.to, 0));
  return [...links.values()];
}

export function sameLinks(a, b) {
  const x = new Set(a.map(([f, t]) => linkKey(f, t)));
  const y = new Set(b.map(([f, t]) => linkKey(f, t)));
  return x.size === y.size && [...x].every(k => y.has(k));
}

/**
 * Split a directed graph into paths and connections.
 * Each node is on exactly one path; the first link out of a node continues
 * its path, further ones branch off.
 *
 * @param {Array<[string, string]>} links
 * @returns {{ paths: Array<{placements: string[], topology: string}>,
 *             connections: Array<{kind, from: [pathIndex, id|null], to: [pathIndex, id|null]}> }}
 */
export function pathsOfLinks(links) {
  const out = new Map();
  const indegree = new Map();
  for (const [a, b] of links) {
    if (!out.has(a)) out.set(a, []);
    if (!out.has(b)) out.set(b, []);
    if (!indegree.has(a)) indegree.set(a, 0);
    if (!out.get(a).includes(b)) {
      out.get(a).push(b);
      indegree.set(b, (indegree.get(b) || 0) + 1);
    }
  }
  const paths = [];
  const pathOf = new Map();
  const pending = []; // links that are not the "next" of a path
  const walk = (start) => {
    const index = paths.length;
    const path = { placements: [], topology: 'open' };
    paths.push(path);
    let node = start;
    while (node !== undefined && !pathOf.has(node)) {
      path.placements.push(node);
      pathOf.set(node, index);
      const next = out.get(node).find(n => !pathOf.has(n));
      const here = node;
      for (const n of out.get(node)) if (n !== next) pending.push([here, n]);
      node = next;
    }
  };
  for (const [n, d] of indegree) if (d === 0) walk(n);
  // Branch targets next, in the order met, so a branch starts at its first element.
  for (let i = 0; i < pending.length; i++) if (!pathOf.has(pending[i][1])) walk(pending[i][1]);
  for (const n of out.keys()) if (!pathOf.has(n)) {
    walk(n);
    for (let i = 0; i < pending.length; i++) if (!pathOf.has(pending[i][1])) walk(pending[i][1]);
  }

  const connections = [];
  for (const [a, b] of pending) {
    const from = pathOf.get(a);
    const to = pathOf.get(b);
    const isEnd = paths[from].placements.at(-1) === a;
    const isStart = paths[to].placements[0] === b;
    if (from === to && isEnd && isStart) { paths[from].topology = 'closed'; continue; }
    let kind = 'branch';
    if (isEnd) kind = isStart ? 'continue' : 'merge';
    connections.push({ kind, from: [from, isEnd ? null : a], to: [to, isStart ? null : b] });
  }
  return { paths, connections };
}
