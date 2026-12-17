#!/usr/bin/env bash
# Verify a storage backup: every file in MANIFEST.tsv exists under <dir>/files with the recorded size and sha256.
# usage: scripts/backup/storage_verify.sh <dir>     (dir = an extracted storage backup)
set -euo pipefail
DIR="$1"; n=0; bad=0
while IFS=$'\t' read -r bucket name size sha; do
  f="$DIR/files/$bucket/$name"; n=$((n+1))
  if [ ! -f "$f" ] || [ "$(stat -c %s "$f")" != "$size" ] || [ "$(sha256sum "$f" | cut -d' ' -f1)" != "$sha" ]; then echo "BAD: $bucket/$name"; bad=$((bad+1)); fi
done < "$DIR/MANIFEST.tsv"
echo "storage verify: $n files, $bad bad"
[ "$bad" -eq 0 ]
