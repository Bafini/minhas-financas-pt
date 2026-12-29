# Presentation rules
- Keep movement-form responsive overrides local to the movement page and its dialogs; shared UI primitives serve other pages and must not change for a page-specific layout fix.
- Render quick-entry controls from one shared field list for mobile and desktop; this keeps the same state and save behavior in both layouts.
- Keep the sidebar content flex item at min-width: 0; wide tables must scroll inside the page rather than expand the mobile viewport.

# Home-screen support
- Keep installability manifest-only with stable root id, scope and start URL; no app-shell service worker is needed without an explicit offline requirement.
- Serve installation icons as local public PNG files so manifest and Apple head links resolve directly without asset-pointer parsing.

# Categorization
- Every entry path (bank import, generic CSV, Telegram, manual rule creation, reclassification) categorizes through `src/lib/categorization/engine.ts`; bank readers only parse and normalize, so a new bank or banking connection adds no matching logic.
- Keep `engine.ts` free of imports and keep `supabase/functions/telegram-poll/categorizationEngine.ts` a byte-for-byte copy (a test enforces it); server functions cannot import from `src/`.
- Write a rule's `conditions` and its previous `match_field`/`match_pattern` together (`conditionsToLegacy`), because the per-user engine setting can still select the previous matching.
- Change the movement and rule schema additively; dashboards and budgets rely on positive amounts plus `macro_group`, so direction is stored beside the amount, never as its sign.

# Financial insights
- Keep dashboard and year-summary rankings, highlights and comparison calculations in `src/lib/insights.ts`; sharing pure calculations keeps totals and drill-downs consistent and testable.
- Read insight data with profile-scoped TanStack Query keys, exact counts and ID keyset pagination; a shortened API response must not silently truncate financial totals.
