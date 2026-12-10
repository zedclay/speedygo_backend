#!/usr/bin/env bash
# Install a packaged release on the Droplet and (re)build there (linux x64).
# Requires: deploy SSH, sudo password file, prepared /etc/speedygo secrets.
set -euo pipefail
HOST="${SPEEDYGO_STAGING_HOST:?}"
KEY="${SPEEDYGO_STAGING_SSH_KEY:?}"
ARTIFACT_DIR="${1:?artifact dir}"
SUDO_PASS_FILE="${SPEEDYGO_DEPLOY_SUDO_PASS_FILE:-$HOME/.speedygo/dev/hosting/deploy_sudo_password}"

ssh_base=(ssh -o IdentitiesOnly=yes -i "$KEY" -o BatchMode=yes "deploy@$HOST")
scp_base=(scp -o IdentitiesOnly=yes -i "$KEY" -o BatchMode=yes)

REL_ID="$(python3 -c 'import json,sys; print(json.load(open(sys.argv[1]))["backend_sha"][:12])' "$ARTIFACT_DIR/MANIFEST.json")"
REMOTE_REL="/opt/speedygo/releases/$REL_ID"

"${scp_base[@]}" "$ARTIFACT_DIR/backend-src.tgz" "$ARTIFACT_DIR/admin-src.tgz" "$ARTIFACT_DIR/MANIFEST.json" "$ARTIFACT_DIR/SHA256SUMS" "deploy@$HOST:/tmp/"

# shellcheck disable=SC2029
"${ssh_base[@]}" "REL='$REMOTE_REL' bash -s" <<'EOS'
set -euo pipefail
sudo_cmd() { printf '%s\n' "$(cat)" | sudo -S -p '' "$@"; }
# password fed from local stdin later — for BatchMode we use a here approach from caller wrapper
EOS

# Use expect-less sudo via SSH root for install steps where deploy sudo is heavy:
# Prefer root key for privileged filesystem layout; services still run as speedygo.
ROOT_SSH=(ssh -o IdentitiesOnly=yes -i "$KEY" -o BatchMode=yes "root@$HOST")

"${ROOT_SSH[@]}" bash -s <<EOS
set -euo pipefail
REL="$REMOTE_REL"
install -d -m 750 -o root -g deploy "\$REL/backend" "\$REL/admin"
tar -xzf /tmp/backend-src.tgz -C "\$REL/backend"
tar -xzf /tmp/admin-src.tgz -C "\$REL/admin"
cp /tmp/MANIFEST.json /tmp/SHA256SUMS "\$REL/"
chown -R deploy:deploy "\$REL"
cd "\$REL" && sha256sum -c SHA256SUMS

# Build backend
cd "\$REL/backend"
sudo -u deploy -H bash -lc 'corepack enable && corepack prepare pnpm@9.15.4 --activate && cd '"\$REL/backend"' && pnpm install --frozen-lockfile && NODE_OPTIONS=--max-old-space-size=1536 pnpm build'
# Detect entry
if [ -f dist/main.js ]; then ENTRY=dist/main.js; elif [ -f dist/src/main.js ]; then ENTRY=dist/src/main.js; else echo missing_dist; ls -la dist || true; exit 1; fi
echo "ENTRY=\$ENTRY" > "\$REL/backend.entry"
# Fix systemd ExecStart if needed later

# Build admin for tunnel same-origin
cd "\$REL/admin"
sudo -u deploy -H bash -lc 'corepack enable && cd '"\$REL/admin"' && pnpm install --frozen-lockfile && VITE_API_BASE_URL=http://127.0.0.1:18080/api/v1 VITE_WS_URL=http://127.0.0.1:18080/realtime NODE_OPTIONS=--max-old-space-size=1024 pnpm build'
test -f dist/index.html

ln -sfn "\$REL" /opt/speedygo/current
chown -h root:deploy /opt/speedygo/current
echo INSTALLED "\$REL"
EOS
