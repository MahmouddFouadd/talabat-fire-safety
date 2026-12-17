# Backup & restore

The full guide (Arabic) is in [BACKUP_RESTORE_AR.md](BACKUP_RESTORE_AR.md).

- Daily at 03:00 Cairo: database (schema, public data, logins when encrypted) + every Storage file, each **restore-tested**
  in a throw-away Postgres before it is saved. Kept: 14 daily + 12 monthly (database), 35 days (files artifact).
- Monthly restore drill of the newest saved backup. Any failure opens a GitHub issue labelled `backup-failed`.
- Scripts: `scripts/backup/restore_check.sh`, `storage_backup.sh`, `storage_verify.sh`.
