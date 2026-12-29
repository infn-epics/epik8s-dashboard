/**
 * Git platform API abstraction — supports GitLab and GitHub.
 *
 * Detects platform from the repository URL.  Uses personal access tokens (PAT)
 * for authentication.  Operations:
 *   - getFile: read a file from the repo
 *   - commitFile: create or update a file via a commit
 */

import { gitFetch } from './devProxy.js';

/**
 * Build a raw (unauthenticated) download URL for a file in a repository.
 * GitLab: https://{host}/{projectPath}/-/raw/{branch}/{filePath}
 * GitHub:  https://raw.githubusercontent.com/{projectPath}/{branch}/{filePath}
 */
function buildRawUrl(repoInfo, filePath, branch) {
  if (repoInfo.platform === 'github') {
    return `https://raw.githubusercontent.com/${repoInfo.projectPath}/${branch}/${filePath}`;
  }
  return `https://${repoInfo.host}/${repoInfo.projectPath}/-/raw/${branch}/${filePath}`;
}

/**
 * Fetch any file from a git repository.
 *
 * Strategy:
 *  1. If a token is provided, try the authenticated git API (supports private repos).
 *  2. Fall back to the public raw URL (works for public repos without a token).
 *
 * @param {Object} repoInfo - { platform, host, projectPath } from parseGitUrl()
 * @param {string} filePath  - repo-relative path, e.g. "deploy/values-softiocs.yaml"
 * @param {string} [branch='main']
 * @param {string|null} [token] - personal access token (optional for public repos)
 * @returns {Promise<string>} file content as a string
 */
export async function fetchFileFromGit(repoInfo, filePath, branch = 'main', token = null) {
  if (!repoInfo) throw new Error('No repository configured');

  if (token) {
    try {
      const { content } = await getFile(repoInfo, filePath, branch, token);
      return content;
    } catch (apiErr) {
      const msg = String(apiErr.message);
      // Auth failures are terminal — don't fall back to raw
      if (msg.includes('401') || msg.includes('403')) throw apiErr;
    }
  }

  // No token provided — try the REST API without authentication.
  // For public repos, the GitLab/GitHub REST API supports CORS from the browser
  // (unlike raw file URLs which have no CORS headers).
  try {
    const { content } = await getFile(repoInfo, filePath, branch, '');
    return content;
  } catch (apiErr) {
    const msg = String(apiErr.message);
    if (msg.includes('401') || msg.includes('403')) {
      throw new Error('Authentication required — please log in with a personal access token');
    }
    throw Object.assign(new Error(`Cannot fetch ${filePath} from repository: ${msg}`), { status: apiErr.status });
  }
}

/**
 * Parse a git clone URL into { platform, host, projectPath }.
 * Handles https://host/group/project.git and git@host:group/project.git
 */
export function parseGitUrl(giturl) {
  if (!giturl) return null;

  // HTTPS
  const httpsMatch = giturl.match(/^https?:\/\/([^/]+)\/(.+?)(?:\.git)?$/);
  if (httpsMatch) {
    const host = httpsMatch[1];
    const projectPath = httpsMatch[2];
    const platform = host.includes('github.com') ? 'github' : 'gitlab';
    return { platform, host, projectPath };
  }

  // SSH
  const sshMatch = giturl.match(/^git@([^:]+):(.+?)(?:\.git)?$/);
  if (sshMatch) {
    const host = sshMatch[1];
    const projectPath = sshMatch[2];
    const platform = host.includes('github.com') ? 'github' : 'gitlab';
    return { platform, host, projectPath };
  }

  return null;
}

/**
 * Read a file from the repository.
 * Returns { content (string), sha (GitHub) | blob_id (GitLab), encoding }.
 */
export async function getFile(repoInfo, filePath, branch, token) {
  if (repoInfo.platform === 'github') {
    return getFileGitHub(repoInfo, filePath, branch, token);
  }
  return getFileGitLab(repoInfo, filePath, branch, token);
}

/**
 * Check whether a repository file exists without requesting that file.
 *
 * This is useful for optional files: browsers log a failed file request as a
 * network error even when the caller handles the 404. Listing the existing
 * parent directory avoids that noisy request while preserving authentication
 * for private repositories.
 */
export async function gitFileExists(repoInfo, filePath, branch = 'main', token = null) {
  const slash = filePath.lastIndexOf('/');
  const names = await listGitFolder(repoInfo, slash >= 0 ? filePath.slice(0, slash) : '', branch, token);
  return names.includes(filePath.slice(slash + 1));
}

/** Names of the files in a folder of the repository; empty when the folder does not exist. */
export async function listGitFolder(repoInfo, folder, branch = 'main', token = null) {
  if (!repoInfo) throw new Error('No repository configured');
  const dirPath = folder.replace(/\/+$/, '');
  const headers = {};
  let url;
  if (repoInfo.platform === 'github') {
    url = `https://api.github.com/repos/${repoInfo.projectPath}/contents/${dirPath}?ref=${encodeURIComponent(branch)}`;
    headers.Accept = 'application/vnd.github.v3+json';
    if (token) headers.Authorization = `Bearer ${token}`;
  } else {
    const projectId = encodeURIComponent(repoInfo.projectPath);
    url = `https://${repoInfo.host}/api/v4/projects/${projectId}/repository/tree?path=${encodeURIComponent(dirPath)}&ref=${encodeURIComponent(branch)}&per_page=100`;
    if (token) headers['PRIVATE-TOKEN'] = token;
  }

  const resp = await gitFetch(url, { headers });
  if (resp.status === 404) return [];
  if (!resp.ok) throw Object.assign(new Error(`Git repository listing failed (${resp.status})`), { status: resp.status });
  const entries = await resp.json();
  if (!Array.isArray(entries)) return [];
  return entries.filter((e) => e.type === 'file' || e.type === 'blob').map((e) => e.name ?? e.path.slice(e.path.lastIndexOf('/') + 1));
}

/**
 * Commit a file (create or update) to the repository.
 * Returns the commit info from the API.
 */
export async function commitFile(repoInfo, filePath, branch, content, commitMessage, token, existingRef) {
  if (!token) {
    throw new Error('Authentication required — please log in with a personal access token');
  }
  if (repoInfo.platform === 'github') {
    return commitFileGitHub(repoInfo, filePath, branch, content, commitMessage, token, existingRef);
  }
  return commitFileGitLab(repoInfo, filePath, branch, content, commitMessage, token, existingRef);
}

/**
 * Commit multiple files in a single commit (or sequential commits for GitHub).
 * @param {Object} repoInfo - parsed git URL info
 * @param {{ path: string, content: string, ref?: string }[]} files - files to commit. With `ref` (the
 *   last_commit_id on GitLab, the sha on GitHub, from getFile) the host refuses to overwrite a newer version.
 * @param {string} branch
 * @param {string} commitMessage
 * @param {string} token - PAT
 */
export async function commitFiles(repoInfo, files, branch, commitMessage, token) {
  if (!token) {
    throw new Error('Authentication required — please log in with a personal access token');
  }
  if (repoInfo.platform === 'github') {
    return commitFilesGitHub(repoInfo, files, branch, commitMessage, token);
  }
  return commitFilesGitLab(repoInfo, files, branch, commitMessage, token);
}

/** Git hosts send file contents as base64 of the raw bytes: decode them as UTF-8, or "–" and "é" break. */
function decodeBase64(b64) {
  const bytes = Uint8Array.from(atob(b64.replace(/\s/g, '')), c => c.charCodeAt(0));
  return new TextDecoder().decode(bytes);
}

// ─── GitLab ────────────────────────────────────────────────────────────

async function getFileGitLab({ host, projectPath }, filePath, branch, token) {
  const projectId = encodeURIComponent(projectPath);
  const encodedPath = encodeURIComponent(filePath);
  const url = `https://${host}/api/v4/projects/${projectId}/repository/files/${encodedPath}?ref=${encodeURIComponent(branch)}`;
  const headers = {};
  if (token) headers['PRIVATE-TOKEN'] = token;
  const resp = await gitFetch(url, { headers });
  if (!resp.ok) {
    const text = await resp.text();
    throw Object.assign(new Error(`GitLab GET file failed (${resp.status}): ${text}`), { status: resp.status });
  }
  const data = await resp.json();
  const content = decodeBase64(data.content);
  return { content, blob_id: data.blob_id, last_commit_id: data.last_commit_id, encoding: data.encoding };
}

async function commitFileGitLab({ host, projectPath }, filePath, branch, content, commitMessage, token) {
  const projectId = encodeURIComponent(projectPath);
  const encodedPath = encodeURIComponent(filePath);
  const url = `https://${host}/api/v4/projects/${projectId}/repository/files/${encodedPath}`;

  // Determine if the file already exists — GitLab requires POST for create, PUT for update
  const checkResp = await gitFetch(`${url}?ref=${encodeURIComponent(branch)}`, {
    headers: { 'PRIVATE-TOKEN': token },
  });
  const method = checkResp.ok ? 'PUT' : 'POST';

  const resp = await gitFetch(url, {
    method,
    headers: {
      'PRIVATE-TOKEN': token,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      branch,
      content,
      commit_message: commitMessage,
      encoding: 'text',
    }),
  });
  if (!resp.ok) {
    const text = await resp.text();
    throw new Error(`GitLab commit failed (${resp.status}): ${text}`);
  }
  return resp.json();
}

// ─── GitHub ────────────────────────────────────────────────────────────

async function getFileGitHub({ projectPath }, filePath, branch, token) {
  const url = `https://api.github.com/repos/${projectPath}/contents/${filePath}?ref=${encodeURIComponent(branch)}`;
  const headers = { Accept: 'application/vnd.github.v3+json' };
  if (token) headers['Authorization'] = `Bearer ${token}`;
  const resp = await gitFetch(url, { headers });
  if (!resp.ok) {
    const text = await resp.text();
    throw Object.assign(new Error(`GitHub GET file failed (${resp.status}): ${text}`), { status: resp.status });
  }
  const data = await resp.json();
  const content = decodeBase64(data.content);
  return { content, sha: data.sha, encoding: data.encoding };
}

async function commitFileGitHub({ projectPath }, filePath, branch, content, commitMessage, token, existingRef) {
  const url = `https://api.github.com/repos/${projectPath}/contents/${filePath}`;
  const body = {
    message: commitMessage,
    content: btoa(unescape(encodeURIComponent(content))),
    branch,
  };
  // If updating an existing file, we need the sha
  if (existingRef) body.sha = existingRef;

  const resp = await gitFetch(url, {
    method: 'PUT',
    headers: {
      Authorization: `Bearer ${token}`,
      Accept: 'application/vnd.github.v3+json',
      'Content-Type': 'application/json',
    },
    body: JSON.stringify(body),
  });
  if (!resp.ok) {
    const text = await resp.text();
    throw new Error(`GitHub commit failed (${resp.status}): ${text}`);
  }
  return resp.json();
}

// ─── Multi-file commits ────────────────────────────────────────────────

/**
 * GitLab: commit multiple files in a single commit via the Commits API.
 */
async function commitFilesGitLab({ host, projectPath }, files, branch, commitMessage, token) {
  const projectId = encodeURIComponent(projectPath);
  const url = `https://${host}/api/v4/projects/${projectId}/repository/commits`;

  // Build actions array — check each file to decide create vs update
  const actions = [];
  for (const f of files) {
    const encodedPath = encodeURIComponent(f.path);
    const checkUrl = `https://${host}/api/v4/projects/${projectId}/repository/files/${encodedPath}?ref=${encodeURIComponent(branch)}`;
    const checkResp = await gitFetch(checkUrl, { headers: { 'PRIVATE-TOKEN': token } });
    actions.push({
      action: checkResp.ok ? 'update' : 'create',
      file_path: f.path,
      content: f.content,
      ...(f.ref && checkResp.ok ? { last_commit_id: f.ref } : {}),
    });
  }

  const resp = await gitFetch(url, {
    method: 'POST',
    headers: {
      'PRIVATE-TOKEN': token,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      branch,
      commit_message: commitMessage,
      actions,
    }),
  });
  if (!resp.ok) {
    const text = await resp.text();
    throw new Error(`GitLab multi-file commit failed (${resp.status}): ${text}`);
  }
  return resp.json();
}

/**
 * GitHub: commit files sequentially (GitHub Contents API doesn't support multi-file).
 */
async function commitFilesGitHub(repoInfo, files, branch, commitMessage, token) {
  let lastResult = null;
  for (const f of files) {
    // Check if file exists to get its sha
    let existingSha = null;
    try {
      const existing = await getFileGitHub(repoInfo, f.path, branch, token);
      existingSha = existing.sha;
    } catch { /* file does not exist  */ }
    lastResult = await commitFileGitHub(repoInfo, f.path, branch, f.content, commitMessage, token, f.ref || existingSha);
  }
  return lastResult;
}

// ─── Merge requests ────────────────────────────────────────────────────

async function gitJson(url, token, github, method = 'GET', body = undefined) {
  const resp = await gitFetch(url, {
    method,
    headers: {
      ...(github ? { Accept: 'application/vnd.github.v3+json', Authorization: `Bearer ${token}` } : { 'PRIVATE-TOKEN': token }),
      ...(body ? { 'Content-Type': 'application/json' } : {}),
    },
    ...(body ? { body: JSON.stringify(body) } : {}),
  });
  if (!resp.ok) {
    const text = await resp.text();
    throw Object.assign(new Error(`${github ? 'GitHub' : 'GitLab'} answered ${resp.status}: ${text.slice(0, 300)}`), { status: resp.status });
  }
  return resp.json();
}

/**
 * Put files on a new branch, in one commit where the host can, and open a merge request (pull request on
 * GitHub) for them. The base branch is never written to, and nothing is merged.
 * @param {{ path: string, content: string, exists?: boolean }[]} files  `exists` saves a lookup when the caller knows
 * @returns {{ url: string, branch: string }}
 */
export async function proposeFiles(repoInfo, { files, base, branch, title, description = '' }, token) {
  if (!repoInfo) throw new Error('No repository configured');
  if (!token) throw new Error('Authentication required');
  if (branch === base) throw new Error('The new branch must differ from the base branch');
  if (repoInfo.platform === 'github') {
    const api = `https://api.github.com/repos/${repoInfo.projectPath}`;
    const head = await gitJson(`${api}/git/ref/heads/${base}`, token, true);
    await gitJson(`${api}/git/refs`, token, true, 'POST', { ref: `refs/heads/${branch}`, sha: head.object.sha });
    await commitFilesGitHub(repoInfo, files.map(({ path, content }) => ({ path, content })), branch, title, token);
    const pr = await gitJson(`${api}/pulls`, token, true, 'POST', { title, body: description, head: branch, base });
    return { url: pr.html_url, branch };
  }
  const api = `https://${repoInfo.host}/api/v4/projects/${encodeURIComponent(repoInfo.projectPath)}`;
  const actions = [];
  for (const { path, content, exists } of files) {
    const known = exists ?? await gitFileExists(repoInfo, path, base, token);
    actions.push({ action: known ? 'update' : 'create', file_path: path, content });
  }
  await gitJson(`${api}/repository/commits`, token, false, 'POST', { branch, start_branch: base, commit_message: title, actions });
  const mr = await gitJson(`${api}/merge_requests`, token, false, 'POST', { source_branch: branch, target_branch: base, title, description, remove_source_branch: true });
  return { url: mr.web_url, branch };
}

/** The same for one file. */
export const proposeFile = (repoInfo, { path, content, exists, ...request }, token) => proposeFiles(repoInfo, { ...request, files: [{ path, content, ...(exists === undefined ? {} : { exists }) }] }, token);
