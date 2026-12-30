-- Backup and restore ("Cópias de Segurança").
-- Additive: creates a private schema, one public history table and functions.
-- No existing financial row is read for change or modified by this migration.
-- Rollback: see docs/backup-restore.md, section "Rollback".

CREATE SCHEMA IF NOT EXISTS backup_private;
REVOKE ALL ON SCHEMA backup_private FROM PUBLIC;
-- USAGE only lets the movement trigger call backup_private.is_restoring();
-- no table in this schema is granted to any API role and the schema is not exposed by the API.
GRANT USAGE ON SCHEMA backup_private TO authenticated, service_role;

CREATE INDEX IF NOT EXISTS idx_transactions_linked_transaction_id
  ON public.transactions (linked_transaction_id);

---------------------------------------------------------------------------
-- Tables
---------------------------------------------------------------------------
CREATE TABLE public.backup_history (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  completed_at timestamptz,
  kind text NOT NULL CHECK (kind IN ('full', 'config')),
  purpose text NOT NULL DEFAULT 'manual' CHECK (purpose IN ('manual', 'safety')),
  format_version text NOT NULL,
  transaction_count integer NOT NULL DEFAULT 0,
  file_size_bytes bigint,
  encrypted boolean,
  status text NOT NULL DEFAULT 'started' CHECK (status IN ('started', 'completed', 'failed')),
  fingerprint text
);
CREATE INDEX backup_history_user_created_idx ON public.backup_history (user_id, created_at DESC);
REVOKE ALL ON public.backup_history FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.backup_history TO authenticated;
GRANT ALL ON public.backup_history TO service_role;
ALTER TABLE public.backup_history ENABLE ROW LEVEL SECURITY;
-- Owner only: deliberately no partnership clause.
CREATE POLICY "Owner can view own backup history" ON public.backup_history
  FOR SELECT TO authenticated USING (user_id = (SELECT auth.uid()));

CREATE TABLE backup_private.restore_operations (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL,
  mode text NOT NULL CHECK (mode IN ('fresh', 'replace')),
  kind text NOT NULL CHECK (kind IN ('full', 'config')),
  safety_backup_id uuid,
  status text NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'sealed', 'committed')),
  payload_hash text,
  report jsonb,
  created_at timestamptz NOT NULL DEFAULT now(),
  expires_at timestamptz NOT NULL DEFAULT now() + interval '60 minutes',
  finished_at timestamptz
);
CREATE INDEX restore_operations_user_idx ON backup_private.restore_operations (user_id);

CREATE TABLE backup_private.restore_staging (
  operation_id uuid NOT NULL REFERENCES backup_private.restore_operations(id) ON DELETE CASCADE,
  entity text NOT NULL,
  chunk integer NOT NULL,
  row_count integer NOT NULL,
  rows jsonb NOT NULL,
  PRIMARY KEY (operation_id, entity, chunk)
);

CREATE TABLE backup_private.restore_id_map (
  operation_id uuid NOT NULL REFERENCES backup_private.restore_operations(id) ON DELETE CASCADE,
  entity text NOT NULL,
  old_id uuid NOT NULL,
  new_id uuid NOT NULL,
  PRIMARY KEY (operation_id, entity, old_id)
);
CREATE INDEX restore_id_map_new_idx ON backup_private.restore_id_map (operation_id, entity, new_id);

-- A row exists here only inside the database transaction of a running restore.
CREATE TABLE backup_private.restore_marker (
  xid xid8 PRIMARY KEY,
  pid integer NOT NULL,
  operation_id uuid NOT NULL
);

ALTER TABLE backup_private.restore_operations ENABLE ROW LEVEL SECURITY;
ALTER TABLE backup_private.restore_staging ENABLE ROW LEVEL SECURITY;
ALTER TABLE backup_private.restore_id_map ENABLE ROW LEVEL SECURITY;
ALTER TABLE backup_private.restore_marker ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON ALL TABLES IN SCHEMA backup_private FROM PUBLIC, anon, authenticated;

---------------------------------------------------------------------------
-- Format definition (must match src/lib/backup/schema.ts; a test enforces it)
---------------------------------------------------------------------------
CREATE FUNCTION backup_private.entities()
RETURNS TABLE (entity text, tbl text, cols text[], json_cols text[], financial boolean, ord integer)
LANGUAGE sql IMMUTABLE SET search_path = pg_catalog AS $$
  VALUES
  ('profile', 'profiles', ARRAY['display_name','currency','locale','date_format','categorization_engine'], ARRAY[]::text[], false, 0),
  ('profile_progress', 'profiles', ARRAY['movements_updated_until'], ARRAY[]::text[], true, 1),
  ('categories', 'categories', ARRAY['id','name','group_type','is_active','sort_order','created_at'], ARRAY[]::text[], false, 2),
  ('subcategories', 'subcategories', ARRAY['id','category_id','name','is_active','sort_order','created_at'], ARRAY[]::text[], false, 3),
  ('event_labels', 'event_labels', ARRAY['id','name','description','color','created_at','is_active'], ARRAY[]::text[], false, 4),
  ('recurring_rules', 'recurring_rules', ARRAY['id','name','amount','frequency','start_date','end_date','category_id','subcategory_id','macro_group','notes','is_active','created_at','updated_at','day_of_period'], ARRAY[]::text[], false, 5),
  ('fuel_cards', 'fuel_cards', ARRAY['id','card_name','monthly_limit','income_subcategory_id','effective_from','effective_to','is_active','created_at','updated_at','card_type','limit_type'], ARRAY[]::text[], false, 6),
  ('card_expense_subcategories', 'card_expense_subcategories', ARRAY['id','card_id','subcategory_id','created_at'], ARRAY[]::text[], false, 7),
  ('import_rules', 'import_rules', ARRAY['id','bank_source','rule_type','match_field','match_pattern','category_id','subcategory_id','macro_group','priority','auto_learned','is_active','hit_count','last_used_at','created_at','updated_at','recurring_rule_id','name','conditions','account_ref'], ARRAY['conditions'], false, 8),
  ('budgets', 'budgets', ARRAY['id','category_id','subcategory_id','amount','month','year','created_at','updated_at'], ARRAY[]::text[], false, 9),
  ('saved_filters', 'saved_filters', ARRAY['id','name','filter_config','created_at'], ARRAY['filter_config'], false, 10),
  ('imports', 'imports', ARRAY['id','filename','total_rows','imported_rows','duplicate_rows','error_rows','status','created_at','bank_source'], ARRAY[]::text[], true, 11),
  ('import_rows', 'import_rows', ARRAY['id','import_id','row_number','raw_data','status','error_message','is_duplicate','created_at'], ARRAY['raw_data'], true, 12),
  ('transactions', 'transactions', ARRAY['id','date','category_id','subcategory_id','amount','notes','macro_group','import_id','is_duplicate','is_recurring','recurring_rule_id','event_label','is_extraordinary','exclude_from_kpis','created_at','updated_at','fuel_card_id','linked_transaction_id','auto_generated','bank_source','external_ref','original_description','normalized_description','counterparty','booking_date','value_date','currency','direction','transaction_type','account_ref','ingestion_source','categorization_method','categorized_by_rule_id','categorized_at'], ARRAY[]::text[], true, 13),
  ('bank_update_dates', 'bank_update_dates', ARRAY['id','bank_source','last_date','updated_at'], ARRAY[]::text[], true, 14)
$$;

-- hard = enforced by a database foreign key; soft = business reference without one.
CREATE FUNCTION backup_private.refs()
RETURNS TABLE (entity text, col text, target text, hard boolean)
LANGUAGE sql IMMUTABLE SET search_path = pg_catalog AS $$
  VALUES
  ('subcategories', 'category_id', 'categories', true),
  ('recurring_rules', 'category_id', 'categories', true),
  ('recurring_rules', 'subcategory_id', 'subcategories', true),
  ('fuel_cards', 'income_subcategory_id', 'subcategories', true),
  ('card_expense_subcategories', 'card_id', 'fuel_cards', true),
  ('card_expense_subcategories', 'subcategory_id', 'subcategories', true),
  ('import_rules', 'category_id', 'categories', false),
  ('import_rules', 'subcategory_id', 'subcategories', false),
  ('import_rules', 'recurring_rule_id', 'recurring_rules', false),
  ('budgets', 'category_id', 'categories', true),
  ('budgets', 'subcategory_id', 'subcategories', true),
  ('import_rows', 'import_id', 'imports', true),
  ('transactions', 'category_id', 'categories', true),
  ('transactions', 'subcategory_id', 'subcategories', true),
  ('transactions', 'import_id', 'imports', true),
  ('transactions', 'recurring_rule_id', 'recurring_rules', true),
  ('transactions', 'fuel_card_id', 'fuel_cards', true),
  ('transactions', 'linked_transaction_id', 'transactions', true),
  ('transactions', 'categorized_by_rule_id', 'import_rules', true)
$$;

-- Tables that hold per-user data but are intentionally left out of backups.
CREATE FUNCTION backup_private.excluded_tables() RETURNS text[]
LANGUAGE sql IMMUTABLE SET search_path = pg_catalog AS $$
  SELECT ARRAY['audit_logs','partnerships','telegram_user_links','telegram_bot_state','backup_history']
$$;

-- The categories the app creates for a brand-new account (src/lib/seeds.ts; a test enforces it).
CREATE FUNCTION backup_private.default_categories()
RETURNS TABLE (category text, group_type text, subcategory text)
LANGUAGE sql IMMUTABLE SET search_path = pg_catalog AS $$
  SELECT d.category, d.group_type, s.subcategory
  FROM (VALUES
    ('Casa', 'Despesas', ARRAY['Crédito','Água','Luz','Internet','Limpeza','Gás','IMI','Manutenção','Mesada']),
    ('Compras', 'Despesas', ARRAY['Supermercado','Roupa','Outros']),
    ('Transportes', 'Despesas', ARRAY['Combustível','Portagens','Ubers','Passe','Rep. Auto','IUC']),
    ('Seguros', 'Despesas', ARRAY['Casa','Carro','Acidentes Pessoais','Vida']),
    ('Saúde', 'Despesas', ARRAY['Consulta','Próteses','Medicamentos','Animais']),
    ('Subscrições', 'Despesas', ARRAY['Netflix','Spotify','Piratas','Conta Bancária','Guarda de Títulos','Outras Sub.']),
    ('Comunicações', 'Despesas', ARRAY['Com Pedro','Com Henrique','Com Sofia']),
    ('Impostos', 'Despesas', ARRAY['IMI','IUC']),
    ('Educação', 'Despesas', ARRAY['Edu Henrique','Edu Sofia','Edu Pedro']),
    ('Restaurantes', 'Despesas', ARRAY['Cantina','Rest. Pedro','Rest. Sofia','Todos']),
    ('Cuidado Pessoal', 'Despesas', ARRAY['Depilação','Cabeleireiro','Ginásio','Manicure','Futebol Henrique']),
    ('Férias', 'Despesas', ARRAY['Viagens','Alojamento','Transportes','Bilhetes','Refeições','Extras','Lembranças']),
    ('Fun', 'Despesas', ARRAY['Jornais e Revistas','Jogos de Computador','Euromilhões','Prendas','Cinema','Eventos']),
    ('Rendimentos', 'Rendimentos', ARRAY['Salário Pedro','Salário Sofia','Combustível Sofia','S. Almoço Pedro','S. Almoço Sofia','Renda ANO','Investimentos','R. Extra','Combustível Pedro','Reembolsos SSaúde','Reembolsos SCasa']),
    ('Investimentos', 'Investimentos', ARRAY['Fundos','Ações','Crypto','PPR','Certificados de A','Outros Inv','Empresas'])
  ) AS d(category, group_type, subs), unnest(d.subs) AS s(subcategory)
$$;

---------------------------------------------------------------------------
-- Canonical form and fingerprints
---------------------------------------------------------------------------
-- Canonical JSON: object keys in code-point order, no whitespace, numbers without trailing zeros.
-- Identical to canonicalJson() in src/lib/backup/canonical.ts.
CREATE FUNCTION backup_private.canon(j jsonb) RETURNS text
LANGUAGE plpgsql IMMUTABLE SET search_path = pg_catalog AS $$
BEGIN
  CASE jsonb_typeof(j)
    WHEN 'object' THEN
      RETURN '{' || coalesce((
        SELECT string_agg(to_jsonb(e.key)::text || ':' || backup_private.canon(e.value), ',' ORDER BY e.key COLLATE "C")
        FROM jsonb_each(j) e), '') || '}';
    WHEN 'array' THEN
      RETURN '[' || coalesce((
        SELECT string_agg(backup_private.canon(a.value), ',' ORDER BY a.ord)
        FROM jsonb_array_elements(j) WITH ORDINALITY a(value, ord)), '') || ']';
    WHEN 'number' THEN
      RETURN trim_scale((j #>> '{}')::numeric)::text;
    ELSE
      RETURN j::text;
  END CASE;
END $$;

-- One row in canonical form: every plain column as text (or null), JSON columns as canonical JSON.
CREATE FUNCTION backup_private.row_canon(j jsonb, cols text[], json_cols text[]) RETURNS text
LANGUAGE sql IMMUTABLE SET search_path = pg_catalog AS $$
  SELECT '{' || string_agg(
    to_jsonb(c)::text || ':' ||
    CASE WHEN c = ANY (json_cols) THEN backup_private.canon(coalesce(j -> c, 'null'::jsonb))
         ELSE coalesce(to_jsonb(j ->> c)::text, 'null') END,
    ',' ORDER BY c COLLATE "C") || '}'
  FROM unnest(cols) c
$$;

-- One row as transported: plain columns as text (or null), JSON columns as JSON.
CREATE FUNCTION backup_private.row_obj(j jsonb, cols text[], json_cols text[]) RETURNS jsonb
LANGUAGE sql IMMUTABLE SET search_path = pg_catalog AS $$
  SELECT jsonb_object_agg(c,
    CASE WHEN c = ANY (json_cols) THEN coalesce(j -> c, 'null'::jsonb)
         ELSE coalesce(to_jsonb(j ->> c), 'null'::jsonb) END)
  FROM unnest(cols) c
$$;

-- Identifiers embedded in a saved filter follow the identifier map (forward on restore, backward for comparison).
CREATE FUNCTION backup_private.remap_json(j jsonb, p_op uuid, p_forward boolean) RETURNS jsonb
LANGUAGE plpgsql STABLE SET search_path = pg_catalog AS $$
DECLARE
  t text := j::text;
  m record;
BEGIN
  IF j IS NULL THEN RETURN NULL; END IF;
  FOR m IN SELECT x.old_id::text AS o, x.new_id::text AS n FROM backup_private.restore_id_map x
           WHERE x.operation_id = p_op AND x.old_id <> x.new_id LOOP
    IF p_forward THEN t := replace(t, m.o, m.n); ELSE t := replace(t, m.n, m.o); END IF;
  END LOOP;
  RETURN t::jsonb;
END $$;

-- Restored row -> the identifiers it had in the backup (for comparison only).
CREATE FUNCTION backup_private.unmap_row(j jsonb, p_op uuid, p_entity text) RETURNS jsonb
LANGUAGE sql STABLE SET search_path = pg_catalog AS $$
  SELECT CASE WHEN p_entity = 'saved_filters'
              THEN x.j || jsonb_build_object('filter_config', backup_private.remap_json(x.j -> 'filter_config', p_op, false))
              ELSE x.j END
  FROM (SELECT j || coalesce((
    SELECT jsonb_object_agg(k.col, m.old_id)
    FROM (SELECT 'id'::text AS col, p_entity AS target
          UNION ALL SELECT r.col, r.target FROM backup_private.refs() r WHERE r.entity = p_entity) k
    JOIN backup_private.restore_id_map m
      ON m.operation_id = p_op AND m.entity = k.target AND m.new_id = nullif(j ->> k.col, '')::uuid
  ), '{}'::jsonb) AS j) x
$$;

-- Backup row -> the row to insert for the destination owner.
CREATE FUNCTION backup_private.map_row(r jsonb, p_op uuid, p_entity text, p_uid uuid) RETURNS jsonb
LANGUAGE sql STABLE SET search_path = pg_catalog AS $$
  SELECT CASE WHEN p_entity = 'saved_filters'
              THEN x.j || jsonb_build_object('filter_config', backup_private.remap_json(x.j -> 'filter_config', p_op, true))
              ELSE x.j END
  FROM (SELECT r || jsonb_build_object('user_id', p_uid) || coalesce((
    SELECT jsonb_object_agg(k.col, m.new_id)
    FROM (SELECT 'id'::text AS col, p_entity AS target
          UNION ALL SELECT f.col, f.target FROM backup_private.refs() f WHERE f.entity = p_entity) k
    JOIN backup_private.restore_id_map m
      ON m.operation_id = p_op AND m.entity = k.target AND m.old_id = nullif(r ->> k.col, '')::uuid
  ), '{}'::jsonb) AS j) x
$$;

CREATE FUNCTION backup_private.sha256_hex(t text) RETURNS text
LANGUAGE sql IMMUTABLE SET search_path = pg_catalog AS $$
  SELECT encode(sha256(convert_to(t, 'UTF8')), 'hex')
$$;

-- Fingerprint of everything the owner has in the given scope.
-- With p_op, restored rows are compared under the identifiers they had in the backup.
CREATE FUNCTION backup_private.fingerprint(p_uid uuid, p_kind text, p_op uuid DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql STABLE SET search_path = pg_catalog SET timezone = 'UTC' AS $$
DECLARE
  e record;
  v_cnt bigint;
  v_hash text;
  v_lines text[] := ARRAY[]::text[];
  v_counts jsonb := '{}'::jsonb;
  v_hashes jsonb := '{}'::jsonb;
BEGIN
  FOR e IN SELECT * FROM backup_private.entities() x WHERE p_kind = 'full' OR NOT x.financial ORDER BY x.ord LOOP
    EXECUTE format($q$
      SELECT count(*), backup_private.sha256_hex(coalesce(string_agg(
               backup_private.row_canon(x.j, $2, $3), E'\n' ORDER BY (x.j ->> 'id') COLLATE "C"), ''))
      FROM (SELECT %s AS j FROM public.%I t WHERE t.user_id = $1) x $q$,
      CASE WHEN p_op IS NULL THEN 'to_jsonb(t)' ELSE 'backup_private.unmap_row(to_jsonb(t), $4, $5)' END,
      e.tbl)
    INTO v_cnt, v_hash USING p_uid, e.cols, e.json_cols, p_op, e.entity;
    v_lines := v_lines || (e.entity || ':' || v_cnt || ':' || v_hash);
    v_counts := v_counts || jsonb_build_object(e.entity, v_cnt);
    v_hashes := v_hashes || jsonb_build_object(e.entity, v_hash);
  END LOOP;
  RETURN jsonb_build_object(
    'fingerprint', backup_private.sha256_hex(array_to_string(v_lines, E'\n')),
    'counts', v_counts, 'hashes', v_hashes);
END $$;

-- The same fingerprint, computed over the uploaded (staged) rows of a restore operation.
CREATE FUNCTION backup_private.staged_fingerprint(p_op uuid, p_kind text) RETURNS jsonb
LANGUAGE plpgsql STABLE SET search_path = pg_catalog SET timezone = 'UTC' AS $$
DECLARE
  e record;
  v_cnt bigint;
  v_hash text;
  v_lines text[] := ARRAY[]::text[];
  v_counts jsonb := '{}'::jsonb;
  v_hashes jsonb := '{}'::jsonb;
BEGIN
  FOR e IN SELECT * FROM backup_private.entities() x WHERE p_kind = 'full' OR NOT x.financial ORDER BY x.ord LOOP
    SELECT count(*), backup_private.sha256_hex(coalesce(string_agg(
             backup_private.row_canon(r.value, e.cols, e.json_cols), E'\n' ORDER BY (r.value ->> 'id') COLLATE "C"), ''))
    INTO v_cnt, v_hash
    FROM backup_private.restore_staging s, jsonb_array_elements(s.rows) r
    WHERE s.operation_id = p_op AND s.entity = e.entity;
    v_lines := v_lines || (e.entity || ':' || v_cnt || ':' || v_hash);
    v_counts := v_counts || jsonb_build_object(e.entity, v_cnt);
    v_hashes := v_hashes || jsonb_build_object(e.entity, v_hash);
  END LOOP;
  RETURN jsonb_build_object(
    'fingerprint', backup_private.sha256_hex(array_to_string(v_lines, E'\n')),
    'counts', v_counts, 'hashes', v_hashes);
END $$;

---------------------------------------------------------------------------
-- Guards
---------------------------------------------------------------------------
-- The caller's own id, from the session only. Refuses anonymous callers and the demo account.
CREATE FUNCTION backup_private.require_owner() RETURNS uuid
LANGUAGE plpgsql STABLE SET search_path = pg_catalog AS $$
DECLARE v_uid uuid := auth.uid();
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'BACKUP_NOT_AUTHENTICATED' USING ERRCODE = '42501';
  END IF;
  IF EXISTS (SELECT 1 FROM auth.users u WHERE u.id = v_uid AND lower(u.email) = 'demo@demo.com')
     OR lower(coalesce(auth.jwt() ->> 'email', '')) = 'demo@demo.com' THEN
    RAISE EXCEPTION 'BACKUP_DEMO_FORBIDDEN' USING ERRCODE = '42501';
  END IF;
  RETURN v_uid;
END $$;

-- Seconds since the caller last proved their identity (null when unknown).
CREATE FUNCTION backup_private.auth_age_seconds() RETURNS numeric
LANGUAGE sql STABLE SET search_path = pg_catalog AS $$
  SELECT extract(epoch FROM now()) - max((a.value ->> 'timestamp')::numeric)
  FROM jsonb_array_elements(
    CASE WHEN jsonb_typeof(auth.jwt() -> 'amr') = 'array' THEN auth.jwt() -> 'amr' ELSE '[]'::jsonb END) a
  WHERE jsonb_typeof(a.value) = 'object' AND (a.value ->> 'timestamp') ~ '^[0-9]+$'
$$;

-- Columns or tables the format does not know about. Empty when everything is covered.
CREATE FUNCTION backup_private.unsupported() RETURNS text[]
LANGUAGE sql STABLE SET search_path = pg_catalog AS $$
  WITH known AS (
    SELECT e.tbl, array_agg(DISTINCT c) AS cols
    FROM backup_private.entities() e, unnest(e.cols) c GROUP BY e.tbl
  ), cols AS (
    SELECT c.relname::text AS tbl, a.attname::text AS col
    FROM pg_class c
    JOIN pg_namespace n ON n.oid = c.relnamespace AND n.nspname = 'public'
    JOIN pg_attribute a ON a.attrelid = c.oid AND a.attnum > 0 AND NOT a.attisdropped
    WHERE c.relkind = 'r'
  )
  SELECT coalesce(array_agg(x.item ORDER BY x.item), ARRAY[]::text[]) FROM (
    SELECT c.tbl || '.' || c.col AS item
    FROM cols c JOIN known k ON k.tbl = c.tbl
    WHERE c.col <> ALL (k.cols) AND c.col <> 'user_id'
      AND NOT (c.tbl = 'profiles' AND c.col IN ('id', 'avatar_url', 'created_at', 'updated_at'))
    UNION ALL
    SELECT DISTINCT c.tbl || '.*'
    FROM cols c
    WHERE c.col = 'user_id'
      AND c.tbl NOT IN (SELECT k.tbl FROM known k)
      AND c.tbl <> ALL (backup_private.excluded_tables())
  ) x
$$;

CREATE FUNCTION backup_private.account_state(p_uid uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SET search_path = pg_catalog AS $$
DECLARE
  e record;
  v_cnt bigint;
  v_counts jsonb := '{}'::jsonb;
  v_other bigint := 0;
  v_custom bigint;
BEGIN
  FOR e IN SELECT * FROM backup_private.entities() x WHERE x.tbl <> 'profiles' ORDER BY x.ord LOOP
    EXECUTE format('SELECT count(*) FROM public.%I t WHERE t.user_id = $1', e.tbl) INTO v_cnt USING p_uid;
    v_counts := v_counts || jsonb_build_object(e.entity, v_cnt);
    IF e.entity NOT IN ('categories', 'subcategories') THEN v_other := v_other + v_cnt; END IF;
  END LOOP;
  SELECT
    (SELECT count(*) FROM public.categories c WHERE c.user_id = p_uid
       AND NOT EXISTS (SELECT 1 FROM backup_private.default_categories() d
                       WHERE d.category = c.name AND d.group_type = c.group_type::text))
    + (SELECT count(*) FROM public.subcategories s JOIN public.categories c ON c.id = s.category_id
       WHERE s.user_id = p_uid
       AND NOT EXISTS (SELECT 1 FROM backup_private.default_categories() d
                       WHERE d.category = c.name AND d.group_type = c.group_type::text AND d.subcategory = s.name))
  INTO v_custom;
  RETURN jsonb_build_object('counts', v_counts, 'custom_categories', v_custom,
                            'fresh', v_other = 0 AND v_custom = 0);
END $$;

-- True only inside the database transaction of a running restore.
-- It reads a private table that only the restore routine can write, so no API request can switch it on.
CREATE FUNCTION backup_private.is_restoring() RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog AS $$
  SELECT EXISTS (
    SELECT 1 FROM backup_private.restore_marker m
    WHERE m.xid = pg_current_xact_id() AND m.pid = pg_backend_pid())
$$;

CREATE FUNCTION backup_private.cleanup_expired() RETURNS integer
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
DECLARE v_n integer;
BEGIN
  DELETE FROM backup_private.restore_operations o WHERE o.created_at < now() - interval '12 hours';
  GET DIAGNOSTICS v_n = ROW_COUNT;
  UPDATE public.backup_history h SET status = 'failed'
  WHERE h.status = 'started' AND h.created_at < now() - interval '12 hours';
  RETURN v_n;
END $$;

---------------------------------------------------------------------------
-- Export
---------------------------------------------------------------------------
CREATE FUNCTION public.backup_account_state() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog AS $$
DECLARE v_uid uuid := backup_private.require_owner();
BEGIN
  RETURN backup_private.account_state(v_uid)
      || jsonb_build_object('unsupported', to_jsonb(backup_private.unsupported()));
END $$;

CREATE FUNCTION public.backup_export_begin(p_kind text, p_purpose text, p_format_version text) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog SET statement_timeout = '120s' AS $$
DECLARE
  v_uid uuid := backup_private.require_owner();
  v_unsupported text[] := backup_private.unsupported();
  v_fp jsonb;
  v_id uuid;
BEGIN
  IF p_kind IS NULL OR p_kind NOT IN ('full', 'config') OR p_purpose IS NULL OR p_purpose NOT IN ('manual', 'safety')
     OR (p_purpose = 'safety' AND p_kind <> 'full')
     OR p_format_version IS NULL OR p_format_version !~ '^[0-9]+\.[0-9]+\.[0-9]+$' THEN
    RAISE EXCEPTION 'BACKUP_INVALID_REQUEST';
  END IF;
  IF cardinality(v_unsupported) > 0 THEN
    RAISE EXCEPTION 'BACKUP_UNSUPPORTED_SCHEMA: %', array_to_string(v_unsupported, ', ');
  END IF;
  UPDATE public.backup_history h SET status = 'failed'
  WHERE h.user_id = v_uid AND h.status = 'started';
  v_fp := backup_private.fingerprint(v_uid, p_kind);
  INSERT INTO public.backup_history (user_id, kind, purpose, format_version, transaction_count, fingerprint)
  VALUES (v_uid, p_kind, p_purpose, p_format_version,
          coalesce((v_fp -> 'counts' ->> 'transactions')::integer, 0), v_fp ->> 'fingerprint')
  RETURNING id INTO v_id;
  RETURN v_fp || jsonb_build_object(
    'history_id', v_id,
    'entities', (SELECT jsonb_agg(jsonb_build_object('entity', x.entity, 'cols', x.cols, 'json_cols', x.json_cols) ORDER BY x.ord)
                 FROM backup_private.entities() x WHERE p_kind = 'full' OR NOT x.financial));
END $$;

CREATE FUNCTION public.backup_export_page(p_entity text, p_after uuid DEFAULT NULL, p_limit integer DEFAULT 1000) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog SET timezone = 'UTC' AS $$
DECLARE
  v_uid uuid := backup_private.require_owner();
  e record;
  v_rows jsonb;
BEGIN
  SELECT * INTO e FROM backup_private.entities() x WHERE x.entity = p_entity;
  IF NOT FOUND THEN RAISE EXCEPTION 'BACKUP_INVALID_REQUEST'; END IF;
  IF e.tbl = 'profiles' THEN
    IF p_after IS NOT NULL THEN RETURN '[]'::jsonb; END IF;
    SELECT coalesce(jsonb_agg(backup_private.row_obj(to_jsonb(t), e.cols, e.json_cols)), '[]'::jsonb)
    INTO v_rows FROM public.profiles t WHERE t.user_id = v_uid;
    RETURN v_rows;
  END IF;
  EXECUTE format($q$
    SELECT coalesce(jsonb_agg(backup_private.row_obj(x.j, $2, $3) ORDER BY x.id), '[]'::jsonb)
    FROM (SELECT t.id, to_jsonb(t) AS j FROM public.%I t
          WHERE t.user_id = $1 AND ($4::uuid IS NULL OR t.id > $4::uuid)
          ORDER BY t.id LIMIT $5) x $q$, e.tbl)
  INTO v_rows USING v_uid, e.cols, e.json_cols, p_after, least(greatest(coalesce(p_limit, 1000), 1), 1000);
  RETURN v_rows;
END $$;

CREATE FUNCTION public.backup_export_finish(p_history uuid, p_ok boolean, p_file_size bigint, p_encrypted boolean, p_client_fingerprint text) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog SET statement_timeout = '120s' AS $$
DECLARE
  v_uid uuid := backup_private.require_owner();
  h public.backup_history;
  v_fp jsonb;
BEGIN
  SELECT * INTO h FROM public.backup_history x WHERE x.id = p_history AND x.user_id = v_uid FOR UPDATE;
  IF NOT FOUND OR h.status <> 'started' THEN RAISE EXCEPTION 'BACKUP_INVALID_REQUEST'; END IF;
  IF NOT coalesce(p_ok, false) THEN
    UPDATE public.backup_history x SET status = 'failed', completed_at = now() WHERE x.id = h.id;
    RETURN jsonb_build_object('status', 'failed', 'reason', 'client');
  END IF;
  v_fp := backup_private.fingerprint(v_uid, h.kind);
  IF (v_fp ->> 'fingerprint') IS DISTINCT FROM h.fingerprint
     OR p_client_fingerprint IS DISTINCT FROM h.fingerprint THEN
    UPDATE public.backup_history x SET status = 'failed', completed_at = now() WHERE x.id = h.id;
    RETURN jsonb_build_object('status', 'failed', 'reason', 'changed');
  END IF;
  UPDATE public.backup_history x
  SET status = 'completed', completed_at = now(),
      file_size_bytes = greatest(coalesce(p_file_size, 0), 0), encrypted = coalesce(p_encrypted, false)
  WHERE x.id = h.id;
  RETURN jsonb_build_object('status', 'completed', 'fingerprint', h.fingerprint);
END $$;

---------------------------------------------------------------------------
-- Restore
---------------------------------------------------------------------------
CREATE FUNCTION backup_private.check_mode(p_uid uuid, p_mode text, p_kind text, p_safety uuid) RETURNS void
LANGUAGE plpgsql STABLE SET search_path = pg_catalog AS $$
DECLARE
  h public.backup_history;
  v_age numeric;
BEGIN
  IF p_mode = 'replace' THEN
    IF p_kind <> 'full' THEN RAISE EXCEPTION 'BACKUP_MODE_NOT_ALLOWED'; END IF;
    v_age := backup_private.auth_age_seconds();
    IF v_age IS NULL OR v_age > 600 OR v_age < -60 THEN RAISE EXCEPTION 'BACKUP_REAUTH_REQUIRED'; END IF;
    SELECT * INTO h FROM public.backup_history x
    WHERE x.id = p_safety AND x.user_id = p_uid AND x.purpose = 'safety' AND x.kind = 'full'
      AND x.status = 'completed' AND x.completed_at > now() - interval '60 minutes';
    IF NOT FOUND THEN RAISE EXCEPTION 'BACKUP_SAFETY_REQUIRED'; END IF;
    IF (backup_private.fingerprint(p_uid, 'full') ->> 'fingerprint') IS DISTINCT FROM h.fingerprint THEN
      RAISE EXCEPTION 'BACKUP_DATA_CHANGED';
    END IF;
  ELSIF p_mode = 'fresh' THEN
    IF NOT (backup_private.account_state(p_uid) ->> 'fresh')::boolean THEN
      RAISE EXCEPTION 'BACKUP_ACCOUNT_NOT_EMPTY';
    END IF;
  ELSE
    RAISE EXCEPTION 'BACKUP_INVALID_REQUEST';
  END IF;
END $$;

CREATE FUNCTION public.backup_restore_begin(p_mode text, p_kind text, p_safety_backup uuid DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog SET statement_timeout = '120s' AS $$
DECLARE
  v_uid uuid := backup_private.require_owner();
  v_id uuid;
  v_exp timestamptz;
BEGIN
  IF p_mode IS NULL OR p_kind IS NULL OR p_kind NOT IN ('full', 'config') THEN
    RAISE EXCEPTION 'BACKUP_INVALID_REQUEST';
  END IF;
  -- One restore at a time per owner; anything left from an earlier attempt is removed now.
  DELETE FROM backup_private.restore_operations o WHERE o.user_id = v_uid AND o.status <> 'committed';
  PERFORM backup_private.check_mode(v_uid, p_mode, p_kind, p_safety_backup);
  INSERT INTO backup_private.restore_operations (user_id, mode, kind, safety_backup_id)
  VALUES (v_uid, p_mode, p_kind, p_safety_backup)
  RETURNING id, expires_at INTO v_id, v_exp;
  RETURN jsonb_build_object('operation_id', v_id, 'expires_at', v_exp, 'chunk_rows', 500);
END $$;

CREATE FUNCTION public.backup_restore_stage(p_operation uuid, p_entity text, p_chunk integer, p_rows jsonb) RETURNS integer
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
DECLARE
  v_uid uuid := backup_private.require_owner();
  o backup_private.restore_operations;
  v_n integer;
  v_total bigint;
BEGIN
  SELECT * INTO o FROM backup_private.restore_operations x WHERE x.id = p_operation AND x.user_id = v_uid FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'BACKUP_OPERATION_NOT_FOUND'; END IF;
  IF o.status <> 'open' THEN RAISE EXCEPTION 'BACKUP_OPERATION_NOT_OPEN'; END IF;
  IF o.expires_at < now() THEN RAISE EXCEPTION 'BACKUP_OPERATION_EXPIRED'; END IF;
  IF NOT EXISTS (SELECT 1 FROM backup_private.entities() e
                 WHERE e.entity = p_entity AND (o.kind = 'full' OR NOT e.financial)) THEN
    RAISE EXCEPTION 'BACKUP_ENTITY_NOT_ALLOWED: %', left(coalesce(p_entity, ''), 60);
  END IF;
  IF p_chunk IS NULL OR p_chunk < 0 OR p_rows IS NULL OR jsonb_typeof(p_rows) <> 'array' THEN
    RAISE EXCEPTION 'BACKUP_INVALID_REQUEST';
  END IF;
  v_n := jsonb_array_length(p_rows);
  IF v_n < 1 OR v_n > 1000 THEN RAISE EXCEPTION 'BACKUP_INVALID_REQUEST'; END IF;
  SELECT coalesce(sum(s.row_count), 0) INTO v_total
  FROM backup_private.restore_staging s WHERE s.operation_id = o.id AND s.entity = p_entity;
  IF v_total + v_n > 50000 THEN RAISE EXCEPTION 'BACKUP_LIMIT_EXCEEDED: %', p_entity; END IF;
  INSERT INTO backup_private.restore_staging (operation_id, entity, chunk, row_count, rows)
  VALUES (o.id, p_entity, p_chunk, v_n, p_rows);
  RETURN v_n;
END $$;

CREATE FUNCTION public.backup_restore_seal(p_operation uuid) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog SET statement_timeout = '120s' AS $$
DECLARE
  v_uid uuid := backup_private.require_owner();
  o backup_private.restore_operations;
  e record;
  f record;
  v_bad bigint;
  v_cnt bigint;
  v_fp jsonb;
BEGIN
  SELECT * INTO o FROM backup_private.restore_operations x WHERE x.id = p_operation AND x.user_id = v_uid FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'BACKUP_OPERATION_NOT_FOUND'; END IF;
  IF o.status <> 'open' THEN RAISE EXCEPTION 'BACKUP_OPERATION_NOT_OPEN'; END IF;
  IF o.expires_at < now() THEN RAISE EXCEPTION 'BACKUP_OPERATION_EXPIRED'; END IF;

  FOR e IN SELECT * FROM backup_private.entities() x WHERE o.kind = 'full' OR NOT x.financial ORDER BY x.ord LOOP
    -- Exactly the known fields, nothing more and nothing less.
    SELECT count(*), count(*) FILTER (WHERE jsonb_typeof(r.value) <> 'object' OR NOT (r.value ?& e.cols)
             OR (SELECT count(*) FROM jsonb_object_keys(r.value)) <> cardinality(e.cols))
    INTO v_cnt, v_bad
    FROM backup_private.restore_staging s, jsonb_array_elements(s.rows) r
    WHERE s.operation_id = o.id AND s.entity = e.entity;
    IF v_bad > 0 THEN RAISE EXCEPTION 'BACKUP_INVALID_ROW: %', e.entity; END IF;
    IF e.tbl = 'profiles' THEN
      IF v_cnt <> 1 THEN RAISE EXCEPTION 'BACKUP_INVALID_ROW: %', e.entity; END IF;
      CONTINUE;
    END IF;
    SELECT count(*) FILTER (WHERE coalesce(r.value ->> 'id', '') !~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'),
           count(*) - count(DISTINCT r.value ->> 'id')
    INTO v_bad, v_cnt
    FROM backup_private.restore_staging s, jsonb_array_elements(s.rows) r
    WHERE s.operation_id = o.id AND s.entity = e.entity;
    IF v_bad > 0 THEN RAISE EXCEPTION 'BACKUP_INVALID_ID: %', e.entity; END IF;
    IF v_cnt > 0 THEN RAISE EXCEPTION 'BACKUP_DUPLICATE_ID: %', e.entity; END IF;
  END LOOP;

  FOR f IN SELECT r.* FROM backup_private.refs() r JOIN backup_private.entities() x ON x.entity = r.entity
           WHERE r.hard AND (o.kind = 'full' OR NOT x.financial) LOOP
    SELECT count(*) INTO v_bad
    FROM backup_private.restore_staging s, jsonb_array_elements(s.rows) r
    WHERE s.operation_id = o.id AND s.entity = f.entity
      AND (r.value ->> f.col) IS NOT NULL
      AND NOT EXISTS (
        SELECT 1 FROM backup_private.restore_staging s2, jsonb_array_elements(s2.rows) r2
        WHERE s2.operation_id = o.id AND s2.entity = f.target AND (r2.value ->> 'id') = (r.value ->> f.col));
    IF v_bad > 0 THEN RAISE EXCEPTION 'BACKUP_BROKEN_REFERENCE: %.%', f.entity, f.col; END IF;
  END LOOP;

  v_fp := backup_private.staged_fingerprint(o.id, o.kind);
  UPDATE backup_private.restore_operations x
  SET status = 'sealed', payload_hash = v_fp ->> 'fingerprint'
  WHERE x.id = o.id;
  RETURN jsonb_build_object('payload_hash', v_fp ->> 'fingerprint', 'counts', v_fp -> 'counts');
END $$;

CREATE FUNCTION public.backup_restore_commit(p_operation uuid, p_payload_hash text) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog SET statement_timeout = '120s' SET timezone = 'UTC' AS $$
DECLARE
  v_uid uuid := backup_private.require_owner();
  o backup_private.restore_operations;
  h public.backup_history;
  e record;
  v_fp jsonb;
  v_after jsonb;
  v_n bigint;
  v_kept bigint := 0;
  v_new bigint := 0;
  v_groups bigint := 0;
  v_diff bigint := 0;
  v_totals jsonb := '[]'::jsonb;
  v_profile jsonb;
  v_progress jsonb;
  t_start timestamptz := clock_timestamp();
  t_lock timestamptz;
  t_delete timestamptz;
  t_insert timestamptz;
  v_report jsonb;
BEGIN
  PERFORM set_config('lock_timeout', '5s', true);
  -- One restore at a time per owner.
  IF NOT pg_try_advisory_xact_lock(hashtextextended('backup_restore:' || v_uid::text, 0)) THEN
    RAISE EXCEPTION 'BACKUP_RESTORE_IN_PROGRESS';
  END IF;
  SELECT * INTO o FROM backup_private.restore_operations x WHERE x.id = p_operation AND x.user_id = v_uid FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'BACKUP_OPERATION_NOT_FOUND'; END IF;
  -- Single use: a committed, unsealed or expired operation can never run (again).
  IF o.status <> 'sealed' THEN RAISE EXCEPTION 'BACKUP_OPERATION_NOT_READY'; END IF;
  IF o.expires_at < now() THEN RAISE EXCEPTION 'BACKUP_OPERATION_EXPIRED'; END IF;
  IF p_payload_hash IS NULL OR p_payload_hash IS DISTINCT FROM o.payload_hash THEN
    RAISE EXCEPTION 'BACKUP_PAYLOAD_MISMATCH';
  END IF;
  -- The uploaded rows must still be exactly what was validated and confirmed.
  v_fp := backup_private.staged_fingerprint(o.id, o.kind);
  IF (v_fp ->> 'fingerprint') IS DISTINCT FROM o.payload_hash THEN
    RAISE EXCEPTION 'BACKUP_PAYLOAD_CHANGED';
  END IF;

  -- Short write lock on the tables being replaced (reads are never blocked), taken after all cheap checks.
  LOCK TABLE public.import_rows, public.transactions, public.bank_update_dates, public.imports,
             public.budgets, public.saved_filters, public.import_rules, public.card_expense_subcategories,
             public.fuel_cards, public.recurring_rules, public.event_labels, public.subcategories,
             public.categories IN SHARE ROW EXCLUSIVE MODE;
  t_lock := clock_timestamp();

  -- Mode rules, recent sign-in and "nothing changed since the safety backup", all re-checked under the lock.
  PERFORM backup_private.check_mode(v_uid, o.mode, o.kind, o.safety_backup_id);

  INSERT INTO backup_private.restore_marker (xid, pid, operation_id)
  VALUES (pg_current_xact_id(), pg_backend_pid(), o.id);

  -- Remove what is being replaced (only this owner's rows; in a fresh account only the default categories).
  IF o.mode = 'replace' THEN
    DELETE FROM public.import_rows t WHERE t.user_id = v_uid;
    DELETE FROM public.transactions t WHERE t.user_id = v_uid;
    DELETE FROM public.bank_update_dates t WHERE t.user_id = v_uid;
    DELETE FROM public.imports t WHERE t.user_id = v_uid;
    DELETE FROM public.budgets t WHERE t.user_id = v_uid;
    DELETE FROM public.saved_filters t WHERE t.user_id = v_uid;
    DELETE FROM public.import_rules t WHERE t.user_id = v_uid;
    DELETE FROM public.card_expense_subcategories t WHERE t.user_id = v_uid;
    DELETE FROM public.fuel_cards t WHERE t.user_id = v_uid;
    DELETE FROM public.recurring_rules t WHERE t.user_id = v_uid;
    DELETE FROM public.event_labels t WHERE t.user_id = v_uid;
  END IF;
  DELETE FROM public.subcategories t WHERE t.user_id = v_uid;
  DELETE FROM public.categories t WHERE t.user_id = v_uid;
  t_delete := clock_timestamp();

  -- Identifier map: keep the original id when nobody uses it, otherwise generate a new one.
  FOR e IN SELECT * FROM backup_private.entities() x
           WHERE x.tbl <> 'profiles' AND (o.kind = 'full' OR NOT x.financial) ORDER BY x.ord LOOP
    EXECUTE format($q$
      INSERT INTO backup_private.restore_id_map (operation_id, entity, old_id, new_id)
      SELECT $1, $2, (r.value ->> 'id')::uuid,
             CASE WHEN EXISTS (SELECT 1 FROM public.%I t WHERE t.id = (r.value ->> 'id')::uuid)
                  THEN gen_random_uuid() ELSE (r.value ->> 'id')::uuid END
      FROM backup_private.restore_staging s, jsonb_array_elements(s.rows) r
      WHERE s.operation_id = $1 AND s.entity = $2 $q$, e.tbl) USING o.id, e.entity;
  END LOOP;
  -- Fresh statistics, so that the per-row identifier lookups below use the index.
  ANALYZE backup_private.restore_id_map;
  SELECT count(*) FILTER (WHERE m.old_id = m.new_id), count(*) FILTER (WHERE m.old_id <> m.new_id)
  INTO v_kept, v_new FROM backup_private.restore_id_map m WHERE m.operation_id = o.id;

  -- Insert in dependency order. Each table is one statement, so movements that point to each other
  -- (including cycles) are accepted together and never need a later update.
  FOR e IN SELECT * FROM backup_private.entities() x
           WHERE x.tbl <> 'profiles' AND (o.kind = 'full' OR NOT x.financial) ORDER BY x.ord LOOP
    EXECUTE format($q$
      INSERT INTO public.%I
      SELECT (x.rec).* FROM (
        SELECT jsonb_populate_record(NULL::public.%I, backup_private.map_row(r.value, $1, $2, $3)) AS rec
        FROM backup_private.restore_staging s, jsonb_array_elements(s.rows) r
        WHERE s.operation_id = $1 AND s.entity = $2
        OFFSET 0) x $q$, e.tbl, e.tbl) USING o.id, e.entity, v_uid;
  END LOOP;

  -- Preferences (the account identity itself is never touched).
  SELECT r.value INTO v_profile FROM backup_private.restore_staging s, jsonb_array_elements(s.rows) r
  WHERE s.operation_id = o.id AND s.entity = 'profile';
  UPDATE public.profiles p
  SET display_name = v_profile ->> 'display_name', currency = v_profile ->> 'currency',
      locale = v_profile ->> 'locale', date_format = v_profile ->> 'date_format',
      categorization_engine = v_profile ->> 'categorization_engine'
  WHERE p.user_id = v_uid;
  GET DIAGNOSTICS v_n = ROW_COUNT;
  IF v_n <> 1 THEN RAISE EXCEPTION 'BACKUP_PROFILE_MISSING'; END IF;
  IF o.kind = 'full' THEN
    SELECT r.value INTO v_progress FROM backup_private.restore_staging s, jsonb_array_elements(s.rows) r
    WHERE s.operation_id = o.id AND s.entity = 'profile_progress';
    UPDATE public.profiles p SET movements_updated_until = (v_progress ->> 'movements_updated_until')::date
    WHERE p.user_id = v_uid;
  END IF;
  t_insert := clock_timestamp();

  -- Reconciliation 1: every restored record, field by field, under its original identifiers.
  v_after := backup_private.fingerprint(v_uid, o.kind, o.id);
  IF (v_after ->> 'fingerprint') IS DISTINCT FROM o.payload_hash THEN
    RAISE EXCEPTION 'BACKUP_VERIFY_FAILED: %', (
      SELECT coalesce(string_agg(k, ', '), 'unknown') FROM jsonb_object_keys(v_after -> 'hashes') k
      WHERE (v_after -> 'hashes' ->> k) IS DISTINCT FROM (v_fp -> 'hashes' ->> k));
  END IF;

  -- Reconciliation 2: exact signed totals by year, month, currency, bank, category, direction and group.
  IF o.kind = 'full' THEN
    WITH staged AS (
      SELECT concat_ws('|', left(r.value ->> 'date', 7), coalesce(r.value ->> 'currency', '~'),
               coalesce(r.value ->> 'bank_source', '~'), coalesce(r.value ->> 'category_id', '~'),
               coalesce(r.value ->> 'direction', '~'), r.value ->> 'macro_group') AS k,
             sum((r.value ->> 'amount')::numeric) AS total, count(*) AS n
      FROM backup_private.restore_staging s, jsonb_array_elements(s.rows) r
      WHERE s.operation_id = o.id AND s.entity = 'transactions' GROUP BY 1
    ), restored AS (
      SELECT concat_ws('|', to_char(t.date, 'YYYY-MM'), coalesce(t.currency, '~'),
               coalesce(t.bank_source, '~'), coalesce(m.old_id::text, '~'),
               coalesce(t.direction, '~'), t.macro_group::text) AS k,
             sum(t.amount) AS total, count(*) AS n
      FROM public.transactions t
      LEFT JOIN backup_private.restore_id_map m
        ON m.operation_id = o.id AND m.entity = 'categories' AND m.new_id = t.category_id
      WHERE t.user_id = v_uid GROUP BY 1
    )
    SELECT count(*), count(*) FILTER (WHERE s.total IS DISTINCT FROM r.total OR s.n IS DISTINCT FROM r.n)
    INTO v_groups, v_diff
    FROM staged s FULL JOIN restored r USING (k);
    IF v_diff > 0 THEN RAISE EXCEPTION 'BACKUP_TOTALS_MISMATCH: % groups', v_diff; END IF;

    SELECT coalesce(jsonb_agg(jsonb_build_object('currency', x.currency, 'group', x.grp,
             'total', x.total::text, 'count', x.n) ORDER BY x.currency, x.grp), '[]'::jsonb)
    INTO v_totals
    FROM (SELECT t.currency, t.macro_group::text AS grp, sum(t.amount) AS total, count(*) AS n
          FROM public.transactions t WHERE t.user_id = v_uid GROUP BY 1, 2) x;
  END IF;

  v_report := jsonb_build_object(
    'mode', o.mode, 'kind', o.kind, 'restored_at', now(),
    'counts', v_after -> 'counts', 'fingerprint', v_after ->> 'fingerprint',
    'ids_preserved', v_kept, 'ids_regenerated', v_new,
    'total_groups_compared', v_groups, 'totals', v_totals,
    'timings_ms', jsonb_build_object(
      'checks', round(extract(epoch FROM t_lock - t_start) * 1000),
      'delete', round(extract(epoch FROM t_delete - t_lock) * 1000),
      'insert', round(extract(epoch FROM t_insert - t_delete) * 1000),
      'verify', round(extract(epoch FROM clock_timestamp() - t_insert) * 1000),
      'write_lock_held', round(extract(epoch FROM clock_timestamp() - t_lock) * 1000)));

  -- Counts only: no financial content in the log.
  INSERT INTO public.audit_logs (user_id, action, entity_type, new_data, source)
  VALUES (v_uid, 'restore', 'backup',
          jsonb_build_object('mode', o.mode, 'kind', o.kind, 'counts', v_after -> 'counts'), 'backup');

  -- The decrypted upload is removed in the same transaction that makes the restore visible.
  DELETE FROM backup_private.restore_marker m WHERE m.operation_id = o.id;
  DELETE FROM backup_private.restore_staging s WHERE s.operation_id = o.id;
  DELETE FROM backup_private.restore_id_map m WHERE m.operation_id = o.id;
  UPDATE backup_private.restore_operations x
  SET status = 'committed', finished_at = now(), report = v_report WHERE x.id = o.id;
  RETURN v_report;
END $$;

-- Runs in its own transaction, so it still cleans up after a restore that failed and rolled back.
CREATE FUNCTION public.backup_restore_cancel(p_operation uuid) RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
DECLARE
  v_uid uuid := backup_private.require_owner();
  v_n integer;
BEGIN
  DELETE FROM backup_private.restore_operations o
  WHERE o.user_id = v_uid AND o.status <> 'committed' AND (p_operation IS NULL OR o.id = p_operation);
  GET DIAGNOSTICS v_n = ROW_COUNT;
  RETURN v_n > 0;
END $$;

CREATE FUNCTION public.backup_restore_status(p_operation uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog AS $$
DECLARE
  v_uid uuid := backup_private.require_owner();
  o backup_private.restore_operations;
BEGIN
  SELECT * INTO o FROM backup_private.restore_operations x WHERE x.id = p_operation AND x.user_id = v_uid;
  IF NOT FOUND THEN RETURN jsonb_build_object('status', 'not_found'); END IF;
  RETURN jsonb_build_object('status', o.status, 'report', o.report, 'expires_at', o.expires_at);
END $$;

---------------------------------------------------------------------------
-- Movement trigger: identical to the previous version, plus the restore guard on the first line.
---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.set_transaction_categorization_meta()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO 'public'
AS $function$
BEGIN
  IF backup_private.is_restoring() THEN
    RETURN NEW;
  END IF;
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
$function$;

---------------------------------------------------------------------------
-- Privileges: nothing for PUBLIC or anonymous callers; signed-in users get only the entry points.
---------------------------------------------------------------------------
REVOKE ALL ON ALL FUNCTIONS IN SCHEMA backup_private FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION backup_private.is_restoring() TO authenticated, service_role;

REVOKE ALL ON FUNCTION public.backup_account_state() FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.backup_export_begin(text, text, text) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.backup_export_page(text, uuid, integer) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.backup_export_finish(uuid, boolean, bigint, boolean, text) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.backup_restore_begin(text, text, uuid) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.backup_restore_stage(uuid, text, integer, jsonb) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.backup_restore_seal(uuid) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.backup_restore_commit(uuid, text) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.backup_restore_cancel(uuid) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.backup_restore_status(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.backup_account_state() TO authenticated;
GRANT EXECUTE ON FUNCTION public.backup_export_begin(text, text, text) TO authenticated;
GRANT EXECUTE ON FUNCTION public.backup_export_page(text, uuid, integer) TO authenticated;
GRANT EXECUTE ON FUNCTION public.backup_export_finish(uuid, boolean, bigint, boolean, text) TO authenticated;
GRANT EXECUTE ON FUNCTION public.backup_restore_begin(text, text, uuid) TO authenticated;
GRANT EXECUTE ON FUNCTION public.backup_restore_stage(uuid, text, integer, jsonb) TO authenticated;
GRANT EXECUTE ON FUNCTION public.backup_restore_seal(uuid) TO authenticated;
GRANT EXECUTE ON FUNCTION public.backup_restore_commit(uuid, text) TO authenticated;
GRANT EXECUTE ON FUNCTION public.backup_restore_cancel(uuid) TO authenticated;
GRANT EXECUTE ON FUNCTION public.backup_restore_status(uuid) TO authenticated;
