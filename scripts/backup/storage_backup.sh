#!/usr/bin/env bash
# Download every file of every Supabase Storage bucket (photos / attachments) into <out_dir>/files/<bucket>/<path>
# and write <out_dir>/MANIFEST.tsv (bucket, path, size, sha256). Read-only towards Supabase.
# env: SUPABASE_ACCESS_TOKEN, PROJECT_REF, SERVICE_KEY (service_role key; never printed)
# usage: scripts/backup/storage_backup.sh <out_dir>
set -euo pipefail
OUT="$1"; mkdir -p "$OUT/files"
API="https://api.supabase.com/v1/projects/$PROJECT_REF/database/query"
q() { curl -sf -X POST "$API" -H "Authorization: Bearer $SUPABASE_ACCESS_TOKEN" -H "Content-Type: application/json" -d "$(jq -n --arg q "$1" '{query:$q}')"; }

q "select bucket_id, name, coalesce((metadata->>'size')::bigint, 0) as size from storage.objects order by bucket_id, name" > "$OUT/objects.json"
n=$(jq length "$OUT/objects.json"); echo "storage objects listed: $n"
: > "$OUT/MANIFEST.tsv"; fail=0
while IFS=$'\t' read -r bucket name size; do
  dest="$OUT/files/$bucket/$name"; mkdir -p "$(dirname "$dest")"
  enc=$(jq -rn --arg s "$name" '$s | split("/") | map(@uri) | join("/")')
  if curl -sf -o "$dest" "https://$PROJECT_REF.supabase.co/storage/v1/object/authenticated/$bucket/$enc" \
       -H "apikey: $SERVICE_KEY" -H "Authorization: Bearer $SERVICE_KEY"; then
    got=$(stat -c %s "$dest")
    if [ "$size" != "0" ] && [ "$got" != "$size" ]; then echo "::error::size mismatch $bucket/$name ($got vs $size)"; fail=$((fail+1)); fi
    printf '%s\t%s\t%s\t%s\n' "$bucket" "$name" "$got" "$(sha256sum "$dest" | cut -d' ' -f1)" >> "$OUT/MANIFEST.tsv"
  else
    echo "::error::download failed: $bucket/$name"; fail=$((fail+1))
  fi
done < <(jq -r '.[] | [.bucket_id, .name, (.size|tostring)] | @tsv' "$OUT/objects.json")
echo "storage files downloaded: $(wc -l < "$OUT/MANIFEST.tsv") of $n, failures: $fail"
[ "$fail" -eq 0 ]
