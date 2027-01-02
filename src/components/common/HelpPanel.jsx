import { useState, useEffect, useRef } from 'react';
import { useLocation } from 'react-router-dom';
import Icon from './Icon.jsx';

/* ── Help content keyed by route ── */
const HELP = {
  '/dashboard': {
    title: 'Dashboards',
    icon: 'chart',
    sections: [
      {
        heading: 'Overview',
        body: 'Create and manage custom dashboards with drag-and-drop widgets. Each dashboard is a named collection of resizable widget tiles arranged on a grid layout.',
      },
      {
        heading: 'Editing',
        body: 'Click the **Edit** toggle to enter edit mode. In edit mode you can:\n• Add widgets using the **＋ Widget** picker\n• Drag widgets to reposition them\n• Resize by pulling the bottom-right corner handle\n• Right-click a widget header for options (configure, delete)\n• Toggle **Essential / Detail** view mode per widget',
      },
      {
        heading: 'With AI',
        body: '• **New with AI**: say what you want to see and control; you see it with live values before saving, and the preview never writes\n• **Change with AI**: say what to change in the open dashboard, then save it as a new one or replace it\n• The model is chosen beside the request or in Settings, and remembered for you',
      },
      {
        heading: 'Managing dashboards',
        body: '• **Rename**: click the dashboard name in the sidebar and type a new name\n• **Import/Export**: use the sidebar footer buttons to save/load dashboard JSON files\n• **Multiple dashboards**: each beamline user can create multiple named dashboards; after login they are saved in your account and follow you to every browser. The line below the list says where they are saved\n• **Changed in two places**: when you change a dashboard in two browsers at once, both versions stay in the list',
      },
      {
        heading: 'Widgets',
        body: 'Widgets display live EPICS PV data. Each device type (motor, vacuum, power supply, BPM, LLRF, timing, …) has a dedicated widget with essential and detail views. Configure the PV prefix in the widget config panel.',
      },
    ],
  },
  '/cameras': {
    title: 'Cameras',
    icon: 'camera',
    sections: [
      {
        heading: 'Overview',
        body: 'View live camera streams in an adjustable N×M grid layout.',
      },
      {
        heading: 'Configuration',
        body: '• Click the settings button to open the settings panel\n• Adjust **Rows** and **Columns** to change the grid size\n• Each tile has a dropdown to select which camera to display\n• Camera list is loaded from devices that have `stream_enable: true` in the YAML configuration',
      },
      {
        heading: 'Global Capture',
        body: 'The toolbar provides batch capture controls for all displayed cameras simultaneously:\n• **Directory** — NFS path where TIFF images will be saved (e.g. `/nfs/data/run01/`)\n• **Images** — number of frames to capture (`TIFF1:NumCapture`)\n• **File #** — starting file number (`TIFF1:FileNumber`)\n• **Start Acquire** — writes to all cameras: sets the file path, creates the directory, then triggers `TIFF1:Capture`\n\nNote: each camera IOC must be subscribed (widget visible on screen) before writes can reach it via PVWS.',
      },
      {
        heading: 'Saved Configurations',
        body: 'Use **Save Local** to persist the current grid layout to browser storage. **Save Git** pushes the layout to the configured Git repository. Use **Sync Git** to pull the latest from the repository.',
      },
    ],
  },
  '/instrumentation': {
    title: 'Instrumentation',
    icon: 'wrench',
    sections: [
      {
        heading: 'Overview',
        body: 'Browse and monitor all configured devices with live PV data. Devices are presented as individual widgets grouped by family/zone.',
      },
      {
        heading: 'Layout modes',
        body: '• **Grid** (⊞): Full-size widget tiles in a draggable react-grid-layout. Supports both essential and detail view modes.\n• **Row** (☰): Compact horizontal strip — each device is rendered as a fixed-width card in essential view mode for a dense overview.',
      },
      {
        heading: 'Filtering',
        body: 'Use the search bar to filter devices by name, family, zone, or IOC prefix. The filter applies in real time to both layout modes.',
      },
      {
        heading: 'Editing',
        body: 'In edit mode you can:\n• Hide/show individual device widgets using the visibility toggles\n• Rearrange widgets in grid mode by dragging\n• Reset the layout to default positions',
      },
    ],
  },
  '/beamline': {
    title: 'Beamline',
    icon: 'science',
    sections: [
      {
        heading: 'Overview',
        body: 'The live state of every device, zone by zone. A device is in alarm when its main value is, or the state of its power supply; it is not connected when none of them answers. To control devices, sign in with an account that may write. Click a device for its values and controls.',
      },
      {
        heading: 'Zones',
        body: 'Zones are defined in the YAML configuration or auto-derived from device parameters. Choose one from the list, and filter by **In alarm** or **Not connected**. The address keeps what you chose, so it can be sent to someone.',
      },
      {
        heading: 'View modes',
        body: '• **Summary**: the state of each device\n• **Widgets**: the full controls of each device',
      },
    ],
  },
  '/layout': {
    title: 'Beamline Layout',
    icon: 'map',
    sections: [
      {
        heading: 'Overview',
        body: 'A graphical editor for creating schematic beamline layouts using React Flow. Devices are represented as draggable nodes with SVG glyphs colored by live alarm state.',
      },
      {
        heading: 'Editing',
        body: '• Drag devices from the palette on the left onto the canvas\n• Select a glyph type for each node\n• Group nodes into modules (parent containers)\n• Add drawing primitives: lines, rectangles, circles, arcs\n• Use the right-click context menu for copy, cut, paste, delete\n• Multi-select: Shift+click or box-select',
      },
      {
        heading: 'Keyboard shortcuts',
        body: '• **Ctrl+C** / **Ctrl+X** / **Ctrl+V**: Copy / Cut / Paste\n• **Delete** / **Backspace**: Delete selected\n• **Ctrl+Z**: Undo\n• **Ctrl+A**: Select all',
      },
      {
        heading: 'Multiple layouts',
        body: 'Create multiple named layouts. Switch between them using the layout dropdown. Each layout is stored separately and can be exported/imported.',
      },
    ],
  },
  '/opi': {
    title: 'Displays',
    icon: 'monitor',
    sections: [
      { heading: 'Overview', body: 'The Phoebus displays of this beamline, live in the browser. Pick one from the list, or start from the launcher (the house button). The star makes the open display your own launcher; click it again to go back to that of the beamline. Ctrl+click opens a display in a new tab.' },
      { heading: 'Writing', body: 'Displays open read-only. **Enable control** lets buttons and fields write, if your account has the role. Every write is logged with your name.' },
      { heading: 'Needs Phoebus', body: 'Some displays run scripts that only Phoebus can run. The warning in the toolbar lists the parts that do not work here. The rest is live.' },
      { heading: 'PV names', body: 'Right-click a widget to copy its PV name, or to write a logbook entry or a ticket about it.' },
    ],
  },
  '/opi/new': {
    title: 'New display with AI',
    icon: 'sparkles',
    sections: [
      { heading: 'Asking', body: 'Say what the display should show. Name devices, kinds (quadrupoles, vacuum gauges) or zones, or choose the devices from the list or from a beam path of your layout. Then ask for changes in the same way.' },
      { heading: 'Checking', body: 'The preview is live and never writes PVs. The checks cover PVs, files, macros and overlaps. **Changes** shows what differs from the version before; the arrows go back to earlier versions.' },
      { heading: 'Saving', body: '**Open merge request** puts the display on a new branch for review. It appears in the display list after someone merges it. **Download** gives you the `.bob` file for Phoebus.' },
    ],
  },
  '/k8s': {
    title: 'Kubernetes Operations',
    icon: 'cluster',
    sections: [
      {
        heading: 'Overview',
        body: 'Manage ArgoCD applications and Kubernetes resources (pods, services, deployments, statefulsets, configmaps, nodes) for the current namespace.',
      },
      {
        heading: 'Applications',
        body: '• **Sync**: trigger an ArgoCD sync to reconcile desired vs. live state\n• **Restart**: perform a rolling restart of the application pod\n• **Delete**: remove the ArgoCD application\n• Filter by name or labels using the search bar\n• Sort columns by clicking the header',
      },
      {
        heading: 'Pods & Deployments',
        body: '• View pod status, restarts, age\n• Delete individual pods\n• Scale deployments and statefulsets up/down\n• Restart deployments with a rolling update\n• **Logs**: stream live pod logs in the built-in terminal panel\n• **Exec / Attach**: open an interactive shell inside a running container',
      },
      {
        heading: 'Nodes',
        body: 'View cluster node status, roles, CPU/memory usage, and resource capacity.',
      },
    ],
  },
  '/ops/files': {
    title: 'File Browser',
    icon: 'folder',
    sections: [
      {
        heading: 'Overview',
        body: 'Browse the NFS filesystem exposed by the k8s-backend. Designed for viewing and downloading camera image directories saved by the areaDetector TIFF plugin.',
      },
      {
        heading: 'Root directory',
        body: 'The **Root** shown in the toolbar is the top-level directory you are allowed to navigate into. It defaults to `/nfs` and is persisted per-browser in local storage. Click **Edit** to change it. The backend restricts all access to the path configured via the `FILES_BASE_PATH` environment variable (default: `/nfs/data`).',
      },
      {
        heading: 'Navigation',
        body: '• Click a folder to enter it\n• Click **↑ Up** or the breadcrumb segments to go back\n• Click the home button to jump to the root\n• Type a path in the address bar and press **Enter** or **Go**\n• Click **↻** to refresh the current directory',
      },
      {
        heading: 'Files & Downloads',
        body: '• Click a TIFF file to preview it in the built-in viewer (decoded in-browser via utif)\n• Click any other file to download it directly\n• Click the **⬇** button next to a file to download it\n• Click **⬇ tar.gz** next to a folder (or the toolbar button) to download the entire directory as a compressed archive',
      },
      {
        heading: 'TIFF Viewer',
        body: 'Multi-page TIFF files (e.g. from areaDetector) are decoded client-side and rendered on an HTML canvas. Use the **⬇ Download** button inside the viewer to save the raw TIFF file.',
      },
    ],
  },
  '/tickets': {
    title: 'Tickets',
    icon: 'ticket',
    sections: [
      {
        heading: 'Overview',
        body: 'The tickets of this beamline\'s workspace in the knowledge hub. Where no knowledge hub is set up, the issues of the beamline\'s Git repository.',
      },
      {
        heading: 'Filtering',
        body: 'Filter by state (Open, Closed, All) and search by words in the title, key, person or label.',
      },
      {
        heading: 'Creating tickets',
        body: 'Right-click on any page and choose **Ticket**: it comes with a picture of the window and the device you clicked. **New ticket** on this page opens an empty one. Your name goes into the text. Git issues need a Personal Access Token (PAT) in Settings.',
      },
    ],
  },
  '/softioc': {
    title: 'Soft IOCs',
    icon: 'puzzle',
    sections: [
      {
        heading: 'What is listed',
        body: 'Everything the beamline repository declares, whatever way it is made:\n• **Logic boxes**: rules and expressions over PVs of other IOCs, such as soft interlocks (`softiocs:` in the values files)\n• **Device IOCs**: made with epik8s-pyioc, started with `pyioc-run`\n• **Procedures**: they wait, do their steps once when started, and end\n• **Scripts**: IOCs that run a program of their own\nThe mark beside each name says whether it runs, is paused, or keeps stopping.',
      },
      {
        heading: 'Logic',
        body: 'What a box reads, works out, and writes, with live values. In each condition the parts that are true now are underlined, so you see why an interlock acts or what is missing. A dashed line is a write to another IOC.',
      },
      {
        heading: 'Managing',
        body: '**Enable control** shows the buttons that pause, resume and clear it; every write is logged with your name. **Restart** and **Apply repository** need the role `ioc.control`.',
      },
      {
        heading: 'Try it',
        body: 'Runs the same rules on inputs that you set by hand, away from the beamline: no real PV is read or written. Needs the soft IOC workshop on the backend.',
      },
    ],
  },
  '/softioc/new': {
    title: 'New soft IOC or procedure',
    icon: 'puzzle',
    sections: [
      {
        heading: 'Describe it',
        body: 'Say what it should do: something that always watches, or a procedure that starts, does its steps and ends. Name the devices, or choose them from the list. The assistant asks what is missing, and writes a description; epik8s-pyioc generates the soft IOC from it.',
      },
      {
        heading: 'Read it and approve it',
        body: 'Nothing runs before you approve it. Read what it does, what it writes, and the limits. When you ask for a change, what is different is marked: also limits, conditions that are gone, and tests.',
      },
      {
        heading: 'Tests',
        body: 'After your approval the real soft IOC runs on simulated values, away from the beamline. If a test fails, you decide whether the assistant corrects it. A test changed until it passes proves nothing, so check the tests that changed.',
      },
      {
        heading: 'Try a procedure',
        body: '**Start** runs it on a simulated machine. **Rehearse** writes nothing and lists the writes it would make. **Step by step** waits for **Continue** before each step. Change a simulated value, such as the vacuum, to see how it stops and what it puts back.',
      },
      {
        heading: 'Using it',
        body: 'A logic box goes into the beamline repository with **Open merge request**, and starts when someone merges it. A device IOC is a project of its own: **Download** it, complete `driver.py` for your device, and build its image. A procedure can only be downloaded for now.',
      },
    ],
  },
  '/channels': {
    title: 'Channel Browser',
    icon: 'signal',
    sections: [
      {
        heading: 'Overview',
        body: 'Search and browse EPICS channels registered in the ChannelFinder service. Displays channel metadata and live PV values for the selected channel.',
      },
      {
        heading: 'Filtering',
        body: '• **Name**: wildcard pattern, e.g. `SPARC:*:STATUS`\n• **IOC**: filter by IOC name\n• **Zone**: filter by beamline zone\n• **Type** and **Family**: filter by device type or family\n• **Raw query**: free-form ChannelFinder query string\nResults are paginated (50 channels per page).',
      },
      {
        heading: 'Channel actions',
        body: 'Click a row to expand full property metadata. Right-click for the context menu:\n• Copy PV name to clipboard\n• View live PV value inline\n• Open PV history in Archiver trend plot',
      },
    ],
  },
  '/settings': {
    title: 'Settings',
    icon: 'settings',
    sections: [
      {
        heading: 'Data Sources',
        body: 'Configure the PVWS (Process Variable Web Socket) URL and Archiver Appliance URL. Defaults are loaded from the YAML configuration; you can override them here. Changes are saved to local storage.',
      },
      {
        heading: 'Authentication',
        body: 'Enter a Personal Access Token (PAT) for your Git provider (GitHub or GitLab). The PAT is required for:\n• Creating and managing tickets\n• ArgoCD sync/restart operations\n• Any write operations through the K8s backend',
      },
    ],
  },
};

/* ── General help (always shown) ── */
const GENERAL_HELP = {
  title: 'EPIK8s Dashboard',
  sections: [
    {
      heading: 'About',
      body: 'EPIK8s is a web-based control system dashboard for EPICS-based accelerator facilities running on Kubernetes. It provides real-time monitoring, device control, beamline visualization, and operational management.',
    },
    {
      heading: 'Right mouse button',
      body: 'On every page it offers a **Logbook entry** and a **Ticket**, each with a picture of the window as it is, and the actions of what you clicked. Text fields keep the menu of the browser; Shift + right-click shows it anywhere.',
    },
    {
      heading: 'Navigation',
      body: '• **Controls**: Dashboards, Beamline, Layout, Soft IOCs — device monitoring, visualization, and soft IOC management\n• **Monitor**: Cameras, Instrumentation, Channels — live data and channel browsing\n• **Ops**: Kubernetes, Tickets, Files — operational management and NFS file browsing\n• **Settings**: Data source configuration and authentication',
    },
    {
      heading: 'Configuration',
      body: 'The dashboard shows the configuration that is deployed. With a repository set in Settings, it reads it from there: every value file listed in `deploy/templates/epik8.yaml`, merged in that order. The YAML defines:\n• Beamline name, namespace, and Git repository\n• IOC definitions with device families and PV prefixes\n• Service endpoints (PVWS, Archiver, cameras)\n• Dashboard title and backend settings',
    },
    {
      heading: 'Chat & System Console',
      body: '• **Chat**: real-time messaging with all connected users. Supports broadcasts (play a sound alert), screenshots, and file attachments. When the backend keeps the chat, messages from before you joined are there too; the note at the top says for how long.\n• **System**: live event log of backend operations (sync, restart, delete, scale). Filter events by text.',
    },
    {
      heading: 'Keyboard shortcuts',
      body: '• **?** or **F1**: Toggle this help panel\n• **Escape**: Close help, close modals',
    },
  ],
};

/** Simple Markdown-like rendering: **bold**, `code`, \n• bullets */
function renderMarkdown(text) {
  const parts = [];
  let key = 0;
  // Split into lines first for bullet handling
  const lines = text.split('\n');
  for (let i = 0; i < lines.length; i++) {
    if (i > 0) parts.push(<br key={`br-${key++}`} />);
    const line = lines[i];
    // Parse inline formatting
    const tokens = line.split(/(\*\*[^*]+\*\*|`[^`]+`)/g);
    for (const tok of tokens) {
      if (tok.startsWith('**') && tok.endsWith('**')) {
        parts.push(<strong key={key++}>{tok.slice(2, -2)}</strong>);
      } else if (tok.startsWith('`') && tok.endsWith('`')) {
        parts.push(<code key={key++} className="help-code">{tok.slice(1, -1)}</code>);
      } else {
        parts.push(<span key={key++}>{tok}</span>);
      }
    }
  }
  return parts;
}

/**
 * HelpPanel — context-sensitive help overlay.
 *
 * Shows help for the current route, plus a general section.
 * Toggled by navbar ❓ button or keyboard shortcut.
 */
export default function HelpPanel({ onClose }) {
  const location = useLocation();
  const panelRef = useRef(null);
  const [tab, setTab] = useState('context'); // 'context' | 'general'

  const contextHelp = HELP[location.pathname] || null;

  // Close on Escape
  useEffect(() => {
    const handler = (e) => {
      if (e.key === 'Escape') onClose();
    };
    document.addEventListener('keydown', handler);
    return () => document.removeEventListener('keydown', handler);
  }, [onClose]);

  // Close on click outside
  useEffect(() => {
    const handler = (e) => {
      if (panelRef.current && !panelRef.current.contains(e.target)) onClose();
    };
    // Delay to avoid closing immediately from the toggle click
    const id = setTimeout(() => document.addEventListener('mousedown', handler), 50);
    return () => { clearTimeout(id); document.removeEventListener('mousedown', handler); };
  }, [onClose]);

  const activeHelp = tab === 'context' && contextHelp ? contextHelp : GENERAL_HELP;

  return (
    <div className="help-overlay">
      <div className="help-panel" ref={panelRef}>
        <div className="help-header">
          <div className="help-tabs">
            {contextHelp && (
              <button
                className={`help-tab ${tab === 'context' ? 'active' : ''}`}
                onClick={() => setTab('context')}
              >
                <Icon name={contextHelp.icon} /> {contextHelp.title}
              </button>
            )}
            <button
              className={`help-tab ${tab === 'general' ? 'active' : ''}`}
              onClick={() => setTab('general')}
            >
              <Icon name="book" /> General
            </button>
          </div>
          <button className="help-close" onClick={onClose} title="Close (Esc)"><Icon name="close" /></button>
        </div>

        <div className="help-body">
          {activeHelp.sections.map((sec, i) => (
            <section key={i} className="help-section">
              <h3 className="help-section-title">{sec.heading}</h3>
              <p className="help-section-body">{renderMarkdown(sec.body)}</p>
            </section>
          ))}
        </div>

        <div className="help-footer">
          <span className="help-hint">Press <kbd>Esc</kbd> to close</span>
        </div>
      </div>
    </div>
  );
}
