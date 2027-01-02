# EPIK8s Dashboard

[![License: MIT](https://img.shields.io/badge/License-MIT-yellow.svg)](LICENSE)

**Author:** Andrea Michelotti

A modular, configuration-driven React web application that provides a **Grafana-like experience** for creating and managing dashboards for EPICS-based particle accelerator systems. Supports both auto-generated views from YAML configuration and user-created custom dashboards with a pluggable widget system, plus a full graphical **Beamline Layout editor** powered by React Flow, a **SoftIOC Manager** for creating and deploying iocmng TaskBase soft IOCs, and a **Channel Browser** backed by ChannelFinder.

## Features

- **Dashboard CRUD** — Create, rename, duplicate, delete, and switch between multiple dashboards
- **Widget system** — 11+ pluggable widget types with self-describing property schemas
- **Widget picker** — Browse widget types by category or add from YAML-discovered devices
- **Widget config panel** — Edit widget properties via auto-generated form editors; replace widget type preserving compatible config
- **Frameless mode** — Widgets can hide their header/border for clean display-panel layouts
- **Multiple data sources** — Real-time EPICS PVs via PVWS WebSocket + historical data via Archiver Appliance REST
- **YAML-driven auto-discovery** — Loads `values.yaml` at runtime to discover all IOCs, devices, cameras, and zones
- **Multi-view application** — Custom Dashboards, Camera Array, Instrumentation, Beamline Overview, Beamline Layout, Soft IOCs, Channel Browser
- **Grafana-like UI** — Collapsible sidebar with dashboard list, toolbar, and grid editor
- **Drag & drop layout** — react-grid-layout powered grids with resize, collapse, detail modals
- **Personal accounts** — After login, dashboards, settings and assistant conversations are saved in the backend and follow you to every browser. Without login they stay in the browser. Export/import as JSON files either way
- **ARGUS Connect** — Channels, direct and group conversations, threads, files, search, and announcements that people confirm, shared by every beamline and with ARGUS Field
- **Chat history** — Where Connect is not configured, the beamline's own chat keeps its messages for people who join later
- **Dark/Light theme** — Toggle between themes; preference saved
- **Zone-based beamline view** — Devices grouped by zone with summary cards and expandable grids
- **Graphical Beamline Layout editor** — React Flow canvas with device glyphs, groups/modules, shapes, connections, schematic view, and real-time PV status coloring
- **Soft IOCs** — State, connections and live logic of soft IOCs and interlocks; new ones are described in words, generated with epik8s-pyioc and tested before a merge request
- **Logbook entry or ticket from any page** — Right-click: both come with a picture of the window and the device that was clicked. Tickets go to the beamline's workspace in the ARGUS Knowledge Hub
- **Channel Browser** — Paginated ChannelFinder search with metadata, live PV values, and Archiver integration

## Quick Start

```bash
npm install
npm run dev
```

Open http://localhost:5173. Place your `values.yaml` in `public/` or pass `?values=/path/to/values.yaml`.

## Views

| View | Route | Description |
|------|-------|-------------|
| **Dashboard** | `/dashboard` | User-created dashboards with widget editor (default) |
| Camera Array | `/cameras` | NxM grid of MJPEG camera streams with per-tile controls |
| Instrumentation | `/instrumentation` | All devices with search/filter and drag-drop layout |
| Beamline | `/beamline` | Live state of every device by zone, with filters for alarms and lost connections |
| **Displays** | `/opi` | Phoebus displays (`.bob`) of the beamline, live in the browser |
| **New dashboard with AI** | `/dashboard/ai` | Say what to see and control, see it live, save it as a dashboard |
| **New display with AI** | `/opi/new` | Describe a screen, see it live, open a merge request |
| **Beamline Layout** | `/layout` | Graphical beamline editor — device nodes, groups, connections, SVG glyphs |
| **Soft IOCs** | `/softioc` | See, manage and make soft IOCs and interlocks |
| Channel Browser | `/channels` | Paginated ChannelFinder search with live PV values and metadata |
| Kubernetes | `/k8s` | ArgoCD applications, pods, deployments, statefulsets, nodes |
| Tickets | `/tickets` | Tickets of the workspace in the knowledge hub, or GitHub / GitLab issues where no hub is set up |
| **Connect** | `/connect` | Channels, conversations and announcements; also a panel beside every page, or a window of its own (`/connect/window`) |
| Settings | `/settings` | Data source URLs and Git PAT configuration |

## Configuration of the beamline

A beamline may split its configuration over several value files. Which ones are deployed, and in which order they are
merged, is written in the Argo CD Application of its repository (`deploy/templates/*.yaml`, `valueFiles`); the dashboard
reads that list (`src/config/beamlineFiles.js`) instead of guessing from file names.

- **Pages** show what is deployed: the chart merges the files and serves the result as `/values.yaml`. With a repository set
  in Settings, or `?giturl=<url>&gitbranch=<branch>`, they read it from there, all deployed files merged.
- **Displays** (`/opi`) get the same files in the same order.
- **Editor** (`/beamline` → Editor) shows the IOCs and services of all files, and writes each back to the file it is in. Only the
  lines of the entry change: comments and layout stay (`src/config/editValues.js`). Every edit is read back, and refused if
  anything else would change. All changed files go into one commit, after a look at the differences. Committing with a
  Keycloak login needs the role `config.edit` and a backend with a Git token that may write.

## ARGUS Connect (`/connect`)

Connect is a service of its own, from the repository `argus-connect`. The dashboard shows it when
the beamline's configuration names it:

```yaml
epicsConfiguration:
  services:
    argusConnect:
      enabled: true
      url: https://argus-connect.example.org
```

- It needs the Keycloak login. The dashboard sends the person's access token to that address, and Connect decides by its
  roles and beamlines what they can read and write. The address cannot be given in the page's own address.
- Without this entry, or with `enabled: false`, the dashboard keeps its own chat. The history of that chat is not moved.
- **Right-click, Discuss in Connect** starts a message with a picture of the window and what was clicked. The Connect panel is
  left out of every picture, so that a private conversation does not end up in the logbook or a ticket.
- **The camera beside the message box** takes a picture of this page, or of a window, a tab or the whole screen that the browser
  asks to choose. It is shown before it is sent, and nothing is captured after that one picture. It needs https.
- **`@argus` in a message** makes ARGUS answer in its thread, where Connect has it (its `/v1/meta` says `argus`) and the person has
  the role `argus.use`. Everybody in the channel reads the answer, and under it what ARGUS looked at. A plot from the archiver is
  drawn in the message: point at it to read the values, make it larger, save them as CSV, or open the archiver.
- **Messages are Markdown**: `**bold**`, `*italic*`, `` `code` ``, lists, tables, quotes and blocks of code. HTML stays text, and
  pictures come only as attachments. The stars in the name of a PV stay where they are.
- **Events** of the machine are in the channel "<beamline> events", where Connect has a collector (its `/v1/meta` says `events`).
  Under Notifications, *What I am told of* chooses which of them call you, and which PVs you follow: each change, above or below a
  value, or in alarm. *Tell me when it changes* in the right-click menu of a PV begins there. When you set a PV from a page, the
  page tells Connect, so that whoever follows it reads who it was.
- **Open in its own window** is in the panel and on the page, for a second screen. The window has its own connection and stays
  when the dashboard is reloaded or closed. While it is connected it alone rings and notifies. Made narrow, it shows one thing
  at a time.
- A confirmed announcement says that a person has read it. It acknowledges no alarm: that is done in the alarm server.
- What is written without a network waits in the page and is sent once when it is back. It is lost if the page is closed first.

Messages are shown by the rules in `contracts/rendering.md` of argus-connect. The examples in `tests/fixtures/connect` are
copies of those in `contracts/fixtures`: copy them again when they change.

For development, `VITE_CONNECT_URL` and `VITE_OIDC_ISSUER` name the servers started by `python -m devtools.run` in
argus-connect.

## Displays (`/opi`)

Opens the beamline's Phoebus displays without Phoebus: macros, embedded displays, tabs, rules, actions, plots, `loc://`
and formula PVs. They are read by the backend from the beamline repository and its submodules.

- **Read-only until asked.** Writing needs **Enable control**, a backend with `PVWS_URL` and the `pv.write` role.
- **Launcher.** The home button opens `dashboard.launcher` from the values file, for example
  `launcher: opi/sparc-tools/SPARCbar.bob`; without it `Launcher.bob` in the display folder. With the star each person makes the
  open display their own launcher. The choice stays in the browser, and follows the person where the backend saves data (`DATA_DIR`).
- **Scripts.** Where the backend has a display engine (`OPI_ENGINE_URL`), Phoebus itself runs the unmodified display on the
  server, Python scripts included, and this page draws it (`src/opi/engine.js`). That is for reading. With control enabled, or
  without an engine, displays run in the browser, where Python does not: the common ones of `epik8s-opi` that build device lists have a
  native replacement (`src/opi/scripts.js`, `src/opi/devices.js`: keep it in step with `epik8sutil.py`). Anything else is
  listed under "needs Phoebus", with a link to DBWR when the beamline runs it.
- **Links.** `/opi?file=<path>&m.<MACRO>=<value>` opens a display directly.

### Making a dashboard with AI (`/dashboard/ai`)

**New with AI** beside the dashboards, or **Change with AI** on one that exists. Say in your own words what you want to see and
control; the assistant answers with a description (sections and items) and the page makes ordinary widgets from it. Devices and
PVs are checked against the beamline first, and what does not exist is sent back for correction, then left out. The preview
shows live values and never writes. The result is saved as a new dashboard, or in place of the original after a question, and
can be edited by hand like any other. Needs the backend's AI settings.

### The AI model

Settings → **AI model**, or the list beside any assistant and on the ARGUS page. It shows what the AI server offers now. One choice
holds for all assistants and is remembered per person; with an account it follows you to other browsers.

### Building a display with AI (`/opi/new`)

The model describes the screen as sections and items; the dashboard checks it and builds the `.bob` (`src/opi/ai/`).
It can only use devices, PVs and panels that exist, and its mistakes are sent back for correction up to twice. Every
button that writes asks first. The preview never writes PVs, and nothing is saved until you download the file or open a
merge request, which puts it in `dashboard/displays/`. A display made this way can be changed again later, unless it was
edited by hand or saved by Phoebus. Set-up: see [k8s-backend/README.md](k8s-backend/README.md#ai-assistants-displays-dashboards-soft-iocs-logbook-save--restore).

## Soft IOCs (`/softioc`)

Every soft IOC that the beamline repository declares, with its state:

| Kind | What it is |
|------|------------|
| **Logic box** | Rules and expressions over PVs of other IOCs, such as a soft interlock: an entry of `softiocs:` and its `config.yaml` |
| **Device IOC** | A project made with [epik8s-pyioc](https://github.com/infn-epics/epik8s-pyioc), started with `pyioc-run` |
| **Procedure** | A soft IOC with a start and an end, such as a scan: it waits, `START` runs its steps once, and it puts back what it moved |
| **Script** | An IOC that runs a program of its own |

For a logic box the page draws what it reads, works out and writes, with live values. The parts of a condition that are
true now are underlined, and PVs that do not answer are listed: the box then works with old values. **Enable control**
shows Pause, Resume and Clear (role `pv.write`); **Restart** and **Apply repository** need `ioc.control`.

### Making one with AI (`/softioc/new`)

1. Say what it should do. The assistant asks what is missing: which device, which limits, what must stop it.
2. The model writes a *description*: names, links, steps and expressions, never a program. epik8s-pyioc checks it, and
   errors and PVs that do not exist go back to the model.
3. Read the plan of a procedure, or the logic of a box, with everything it writes and the limits. **Nothing runs before
   you approve it.** What a later version changes is marked, also limits, conditions that are gone and tests.
4. epik8s-pyioc generates it and runs its tests on simulated values, cut off from the beamline. When a test fails you
   decide whether the assistant corrects it. A new plan needs a new approval; a corrected test alone does not.
5. **Try it** by hand. A procedure has the buttons its operator will have, a rehearsal that writes nothing, a run step by
   step, and a report of every write.
6. A logic box goes into the repository with a merge request. A device IOC is downloaded: its `driver.py` has to be
   completed for the device. A procedure can only be downloaded for now.

An existing logic box or procedure can be changed in the same way. Procedures need a workshop with epik8s-pyioc newer
than 0.4.0. They do not replace an interlock. Set-up: see
[k8s-backend/README.md](k8s-backend/README.md#soft-ioc-workshop).

## Right-click menu

The right mouse button opens the dashboard's own menu on every page and in the separate windows of widgets. It has the
actions of what was clicked, a **Logbook entry** and a **Ticket**. Text fields keep the browser's menu, and Shift +
right-click shows it anywhere. The picture is drawn from the page (`src/services/picture.js`); a camera image is in it only if the camera
server sends `Access-Control-Allow-Origin`, otherwise a box says that it is missing. Set-up: `k8s-backend/README.md`.

## Channel Browser (`/channels`)

Paginated search interface for the [ChannelFinder](https://channelfinder.readthedocs.io/) service.

- **Filters**: channel name (wildcard), IOC name, zone, device type, device family, or raw ChannelFinder query string
- **Results**: 50 channels per page with full property metadata on row expand
- **Live values**: click a channel to see its current PV value inline
- **Context menu**: right-click for copy PV name, live value display, or Archiver trend link
- **ChannelFinder URL**: auto-derived from `values.yaml` or overridable in Settings

## Widget Types

| Type | Category | Description |
|------|----------|-------------|
| `pv-display` | Generic | Single PV value display with severity coloring |
| `pv-control` | Generic | PV write control (slider, toggle, button, input) |
| `plot` | Generic | Archiver-based historical trend chart (canvas) |
| `table` | Generic | Multi-PV status table |
| `camera` | Devices | MJPEG stream with acquire/exposure/gain controls |
| `motor` | Devices | Position readback, move-to, stop, home, POI presets |
| `bpm` | Devices | Beam Position Monitor (X/Y + optional charge) |
| `vacuum` | Devices | Pressure display, valve control, alarm threshold |
| `power-supply` | Devices | Current/voltage read/set, on/off toggle |
| `charge-monitor` | Devices | Charge readback with sparkline trend |
| `generic-pv` | Devices | Fallback widget for any PV prefix |

All widget types support a `frameless` property (boolean, default `false`) to hide the widget header and border — useful for building OPI-style display panels.

## Dashboard JSON Format

Dashboards can be exported/imported as JSON files via the sidebar or toolbar import/export buttons. The format is:

```json
{
  "id": "dash-abc123",
  "name": "Injector Overview",
  "description": "optional description",
  "createdAt": "2025-01-01T00:00:00.000Z",
  "updatedAt": "2025-01-01T00:00:00.000Z",
  "widgets": [
    {
      "id": "w-1",
      "type": "motor",
      "config": {
        "title": "FP1 Horizontal",
        "pvPrefix": "EUAPS:FPRCK1:W:CTR:FP1-HMN-01",
        "min": 0,
        "max": 12,
        "precision": 4,
        "frameless": false
      },
      "layout": { "x": 0, "y": 0, "w": 3, "h": 4 }
    }
  ]
}
```

### Widget `layout` fields (react-grid-layout)

| Field | Type | Description |
|-------|------|-------------|
| `x` | integer | Column position (0–11, 12-column grid) |
| `y` | integer | Row position (in grid row units) |
| `w` | integer | Width in columns |
| `h` | integer | Height in row units |

See [public/example-dashboard.json](public/example-dashboard.json) for a complete example.

## Beam model import and export

At `/layout`, a layout can be exported as an Argus beam model (`argus.beam-model/2`, `*.beam.json`) and one can be
imported, with a preview of what will change. The beam model holds components, paths and connections. What only the
drawing needs (positions, colours, groups, labels) stays in the layout file, linked by component id. Version 1 models and
older layout files are read too. The code is in `src/beamModel/`.

## Beamline Layout JSON Format

Beamline layouts can be exported/imported at `/layout` using the toolbar import/export buttons. The format is:

```json
{
  "beamline": "SPARC",
  "layout": "layout name",
  "elements": [
    {
      "id": "grp-gun",
      "type": "group",
      "label": "GUN",
      "x": 10,
      "y": 10,
      "width": 220,
      "height": 240,
      "borderColor": "#ff6600",
      "dashed": true,
      "shape": "rect"
    },
    {
      "id": "gun-sol",
      "type": "device",
      "label": "GUNSOL",
      "glyphType": "solenoid",
      "x": 80,
      "y": 95,
      "parentId": "grp-gun"
    },
    {
      "id": "beam",
      "type": "shape-line",
      "label": "Beam",
      "x": 30,
      "y": 130,
      "width": 2300,
      "height": 4,
      "color": "#22c55e"
    },
    {
      "id": "lbl",
      "type": "annotation",
      "label": "Section A",
      "x": 100,
      "y": 20,
      "fontSize": 14,
      "bold": true,
      "color": "#aaa"
    }
  ],
  "connections": [
    { "from": "gun-block", "to": "gun-sol" }
  ]
}
```

### Element `type` values

| Type | Description |
|------|-------------|
| `device` | Device node with SVG glyph and optional PV link |
| `group` | Module/section container — children with `parentId` move with it |
| `annotation` | Text label or beam-pipe annotation |
| `shape-line` | Straight line (beam pipe, separator) |
| `shape-rect` | Rectangle (fill + stroke) |
| `shape-circle` | Circle |
| `shape-arc` | Arc / bend |

### Device node fields

| Field | Type | Description |
|-------|------|-------------|
| `id` | string | Unique element ID |
| `label` | string | Display label |
| `glyphType` | string | SVG glyph icon (see table below) |
| `x`, `y` | number | Canvas position in pixels. If `parentId` set, relative to parent group |
| `parentId` | string | ID of a `group` element — makes this element a child of that group |
| `width`, `height` | number | Override default node dimensions |
| `glyphSize` | number | Glyph icon size in px (default 36) |
| `showBorder` | boolean | Show/hide node border box (default true) |
| `rotation` | number | Rotation in degrees |
| `devices` | array | Linked devices: `[{ "id": "...", "name": "...", "pvPrefix": "...", "family": "..." }]` |
| `sublabel` | string | Secondary label shown below main label |

### Group fields

| Field | Type | Description |
|-------|------|-------------|
| `width`, `height` | number | Group container size in pixels |
| `borderColor` | string | CSS color for the border |
| `dashed` | boolean | Dashed border (default true) |
| `shape` | string | `rect` \| `rounded` \| `oval` |

### Available `glyphType` values

| glyphType | Category | Description |
|-----------|----------|-------------|
| `electron-gun` | source | Electron gun |
| `rf-cavity` | accelerator | RF accelerating cavity |
| `undulator` | accelerator | Undulator |
| `bunch-compressor` | accelerator | Bunch compressor |
| `modulator` | accelerator | Modulator |
| `quadrupole` | magnet | Quadrupole magnet |
| `dipole` | magnet | Dipole / bending magnet |
| `solenoid` | magnet | Solenoid |
| `corrector` | magnet | Steering corrector |
| `kicker` | magnet | Kicker |
| `bpm` | diagnostic | Beam Position Monitor |
| `bcm` | diagnostic | Beam Charge Monitor |
| `camera` | diagnostic | Camera / OTR screen |
| `screen` | diagnostic | Screen |
| `flag` | diagnostic | Flag / profile monitor |
| `faraday-cup` | diagnostic | Faraday cup |
| `wire-scanner` | diagnostic | Wire scanner |
| `ict` | diagnostic | ICT / FCT |
| `vacuum-valve` | vacuum | Vacuum valve / gate valve |
| `ion-pump` | vacuum | Ion pump |
| `turbo-pump` | vacuum | Turbo pump |
| `vacuum-gauge` | vacuum | Vacuum gauge |
| `beam-stop` | beamline | Beam stop |
| `shutter` | beamline | Shutter |
| `motor` | motion | Motor axis |
| `cooling` | infra | Cooling system |
| `io` | infra | I/O module |
| `mps` | infra | Machine Protection System |
| `synch` | infra | Timing / synchronization |

**Import note:** The `/layout` import handler also accepts Dashboard JSON (`widgets` array). Dashboard widgets are automatically converted to annotation nodes for quick visualization.

See [public/sparc-beamline-layout.json](public/sparc-beamline-layout.json) for a complete real-world example (SPARC beamline at LNF-INFN).

## Project Structure

```
src/
  App.jsx                            Main router + providers
  main.jsx                           Entry point
  index.css                          Global styles (dark/light theme)

  context/
    AppContext.jsx                    Config, devices, zones, PVWS + Archiver clients
    DashboardContext.jsx              Dashboard CRUD state management

  models/
    device.js                        Device normalization from YAML
    dashboard.js                     Dashboard/widget creation helpers

  services/
    pvws.js                          PVWS WebSocket client
    configLoader.js                  YAML config parser
    archiver.js                      EPICS Archiver Appliance REST client
    dashboardStorage.js              Dashboard localStorage + JSON export/import
    accountSync.js                   Keeps dashboards and settings equal to those in the person's account
    browserSettings.js               Which settings follow a person, and which never leave the browser
    softiocApi.js                    Soft IOC workshop and assistant

  hooks/
    usePv.js                         PV subscription hooks
    useArchiver.js                   Archiver data fetching hook
    useTheme.js                      Dark/light theme toggle
    useLayout.js                     Layout state for auto-generated views
    useGitFetch.js                   Git repo fetch hook

  widgets/
    registry.js                      Widget type definitions with property schemas
    WidgetFrame.jsx                  Universal widget container (drag/collapse/config/frameless)
    WidgetConfigPanel.jsx            Property editor + replace-type UI
    WidgetPicker.jsx                 Widget browse & add dialog
    types/
      PvDisplayWidget.jsx            Single PV display
      PvControlWidget.jsx            PV control (slider/toggle/button/input)
      CameraWidget.jsx               MJPEG camera stream
      MotorWidget.jsx                Motor control
      BPMWidget.jsx                  Beam Position Monitor
      VacuumWidget.jsx               Vacuum gauge/valve
      PowerSupplyWidget.jsx          Power supply control
      ChargeMonitorWidget.jsx        Charge monitor with trend
      PlotWidget.jsx                 Archiver-based canvas chart
      TableWidget.jsx                Multi-PV table
      GenericPVWidget.jsx            Generic PV fallback

  components/
    layout/
      AppShell.jsx                   Grafana-like shell (navbar + sidebar + content)
      Sidebar.jsx                    Dashboard list sidebar with import/export
      DashboardGrid.jsx              react-grid-layout wrapper
    views/
      DashboardView.jsx              Custom dashboard editor (auto-open config, replace type)
      CameraView.jsx                 NxM camera grid
      InstrumentationView.jsx        Filterable device dashboard
      BeamlineView.jsx               Zone-based beamline layout
      BeamlineLayout.jsx             React Flow graphical layout editor
      SoftIOCView.jsx                Soft IOCs: list, state, live logic
      SoftIOCBuilderView.jsx         Soft IOCs made with AI
    glyphs/
      DeviceGlyphs.jsx               SVG glyph components + GLYPH_TYPES registry
    common/
      PvControls.jsx                 PvDisplay, PvInput, PvSlider, StatusIndicator
      SearchFilter.jsx               Search/filter panel
```

## URL Parameters

| Param | Default | Description |
|---|---|---|
| `pvws` | `ws://<derived-host>/pvws/pv` | PVWS WebSocket endpoint |
| `archiver` | Auto-derived from namespace | Archiver Appliance REST URL |
| `values` | `/values.yaml` | Path to the YAML config |

## Data Sources

### PVWS (Real-time)
WebSocket connection to EPICS PVs via [pvws](https://github.com/ornl-epics/pvws). Values are read over it in real time.

With Keycloak login, writes go through the backend, which checks the role `pv.write` and logs each one with the user's name
(`src/services/pvWriter.js`, `k8s-backend/pv-write.js`). Controls are disabled for who has not signed in or may not write. Without
login, writes go over the WebSocket.

A device shows the worst state of the PVs that describe it: its main value and, for power supplies, also `STATE_RB`. It is
"not connected" when none of them answers (`src/models/deviceState.js`).

### Archiver Appliance (Historical)
REST client for [EPICS Archiver Appliance](https://slacmshanern.github.io/epicsarchiverap/). Fetch historical PV data for trend plots. Used by the Plot widget.

## Build for Production

```bash
npm run build
```

Output goes to `dist/`. Serve with any static file server (nginx, Apache, etc.).
