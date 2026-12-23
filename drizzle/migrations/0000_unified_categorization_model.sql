ALTER TABLE public.transactions
  ADD COLUMN IF NOT EXISTS original_description text,
  ADD COLUMN IF NOT EXISTS normalized_description text,
  ADD COLUMN IF NOT EXISTS counterparty text,
  ADD COLUMN IF NOT EXISTS booking_date date,
  ADD COLUMN IF NOT EXISTS value_date date,
  ADD COLUMN IF NOT EXISTS currency text DEFAULT 'EUR',
  ADD COLUMN IF NOT EXISTS direction text,
  ADD COLUMN IF NOT EXISTS transaction_type text,
  ADD COLUMN IF NOT EXISTS account_ref text,
  ADD COLUMN IF NOT EXISTS ingestion_source text,
  ADD COLUMN IF NOT EXISTS categorization_method text,
  ADD COLUMN IF NOT EXISTS categorized_by_rule_id uuid REFERENCES public.import_rules(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS categorized_at timestamptz;

CREATE INDEX IF NOT EXISTS transactions_categorized_by_rule_id_idx ON public.transactions (categorized_by_rule_id);

ALTER TABLE public.import_rules
  ADD COLUMN IF NOT EXISTS name text,
  ADD COLUMN IF NOT EXISTS conditions jsonb,
  ADD COLUMN IF NOT EXISTS account_ref text;

ALTER TABLE public.profiles
  ADD COLUMN IF NOT EXISTS categorization_engine text NOT NULL DEFAULT 'legacy';

ALTER TABLE public.transactions DISABLE TRIGGER update_transactions_updated_at;
UPDATE public.transactions SET
  original_description = CASE WHEN bank_source IS NOT NULL AND notes IS NOT NULL
    THEN split_part(notes, ' | Diferença vs ficheiro', 1) ELSE original_description END,
  direction = CASE WHEN macro_group = 'Rendimentos' THEN 'credit' ELSE 'debit' END,
  ingestion_source = CASE
    WHEN bank_source IS NOT NULL THEN 'statement_import'
    WHEN import_id IS NOT NULL THEN 'csv_import'
    WHEN auto_generated THEN 'recurring'
    ELSE 'manual' END,
  categorization_method = CASE WHEN category_id IS NOT NULL THEN 'legacy' ELSE NULL END
WHERE ingestion_source IS NULL;
ALTER TABLE public.transactions ENABLE TRIGGER update_transactions_updated_at;

ALTER TABLE public.import_rules DISABLE TRIGGER update_import_rules_updated_at;
UPDATE public.import_rules SET
  conditions = CASE
    WHEN match_field = 'description+amount' AND match_pattern ~ '\|=[^|]*$' THEN jsonb_build_object('match','all','items', jsonb_build_array(
      jsonb_build_object('field','description','op','contains','value', substring(match_pattern from '^(.*)\|=[^|]*$')),
      jsonb_build_object('field','amount','op','equals','value', substring(match_pattern from '\|=([^|]*)$'))))
    WHEN match_field = 'description+sign' AND match_pattern ~ '\|[+-]$' THEN jsonb_build_object('match','all','items', jsonb_build_array(
      jsonb_build_object('field','description','op','contains','value', left(match_pattern, length(match_pattern) - 2)),
      jsonb_build_object('field','direction','op','equals','value', CASE WHEN right(match_pattern,1) = '+' THEN 'credit' ELSE 'debit' END)))
    ELSE jsonb_build_object('match','all','items', jsonb_build_array(
      jsonb_build_object('field','description','op','contains','value', match_pattern)))
  END,
  name = left(CASE
    WHEN match_field = 'description+amount' AND match_pattern ~ '\|=[^|]*$' THEN substring(match_pattern from '^(.*)\|=[^|]*$')
    WHEN match_field = 'description+sign' AND match_pattern ~ '\|[+-]$' THEN left(match_pattern, length(match_pattern) - 2)
    ELSE match_pattern END, 80)
WHERE conditions IS NULL;
ALTER TABLE public.import_rules ENABLE TRIGGER update_import_rules_updated_at;