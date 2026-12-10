#!/usr/bin/env bash
# Local-on-box staging backup (DB + media). Encrypt off-box copy separately.
set -euo pipefail
STAMP=$(date -u +%Y%m%dT%H%M%SZ)
OUT_DIR=${SPEEDYGO_BACKUP_DIR:-/etc/speedygo/backups}
install -d -m 750 "$OUT_DIR"
DB=speedygo_staging
DUMP="$OUT_DIR/db-${STAMP}.dump"
MEDIA_TGZ="$OUT_DIR/media-${STAMP}.tgz"
sudo -u postgres pg_dump -Fc "$DB" >"$DUMP"
tar -C /var/lib/speedygo -czf "$MEDIA_TGZ" media
# retention 7 days
find "$OUT_DIR" -type f -mtime +7 -delete
echo "BACKUP_OK $DUMP $MEDIA_TGZ"
