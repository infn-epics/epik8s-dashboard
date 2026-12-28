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
| GET | `/api/v1/opi/ai` | Whether displays can be drafted with AI, and the models offered |
| POST | `/api/v1/opi/ai` | Draft or change a display; needs the `config.edit` role. Answers in JSON lines |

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

### PV writes from displays

Off until `PVWS_URL` is set. Every write is logged with the user's name.

| Variable | Default | Description |
|----------|---------|-------------|
| `PVWS_URL` | — | `ws(s)://<beamline>-pvws.<domain>/pvws/pv` |
| `PV_WRITE_PREFIXES` | any | Comma-separated PV prefixes that may be written |
| `PV_WRITE_WITHOUT_LOGIN` | `false` | `true` accepts writes while `OIDC_ISSUER` is unset. Anyone who reaches the backend can then write |

The dashboard's older widgets still write through their own PVWS connection, without this check.

### AI display builder

Off until `AI_BASE_URL` and `AI_MODEL` are set. The key stays in this service. Names of devices and PVs, and the user's
request, are sent to the gateway; PV values are not.

| Variable | Default | Description |
|----------|---------|-------------|
| `AI_BASE_URL` | — | OpenAI-compatible endpoint, e.g. `https://gateway.example/v1` |
| `AI_API_KEY` | — | Its key, from a Kubernetes secret |
| `AI_MODEL` | — | Model to use |
| `AI_MODELS` | `AI_MODEL` | Comma-separated models the user may choose from |
| `AI_TIMEOUT_S` | `240` | Longest wait for one answer |
| `AI_WITHOUT_LOGIN` | `false` | `true` accepts requests while `OIDC_ISSUER` is unset |

To compare models on displays that already exist, run this from the dashboard folder:

```bash
AI_BASE_URL=https://gateway.example/v1 AI_API_KEY=... \
  node scripts/score-ai-models.mjs --site ../my-beamline --cases 8 model-a model-b
```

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
    └──► AI gateway: display drafts
```
