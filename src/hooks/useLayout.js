import { useState, useCallback, useMemo } from 'react';
import { saveLayout, loadLayout, generateAutoLayout } from '../services/layoutPersistence.js';
import { widgetSizeMap } from '../widgets/registry.js';

/** Grid items of the devices on screen: saved places first, the others below them. */
export function placeDevices(saved, devices, cols, sizes = widgetSizeMap) {
  if (!devices?.length) return [];
  const known = new Map((saved || []).map((l) => [l.i, l]));
  const kept = devices.filter((d) => known.has(d.id)).map((d) => known.get(d.id));
  const bottom = Math.max(0, ...kept.map((l) => l.y + l.h));
  const added = generateAutoLayout(devices.filter((d) => !known.has(d.id)), cols, sizes);
  return [...kept, ...added.map((l) => ({ ...l, y: l.y + bottom }))];
}

/** Versions before this one could save the grid's own 1×1 placeholders; such a layout is no layout. */
const usable = (saved) => (saved?.length && saved.some((l) => l.w > 1 || l.h > 1) ? saved : null);
const place = (l) => `${l.i}|${l.x}|${l.y}|${l.w}|${l.h}`;

/**
 * Hook to manage layout state for a view + scope: the layout saved in this browser,
 * completed for devices that have no place yet. It is ready on the first render, as the
 * grid would otherwise invent one and report it back as the user's.
 */
export function useLayout(viewName, scope, devices, cols = 12) {
  const key = `${viewName}|${scope}`;
  const [state, setState] = useState(() => ({ key, saved: usable(loadLayout(viewName, scope)) }));
  const saved = useMemo(() => (state.key === key ? state.saved : usable(loadLayout(viewName, scope))), [state, key, viewName, scope]);
  const layout = useMemo(() => placeDevices(saved, devices, cols), [saved, devices, cols]);

  const applyLayout = useCallback((next) => {
    setState({ key, saved: next });
    saveLayout(viewName, scope, next);
  }, [key, viewName, scope]);

  const onLayoutChange = useCallback((next) => {
    if (next.length === layout.length && next.every((l, i) => place(l) === place(layout[i]))) return;
    // Devices hidden by a filter keep their places.
    const shown = new Set(next.map((l) => l.i));
    applyLayout([...next, ...(saved || []).filter((l) => !shown.has(l.i))]);
  }, [layout, saved, applyLayout]);

  const resetLayout = useCallback(() => {
    if (devices) applyLayout(generateAutoLayout(devices, cols, widgetSizeMap));
  }, [devices, cols, applyLayout]);

  return { layout, onLayoutChange, resetLayout, applyLayout };
}
