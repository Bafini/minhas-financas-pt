-- Recovery only: run after schema migrations, as postgres, in the intended project.
-- No credentials or recurring scheduler included.
BEGIN;
SELECT cron.schedule('cleanup-backup-restore-staging', '34 3,15 * * *', 'SELECT backup_private.cleanup_expired();');
SELECT cron.schedule('cleanup-job-history-daily', '41 2 * * *', $$DELETE FROM cron.job_run_details WHERE start_time < now() - interval '7 days';$$);
COMMIT;
