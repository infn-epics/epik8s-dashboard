import { BrowserRouter, Routes, Route, Navigate, useLocation } from 'react-router-dom';
import { Component, lazy, Suspense, useEffect } from 'react';
import { AppProvider, useApp } from './context/AppContext.jsx';
import { AuthProvider, useAuth } from './context/AuthContext.jsx';
import { AccountProvider } from './context/AccountContext.jsx';
import { ConnectProvider } from './context/ConnectContext.jsx';
import { WINDOW_PATH } from './services/connect/window.js';
import { DashboardProvider } from './context/DashboardContext.jsx';
import { useTheme } from './hooks/useTheme.js';
import AppShell from './components/layout/AppShell.jsx';
import { VoiceProvider } from './context/VoiceContext.jsx';
import { VoiceHighlightProvider } from './context/VoiceHighlightContext.jsx';
import { VoicePhaseProvider } from './context/VoicePhaseContext.jsx';
import SignInPrompt from './components/common/SignInPrompt.jsx';
import { useDialogs } from './components/ui/Dialogs.jsx';
import { onWriteProblem, writeProblemText } from './services/pvWriter.js';

// Each page is its own chunk, so that opening one does not load the others.
const DashboardView = lazy(() => import('./components/views/DashboardView.jsx'));
const CameraView = lazy(() => import('./components/views/CameraView.jsx'));
const InstrumentationView = lazy(() => import('./components/views/InstrumentationView.jsx'));
const BeamlineView = lazy(() => import('./components/views/BeamlineView.jsx'));
const BeamlineLayoutView = lazy(() => import('./components/views/BeamlineLayout.jsx'));
const OpiView = lazy(() => import('./components/views/OpiView.jsx'));
const DashboardBuilderView = lazy(() => import('./components/views/DashboardBuilderView.jsx'));
const OpiBuilderView = lazy(() => import('./components/views/OpiBuilderView.jsx'));
const SettingsView = lazy(() => import('./components/views/SettingsView.jsx'));
const TicketsView = lazy(() => import('./components/views/TicketsView.jsx'));
const K8sView = lazy(() => import('./components/views/K8sView.jsx'));
const ChannelBrowserView = lazy(() => import('./components/views/ChannelBrowserView.jsx'));
const SoftIOCView = lazy(() => import('./components/views/SoftIOCView.jsx'));
const SoftIOCBuilderView = lazy(() => import('./components/views/SoftIOCBuilderView.jsx'));
const OpsFilesView = lazy(() => import('./components/views/OpsFilesView.jsx'));
const OpsArchiverView = lazy(() => import('./components/views/OpsArchiverView.jsx'));
const ArgusView = lazy(() => import('./components/views/ArgusView.jsx'));
const MagnetArrayView = lazy(() => import('./components/views/magnets/MagnetArrayView.jsx'));
const LogbookView = lazy(() => import('./components/views/LogbookView.jsx'));
const SaveAndRestoreView = lazy(() => import('./components/views/magnets/SaveAndRestoreView.jsx'));
const ConnectView = lazy(() => import('./components/views/ConnectView.jsx'));
const ConnectWindow = lazy(() => import('./components/views/ConnectWindow.jsx'));
const MagnetPretuneView = lazy(() => import('./components/views/magnets/MagnetPretuneView.jsx'));
const MagnetSaveView = lazy(() => import('./components/views/magnets/MagnetSaveView.jsx'));
const MagnetRestoreView = lazy(() => import('./components/views/magnets/MagnetRestoreView.jsx'));

/** Top-level error boundary: catches crashes and shows a readable message. */
class AppErrorBoundary extends Component {
  constructor(props) {
    super(props);
    this.state = { error: null };
  }
  static getDerivedStateFromError(error) {
    return { error };
  }
  render() {
    if (this.state.error) {
      return (
        <div style={{ padding: '2rem', fontFamily: 'monospace', color: '#f87171', background: '#0f1117', minHeight: '100vh' }}>
          <h2 style={{ marginBottom: '1rem' }}>Application Error</h2>
          <pre style={{ whiteSpace: 'pre-wrap', fontSize: '0.85rem' }}>
            {this.state.error.message}
            {'\n\n'}
            {this.state.error.stack}
          </pre>
          <button
            style={{ marginTop: '1rem', padding: '8px 16px', cursor: 'pointer' }}
            onClick={() => { this.setState({ error: null }); window.location.reload(); }}
          >
            Reload
          </button>
        </div>
      );
    }
    return this.props.children;
  }
}

/** An address that changed: keep what follows the "?". */
function Moved({ to }) {
  return <Navigate to={{ pathname: to, search: useLocation().search }} replace />;
}

/** A page that lives on the backend: with login, it is for who has signed in. */
function Private({ to, children }) {
  const { oidc, isAuthenticated, authLoading } = useAuth();
  if (!oidc || isAuthenticated) return children;
  return authLoading ? <div className="app-loading"><div className="spinner" /></div> : <SignInPrompt to={to} />;
}

/** Says when a write did not reach the machine: the control that asked for it has no answer to show. */
function WriteProblems() {
  const { toast } = useDialogs();
  useEffect(() => onWriteProblem((failed) => toast(writeProblemText(failed), 'error')), [toast]);
  return null;
}

function AppRoutes() {
  const { loading, error, config, resetGitConfig, gitConfig } = useApp();
  const { theme, toggleTheme } = useTheme();
  const { pathname } = useLocation();

  if (loading) {
    return (
      <div className="app-loading">
        <div className="spinner" />
        <p>Loading configuration…</p>
      </div>
    );
  }

  if (error) {
    return (
      <div className="app-error">
        <h2>Configuration Error</h2>
        <p>{error}</p>
        <p>
          Make sure <code>values.yaml</code> is available in the public folder
          or specify <code>?values=/path/to/values.yaml</code>.
        </p>
        {gitConfig?.giturl && (
          <div style={{ marginTop: '1rem', display: 'flex', gap: '0.75rem', flexWrap: 'wrap' }}>
            <button
              style={{ padding: '8px 14px', cursor: 'pointer' }}
              onClick={resetGitConfig}
            >
              Use local values.yaml
            </button>
            <span style={{ opacity: 0.8 }}>
              Current git source: {gitConfig.giturl}
            </span>
            <span style={{ opacity: 0.8 }}>
              Config path: {gitConfig.valuesPath || '/values.yaml'}
            </span>
          </div>
        )}
      </div>
    );
  }

  if (pathname === WINDOW_PATH) {
    return (
      <AuthProvider giturl={config?.giturl}>
        <AccountProvider>
          <ConnectProvider>
            <Suspense fallback={<div className="app-loading"><div className="spinner" /></div>}><ConnectWindow /></Suspense>
          </ConnectProvider>
        </AccountProvider>
      </AuthProvider>
    );
  }

  return (
    <AuthProvider giturl={config?.giturl}>
      <WriteProblems />
      <AccountProvider>
      <ConnectProvider>
      <DashboardProvider>
          <VoiceProvider>
            <VoiceHighlightProvider>
              <VoicePhaseProvider>
                <AppShell theme={theme} onToggleTheme={toggleTheme}>
                  <Suspense fallback={<div className="app-loading"><div className="spinner" /></div>}>
                  <Routes>
                    <Route path="/dashboard" element={<DashboardView />} />
                    <Route path="/dashboard/ai" element={<Private to="make a dashboard with AI"><DashboardBuilderView /></Private>} />
                    <Route path="/cameras" element={<CameraView />} />
                    <Route path="/instrumentation" element={<InstrumentationView />} />
                    <Route path="/beamline" element={<BeamlineView />} />
                    <Route path="/layout" element={<BeamlineLayoutView />} />
                    <Route path="/opi" element={<Private to="open displays"><OpiView /></Private>} />
                    <Route path="/opi/new" element={<Private to="make a display"><OpiBuilderView /></Private>} />
                    <Route path="/settings" element={<SettingsView />} />
                    <Route path="/tickets" element={<Private to="read and open tickets"><TicketsView /></Private>} />
                    <Route path="/k8s" element={<Private to="see the services of the cluster"><K8sView /></Private>} />
                    <Route path="/channels" element={<ChannelBrowserView />} />
                    <Route path="/softioc" element={<SoftIOCView />} />
                    <Route path="/softioc/new" element={<Private to="make a soft IOC or a procedure"><SoftIOCBuilderView /></Private>} />
                    <Route path="/argus" element={<ArgusView />} />
                    <Route path="/ops/files" element={<Private to="browse files"><OpsFilesView /></Private>} />
                    <Route path="/ops/archiver" element={<OpsArchiverView />} />
                    <Route path="/tools/magnets/array" element={<MagnetArrayView />} />
                    <Route path="/tools/magnets/pretune" element={<MagnetPretuneView />} />
                    <Route path="/tools/magnets/save" element={<MagnetSaveView />} />
                    <Route path="/tools/magnets/restore" element={<MagnetRestoreView />} />
                    <Route path="/tools/magnets/save-dataset" element={<MagnetSaveView simple />} />
                    <Route path="/tools/magnets/load-dataset" element={<MagnetRestoreView simple />} />
                    <Route path="/tools/saverestore" element={<Private to="use Save & Restore"><SaveAndRestoreView /></Private>} />
                    <Route path="/tools/magnets/saveandrestore" element={<Moved to="/tools/saverestore" />} />
                    <Route path="/logbook" element={<Private to="read and write the logbook"><LogbookView /></Private>} />
                    <Route path="/connect" element={<ConnectView />} />
                    <Route path="*" element={<Navigate to="/dashboard" replace />} />
                  </Routes>
                  </Suspense>
                </AppShell>
              </VoicePhaseProvider>
            </VoiceHighlightProvider>
          </VoiceProvider>
      </DashboardProvider>
      </ConnectProvider>
      </AccountProvider>
    </AuthProvider>
  );
}

export default function App() {
  return (
    <AppErrorBoundary>
      <BrowserRouter>
        <AppProvider>
          <AppRoutes />
        </AppProvider>
      </BrowserRouter>
    </AppErrorBoundary>
  );
}
