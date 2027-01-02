import { useState, useMemo, forwardRef, cloneElement, Children } from 'react';
import { createPortal } from 'react-dom';
import { getWidgetType } from './registry.js';
import { conditionPv, connectionPv, worstState } from '../models/deviceState.js';
import { usePv } from '../hooks/usePv.js';
import { usePopoutWindow } from '../hooks/usePopoutWindow.js';
import { useAuth } from '../context/AuthContext.jsx';
import { useVoiceHighlight } from '../context/VoiceHighlightContext.jsx';
import TicketDialog from '../components/common/TicketDialog.jsx';
import { describe, offerMenu } from '../services/pageMenu.js';
import ChannelInfoDialog from '../components/common/ChannelInfoDialog.jsx';
import Icon from '../components/common/Icon.jsx';
import AlarmMark from '../components/common/AlarmMark.jsx';

/**
 * WidgetFrame — container for every widget in the dashboard grid.
 *
 * Provides: drag handle, essential/detail toggle (device widgets)
 * or collapse/expand (non-device), detail modal, hide,
 * configure panel toggle, connection LED, alarm border,
and entries for the page's right-click menu.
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
  const { isAuthenticated } = useAuth();

  // Derived values — must be declared before callbacks that use them
  const typeDef = getWidgetType(widget.type);
  const title = widget.config?.title || typeDef?.name || widget.type;
  const subtitle = widget.config?.subtitle || '';
  const icon = typeDef?.icon || 'wrench';
  const frameless = !!widget.config?.frameless && !editMode;
  const { popout, isOpen: isPoppedOut, open: openPopout } = usePopoutWindow(title);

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
  const statusPv = connectionPv(widget.config, typeDef);
  const widgetPvs = useMemo(
    () => extractWidgetPvs(widget, typeDef, statusPv),
    [widget, typeDef, statusPv],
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
  const pvMsg = usePv(client, statusPv);
  const conditionMsg = usePv(client, conditionPv(widget.config, typeDef));
  const offerActions = (e) => offerMenu(e, { about: deviceInfo, items: [
    { label: 'Detail view', run: () => setShowDetail(true) },
    { label: 'Open in a new window', run: openPopout },
    { label: 'Widget info', run: () => setShowChannelInfo(true) },
    ...(editMode && onConfigure ? [{ label: 'Configure', run: () => onConfigure(widget) }] : []),
    ...(editMode && onRemove ? [{ label: 'Remove', danger: true, run: () => onRemove(widget.id) }] : []),
  ] });

  // Connection state: null = no PV, 'connected' | 'disconnected'
  const hasPv = !!statusPv;
  const state = hasPv ? worstState([pvMsg, conditionMsg]) : 'none';
  const isConnected = hasPv && state !== 'undefined';
  const severity = { minor: 'MINOR', major: 'MAJOR', invalid: 'INVALID' }[state] || 'NONE';

  // Alarm border class
  const alarmClass =
    severity === 'MAJOR' ? 'widget--alarm-major' :
    severity === 'MINOR' ? 'widget--alarm-minor' :
    severity === 'INVALID' ? 'widget--alarm-invalid' : '';

  // LED color
  const ledClass = !hasPv ? '' :
    !isConnected ? 'widget-led--disconnected' : severity === 'NONE' ? 'widget-led--connected' : `widget-led--${state}`;
  const ledText = `${!isConnected ? 'Does not answer' : severity === 'NONE' ? 'Answers' : `Answers, ${{ minor: 'minor alarm', major: 'major alarm', invalid: 'invalid value' }[state]}`} (${statusPv})`;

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
      onContextMenu={offerActions}
      {...rest}
    >
      {/* Header with drag handle */}
      {!frameless && (
        <div className="widget-header widget-drag-handle">
          <div className="widget-title-area">
            {hasPv && <span className={`widget-led ${ledClass}`} role="img" aria-label={ledText} title={ledText} />}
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
        // As high as the window, so that a right-click on its empty part is still about this device.
        <div style={{ minHeight: '100vh' }}>
          {Children.map(children, (child) =>
            child && typeof child === 'object'
              ? cloneElement(child, { config: effectiveConfig, client })
              : child
          )}
        </div>,
        popout.container,
      )}
      {showTicket && <TicketDialog start={{ draft: { title: `${title}: `, text: `\n\n${describe({ page: 'Widget', address: window.location.href, about: deviceInfo })}` } }} onClose={() => setShowTicket(false)} />}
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
