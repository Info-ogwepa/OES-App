# Running OES on your own network (offline / local-first)

OES can run with **no cloud at all**: the server, database, files, backups and (optionally) the AI model all live on hardware you own,
and devices reach it over your LAN. "Fibre" is simply the cable medium of that LAN: use fibre between the server room, switches and
buildings for speed and distance, and Ethernet/Wi-Fi for desks and tablets. The software is the same on any medium.

## Reference topology
    [Staff phones/tablets/PCs] --Wi-Fi/Ethernet--> [Access points / switches] --fibre backbone--> [Core switch] --> [OES server]
                                                                                                                     |-- PostgreSQL (local disk, RAID/SSD)
                                                                                                                     |-- Local backups -> NAS / USB / second disk
                                                                                                                     `-- Optional local AI (Ollama) on the same LAN
Block outbound internet on the server's firewall if you want a guaranteed air-gap; OES (OES_MODE=local) never calls out.

## What "local mode" does
- OES_MODE=local: disables cloud AI, email through SendGrid and Paystack. AI uses LOCAL_LLM_URL (Ollama, llama.cpp, vLLM) if you set it.
- Payments become manual: staff confirm cash / bank transfer / POS-terminal payments (the Pay button asks staff to confirm).
- Data stays in your PostgreSQL. DMS file blobs are stored separately under `/files` in the Compose template; scheduled JSON backups cover tenant database data but not those blobs. Back up both and test a combined restore. Backup files contain password hashes: store them like secrets.
- Devices that lose the connection keep working: the web app is an installable PWA, reads come from the device cache, and changes are queued on the device and
  replayed through `/api/v1/sync` when the LAN returns (idempotent; edits made elsewhere in the meantime are reported as conflicts, never silently overwritten).

## Setup (Linux server)
1. Install Docker. Copy `.env.example` to `.env`, set strong URL-safe `JWT_SECRET`, `DB_PASSWORD`, and `OES_ENC_KEY` values, plus optional `LOCAL_LLM_URL=http://<ollama-host>:11434/v1`. Keep `.env` out of source control.
2. `docker compose -f docker-compose.local.yml up -d --build`
   Ensure `data/files` and `data/backups` are writable by the container's `node` user (UID/GID 1000), and place backups on off-host storage for disaster recovery.
3. Give the server a fixed IP and a name: add `oes.local` to your router/DNS (or set `OES_MDNS=1` and run the API directly on the host with `HOST=0.0.0.0`).
4. HTTPS: Caddy issues a certificate from its own local CA. Install Caddy's root certificate (`data/caddy/pki/authorities/local/root.crt`) on each device once.
   This is required for PWA install, offline mode, camera and microphone on devices (browsers only allow them on HTTPS or localhost).
5. Open `https://oes.local`, register the first user (becomes admin), then add staff. Install the app from the browser menu.
6. Power and storage: use a UPS, SSD/RAID, and copy `data/backups` to a NAS or USB disk. Test a restore on a spare machine.
7. Video calls work peer-to-peer on one LAN with no internet (STUN is unnecessary on a flat LAN). For many participants, run a local LiveKit server.

The DMS/ECM workspace uses the same OES API, PostgreSQL database, and `data/files` storage as the rest of the application. Include `data/files` in backup and restore drills. Configure `OES_AV_COMMAND` to use a maintained local malware scanner in production.

## Honest limits
- Multi-branch replication is implemented and covered by a two-process integration test. It is not production-validated here; read [the replication limitations](VIRTUALIZATION.md#operational-limits-read-before-go-live), including stock merge and seeding constraints, before using it.
- Offline devices can create and advance records; operations needing live server logic (e.g. availability checks) are validated when they sync, so some may be rejected then.
- Chat and video need the server connection.
