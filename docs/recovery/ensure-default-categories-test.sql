begin;
with fixture as (
 insert into auth.users(id,email,role,aud,email_confirmed_at)
 values(gen_random_uuid(),gen_random_uuid()::text||'@example.invalid','authenticated','authenticated',now()) returning id
)
select set_config('request.jwt.claim.sub',id::text,true) from fixture;
set local role authenticated;
select public.ensure_default_categories();
select public.ensure_default_categories();
do $$ begin
 if (select count(*) from public.categories where user_id=auth.uid())<>15 or
    (select count(distinct name) from public.categories where user_id=auth.uid())<>15 or
    (select count(*) from public.subcategories where user_id=auth.uid())<>80 or
    (public.backup_account_state()->>'fresh')::boolean is not true then raise exception 'Unexpected seed counts'; end if;
 update public.categories set name='QA custom' where name='Casa' and user_id=auth.uid();
 perform public.ensure_default_categories();
 if not exists(select from public.categories where user_id=auth.uid() and name='QA custom') then raise exception 'Existing data overwritten'; end if;
end $$;
select 'PASS' result;
rollback;
