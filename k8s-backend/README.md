# EPIK8s Backend

Kubernetes & ArgoCD API proxy for the EPIK8s Dashboard.  
Runs inside the beamline namespace and uses an in-cluster ServiceAccount to proxy requests.

## Endpoints

| Method | Path | Description |
|--------|------|-------------|
| GET | `/healthz` | Health check |
| GET | `/api/v1/namespace` | Namespace info (status, pod/service count) |
| GET | `/api/v1/applications` | List ArgoCD applications (filtered by project) |
| GET | `/api/v1/applications/:name` | Get single ArgoCD application |
| POST | `/api/v1/applications/:name/sync` | Trigger ArgoCD sync |
| POST | `/api/v1/applications/:name/restart` | Rolling restart of app deployments |
| DELETE | `/api/v1/applications/:name` | Delete ArgoCD application |
| GET | `/api/v1/pods` | List pods in namespace |
| GET | `/api/v1/pods/:name/logs` | Pod logs (`?container=&tailLines=200`) |
| DELETE | `/api/v1/pods/:name` | Delete a pod |
| GET | `/api/v1/services` | List services |
| GET | `/api/v1/configmaps` | List config maps |
| GET | `/api/v1/deployments` | List deployments |
| POST | `/api/v1/deployments/:name/scale` | Scale deployment (`{"replicas": N}`) |
| GET | `/api/v1/statefulsets` | List stateful sets |
| GET | `/api/v1/opi/tree` | Display files (`.bob`) of the beamline, submodules included |
| GET | `/api/v1/opi/file` | One display, image or values file (`?path=`) |
| GET | `/api/v1/pv/write` | Whether displays may write PVs, and why not |
| POST | `/api/v1/pv/write` | Write one PV (`{"pv": …, "value": …}`); needs the `pv.write` role |
| GET | `/api/v1/opi/engine` | Whether displays can run on the server with their Python scripts |
| POST | `/api/v1/opi/engine/session`, `…/act` | An open display as JSON lines, and clicks on it; needs `pv.read` |
| GET | `/api/v1/opi/ai` | Whether displays can be drafted with AI, and the models offered |
| POST | `/api/v1/opi/ai` | Draft or change a display; needs the `config.edit` role. Answers in JSON lines |
| GET | `/api/v1/softioc` | Whether the soft IOC workshop and its assistant are available |
| POST | `/api/v1/softioc/check` | Check a description or a `config.yaml`; answers with the errors or the generated files |
| POST | `/api/v1/softioc/bench`, `/act`, `/ai` | Run one on simulated inputs, set them, one turn of the conversation that drafts one (questions or a description); need the `config.edit` role |
| GET | `/api/v1/me` | Whether this backend saves data, and the list of what the logged-in person saved |
| GET, PUT, DELETE | `/api/v1/me/:kind/:id` | One saved item. Kinds: `dashboards`, `settings`, `chats`. A PUT is `{"data": …, "rev": …}` and answers 409 when another version was saved since `rev` |
| DELETE | `/api/v1/me` | Delete everything the logged-in person saved |
| GET | `/api/v1/chat/files/:id` | An attachment of an older chat message |

## Environment Variables

| Variable | Default | Description |
|----------|---------|-------------|
| `PORT` | `3001` | Listen port |
| `NAMESPACE` | auto-detected | Target K8s namespace |
| `ARGOCD_URL` | `https://argocd-server.argocd.svc` | ArgoCD server URL |
| `ARGOCD_TOKEN` | SA token | ArgoCD API bearer token |
| `ALLOWED_ORIGINS` | `*` | Comma-separated CORS origins |
| `NODE_TLS_REJECT_UNAUTHORIZED` | `1` | Set to `0` for self-signed ArgoCD certs |

### Displays

| Variable | Default | Description |
|----------|---------|-------------|
| `OPI_DIR` | — | Checkout of the beamline repository, submodules included. Without it the files are read from Git |
| `OPI_PATH` | `opi` | Folder of the displays in that repository. `dashboard/displays` is always served too |
| `GIT_REPO_URL`, `GIT_REVISION`, `GIT_TOKEN` | — | The beamline repository, when `OPI_DIR` is not set |
| `OPI_SUBMODULE_ALLOW` | `github.com/infn-epics,baltig.infn.it` | Hosts or groups whose submodules may be read |
| `OPI_SUBMODULE_TOKEN` | — | `host=token` pairs, comma-separated, for private submodules |

### PV writes

Off until `PVWS_URL` is set. Every write is logged with the user's name.

| Variable | Default | Description |
|----------|---------|-------------|
| `PVWS_URL` | — | `ws(s)://<host>/pvws/pv` of a PVWS with `PV_WRITE_SUPPORT=true`, best one that only the backend can reach |
| `PV_WRITE_PREFIXES` | any | Comma-separated PV prefixes that may be written |
| `PV_WRITE_WITHOUT_LOGIN` | `false` | `true` accepts writes while `OIDC_ISSUER` is unset. Anyone who reaches the backend can then write |

`POST /api/v1/pv/write` needs the role `pv.write`. It takes `{ "pv", "value" }`, or `{ "writes": [{ "pv", "value" }, …] }` for up to
500 at once. If one of them is not allowed, none is written. Writes to the same device keep their order, and a device that
does not answer holds up only itself. The answer names those that failed: `{ "ok": false, "failed": [{ "pv", "error" }] }`.

With login, every control of the dashboard writes this way, so the backend needs `PVWS_URL`. Without login the page writes over its own PVWS
connection. This does not protect the PV server itself: whoever reaches a PVWS with `PV_WRITE_SUPPORT=true` can write
without the dashboard. To close that, give the browsers a read-only PVWS and the backend a writable one that only it can reach.

### Saved dashboards, settings and chats

Off until `DATA_DIR` is set and the login is on. Every person reads and changes only their own items: whose they are comes from
the verified token. Any member of the beamline may save; no write role is needed. The chat keeps its last 500 messages and up
to 200 MB of attachments, and with login the sender's name comes from the token.

| Variable | Default | Description |
|----------|---------|-------------|
| `DATA_DIR` | — | Folder on a persistent volume, writable by user 1001 |
| `CHAT_KEEP_DAYS` | `30` | How long chat messages are kept. `0` keeps none |
| `DATA_WITHOUT_LOGIN` | `false` | `true` saves while `OIDC_ISSUER` is unset. Everybody then shares one account |

The data is in `DATA_DIR/.epik8s-dashboard`: `users/<Keycloak user id>/` holds one JSON file per item, `chat/` the chat. The
Files page never shows a folder with that name, so `DATA_DIR` may be on a share that people can browse there. Whoever can
mount the share itself can read the files. Run one replica: the chat and the check for simultaneous changes work within
one process.

### Displays with Python scripts
Off until both are set. The engine runs Phoebus without windows, one process per user, and cannot write PVs. It trusts the user
name this backend sends, so it must not be reachable from anywhere else.

| Variable | Default | |
|---|---|---|
| `OPI_ENGINE_URL` | — | `http://<engine service>:8790` |
| `OPI_ENGINE_KEY` | — | Secret shared with the engine, its `ENGINE_KEY` |
| `OPI_ENGINE_WITHOUT_LOGIN` | `false` | `true` allows it while login is off; everybody is then one user |

### AI assistants (displays, dashboards, soft IOCs, logbook, Save & Restore)

Off until `AI_BASE_URL` is set. The models on offer are the chat models the gateway serves at that moment (its `/models`
list, read at most once a minute); each person's choice is remembered by the dashboard and the default answers when it is gone. The key stays in this service. Names of devices and PVs, and the user's
request, are sent to the gateway; PV values are not.

| Variable | Default | Description |
|----------|---------|-------------|
| `AI_BASE_URL` | — | OpenAI-compatible endpoint, e.g. `https://gateway.example/v1` |
| `AI_API_KEY` | — | Its key, from a Kubernetes secret |
| `AI_MODEL` | first of the list | Model for whoever has not chosen one |
| `AI_MODELS` | all chat models | Comma-separated models to offer, among those served |
| `AI_TIMEOUT_S` | `240` | Longest wait for one answer |
| `AI_WITHOUT_LOGIN` | `false` | `true` accepts requests while `OIDC_ISSUER` is unset |

To compare models on displays that already exist, run this from the dashboard folder:

```bash
AI_BASE_URL=https://gateway.example/v1 AI_API_KEY=... \
  node scripts/score-ai-models.mjs --site ../my-beamline --cases 8 model-a model-b
```

### Soft IOC workshop

Soft IOCs are checked, generated and tried out by the workshop of
[epik8s-pyioc](https://github.com/infn-epics/epik8s-pyioc#the-workshop), a separate service. It needs no access to the
control system or to Kubernetes: a network policy that lets it accept connections from this backend and open none is
right for it. Procedures need epik8s-pyioc newer than 0.4.0
in it. The assistant uses the `AI_*` settings above; without them descriptions can still be written by hand.

| Variable | Default | Description |
|---|---|---|
| `PYIOC_WORKSHOP_URL` | — | `http://<workshop service>:8791`; turns it on |
| `PYIOC_WORKSHOP_KEY` | — | The workshop's `WORKSHOP_KEY`; keep it in a Secret |
| `PYIOC_WORKSHOP_WITHOUT_LOGIN` | `false` | Allow it while `OIDC_ISSUER` is unset; everybody is then one user |

## Local Development

```bash
cd k8s-backend
npm install
# Point to a local or port-forwarded cluster
export KUBECONFIG=~/.kube/config
export NAMESPACE=sparc
export ARGOCD_URL=https://localhost:8443
npm run dev
```

## Build & Push Image

```bash
docker build -t your-registry/epik8s-backend:latest .
docker push your-registry/epik8s-backend:latest
```

## Deploy to Kubernetes

All manifests are in the `k8s/` directory. Apply them to the beamline namespace:

```bash
NAMESPACE=sparc

# Edit k8s/ingress.yaml to set the correct host
# Edit k8s/deployment.yaml to set the correct image

kubectl apply -n $NAMESPACE -f k8s/rbac.yaml
kubectl apply -n $NAMESPACE -f k8s/configmap.yaml
kubectl apply -n $NAMESPACE -f k8s/pvc.yaml
kubectl apply -n $NAMESPACE -f k8s/deployment.yaml
kubectl apply -n $NAMESPACE -f k8s/service.yaml
kubectl apply -n $NAMESPACE -f k8s/ingress.yaml
```

### ArgoCD Token (optional)

If the ServiceAccount doesn't have ArgoCD access, create a secret with an ArgoCD API token:

```bash
kubectl create secret generic epik8s-backend-secret \
  --from-literal=argocd-token=YOUR_TOKEN \
  -n $NAMESPACE
```

### Secrets for displays and AI (optional)

```bash
kubectl create secret generic epik8s-backend-secret \
  --from-literal=git-token=YOUR_TOKEN \
  --from-literal=ai-api-key=YOUR_KEY \
  -n $NAMESPACE
```

## Architecture

```
Dashboard (browser)
    │
    ▼
epik8s-backend (this service, in beamline namespace)
    │
    ├──► K8s API (via ServiceAccount + in-cluster config)
    │     pods, services, deployments, statefulsets, configmaps, logs
    │
    ├──► ArgoCD API (argocd-server.argocd.svc)
    │     applications: list, sync, restart, delete
    │
    ├──► Git host: display files, beamline repository
    ├──► PVWS: PV writes from displays, after the role check
    ├──► AI gateway: display drafts
    └──► DATA_DIR: saved dashboards, settings and chats
```

## Logbook and Save & Restore

People sign in to the dashboard only. The backend checks their role and beamline, then calls Olog
(`logbook.js`) and Save & Restore (`saverestore.js`) with an account of its own, which never reaches the
browser. Both services therefore show that account as the author; the person's name from the login closes the
text of each entry and the description of each snapshot, and each action is in the backend's log.

| Variable | Meaning |
|---|---|
| `OLOG_URL`, `OLOG_USERNAME`, `OLOG_PASSWORD` | turn the logbook on, e.g. `http://olog.<ns>.svc:8080/Olog` |
| `SAVERESTORE_URL`, `SAVERESTORE_USERNAME`, `SAVERESTORE_PASSWORD` | turn Save & Restore on, e.g. `http://saveandrestore.<ns>.svc/save-restore` |
| `OLOG_WITHOUT_LOGIN`, `SAVERESTORE_WITHOUT_LOGIN` | `true` to allow them while `OIDC_ISSUER` is unset (tests only) |

| Action | Role |
|---|---|
| Read the logbook | `logbook.read` |
| Write, reply, ask the logbook assistant | `logbook.write` |
| Browse snapshots, compare them with the machine | `pv.read` |
| Take, edit, import and delete snapshots and configurations | `config.edit` |
| Restore values to the machine, with the snapshot of the present values it takes first | `pv.write` |

A restore names PVs, never values: those come from the stored snapshot. The Save & Restore service does not wait
for a PV to take its value and can report success for a write that got lost, so the backend reads all values back
and says which ones the machine did not take. It does not repeat them by itself, as a PV may be a command.

The assistants need `AI_BASE_URL`; everything else works without them. They only suggest.

## Tickets in the knowledge hub

Tickets go to one workspace of the ARGUS Knowledge Hub (`tickets.js`), with a robot token of that workspace. The person's name from the
login is sent as the author and closes the text. Reading needs `logbook.read`, opening one `logbook.write`: whoever has the first sees all
tickets of the workspace.

| Variable | Meaning |
|---|---|
| `HUB_URL` | address of the hub's API; turns this on |
| `HUB_WORKSPACE` | the workspace, e.g. `sparc`; a token of another one is refused |
| `HUB_TOKEN` | robot token with the rights read, create and modify (in the hub: Administration → Robot tokens → "Data feed (read and write)") |
| `HUB_WEB_URL` | address of the hub's pages, for links to a ticket |
| `HUB_WITHOUT_LOGIN` | `true` to allow it while `OIDC_ISSUER` is unset (tests only) |

Without `HUB_URL` the dashboard opens issues in the beamline's Git repository, with each person's own token.
