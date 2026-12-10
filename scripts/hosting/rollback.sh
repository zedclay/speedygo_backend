#!/usr/bin/env bash
# Point /opt/speedygo/current at a prior release directory name (e.g. 4ab0b53d547e).
# Schema migrations are forward-only — do not claim DB downgrade.
set -euo pipefail
TARGET="${1:?release id under /opt/speedygo/releases}"
test -d "/opt/speedygo/releases/$TARGET/backend/dist"
ln -sfn "/opt/speedygo/releases/$TARGET" /opt/speedygo/current
systemctl restart speedygo-api nginx
systemctl is-active speedygo-api
echo "ROLLED_TO $TARGET (DB schema not reverted)"
