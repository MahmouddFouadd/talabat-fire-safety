# Backups — latest 2026-12-26 09:06 (Cairo)
- daily/: last 14 days · monthly/: first backup of each of the last 12 months
- each folder: schema, data, auth (logins) — all encrypted — counts.json, logins.txt, migration.txt, storage-MANIFEST.tsv, SHA256SUMS.txt
- photos/attachments: workflow artifact "storage-<run id>" (35 days) — see LOG.md for the run
- every backup listed in LOG.md passed a restore test before it was saved (from 1.30 the logins file too)
- how to restore: docs/BACKUP_RESTORE_AR.md on main
