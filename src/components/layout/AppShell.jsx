import { useState, useRef, useEffect, useCallback } from 'react';
import { NavLink, useLocation } from 'react-router-dom';
import {
  Archive, ArchiveRestore, Atom, Boxes, Camera, ChevronDown, ChevronRight, CircleHelp, Cog, Container, FileDown, FileText, FolderOpen, Gauge,
  LayoutDashboard, Magnet, NotebookPen, Map as MapIcon, MessageSquare, MessagesSquare, Mic, Monitor, Moon, Puzzle, Radio, Save, Search, Settings, SlidersHorizontal, SquareTerminal,
  Sun, Table2, TicketCheck, Upload, Waypoints, Wrench,
} from 'lucide-react';
import { usePvwsStatus } from '../../hooks/usePv.js';
import { useApp } from '../../context/AppContext.jsx';
import UserMenu from '../common/UserMenu.jsx';
import HelpPanel from '../common/HelpPanel.jsx';
import PageMenu from '../common/PageMenu.jsx';
import Sidebar from './Sidebar.jsx';
import ChatConsole from '../consoles/ChatConsole.jsx';
import ConnectPanel from '../connect/ConnectPanel.jsx';
import { Banners } from '../connect/Announcements.jsx';
import { useConnect, useConnectState } from '../../context/ConnectContext.jsx';
import { unreadIn } from '../../services/connect/client.js';
import SystemConsole from '../consoles/SystemConsole.jsx';
import VoiceConsole from '../consoles/VoiceConsole.jsx';
import CertWarningBanner from '../common/CertWarningBanner.jsx';
import { version as APP_VERSION, author as APP_AUTHOR } from '../../../package.json';

/**
 * Entry of a dropdown that opens a flyout of further entries (recursive).
 * Opens on hover and on click/Enter (touch, keyboard); Escape closes it.
 */
function NavSubmenu({ item }) {
  const [open, setOpen] = useState(false);
  const { pathname } = useLocation();
  const active = (function has(children) {
    return children.some(c => (c.children ? has(c.children) : c.to === pathname));
  })(item.children);

  return (
    <div
      className="nav-submenu"
      onMouseEnter={() => setOpen(true)}
      onMouseLeave={() => setOpen(false)}
      onKeyDown={(e) => { if (e.key === 'Escape') setOpen(false); }}
    >
      <button
        type="button"
        className={`nav-dropdown-item nav-submenu-trigger ${active ? 'has-active' : ''}`}
        aria-haspopup="menu"
        aria-expanded={open}
        onClick={() => setOpen(true)}
      >
        <item.icon size={16} aria-hidden="true" /> {item.label}
        <ChevronRight size={14} className="nav-submenu-caret" aria-hidden="true" />
      </button>
      {open && (
        <div className="nav-dropdown nav-flyout" role="menu">
          <NavItems items={item.children} />
        </div>
      )}
    </div>
  );
}

/** Items of a dropdown: links, `heading` captions and nested `children` submenus. */
function NavItems({ items }) {
  return items.map(item => {
    if (item.heading) {
      return <div key={item.heading} className="nav-dropdown-heading">{item.heading}</div>;
    }
    if (item.children) return <NavSubmenu key={item.label} item={item} />;
    return (
      <NavLink
        key={item.to}
        to={item.to}
        title={item.title}
        className={({ isActive }) => `nav-dropdown-item ${isActive ? 'active' : ''}`}
      >
        <item.icon size={16} aria-hidden="true" /> {item.label}
      </NavLink>
    );
  });
}

const MAGNET_PROCEDURE_PATHS = [
  '/tools/magnets/array', '/tools/magnets/pretune', '/tools/magnets/save', '/tools/magnets/restore',
  '/tools/magnets/save-dataset', '/tools/magnets/load-dataset', '/tools/saverestore', '/logbook', '/connect',
];

/** Opens Connect, and says what is new there: a number for what is addressed to the person, a dot for the rest. */
function ConnectButton() {
  const { panel, setPanel } = useConnect();
  const state = useConnectState();
  const { pathname } = useLocation();
  const [mine, other] = [state.unread, unreadIn(state)];
  const news = mine ? `, ${mine} for you` : other ? ', new messages' : '';
  return (
    <button className={`console-toggle-btn ${panel ? 'active' : ''}`} onClick={() => setPanel((o) => !o)} disabled={pathname === '/connect'}
      title={`Connect${news}`} aria-label={`Connect${news}`} aria-pressed={panel}>
      <MessagesSquare size={16} aria-hidden="true" />
      {mine > 0 ? <span className="cn-dot">{mine > 99 ? '99+' : mine}</span> : other > 0 && <span className="cn-dot cn-dot--quiet" />}
    </button>
  );
}

/**
 * AppShell — professional layout with grouped navbar, console panels, sidebar.
 *
 * Navigation groups:
 *   Controls  — Dashboards, Beamline, Layout
 *   Monitor   — Cameras, Instrumentation
 *   Ops       — K8s, Tickets
 *   Tools     — Procedures > Magnets > Array, Pretune, Save/Restore Snapshot, Save/Load Dataset
 *             — Services > Save & Restore, Logbook
 *   (global)  — Settings
 *
 * Console panels dock at the bottom and can be popped out.
 */
export default function AppShell({ children, theme, onToggleTheme }) {
  const { pvwsClient, devices, config, voiceConfig } = useApp();
  const connected = usePvwsStatus(pvwsClient);
  const connect = useConnect();
  const location = useLocation();
  const isDashboard = location.pathname === '/dashboard';
  const [sidebarOpen, setSidebarOpen] = useState(true);

  // Configurable title from config.dashboard.title or beamline name
  const dashboardTitle = config?.dashboard?.title
    || (config?.beamline ? `${config.beamline.toUpperCase()} — EPIK8s` : 'EPIK8s');

  // Sync browser tab title
  useEffect(() => { document.title = dashboardTitle; }, [dashboardTitle]);

  // Dropdown menus
  const [openGroup, setOpenGroup] = useState(null);
  const dropdownRef = useRef(null);

  // Console panels
  const [chatOpen, setChatOpen] = useState(false);
  const [systemOpen, setSystemOpen] = useState(false);
  const [chatDetached, setChatDetached] = useState(false);
  const [systemDetached, setSystemDetached] = useState(false);
  const [voiceOpen, setVoiceOpen] = useState(false);
  const [voiceDetached, setVoiceDetached] = useState(false);
  const voiceEnabled = !!voiceConfig?.enabled;

  // Help panel
  const [helpOpen, setHelpOpen] = useState(false);

  // Keyboard shortcut: F1 or ? toggle help
  useEffect(() => {
    const handler = (e) => {
      if (e.key === 'F1') { e.preventDefault(); setHelpOpen(h => !h); }
      if (e.key === '?' && !['INPUT','TEXTAREA','SELECT'].includes(e.target.tagName) && !e.target.isContentEditable) {
        setHelpOpen(h => !h);
      }
    };
    document.addEventListener('keydown', handler);
    return () => document.removeEventListener('keydown', handler);
  }, []);

  // Close dropdown on click outside
  useEffect(() => {
    const handler = (e) => {
      if (dropdownRef.current && !dropdownRef.current.contains(e.target)) {
        setOpenGroup(null);
      }
    };
    document.addEventListener('mousedown', handler);
    return () => document.removeEventListener('mousedown', handler);
  }, []);

  // Close dropdown on navigation
  useEffect(() => { setOpenGroup(null); }, [location.pathname]);

  const toggleGroup = useCallback((name) => {
    setOpenGroup(prev => prev === name ? null : name);
  }, []);

  // Check if any route in a group is active
  const groupActive = (paths) => paths.some(p => location.pathname === p);

  const controlsPaths = ['/dashboard', '/opi', '/beamline', '/layout', '/softioc'];
  const controlsItems = [
    { to: '/dashboard',   icon: LayoutDashboard, label: 'Dashboards' },
    { to: '/opi',         icon: Monitor, label: 'Displays', title: 'Phoebus displays of this beamline' },
    { to: '/beamline',    icon: Waypoints, label: 'Beamline' },
    { to: '/layout',      icon: MapIcon, label: 'Layout' },
    { to: '/softioc',     icon: Puzzle, label: 'Soft IOCs', title: 'Logic, interlocks and device IOCs: their state, connections and rules' },
  ];
  if (voiceEnabled) {
    controlsPaths.push('/argus');
    controlsItems.push({ to: '/argus', icon: Mic, label: 'Argus' });
  }

  const NAV_GROUPS = [
    {
      label: 'Controls',
      icon: SlidersHorizontal,
      paths: controlsPaths,
      items: controlsItems,
    },
    {
      label: 'Monitor',
      icon: Radio,
      paths: ['/cameras', '/instrumentation', '/channels'],
      items: [
        { to: '/cameras',         icon: Camera, label: 'Cameras' },
        { to: '/instrumentation', icon: Gauge, label: 'Instrumentation' },
        { to: '/channels',        icon: Search, label: 'Channels' },
      ],
    },
    {
      label: 'Ops',
      icon: Cog,
      paths: ['/k8s', '/tickets', '/ops/files', '/ops/archiver'],
      items: [
        { to: '/k8s',       icon: Container,  label: 'K8s' },
        { to: '/tickets',   icon: TicketCheck, label: 'Tickets' },
        { to: '/ops/archiver', icon: Archive, label: 'Archiver' },
        { to: '/ops/files', icon: FolderOpen, label: 'Files' },
      ],
    },
    {
      label: 'Tools',
      icon: Wrench,
      paths: MAGNET_PROCEDURE_PATHS,
      items: [
        { heading: 'Procedures' },
        {
          icon: Magnet,
          label: 'Magnets',
          children: [
            { to: '/tools/magnets/array', icon: Table2, label: 'Magnet Array',
              title: 'All magnets as an array: filter, select, set state and current' },
            { to: '/tools/magnets/pretune', icon: SlidersHorizontal, label: 'Pretune' },
            { to: '/tools/magnets/save',    icon: Save, label: 'Save Snapshot',
              title: 'Set current and state of the selected power supplies' },
            { to: '/tools/magnets/restore', icon: ArchiveRestore, label: 'Restore Snapshot',
              title: 'Load a snapshot or dataset, compare, edit and restore the checked power supplies' },
            { to: '/tools/magnets/save-dataset', icon: FileText, label: 'Save Dataset',
              title: 'Simple save: readback current and state of the selected power supplies' },
            { to: '/tools/magnets/load-dataset', icon: Upload, label: 'Load Dataset',
              title: 'Simple load: apply a whole snapshot or dataset' },
          ],
        },
        { heading: 'Services' },
        { to: '/tools/saverestore', icon: Boxes, label: 'Save & Restore',
          title: 'Snapshots of the machine: take, compare and restore them' },
        { to: '/logbook', icon: NotebookPen, label: 'Logbook', title: 'Read and write the electronic logbook' },
        ...(connect.configured ? [{ to: '/connect', icon: MessagesSquare, label: 'Connect', title: 'Channels, conversations and announcements' }] : []),
      ],
    },
  ];

  const PAGES = [...NAV_GROUPS.flatMap((g) => g.items.flatMap((i) => i.children || [i])).filter((i) => i.to), { to: '/settings', label: 'Settings' }];

  return (
    <div className="app-shell">
      <a className="ui-skip" href="#content">Skip to content</a>
      <header className="app-navbar">
        <div className="navbar-brand">
          <Atom size={20} className="navbar-logo" aria-hidden="true" />
          <span className="navbar-title">{dashboardTitle}</span>
          <span
            className="navbar-version"
            title={`EPIK8s Dashboard v${APP_VERSION} — ${APP_AUTHOR}`}
          >
            v{APP_VERSION}
          </span>
        </div>

        <nav className="navbar-nav" ref={dropdownRef} aria-label="Main" onKeyDown={(e) => { if (e.key === 'Escape') setOpenGroup(null); }}>
          {NAV_GROUPS.map(group => (
            <div key={group.label} className="nav-group">
              <button
                className={`nav-group-btn ${groupActive(group.paths) ? 'active' : ''} ${openGroup === group.label ? 'open' : ''}`}
                aria-haspopup="true"
                aria-expanded={openGroup === group.label}
                onClick={() => toggleGroup(group.label)}
              >
                <group.icon size={16} aria-hidden="true" />
                {group.label}
                <ChevronDown size={14} className="nav-caret" aria-hidden="true" />
              </button>
              {openGroup === group.label && (
                <div className="nav-dropdown">
                  <NavItems items={group.items} />
                </div>
              )}
            </div>
          ))}

          <span className="nav-divider" />

          <NavLink to="/settings" className={({ isActive }) => `nav-link ${isActive ? 'active' : ''}`}>
            <Settings size={16} aria-hidden="true" /> Settings
          </NavLink>
        </nav>

        <div className="navbar-status">
          {connect.configured ? <ConnectButton /> : <button
            className={`console-toggle-btn ${chatOpen ? 'active' : ''}`}
            onClick={() => { setChatOpen(o => !o); setChatDetached(false); }}
            title="Chat"
            aria-label="Chat"
            aria-pressed={chatOpen}
          >
            <MessageSquare size={16} aria-hidden="true" />
          </button>}
          <button
            className={`console-toggle-btn ${systemOpen ? 'active' : ''}`}
            onClick={() => { setSystemOpen(o => !o); setSystemDetached(false); }}
            title="System Console"
            aria-label="System Console"
            aria-pressed={systemOpen}
          >
            <SquareTerminal size={16} aria-hidden="true" />
          </button>
          {voiceEnabled && (
            <button
              className={`console-toggle-btn ${voiceOpen ? 'active' : ''}`}
              onClick={() => { setVoiceOpen(o => !o); setVoiceDetached(false); }}
              title="Voice Assistant"
              aria-label="Voice Assistant"
              aria-pressed={voiceOpen}
            >
              <Mic size={16} aria-hidden="true" />
            </button>
          )}
          <button
            className={`console-toggle-btn ${helpOpen ? 'active' : ''}`}
            onClick={() => setHelpOpen(h => !h)}
            title="Help (F1)"
            aria-label="Help"
            aria-pressed={helpOpen}
          >
            <CircleHelp size={16} aria-hidden="true" />
          </button>
          <span className="nav-divider" />
          <span className="device-count">{devices.length} devices</span>
          <span className={`conn-badge ${connected ? 'connected' : 'disconnected'}`} role="status"
            title={connected ? 'Live values are arriving from the PV web server' : 'No connection to the PV web server: values on screen are not live'}>
            {connected ? '● PVWS' : '○ PVWS offline'}
          </span>
          <button className="theme-toggle" onClick={onToggleTheme}
            title={theme === 'dark' ? 'Light theme' : 'Dark theme'} aria-label={theme === 'dark' ? 'Switch to the light theme' : 'Switch to the dark theme'}>
            {theme === 'dark' ? <Sun size={16} aria-hidden="true" /> : <Moon size={16} aria-hidden="true" />}
          </button>
          <UserMenu />
        </div>
      </header>

      <CertWarningBanner />
      {connect.configured && <Banners />}

      <div className="app-body">
        {isDashboard && (
          <Sidebar
            collapsed={!sidebarOpen}
            onToggle={() => setSidebarOpen((o) => !o)}
          />
        )}
        <main id="content" tabIndex={-1} className={`app-content ${isDashboard ? 'with-sidebar' : ''}`}>
          {children}
        </main>
        {connect.configured && connect.panel && location.pathname !== '/connect' && <ConnectPanel />}
      </div>

      {/* Console panels — docked at bottom or detached (floating) */}
      {chatOpen && !connect.configured && (
        <ChatConsole
          detached={chatDetached}
          onDetach={() => setChatDetached(true)}
          onClose={() => { setChatOpen(false); setChatDetached(false); }}
        />
      )}
      {systemOpen && (
        <SystemConsole
          detached={systemDetached}
          onDetach={() => setSystemDetached(true)}
          onClose={() => { setSystemOpen(false); setSystemDetached(false); }}
        />
      )}
      {voiceEnabled && voiceOpen && (
        <VoiceConsole
          detached={voiceDetached}
          onDetach={() => setVoiceDetached(true)}
          onClose={() => { setVoiceOpen(false); setVoiceDetached(false); }}
        />
      )}

      {/* Help panel overlay */}
      {helpOpen && <HelpPanel onClose={() => setHelpOpen(false)} />}

      <PageMenu pages={PAGES} />
    </div>
  );
}
