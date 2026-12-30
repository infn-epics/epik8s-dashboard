import { useState } from 'react';
import { useApp } from '../../context/AppContext.jsx';
import { useAuth } from '../../context/AuthContext.jsx';
import { ROLES } from '../../services/auth.js';
import Icon from '../common/Icon.jsx';
import AccountSettings from '../common/AccountSettings.jsx';
import AiModelSettings from '../common/AiModelSettings.jsx';

/**
 * SettingsView — Application settings page.
 *
 * Sections:
 *  - Your account: what the backend saves for the logged-in person
 *  - AI model: used by ARGUS and the assistants
 *  - Beamline Repository: git URL as primary entry point
 *  - DataSources: PVWS and Archiver URL management
 *  - Authentication: PAT configuration for GitHub/GitLab
 */
export default function SettingsView() {
  const { dataSources, updateDataSources, resetDataSources, gitConfig, updateGitConfig, resetGitConfig } = useApp();
  const {
    user, provider, role, isAuthenticated, repoInfo,
    login, logout, authError, authLoading, oidc,
  } = useAuth();

  const [pvwsUrl, setPvwsUrl] = useState(dataSources.pvwsUrl);
  const [archiverUrl, setArchiverUrl] = useState(dataSources.archiverUrl);
  const [saved, setSaved] = useState(false);

  // Git URL config
  const [giturl, setGiturl] = useState(gitConfig?.giturl || '');
  const [gitbranch, setGitbranch] = useState(gitConfig?.gitbranch || 'main');
  const [gitValuesPath, setGitValuesPath] = useState(gitConfig?.valuesPath === '/values.yaml' ? '' : gitConfig?.valuesPath || '');
  const [gitSaved, setGitSaved] = useState(false);

  // PAT input
  const [patInput, setPatInput] = useState('');
  const [showPat, setShowPat] = useState(false);

  const isModified =
    pvwsUrl !== dataSources.pvwsUrl || archiverUrl !== dataSources.archiverUrl;
  const isOverridden =
    dataSources.pvwsUrl !== dataSources.pvwsDefault ||
    dataSources.archiverUrl !== dataSources.archiverDefault;

  const handleSave = () => {
    updateDataSources(pvwsUrl, archiverUrl);
    setSaved(true);
    setTimeout(() => setSaved(false), 2000);
  };

  const handleReset = () => {
    resetDataSources();
    setPvwsUrl(dataSources.pvwsDefault);
    setArchiverUrl(dataSources.archiverDefault);
    setSaved(true);
    setTimeout(() => setSaved(false), 2000);
  };

  const handleGitSave = () => {
    if (!giturl.trim()) return;
    updateGitConfig(giturl.trim(), gitbranch.trim() || 'main', null, gitValuesPath.trim() || '/values.yaml');
    setGitSaved(true); // page reloads so this is just a visual flash
  };

  const handleGitReset = () => {
    resetGitConfig();
    // page also reloads
  };

  return (
    <div className="settings-view">
      <h2 className="settings-heading"><Icon name="settings" /> Settings</h2>

      <AccountSettings />
      <AiModelSettings />

      {/* Beamline Repository */}
      <section className="settings-section">
        <h3 className="settings-section-title"><Icon name="git" /> Beamline Repository</h3>
        <p className="settings-section-desc">
          Normally the dashboard shows the configuration that is deployed. Name a repository here to read it from there instead,
          for example to look at another branch. All value files that the repository deploys are found and merged by themselves.
        </p>
        <div className="settings-field">
          <label className="settings-label" htmlFor="git-url">Repository URL</label>
          <input
            id="git-url"
            className="settings-input"
            type="text"
            value={giturl}
            onChange={(e) => setGiturl(e.target.value)}
            placeholder="https://gitlab.example.com/beamline/epik8-mybeamline.git"
          />
          <span className="settings-hint">
            Supports https://github.com/… and https://gitlab.../… URLs.
            Public repos work without a token; private repos require the PAT below.
          </span>
        </div>
        <div className="settings-field">
          <label className="settings-label" htmlFor="git-branch">Branch</label>
          <input
            id="git-branch"
            className="settings-input"
            type="text"
            value={gitbranch}
            onChange={(e) => setGitbranch(e.target.value)}
            placeholder="main"
            style={{ maxWidth: 180 }}
          />
        </div>
        <div className="settings-field">
          <label className="settings-label" htmlFor="git-values-path">Configuration file (optional)</label>
          <input
            id="git-values-path"
            className="settings-input"
            type="text"
            value={gitValuesPath}
            onChange={(e) => setGitValuesPath(e.target.value)}
            placeholder="found automatically"
          />
          <span className="settings-hint">
            Only to read a single file, for example <code>deploy/values-linac.yaml</code>.
          </span>
        </div>
        <div className="settings-actions">
          <button
            className="settings-btn settings-btn--primary"
            onClick={handleGitSave}
            disabled={!giturl.trim()}
          >
            Save &amp; Reload
          </button>
          {gitConfig?.giturl && (
            <button className="settings-btn" onClick={handleGitReset}>
              Clear (use the deployed configuration)
            </button>
          )}
          {gitSaved && <span className="settings-saved">Reloading…</span>}
        </div>
      </section>

      {/* DataSources Section */}
      <section className="settings-section">
        <h3 className="settings-section-title">Data Sources</h3>
        <p className="settings-section-desc">
          Configure connections to PVWS (Process Variable Web Socket) and the EPICS Archiver Appliance.
          Defaults are loaded from the YAML configuration file.
        </p>

        <div className="settings-field">
          <label className="settings-label" htmlFor="ds-pvws">PVWS URL</label>
          <input
            id="ds-pvws"
            className="settings-input"
            type="text"
            value={pvwsUrl}
            onChange={(e) => setPvwsUrl(e.target.value)}
            placeholder="ws://host/pvws/pv"
          />
          {dataSources.pvwsDefault && (
            <span className="settings-hint">Default: {dataSources.pvwsDefault}</span>
          )}
        </div>

        <div className="settings-field">
          <label className="settings-label" htmlFor="ds-archiver">Archiver URL</label>
          <input
            id="ds-archiver"
            className="settings-input"
            type="text"
            value={archiverUrl}
            onChange={(e) => setArchiverUrl(e.target.value)}
            placeholder="http://host (optional)"
          />
          {dataSources.archiverDefault && (
            <span className="settings-hint">Default: {dataSources.archiverDefault}</span>
          )}
        </div>

        <div className="settings-actions">
          <button
            className="settings-btn settings-btn--primary"
            onClick={handleSave}
            disabled={!isModified}
          >
            Save &amp; Reconnect
          </button>
          <button
            className="settings-btn"
            onClick={handleReset}
            disabled={!isOverridden}
            title="Restore URLs from YAML configuration"
          >
            Reset to Defaults
          </button>
          {saved && <span className="settings-saved"><Icon name="check" /> Saved</span>}
        </div>
      </section>

      {/* Authentication Section */}
      <section className="settings-section">
        <h3 className="settings-section-title"><Icon name="key" /> Authentication</h3>
        <p className="settings-section-desc">
          {oidc
            ? 'Sign in with your EPIK8s account (Keycloak). Your roles and beamlines decide what you can do; Git access is handled by the backend.'
            : 'Provide a Personal Access Token (PAT) for your git platform to enable configuration editing, ticket creation, and role-based access.'}
          {!oidc && repoInfo && (
            <> Repository: <strong>{repoInfo.platform === 'github' ? <><Icon name="git" /> GitHub</> : <><Icon name="git" /> GitLab</>}</strong> — <code>{repoInfo.projectPath}</code> on <code>{repoInfo.host}</code></>
          )}
        </p>

        {/* Current auth status */}
        {isAuthenticated ? (
          <div className="settings-auth-status">
            <div className="settings-auth-user">
              {user.avatarUrl && <img src={user.avatarUrl} alt={user.login} className="settings-auth-avatar" />}
              <div className="settings-auth-info">
                <span className="settings-auth-name">{user.name}</span>
                <span className="settings-auth-login">
                  {provider === 'keycloak' ? <Icon name="lock" /> : provider === 'github' ? <Icon name="git" /> : <Icon name="git" />} @{user.login}
                  {user.beamlines?.length > 0 && <> — beamlines: {user.beamlines.join(', ')}</>}
                </span>
                <span className="settings-auth-role" style={{ color: ROLES[role]?.color }}>
                  Role: {ROLES[role]?.label} — {ROLES[role]?.description}
                </span>
              </div>
            </div>
            <button className="settings-btn" onClick={logout}><Icon name="logout" /> Logout</button>
          </div>
        ) : (
          <div className="settings-auth-status">
            <span className="settings-auth-anon">Not authenticated — using viewer mode</span>
          </div>
        )}

        {/* Keycloak login (replaces the PAT form) */}
        {!isAuthenticated && oidc && (
          <div className="settings-field" style={{ marginTop: 12 }}>
            <button className="settings-btn settings-btn--primary" onClick={() => login()} disabled={authLoading}>
              {authLoading ? '⟳ Signing in…' : <><Icon name="lock" /> Sign in with Keycloak</>}
            </button>
          </div>
        )}

        {/* PAT login form (when not authenticated) */}
        {!isAuthenticated && !oidc && (
          <div className="settings-field" style={{ marginTop: 12 }}>
            <label className="settings-label" htmlFor="auth-pat">
              {repoInfo?.platform === 'github' ? 'GitHub' : 'GitLab'} Personal Access Token
            </label>
            <div style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
              <input
                id="auth-pat"
                className="settings-input"
                type={showPat ? 'text' : 'password'}
                value={patInput}
                onChange={e => setPatInput(e.target.value)}
                placeholder={repoInfo?.platform === 'github' ? 'ghp_...' : 'glpat-...'}
                onKeyDown={e => { if (e.key === 'Enter' && patInput.trim()) login(patInput.trim()); }}
              />
              <button className="settings-btn" onClick={() => setShowPat(s => !s)} title="Toggle visibility">
                {showPat ? <Icon name="hide" /> : <Icon name="show" />}
              </button>
              <button
                className="settings-btn settings-btn--primary"
                onClick={() => login(patInput.trim())}
                disabled={!patInput.trim() || authLoading}
              >
                {authLoading ? '⟳ Validating…' : <><Icon name="key" /> Login</>}
              </button>
            </div>
            <span className="settings-hint">
              {repoInfo?.platform === 'github'
                ? 'Create a PAT at github.com → Settings → Developer settings → Personal access tokens (scopes: repo)'
                : `Create a PAT at ${repoInfo?.host || 'gitlab'} → Preferences → Access Tokens (scopes: api, read_api)`}
            </span>
          </div>
        )}
        {authError && <div className="settings-auth-error">{authError}</div>}
      </section>
    </div>
  );
}
