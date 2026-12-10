#!/usr/bin/env bash
# Package certified backend+admin trees for private staging (no secrets).
set -euo pipefail
BACKEND_SHA="${1:?backend sha required}"
ADMIN_SHA="${2:?admin sha required}"
ROOT="${SPEEDYGO_HOST_STAGE_ROOT:-$HOME/.speedygo/runtime/host-staging-20261210}"
OUT="$ROOT/artifacts/${BACKEND_SHA:0:12}_${ADMIN_SHA:0:12}"
mkdir -p "$OUT"

BE="$ROOT/speedygo_backend"
AD="$ROOT/speedygo_admin_web"

git -C "$BE" fetch --quiet origin
git -C "$BE" checkout -q "$BACKEND_SHA"
git -C "$AD" fetch --quiet origin
git -C "$AD" checkout -q "$ADMIN_SHA"

# Preserve deploy assets from this branch tip if present on worktree HEAD
# (caller should merge deploy files onto the release packaging tree)

tar -C "$BE" --exclude node_modules --exclude dist --exclude .git \
  -czf "$OUT/backend-src.tgz" .
tar -C "$AD" --exclude node_modules --exclude dist --exclude .git \
  -czf "$OUT/admin-src.tgz" .

cat >"$OUT/MANIFEST.json" <<EOF
{
  "backend_sha": "$BACKEND_SHA",
  "admin_sha": "$ADMIN_SHA",
  "created_at": "$(date -u +%Y-%m-%dT%H:%M:%SZ)",
  "backend_tarball": "backend-src.tgz",
  "admin_tarball": "admin-src.tgz"
}
EOF

# digests
( cd "$OUT" && shasum -a 256 backend-src.tgz admin-src.tgz MANIFEST.json > SHA256SUMS )
echo "PACKAGED $OUT"
cat "$OUT/SHA256SUMS"
