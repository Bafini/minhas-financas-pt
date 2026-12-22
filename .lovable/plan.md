# Shrink the job history log to its real size

## What I found today

- Yesterday's clean-up worked: the job history holds only the last 7 days (11,324 entries, oldest from 15 December), and the nightly clean-up ran successfully at 02:41 UTC.
- The space those 380,000 removed entries used was not handed back. The log still occupies 435 MB of a 477 MB database, while all your financial data together is under 5 MB.
- A new Disk IO alert arrived today at 10:12 UTC (22% of the disk budget left). Memory, disk space and connections look fine now. Current Disk IO cannot be measured.
- The nightly clean-up has to read through all 435 MB of mostly empty space each time, which is heavy disk work on the Tiny instance. Yesterday's one-off clean-up was also heavy disk work and may have contributed to today's alert; the two cannot be separated.

## Steps

1. Compact the job history log so it takes only the space its 7 days of entries need (expected: a few MB instead of 435 MB).
2. Check the result: log size, database size, entry count unchanged, and all three scheduled jobs (recurring movements, Telegram check, nightly clean-up) still running.
3. Update today's report in Files with before and after numbers.

## What stays the same

- Your movements, categories, cards and every other financial record.
- The 7-day retention and the nightly clean-up.
- The Telegram bot and the daily recurring movements.

## Effect while it runs

The log is locked for a few seconds. A Telegram check that falls in that window waits and then continues. The app itself stays available.

## Instance size

Compacting the log costs nothing and removes the bottleneck I could measure. I still recommend moving from Tiny to Mini, because Tiny is meant for prototypes and this app has had alerts two days in a row: about 0.08 credits per active hour on Tiny against 0.10 on Mini, roughly 58 against 73 credits if active all month. That is your choice and is not part of these steps; I will offer it separately and you can decline.

## If the alert returns after this

Watch for a new alert over the next two days. If one arrives after the log is compacted, the remaining pressure comes from the instance being too small, and Mini is the fix.

## Technical details

- `cron.job_run_details`: heap 427 MB, 0 dead rows, about 9,600 live rows, last manual vacuum 21 Dec 23:51 UTC. Plain vacuum marks space reusable but does not return it.
- Run `VACUUM FULL cron.job_run_details` outside a transaction over the maintenance connection. It takes an exclusive lock on that table only.
- If the role lacks the right to rewrite that table, fall back to the same result by another route allowed for that role, and report it if neither is permitted.
- No index on `start_time`; after compaction a full read is a few MB, so no index is added.
- Verify with `pg_total_relation_size`, `pg_database_size`, `cron.job` status and the health snapshot.

## Optional ideas

- Make the Telegram check less frequent than every minute (1,440 runs a day). The bot would answer more slowly, so this needs your decision.
