CREATE OR REPLACE FUNCTION public.set_transaction_categorization_meta()
RETURNS trigger
LANGUAGE plpgsql
SET search_path TO 'public'
AS $$
BEGIN
  IF TG_OP = 'INSERT' THEN
    IF NEW.direction IS NULL THEN
      NEW.direction := CASE WHEN NEW.macro_group = 'Rendimentos' THEN 'credit' ELSE 'debit' END;
    END IF;
    IF NEW.ingestion_source IS NULL THEN
      NEW.ingestion_source := CASE
        WHEN NEW.bank_source IS NOT NULL THEN 'statement_import'
        WHEN NEW.import_id IS NOT NULL THEN 'csv_import'
        WHEN COALESCE(NEW.auto_generated, false) AND NEW.recurring_rule_id IS NOT NULL THEN 'recurring'
        WHEN COALESCE(NEW.auto_generated, false) AND NEW.linked_transaction_id IS NOT NULL THEN 'card'
        ELSE 'manual' END;
    END IF;
    IF NEW.category_id IS NOT NULL AND NEW.categorization_method IS NULL THEN
      NEW.categorization_method := CASE WHEN NEW.ingestion_source IN ('recurring', 'card') THEN NEW.ingestion_source ELSE 'manual' END;
      NEW.categorized_at := COALESCE(NEW.categorized_at, now());
    END IF;
  ELSE
    IF NEW.macro_group IS DISTINCT FROM OLD.macro_group
       AND NEW.direction IS NOT DISTINCT FROM OLD.direction
       AND COALESCE(NEW.ingestion_source, '') <> 'statement_import' THEN
      NEW.direction := CASE WHEN NEW.macro_group = 'Rendimentos' THEN 'credit' ELSE 'debit' END;
    END IF;
    IF (NEW.category_id IS DISTINCT FROM OLD.category_id OR NEW.subcategory_id IS DISTINCT FROM OLD.subcategory_id)
       AND NEW.categorization_method IS NOT DISTINCT FROM OLD.categorization_method
       AND NEW.categorized_at IS NOT DISTINCT FROM OLD.categorized_at THEN
      NEW.categorization_method := CASE WHEN NEW.category_id IS NULL THEN NULL ELSE 'manual' END;
      NEW.categorized_by_rule_id := NULL;
      NEW.categorized_at := now();
    END IF;
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS set_transaction_categorization_meta_trigger ON public.transactions;
CREATE TRIGGER set_transaction_categorization_meta_trigger
BEFORE INSERT OR UPDATE ON public.transactions
FOR EACH ROW EXECUTE FUNCTION public.set_transaction_categorization_meta();