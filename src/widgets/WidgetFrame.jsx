import { useState, useCallback, useMemo, forwardRef, cloneElement, Children } from 'react';
import { createPortal } from 'react-dom';
import { getWidgetType } from './registry.js';
import { usePv } from '../hooks/usePv.js';
import { usePopoutWindow } from '../hooks/usePopoutWindow.js';
import { useAuth } from '../context/AuthContext.jsx';
import { useVoiceHighlight } from '../context/VoiceHighlightContext.jsx';
import CreateTicketModal from '../components/common/CreateTicketModal.jsx';
import ChannelInfoDialog from '../components/common/ChannelInfoDialog.jsx';
import Icon from '../components/common/Icon.jsx';
import AlarmMark from '../components/common/AlarmMark.jsx';

/**
 * WidgetFrame — container for every widget in the dashboard grid.
 *
 * Provides: drag handle, essential/detail toggle (device widgets)
 * or collapse/expand (non-device), detail modal, hide,
 * configure panel toggle, connection LED, alarm border,
 * right-click context menu with ticket creation.
 */
const WidgetFrame = forwardRef(function WidgetFrame(
  { widget, editMode, onRemove, onConfigure, onUpdateConfig, client, children, className, style, ...rest },
  ref,
) {
  const [collapsed, setCollapsed] = useState(false);
  const [showDetail, setShowDetail] = useState(false);
  const [showTicket, setShowTicket] = useState(false);
  const [showChannelInfo, setShowChannelInfo] = useState(false);
  const [localViewMode, setLocalViewMode] = useState(widget.config?.viewMode || 'essential');
  const [contextMenu, setContextMenu] = useState(null);
  const { isAuthenticated } = useAuth();

  // Derived values — must be declared before callbacks that use them
  const typeDef = getWidgetType(widget.type);
  const title = widget.config?.title || typeDef?.name || widget.type;
  const subtitle = widget.config?.subtitle || '';
  const icon = typeDef?.icon || 'wrench';
  const frameless = !!widget.config?.frameless && !editMode;
  const { popout, isOpen: isPoppedOut, open: openPopout } = usePopoutWindow(title);

  const handleContextMenu = useCallback((e) => {
    e.preventDefault();
    e.stopPropagation();
    setContextMenu({ x: e.clientX, y: e.clientY });
  }, []);

  const closeContextMenu = () => setContextMenu(null);

  const handleSnapshot = useCallback(() => {
    // Capture the widget DOM element as an image for ticket attachment
    const el = ref?.current;
    if (!el) return;
    import('html2canvas').then(({ default: html2canvas }) => {
      html2canvas(el, { backgroundColor: '#1e1e2e', scale: 2 }).then(canvas => {
        canvas.toBlob(blob => {
          if (blob) {
            const file = new File([blob], `${title}-snapshot.png`, { type: 'image/png' });
            setShowTicket({ snapshot: file });
          }
        });
      });
    }).catch(() => {
      // html2canvas not installed — open ticket without snapshot
      setShowTicket(true);
    });
    setContextMenu(null);
  }, [ref, title]);

  // Does this widget type support essential/detail viewMode?
  const hasViewMode = typeDef?.properties?.some(p => p.key === 'viewMode');
  const currentMode = onUpdateConfig
    ? (widget.config?.viewMode || 'essential')
    : localViewMode;

  const toggleViewMode = () => {
    const newMode = currentMode === 'essential' ? 'detail' : 'essential';
    if (onUpdateConfig) {
      onUpdateConfig(widget.id, { ...widget.config, viewMode: newMode });
    } else {
      setLocalViewMode(newMode);
    }
  };

  // Build effective config with current viewMode
  const effectiveConfig = hasViewMode
    ? { ...widget.config, viewMode: currentMode }
    : widget.config;

  // Determine the connection PV to monitor
  const connectionPv = getConnectionPv(widget, typeDef);
  const widgetPvs = useMemo(
    () => extractWidgetPvs(widget, typeDef, connectionPv),
    [widget, typeDef, connectionPv],
  );
  const deviceInfo = useMemo(() => ({
    name: widget.config?.title || title,
    iocName: widget.config?.iocName || '',
    pvPrefix: widget.config?.pvPrefix || '',
    zone: widget.config?.zone || '',
    family: widget.config?.family || widget.type,
  }), [widget, title]);
  const widgetInfo = useMemo(() => ({
    id: widget.id,
    type: widget.type,
    icon,
    name: title,
    subtitle,
    category: typeDef?.category || '',
    dataSource: typeDef?.dataSource || '',
    config: widget.config || {},
  }), [widget, icon, title, subtitle, typeDef]);
  const pvMsg = usePv(client, connectionPv);

  // Connection state: null = no PV, 'connected' | 'disconnected'
  const hasPv = !!connectionPv;
  const isConnected = hasPv && pvMsg != null;
  const severity = pvMsg?.severity || 'NONE';

  // Alarm border class
  const alarmClass =
    severity === 'MAJOR' ? 'widget--alarm-major' :
    severity === 'MINOR' ? 'widget--alarm-minor' :
    severity === 'INVALID' ? 'widget--alarm-invalid' : '';

  // LED color
  const ledClass = !hasPv ? '' :
    isConnected ? 'widget-led--connected' : 'widget-led--disconnected';

  // Voice assistant highlight — set when the agent mentions/acts on this
  // device over the LiveKit data channel (see VoiceHighlightContext).
  // Applies to every widget by construction since WidgetFrame wraps all of
  // them; see src/voice/README.md for narrowing this to specific families.
  const { isHighlighted } = useVoiceHighlight();
  const voiceHighlightClass = isHighlighted(widget.config?.pvPrefix, widget.config?.deviceId)
    ? 'widget--voice-highlight' : '';

  return (
    <div
      ref={ref}
      className={`widget ${alarmClass} ${voiceHighlightClass} ${collapsed ? 'widget--collapsed' : ''} ${frameless ? 'widget--frameless' : ''} ${className || ''}`}
      style={style}
      onContextMenu={handleContextMenu}
      {...rest}
    >
      {/* Header with drag handle */}
      {!frameless && (
        <div className="widget-header widget-drag-handle">
          <div className="widget-title-area">
            {hasPv && <span className={`widget-led ${ledClass}`} title={isConnected ? `Connected (${connectionPv})` : `Disconnected (${connectionPv})`} />}
            <span className="widget-icon"><Icon name={icon} /></span>
            <span className="widget-title">{title}</span>
            <AlarmMark severity={severity} />
            {subtitle && <span className="widget-subtitle">{subtitle}</span>}
          </div>
          <div className="widget-actions">
            {isAuthenticated && (
              <button className="widget-btn" onClick={() => setShowTicket(true)} title="Create ticket">
                <Icon name="ticket" />
              </button>
            )}
            {editMode && onConfigure && (
              <button className="widget-btn" onClick={() => onConfigure(widget)} title="Configure">
                <Icon name="settings" />
              </button>
            )}
            <button
              className="widget-btn"
              onClick={() => setShowDetail(true)}
              title="Detail view"
            >
              ⤢
            </button>
            <button
              className={`widget-btn ${isPoppedOut ? 'widget-btn--active' : ''}`}
              onClick={openPopout}
              title="Open in a new window"
            >
              ↗
            </button>
            {hasViewMode ? (
              <button
                className={`widget-btn ${currentMode === 'detail' ? 'widget-btn--active' : ''}`}
                onClick={toggleViewMode}
                title={currentMode === 'essential' ? 'Switch to Detail' : 'Switch to Essential'}
              >
                {currentMode === 'essential' ? '◫' : <Icon name="menu" />}
              </button>
            ) : (
              <button
                className="widget-btn"
                onClick={() => setCollapsed((c) => !c)}
                title={collapsed ? 'Expand' : 'Collapse'}
              >
                {collapsed ? '▼' : '▲'}
              </button>
            )}
            {editMode && onRemove && (
              <button className="widget-btn widget-btn--danger" onClick={() => onRemove(widget.id)} title="Remove">
                <Icon name="close" />
              </button>
            )}
          </div>
        </div>
      )}

      {/* Body */}
      {!collapsed && (
        <div className="widget-body">
          {Children.map(children, (child) =>
            child && typeof child === 'object'
              ? cloneElement(child, { config: effectiveConfig, client })
              : child
          )}
        </div>
      )}

      {/* Detail Modal — portaled to body to avoid overflow:hidden clipping */}
      {showDetail && createPortal(
        <div className="widget-modal-overlay" onClick={() => setShowDetail(false)}>
          <div className="widget-modal" onClick={(e) => e.stopPropagation()}>
            <div className="widget-modal-header">
              <span className="widget-title"><Icon name={icon} /> {title}</span>
              <button aria-label="Close" className="widget-btn" onClick={() => setShowDetail(false)}><Icon name="close" /></button>
            </div>
            <div className="widget-modal-body">
              {Children.map(children, (child) =>
                child && typeof child === 'object'
                  ? cloneElement(child, { config: { ...effectiveConfig, viewMode: 'detail' }, client })
                  : child
              )}
            </div>
          </div>
        </div>,
        document.body,
      )}
      {/* Pop-out window — portaled to a container living in a REAL separate
          OS window (window.open(), see usePopoutWindow.js), not just
          document.body of this document like the other portals here.
          React's own portal-unmount path handles cleanup when `popout`
          goes back to null - nothing extra needed here. */}
      {popout && createPortal(
        Children.map(children, (child) =>
          child && typeof child === 'object'
            ? cloneElement(child, { config: effectiveConfig, client })
            : child
        ),
        popout.container,
      )}
      {/* Context Menu — portaled to body */}
      {contextMenu && createPortal(
        <div className="widget-context-backdrop" onClick={closeContextMenu}>
          <div
            className="bll-context-menu"
            style={{ left: contextMenu.x, top: contextMenu.y }}
            onClick={e => e.stopPropagation()}
          >
            <button className="bll-context-menu-item" onClick={() => { setShowDetail(true); closeContextMenu(); }}>
              <span className="bll-context-menu-icon">⤢</span>
              <span className="bll-context-menu-label">Detail View</span>
            </button>
            <button className="bll-context-menu-item" onClick={() => { openPopout(); closeContextMenu(); }}>
              <span className="bll-context-menu-icon">↗</span>
              <span className="bll-context-menu-label">Apri in nuova finestra</span>
            </button>
            {isAuthenticated && (
              <>
                <div className="bll-context-menu-sep" />
                <button className="bll-context-menu-item" onClick={() => { setShowTicket(true); closeContextMenu(); }}>
                  <span className="bll-context-menu-icon"><Icon name="ticket" /></span>
                  <span className="bll-context-menu-label">Create Ticket</span>
                </button>
                <button className="bll-context-menu-item" onClick={handleSnapshot}>
                  <span className="bll-context-menu-icon"><Icon name="snapshot" /></span>
                  <span className="bll-context-menu-label">Snapshot &amp; Ticket</span>
                </button>
              </>
            )}
            <>
              <div className="bll-context-menu-sep" />
              <button className="bll-context-menu-item" onClick={() => { setShowChannelInfo(true); closeContextMenu(); }}>
                <span className="bll-context-menu-icon"><Icon name="signal" /></span>
                <span className="bll-context-menu-label">Widget Info</span>
              </button>
            </>
            {editMode && onConfigure && (
              <>
                <div className="bll-context-menu-sep" />
                <button className="bll-context-menu-item" onClick={() => { onConfigure(widget); closeContextMenu(); }}>
                  <span className="bll-context-menu-icon"><Icon name="settings" /></span>
                  <span className="bll-context-menu-label">Configure</span>
                </button>
              </>
            )}
            {editMode && onRemove && (
              <button className="bll-context-menu-item" onClick={() => { onRemove(widget.id); closeContextMenu(); }}
                style={{ color: '#f87171' }}>
                <span className="bll-context-menu-icon"><Icon name="delete" /></span>
                <span className="bll-context-menu-label">Remove</span>
              </button>
            )}
          </div>
        </div>,
        document.body,
      )}
      {/* Ticket Modal — portaled to body */}
      {showTicket && createPortal(
        <CreateTicketModal
          onClose={() => setShowTicket(false)}
          deviceInfo={widget.config ? {
            name: widget.config.title || title,
            family: widget.config.family || widget.type,
            iocName: widget.config.iocName || '',
            pvPrefix: widget.config.pvPrefix || '',
            zone: widget.config.zone || '',
          } : null}
          initialSnapshot={showTicket?.snapshot || null}
        />,
        document.body,
      )}
      {/* Channel Info Dialog */}
      {showChannelInfo && (
        <ChannelInfoDialog
          device={deviceInfo}
          widget={widgetInfo}
          pvs={widgetPvs}
          onClose={() => setShowChannelInfo(false)}
        />
      )}
    </div>
  );
});

/**
 * Determine the PV to monitor for connection status.
 * - Single-PV widgets: use config.pv_name
 * - Device widgets: use pvPrefix + typeDef.connectionSuffix
 * - No PV configured: return null
 */
function getConnectionPv(widget, typeDef) {
  const cfg = widget.config || {};
  // Single PV widgets (pv_name)
  if (cfg.pv_name) return cfg.pv_name;
  // Device widgets (pvPrefix + suffix)
  if (cfg.pvPrefix) {
    const suffix = typeDef?.connectionSuffix ?? '';
    return cfg.pvPrefix + suffix;
  }
  return null;
}

function extractWidgetPvs(widget, typeDef, connectionPv) {
  const cfg = widget?.config || {};
  const pvSet = new Set();

  if (connectionPv) pvSet.add(connectionPv);

  // Collect explicit PV fields from config.
  for (const [key, value] of Object.entries(cfg)) {
    if (typeof value !== 'string' || !value.trim()) continue;

    if (key === 'pv_name' || key === 'pvPrefix' || key === 'evrPrefix') {
      pvSet.add(value.trim());
      continue;
    }

    if (key.toLowerCase().includes('pv')) {
      pvSet.add(value.trim());
    }
  }

  // Expand line-based PV list used by plotting/data widgets.
  if (typeof cfg.pvs === 'string' && cfg.pvs.trim()) {
    cfg.pvs
      .split('\n')
      .map((s) => s.trim())
      .filter(Boolean)
      .forEach((pv) => pvSet.add(pv));
  }

  // If this is a device widget, include the conventional prefix lookup form.
  if (cfg.pvPrefix && typeDef?.connectionSuffix !== undefined) {
    pvSet.add(`${cfg.pvPrefix}${typeDef.connectionSuffix || ''}`);
  }

  return Array.from(pvSet);
}

export default WidgetFrame;
