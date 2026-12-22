# One categorization rule engine for all banks

## What exists today (checked in the code and the live data)

- Rules already live in one place: 323 rules in a single list, all belonging to one account. CGD has 77, Revolut 82, WiZink 164. Every rule is tied to one bank; none is global yet.
- There is already one matching routine, but only the bank import uses it. It can only do "description contains", optionally with the sign or an exact amount, and those extras are packed into the pattern text.
- Priorities in use: 317 rules at 100, 2 exact-amount rules at 150, 4 ignore rules at 200. Ties are broken by the longer pattern.
- 9 rules are linked to a recurrence (they replace the auto-generated movement on import). 4 rules are "ignore" rules. Both behaviours must survive.
- Overlap: 8 patterns exist in more than one bank, all pointing to the same category. No two rules in the same bank conflict.
- Movements: 7,849 in total. 695 came from bank imports (bank and original description are stored), 6,370 from the old CSV import, 784 were entered by hand. Only 1 is uncategorized.
- Nothing records how a movement got its category, so today a hand-made choice cannot be told apart from a rule's choice.
- There is no notion of bank account, merchant, booking/value date or per-movement currency. Amounts are stored positive, with the group (Rendimentos/Despesas/Investimentos) giving the direction; dashboards, budgets, comparisons and the Sankey depend on that.
- Telegram quick entry and the old CSV import categorize on their own, without the rules.
- Duplicate detection (same date, amount, bank and reference, plus "possible duplicates") is separate from categorization and stays as it is.

So this is an extension of the existing engine and rule list, not a merge of three engines. Nothing needs to be deleted to get there.

## Approach

Everything is added alongside what exists. The current rule fields stay untouched as the "previous configuration" until you validate the result, so going back is a switch, not a restore.

### Step 1: Common movement model (additive)

Add optional details to each movement: original description, normalized description, merchant/counterparty, booking date, value date, currency (EUR by default), direction (debit/credit), bank movement type, account reference, how it entered (file import, Telegram, manual, future banking connection), plus how it was categorized, by which rule and when.

- The stored amount and the group stay exactly as they are, so every chart and budget keeps working. Direction is stored next to the amount instead of changing its sign.
- The 695 bank-imported movements get their original description filled from what was saved at import. The notes field is left alone.
- Every already-categorized movement is marked "pre-existing" and treated as protected, exactly like a manual choice, because the past does not record which were manual.
- The CGD, Revolut, WiZink and generic readers only read and normalize their file; none of them decides categories.

### Step 2: The engine

One self-contained service takes a normalized movement and the rule list and returns the winning rule, with no knowledge of any specific bank.

Each rule gets: name, active/inactive, priority, scope (all banks, one bank, one account), a list of conditions combined with ALL or ANY, and the target (category, subcategory, group, optional recurrence, or "ignore").

Conditions: description contains / equals / starts with / ends with; merchant; regular expression; amount equals or within a range; debit or credit; bank; account; movement type; merchant category code when the file provides it. Text comparison ignores case, Portuguese accents, punctuation and extra spaces.

Order of evaluation, always the same:
1. Higher priority first.
2. On equal priority, the narrower scope wins: account, then bank, then global.
3. Then the more specific text pattern (today's behaviour).
4. Then the older rule, then its identifier.

An invalid regular expression never breaks an import: the rule is skipped and flagged in the rules list.

### Step 3: Migration with a preview first

1. Every one of the 323 rules is translated into the new condition format, keeping its bank, priority, active state, recurrence link, usage count and ignore behaviour. Names are generated from the pattern.
2. A **Migration preview** screen shows, before anything switches over:
   - the rules to migrate, old form beside new form;
   - duplicate rules (the 8 cross-bank patterns);
   - conflicting rules (same conditions, different target);
   - suggested global rules, each with the movements it would newly reach in other banks;
   - for the 695 bank-imported movements: current category, what the old matching gives, what the new engine gives, with any difference highlighted.
3. The import only switches to the new engine once that comparison shows no differences, or you accept the ones shown.
4. Nothing is generalized automatically. Turning a bank rule into a global one is always your click, with the affected movements shown first.
5. The old rule fields are kept. Only after you confirm does a later step mark them as retired; they are not deleted.

### Step 4: One "Regras de Categorização" section

The existing rules tab in Integrações becomes the single place for rules:

- Create, edit, duplicate, activate/deactivate, delete. Editing opens in a side panel, as elsewhere in the app.
- Filters by bank, account, category and status; priority editable per rule.
- "Testar regra": shows the existing movements the rule matches and how many, before saving.
- Conflict markers on rules that overlap with a different target.
- "Tornar global" on bank rules, with the preview of newly affected movements.
- In Movimentos, when you set or change a category by hand, an optional "Criar regra para movimentos semelhantes" with the choice of global, this bank or this account. The movement itself is recorded as manual.
- The import preview keeps learning rules as today, now through the same service.

### Step 5: Reclassifying past movements

A "Reclassificar movimentos" action with four choices: all uncategorized, one bank or account, a date range, or the movements matched by one rule.

- Always a dry run first: a list of movement, current category, proposed category and the rule responsible, with totals.
- Manual and pre-existing categories are left alone unless you tick "also replace manual categories" for that run.
- Each change stores the method, the rule and the time, and is written to Logs so it can be reverted.
- Movements linked to cards or recurrences keep those links; only the category changes.

### Step 6: Checks

- Automatic tests for the engine: each condition type, ALL/ANY, accents and case, priority, scope precedence, tie-breaking, ignore rules, invalid regex, and "old matching equals new engine" on a sample of real descriptions.
- Import one CGD, one Revolut and one WiZink file with a test account: same suggestions as before, duplicates still detected, recurrence replacement still works.
- A global rule categorizes a movement from each bank; a bank-specific rule at the same priority overrides it.
- Counts before and after: movements, categories, subcategories, rules, and the category of every existing movement unchanged.
- Dashboard, group pages, Comparações, Detalhe do Mês, Orçamentos and the Sankey show the same totals as before.

## Decisions I have assumed (tell me if any should differ)

1. **Accounts**: no separate accounts list. A movement and a rule can carry an optional account reference (free text, filled from the file when it has one). A full accounts screen is left out.
2. **Telegram quick entry**: rules are tried first, and the current matching by subcategory name stays as the fallback. The function runs on the server, so it uses a mirrored copy of the same engine file, with a test that fails if the two copies differ.
3. **Old CSV import**: categories written in the file are respected; only rows without one go through the engine.
4. **Existing categorized movements** are all treated as protected, since history cannot say which were manual.
5. **Unmatched movements** keep today's behaviour: no category, group guessed from the sign, to be chosen by hand.
6. Texts in the app stay in Portuguese, with the current look.

## Out of scope

Connecting to a bank directly (Open Banking), an accounts management screen, changes to duplicate detection, changes to budgets, dashboards or reports, and deleting the old rule fields.

## Technical details

- `import_rules`: add nullable `name`, `conditions jsonb` (`{ match: 'all'|'any', items: [{ field, op, value, value2 }] }`), `account_ref`. `bank_source = 'all'` remains the global scope. `match_field` / `match_pattern` stay written (a readable summary for new rules) and untouched for existing ones. Backfill `conditions` and `name` in the same migration; no drops, renames or type changes.
- `transactions`: add nullable `original_description`, `normalized_description`, `counterparty`, `booking_date`, `value_date`, `currency` (default 'EUR'), `direction`, `transaction_type`, `account_ref`, `ingestion_source`, `categorization_method`, `categorized_by_rule_id`, `categorized_at`. Backfill `original_description` from `notes` where `bank_source` is set, `ingestion_source` from `bank_source` / `import_id`, `categorization_method = 'legacy'` where `category_id` is set. Existing RLS covers the new columns; index `categorized_by_rule_id`.
- New `src/lib/categorization/`: `types.ts` (NormalizedTransaction, Rule, Condition), `normalize.ts` (moved from `importRules.ts`), `engine.ts` (pure, no imports from the app or Supabase), `legacy.ts` (old matcher kept for the equivalence comparison), `reclassify.ts` (dry run + apply in batches through `fetchAllRows`, writes via `auditLogger`). `importRules.ts` becomes a thin data layer over the engine.
- `ParsedBankRow` in `src/lib/bankParsers/` gains the optional normalized fields; parsers fill what each format has (Revolut: type, currency, started/completed dates; CGD: movement and value dates; WiZink: movement date).
- UI: `ImportRulesTab.tsx` replaced by `CategorizationRulesTab.tsx` with `RuleEditorSheet.tsx`, `MigrationPreview.tsx`, `ReclassifyDialog.tsx`; `BankImportTab.tsx` and the manual flow in `MovimentosPage.tsx` call the engine; `telegram-poll` gets the mirrored engine file.
- Tests in `src/test/categorization.test.ts`, including the mirror-equality check.
- Build order: schema and backfill, engine and tests, migration preview, switch import to the engine, rules UI, manual-entry rule creation, reclassification, Telegram and CSV, final checks.
