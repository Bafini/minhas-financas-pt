BEGIN;
-- Apply after the backup schema and application grants, before the matching UI.
-- Reuse the same default list that determines eligibility for fresh restores.
grant execute on function backup_private.default_categories() to authenticated;
create or replace function public.ensure_default_categories()
returns void language plpgsql volatile security invoker set search_path = pg_catalog as $$
declare
  owner_id uuid := auth.uid();
begin
  if owner_id is null then raise insufficient_privilege; end if;
  if exists (select from public.categories where user_id = owner_id) then return; end if;

  -- Serialize first loads across tabs and devices. Recheck after acquiring the lock.
  perform pg_advisory_xact_lock(hashtextextended('seed_categories:' || owner_id::text, 0));
  if exists (select from public.categories where user_id = owner_id) then return; end if;

  with defaults as materialized (
    select category, group_type, subcategory, ordinality
    from backup_private.default_categories() with ordinality
  ), created as (
    insert into public.categories(user_id, name, group_type)
    select owner_id, category, group_type::public.macro_group
    from defaults group by category, group_type order by min(ordinality)
    returning id, name, group_type
  )
  insert into public.subcategories(user_id, category_id, name, sort_order)
  select owner_id, c.id, d.subcategory,
         row_number() over (partition by c.id order by d.ordinality) - 1
  from created c join defaults d on d.category=c.name and d.group_type=c.group_type::text;
end $$;
revoke all on function public.ensure_default_categories() from public, anon;
grant execute on function public.ensure_default_categories() to authenticated;
COMMIT;
