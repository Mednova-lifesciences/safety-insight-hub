# Database backup and recovery

## Verified on 3 December 2026

- The production PostgreSQL database reported version 17.11 and a size of 29 MB.
- `pg_dump` 17.12 produced a full custom-format archive without errors.
- The archive was encrypted with a separate Fernet key. Decryption was checked against the original dump by SHA-256.
- The `public` schema and data restored into an isolated PostgreSQL 17.12 instance. Exact row counts matched production across all 51 `public` tables at the time of the drill, including 16 profiles, 55 `pv_cases`, and 10,125 `pv_audit_events`.
- A full restore into plain PostgreSQL was **not** possible because Supabase-managed extensions, including `supabase_vault`, are absent locally. This drill does not prove that authentication, Storage, or the complete hosted project can be restored.

## Current local backup

The encrypted archive is at `C:\Users\Admin\Documents\SafetyCore Backups\safetycore-20261203.pgcustom.fernet`. Its key is at `C:\Users\Admin\AppData\Roaming\SafetyCore\backup.key`. Both files are needed to decrypt the archive. Neither file belongs in Git or a public support ticket. The temporary plaintext dump and restored local database were removed after verification.

The original archive and key reside on this computer. Keep the key recoverable in a **separate, access-controlled off-device location** before relying on this backup for disaster recovery. A full restoration should be rehearsed in a separate Supabase project, with authentication and Storage included in the acceptance checks.

An encrypted copy was also placed at `C:\Users\Admin\OneDrive\SafetyCore Backups\safetycore-20261203.pgcustom.fernet`. Its SHA-256 hash matched the original, and the OneDrive process was running. Cloud upload completion has not been independently verified. The key was **not** copied into OneDrive; it still needs a separate off-device location.

## Hosted recovery

Check the project's **Database > Backups** page in the Supabase dashboard. Supabase documents daily automatic database backups for Pro, Team, and Enterprise projects; Free projects require manual exports. Point-in-time recovery is a paid add-on. The project plan and availability of hosted restore points have not been verified here.

Prefer restoring a hosted backup into a **new** project when possible, then verify users, app data, files, and application login before switching traffic. Restoring the existing project replaces its current state and causes downtime. Supabase database backups do not include Storage file contents, only their metadata, so file recovery needs its own plan.

Sources: [Supabase database backups](https://supabase.com/docs/guides/platform/backups), [Supabase Free-plan backup policy](https://supabase.com/kb/faqs/platform/free-plan-backups).
