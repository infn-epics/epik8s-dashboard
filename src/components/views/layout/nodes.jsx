/** React Flow nodes of the layout editor. */
import { Handle } from '@xyflow/react';
import { useApp } from '../../../context/AppContext.jsx';
import { useLivePvs } from '../../../hooks/useLivePvs.js';
import { STATE_ORDER, statePvs, worstState } from '../../../models/deviceState.js';
import { deviceToWidgetType, getWidgetType } from '../../../widgets/registry.js';
import AlarmMark from '../../common/AlarmMark.jsx';
import { getGlyph } from '../../glyphs/DeviceGlyphs.jsx';
import { CATEGORY_COLORS, getCategoryForGlyph, resolveDevices, resolveDevicesWithCatalog, resolveHandlePositions } from './elements.js';
import { customGlyphs } from './storage.js';

const STATE_WORDS = { ok: 'in order', minor: 'minor alarm', major: 'major alarm', invalid: 'invalid value', undefined: 'not connected', none: 'no known state' };
/** State of a device → how its element looks. */
const LAYOUT_STATUS = { ok: 'ok', minor: 'warning', major: 'alarm', invalid: 'invalid', undefined: 'disconnected', none: 'unknown' };

// ─── Device Node Component ──────────────────────────────────────────────

function DeviceNode({ data }) {
  const { pvwsClient, devices: catalog } = useApp();
  // An element of the drawing may stand for several devices: it shows the worst of them.
  const devices = resolveDevicesWithCatalog(resolveDevices(data), catalog || []);
  const perDevice = devices.map((d) => statePvs(d, getWidgetType(deviceToWidgetType(d)))).filter((pvs) => pvs.length);
  const { get } = useLivePvs(pvwsClient, perDevice.flat());
  const states = perDevice.map((pvs) => worstState(pvs.map(get)));
  const state = STATE_ORDER.find((s) => states.includes(s)) || 'none';
  const status = LAYOUT_STATUS[state];

  const isCustom = data.glyphType?.startsWith('custom-');
  const GlyphComp = isCustom ? null : getGlyph(data.glyphType || data.family || 'generic');
  const glyphSize = data.glyphSize || 36;
  const boxRotation = data.rotation ?? data.nodeRotation ?? data.glyphRotation ?? 0;
  const glyphRotation = data.rotation != null || data.nodeRotation != null
    ? (data.glyphRotation ?? 0)
    : 0;
  const { target: targetHandlePosition, source: sourceHandlePosition } = resolveHandlePositions(data);
  const cat = getCategoryForGlyph(data.glyphType);
  const catColors = CATEGORY_COLORS[cat] || CATEGORY_COLORS.infra;
  const showBorder = data.showBorder !== false;
  const calm = status === 'ok' || status === 'unknown';

  const renderGlyph = () => {
    if (isCustom) {
      const cg = customGlyphs.find(g => g.type === data.glyphType);
      if (!cg) return <span style={{ fontSize: glyphSize * 0.5 }}>?</span>;
      const dim = status === 'disconnected' || status === 'disabled';
      const safeSvg = cg.svg.replace(/<script[\s\S]*?<\/script>/gi, '').replace(/on\w+\s*=/gi, '');
      return (
        <svg width={glyphSize} height={glyphSize} viewBox="0 0 48 48" fill="none"
          style={dim ? { opacity: 0.45, filter: 'grayscale(0.8)' } : undefined}
          dangerouslySetInnerHTML={{ __html: safeSvg }} />
      );
    }
    return <GlyphComp status={status} size={glyphSize} />;
  };

  return (
    <div
      className={`bll-node bll-node--${status}${!showBorder ? ' bll-node--borderless' : ''}`}
      style={{
        minWidth: showBorder ? (data.width || 80) : undefined,
        minHeight: showBorder ? (data.height || 56) : undefined,
        transform: boxRotation ? `rotate(${boxRotation}deg)` : undefined,
        transformOrigin: 'center center',
        borderColor: showBorder ? (calm ? catColors.border : undefined) : 'transparent',
        background: showBorder ? (calm ? catColors.bg : undefined) : 'transparent',
      }}
      title={`${devices.map(d => d.name || d.pvPrefix).join(', ') || data.label}: ${STATE_WORDS[state]}`}
    >
      <Handle type="target" position={targetHandlePosition} className="bll-handle" />
      <div
        className="bll-node-glyph"
        style={{
          transform: glyphRotation ? `rotate(${glyphRotation}deg)` : undefined,
          transformOrigin: 'center center',
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'center',
        }}
      >
        {renderGlyph()}
      </div>
      <div className="bll-node-info">
        <span className="bll-node-label">{data.label}</span>
        {data.sublabel && <span className="bll-node-sublabel">{data.sublabel}</span>}
        {devices.length > 1 && <span className="bll-node-sublabel">{devices.length} devices</span>}
      </div>
      {!calm && <span className="bll-node-state"><AlarmMark severity={state} /></span>}
      <Handle type="source" position={sourceHandlePosition} className="bll-handle" />
    </div>
  );
}

// ─── Annotation Node ────────────────────────────────────────────────────

function AnnotationNode({ data }) {
  const rotation = data.rotation || 0;
  const { target: targetHandlePosition, source: sourceHandlePosition } = resolveHandlePositions(data);

  if (data.annotationType === 'beam') {
    return (
      <div className="bll-beam-segment" style={{
        width: data.width || 120, height: 6,
        transform: rotation ? `rotate(${rotation}deg)` : undefined,
        transformOrigin: 'left center',
      }}>
        <Handle type="target" position={targetHandlePosition} className="bll-handle" />
        <Handle type="source" position={sourceHandlePosition} className="bll-handle" />
      </div>
    );
  }
  return (
    <div className="bll-annotation" style={{
      fontSize: data.fontSize || 14,
      color: data.color || '#aaa',
      fontWeight: data.bold ? 'bold' : 'normal',
      transform: rotation ? `rotate(${rotation}deg)` : undefined,
      transformOrigin: 'left center',
    }}>
      {data.label || 'Label'}
    </div>
  );
}

// ─── Group / Module Node (transparent container, optional glyph+handles) ──

function GroupNode({ data }) {
  const shape = data.shape || 'rect';
  const dashed = data.dashed !== false;
  const hasGlyph = !!data.glyphType;
  const GlyphComp = hasGlyph ? getGlyph(data.glyphType) : null;
  const glyphSize = data.glyphSize || 28;
  const boxRotation = data.rotation ?? data.nodeRotation ?? data.glyphRotation ?? 0;
  const glyphRotation = data.rotation != null || data.nodeRotation != null
    ? (data.glyphRotation ?? 0)
    : 0;
  const { target: targetHandlePosition, source: sourceHandlePosition } = resolveHandlePositions(data);

  return (
    <div className={`bll-group${hasGlyph ? ' bll-group--device' : ''}`} style={{
      width: data.width || 300,
      height: data.height || 200,
      borderColor: data.borderColor || '#555',
      borderStyle: dashed ? 'dashed' : 'solid',
      borderRadius: shape === 'oval' ? '50%' : shape === 'rounded' ? '16px' : '4px',
      transform: boxRotation ? `rotate(${boxRotation}deg)` : undefined,
      transformOrigin: 'center center',
    }}>
      {hasGlyph && <Handle type="target" position={targetHandlePosition} className="bll-handle" />}
      <div className="bll-group-label">
        {GlyphComp && (
          <div style={{ transform: glyphRotation ? `rotate(${glyphRotation}deg)` : undefined, display: 'flex' }}>
            <GlyphComp status="ok" size={glyphSize} />
          </div>
        )}
        {data.label || 'Module'}
      </div>
      {hasGlyph && <Handle type="source" position={sourceHandlePosition} className="bll-handle" />}
    </div>
  );
}

// ─── Shape Nodes (drawing primitives) ───────────────────────────────────

function ShapeLineNode({ data }) {
  const w = data.width || 200;
  const h = data.height || 4;
  const color = data.color || '#22c55e';
  const dashed = data.dashed;
  const rotation = data.rotation || 0;
  const { target: targetHandlePosition, source: sourceHandlePosition } = resolveHandlePositions(data);

  return (
    <div style={{
      width: w, height: Math.max(h, 10), position: 'relative',
      transform: rotation ? `rotate(${rotation}deg)` : undefined,
      transformOrigin: 'left center',
    }}>
      <Handle type="target" position={targetHandlePosition} className="bll-handle" />
      <svg width={w} height={Math.max(h, 10)} style={{ position: 'absolute', top: 0, left: 0 }}>
        <line
          x1={0} y1={Math.max(h, 10) / 2}
          x2={w} y2={Math.max(h, 10) / 2}
          stroke={color} strokeWidth={h}
          strokeDasharray={dashed ? '8,4' : undefined}
        />
      </svg>
      <Handle type="source" position={sourceHandlePosition} className="bll-handle" />
    </div>
  );
}

function ShapeRectNode({ data }) {
  const w = data.width || 100;
  const h = data.height || 60;
  const color = data.color || '#4488ff';
  const fillColor = data.fill || 'rgba(68,136,255,0.1)';
  const dashed = data.dashed;
  const rx = data.rounded ? 8 : 2;
  const rotation = data.rotation || 0;
  return (
    <div style={{
      width: w, height: h,
      transform: rotation ? `rotate(${rotation}deg)` : undefined,
    }}>
      <svg width={w} height={h}>
        <rect
          x={1} y={1} width={w - 2} height={h - 2} rx={rx}
          fill={fillColor} stroke={color} strokeWidth={2}
          strokeDasharray={dashed ? '6,3' : undefined}
        />
        {data.label && (
          <text x={w / 2} y={h / 2 + 4} textAnchor="middle" fill={color} fontSize={12} fontWeight="bold">
            {data.label}
          </text>
        )}
      </svg>
    </div>
  );
}

function ShapeCircleNode({ data }) {
  const size = data.size || 40;
  const color = data.color || '#4488ff';
  const fillColor = data.fill || 'rgba(68,136,255,0.1)';
  const rotation = data.rotation || 0;
  return (
    <div style={{
      width: size, height: size,
      transform: rotation ? `rotate(${rotation}deg)` : undefined,
    }}>
      <svg width={size} height={size}>
        <circle cx={size / 2} cy={size / 2} r={size / 2 - 2}
          fill={fillColor} stroke={color} strokeWidth={2}
        />
        {data.label && (
          <text x={size / 2} y={size / 2 + 4} textAnchor="middle" fill={color} fontSize={10} fontWeight="bold">
            {data.label}
          </text>
        )}
      </svg>
    </div>
  );
}

function ShapeArcNode({ data }) {
  const w = data.width || 80;
  const h = data.height || 60;
  const color = data.color || '#4488ff';
  const sweep = data.sweep || 0;
  const cy = sweep === 0 ? h : 0;
  const rotation = data.rotation || 0;
  const { target: targetHandlePosition, source: sourceHandlePosition } = resolveHandlePositions(data);

  return (
    <div style={{
      width: w, height: h,
      transform: rotation ? `rotate(${rotation}deg)` : undefined,
      transformOrigin: 'left center',
    }}>
      <Handle type="target" position={targetHandlePosition} className="bll-handle" />
      <svg width={w} height={h}>
        <path
          d={`M0,${cy} Q${w / 2},${sweep === 0 ? 0 : h * 2} ${w},${cy}`}
          fill="none" stroke={color} strokeWidth={2}
        />
      </svg>
      <Handle type="source" position={sourceHandlePosition} className="bll-handle" />
    </div>
  );
}

export const nodeTypes = {
  device: DeviceNode,
  annotation: AnnotationNode,
  group: GroupNode,
  'shape-line': ShapeLineNode,
  'shape-rect': ShapeRectNode,
  'shape-circle': ShapeCircleNode,
  'shape-arc': ShapeArcNode,
};
