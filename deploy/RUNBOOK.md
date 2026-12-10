# Private staging runbook (LON1 Droplet)

**Scope:** private staging only. No public production cutover, no Play publish, no paid upgrades.

## Access

- SSH: `ssh -o IdentitiesOnly=yes -i ~/.ssh/speedygo_do_ed25519 deploy@206.189.115.126`
- Tunnel: `ssh -o IdentitiesOnly=yes -i ~/.ssh/speedygo_do_ed25519 -N -L 127.0.0.1:18080:127.0.0.1:8080 deploy@206.189.115.126`
- Admin UI (via tunnel): `http://127.0.0.1:18080/`
- API base (via tunnel): `http://127.0.0.1:18080/api/v1`

## Layout

| Path | Role |
| --- | --- |
| `/opt/speedygo/releases/<sha>/` | Immutable release tree |
| `/opt/speedygo/current` | Symlink to active release |
| `/etc/speedygo/backend.env` | Runtime secrets (640 root:speedygo) |
| `/var/lib/speedygo/media` | Persistent uploads |
| `/etc/speedygo/backups/` | Local DB dumps |

## Operators

- `deploy`: sudo operator (password required; no NOPASSWD:ALL)
- `speedygo`: non-login service account for API

## Deploy / rollback

```bash
# From Mac (authenticated gh):
./scripts/hosting/package-release.sh <backend_sha> <admin_sha>
./scripts/hosting/remote-install.sh

# Rollback pointer only (schema forward-only caveat):
ssh deploy@HOST 'sudo /opt/speedygo/bin/rollback.sh <prior_sha>'
```

## Migrations

Use migrate role URL (superuser/extension-capable), never the app role:

```bash
sudo -u deploy DATABASE_URL="$MIGRATE_URL" pnpm prisma:migrate
sudo -u deploy DATABASE_URL="$MIGRATE_URL" pnpm prisma:verify
```

Then grant table privileges to `speedygo_app` if needed.

## DNS / HTTPS (pending domain)

When `STAGING_DOMAIN` exists: create `api.` + `admin.` A/AAAA → Droplet; issue certs; flip CORS and Admin `VITE_*` to HTTPS; keep this loopback vhost as fallback.
