# Switch off Telegram quick entry to save resources

## What I found
- The Telegram check is the only automation that runs every minute. Each run stays open for almost the whole minute waiting for messages, so it keeps the backend busy around the clock.
- One Telegram chat is linked to your account.
- No movement has been recorded as coming from Telegram since the app started tracking where movements come from (22 December).
- The two other automations are light: recurring movements once a day at 06:00, and the job history cleanup once a day at 02:41.

## What will change
1. Stop the every-minute Telegram check. Messages sent to the bot will no longer be read or answered.
2. Replace the "Bot Telegram" block in Definições with a short note saying Telegram quick entry is switched off, so nobody tries to link an account to a bot that does not respond.
3. Remember that Telegram is switched off on purpose, so later work does not turn it back on.

## What stays the same
- All movements, categories and rules, including anything entered through Telegram in the past.
- The daily recurring movements and the daily job history cleanup.
- Your Telegram link and the bot's code are kept, so switching it back on later is a small change rather than a rebuild.
- "Telegram" stays as a label in Logs and in the rules screen for past entries.

## Expected effect
- About 1,440 fewer automated runs per day, and far fewer history entries written to the database.
- The backend is no longer kept awake every minute. It can now rest between your visits and the two daily automations, which should lower the active hours you are charged for. I can't promise a figure; the usage of the following days will show it.
- This also removes the most likely source of the repeated disk-activity warnings on the Tiny instance, so a larger instance may not be needed. I will recheck after a few days if you ask.

## Checks after the change
- Only the two daily automations remain scheduled and active.
- No new Telegram check runs appear after the switch-off.
- Definições shows the switched-off note on desktop and phone, and the rest of the page works as before.
- Existing tests still pass.

## Technical details
- Run `select cron.unschedule('poll-telegram-updates')` (job 2) against the database; this is project-specific state, so it is run directly rather than as a migration. Jobs 1 and 3 untouched.
- Keep `supabase/functions/telegram-poll` and `telegram-link` deployed and in the repository. The mirrored `categorizationEngine.ts` and its byte-for-byte test stay, per AGENTS.md.
- `DefinicoesPage.tsx`: stop rendering `TelegramSection`; show a static muted card instead. `TelegramSection.tsx` stays in the repository, unused.
- Keep `telegram_user_links` and `telegram_bot_state` tables and their policies.
- Update memory `integrations/telegram-bot.md` (switched off on purpose, how to switch back on) and `maintenance/job-history.md` (schedules to preserve are now the two daily ones); add a roadmap section.

## Optional ideas
- Remove Telegram permanently: delete both backend functions, the two tables, the Definições block and the connection. Saves nothing further in running cost, and cannot be undone without rebuilding.
- Keep Telegram working at almost no idle cost: have Telegram deliver each message to the app when it arrives, instead of the app asking every minute. More work than switching it off, but quick entry would keep working.
