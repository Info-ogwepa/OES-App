# Virtual servers for OES

Every OES capability that needs a server runs as an isolated virtual server (container or VM). Pick the packaging that suits your hardware.

| Capability | Server (virtual) | Image / VM | Notes |
|---|---|---|---|
| API, web app, realtime chat, sync, replication endpoint | `api` | built from `server/Dockerfile` | One instance per node today (see limits) |
| Data | `db` | `postgres:16` (or managed/HA PostgreSQL) | Local disk or SAN; nightly snapshots + OES backups |
| HTTPS, local CA, websockets | `proxy` | `caddy:2` | Required for PWA install, offline mode, camera/mic on devices |
| Video calls (large rooms) | `livekit` | `livekit/livekit-server` | `/api/v1/video/token` mints tokens; small calls work peer-to-peer without it |
| AI assistant (no cloud) | `ollama` | `ollama/ollama` (+GPU optional) | Set `LOCAL_LLM_URL=http://ollama:11434/v1` |
| Backups | built into `api` | bind-mounted `/backups` | Tenant JSON backups contain password hashes and exclude DMS file blobs; protect and back up both data sets. |
| DMS blobs | `api` | persistent volume mounted at `/files` (or `/app/files` in the default Compose file) | Capacity, permissions, off-host backup and combined restore remain operator responsibilities. |
| Branch replication | one full stack per site | `docker-compose.branches.yml` | Sites list each other in `OES_PEERS` over fibre/VPN |

## Choose a packaging
- **One VM per site (simplest):** create an Ubuntu LTS VM on Proxmox / VMware / Hyper-V / KVM (4 vCPU, 8 GB RAM, 100 GB SSD for ~200 users; add 16+ GB and a GPU for a local LLM), install Docker, then `docker compose -f docker-compose.virtual.yml --env-file .env up -d --build`.
- **Separate VMs per role (stricter isolation):** VM1 = db, VM2 = api + proxy, VM3 = livekit, VM4 = ollama (GPU). Set `DATABASE_URL`, `LOCAL_LLM_URL`, `LIVEKIT_URL` to the VM addresses and place the VMs on one VLAN over your fibre backbone.
- **Kubernetes / K3s:** `kubectl apply -f k8s/oes.yaml` (edit the Secret first). Use PVCs on local storage; Ingress must allow long-lived WebSockets.
- **Branches:** `docker-compose.branches.yml` shows two nodes replicating on one host; in production run one stack per site and set `OES_PEERS=https://other-site`, the same `OES_REPLICATION_KEY` (16+ chars) and the same `JWT_SECRET` on every node. Keep clocks in sync with NTP.
- The API image runs as UID/GID 1000. Ensure bind-mounted `data/files` and `data/backups` directories are writable by that identity; named Docker volumes and Kubernetes PVCs need equivalent write access.

## Operational limits (read before go-live)
1. **Scale-out:** chat rooms and presence live in the API process, so run one API instance per node. Adding the Socket.IO Redis adapter (and a Redis server) is the planned step before running replicas behind a load balancer.
2. **Database HA:** a single PostgreSQL server is a single point of failure. Use streaming replication + automatic failover (Patroni/Stolon or a managed service) for hard uptime targets.
3. **Replication semantics:** records resolve by latest edit; users/roles by arrival order; stock counters are not merged (two branches selling the last item at once will not add up). Applied changes are not re-forwarded, so every node must list every other node. Initial seeding of a *new* empty branch happens automatically on its first pull; seeding an *existing populated* branch from another populated one is not supported (restore one side from a backup first).
4. **Untested here:** Compose templates parse, but no Docker engine or Kubernetes cluster was available for image build, cluster schema validation, deployment, or runtime smoke tests. The default Compose file publishes port 3000 directly; put a TLS reverse proxy in front of it and do not expose the API port publicly. Run a smoke test in your environment.
