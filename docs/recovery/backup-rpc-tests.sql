-- Run only on an empty test project under the SQL editor role.
begin;
do $$ begin if exists(select from auth.users) then raise exception 'Requires empty test project'; end if; end $$;
insert into auth.users(id,email,role,aud,email_confirmed_at)
select gen_random_uuid(), n||'@example.invalid','authenticated','authenticated',now() from unnest(array['a','b','c']) n;
insert into public.transactions(user_id,date,amount,macro_group)
select id,current_date,10,'Despesas' from auth.users where email='a@example.invalid';
select set_config('test.'||left(email,1),id::text,true) from auth.users;
set local role authenticated;
do $$
declare src text:=current_setting('test.a'); dst text:=current_setting('test.b');
 meta jsonb; e text; pages jsonb:='{}'; op uuid; h text;
begin
 perform set_config('request.jwt.claim.sub',src,true);
 meta:=public.backup_export_begin('full','manual','1.0.0');
 for e in select value->>'entity' from jsonb_array_elements(meta->'entities') loop
  pages:=pages || jsonb_build_object(e,public.backup_export_page(e));
 end loop;
 if public.backup_export_finish((meta->>'history_id')::uuid,true,1,true,meta->>'fingerprint')->>'status' is distinct from 'completed' then raise exception 'export'; end if;
 perform set_config('request.jwt.claim.sub',dst,true);
 if (public.backup_account_state()->>'fresh')::boolean is not true then raise exception 'fresh'; end if;
 op:=(public.backup_restore_begin('fresh','full',null)->>'operation_id')::uuid;
 if not public.backup_restore_cancel(op) then raise exception 'cancel'; end if;
 op:=(public.backup_restore_begin('fresh','full',null)->>'operation_id')::uuid;
 perform set_config('request.jwt.claim.sub',src,true);
 if public.backup_restore_status(op)->>'status' is distinct from 'not_found' or public.backup_restore_cancel(op) then raise exception 'owner isolation'; end if;
 perform set_config('request.jwt.claim.sub',dst,true);
 for e in select jsonb_object_keys(pages) loop
  if jsonb_array_length(pages->e)>0 then perform public.backup_restore_stage(op,e,0,pages->e); end if;
 end loop;
 h:=public.backup_restore_seal(op)->>'payload_hash';
 if h is distinct from meta->>'fingerprint' then raise exception 'payload'; end if;
 perform public.backup_restore_commit(op,h);
 if public.backup_restore_status(op)->>'status' is distinct from 'committed' or
 (select count(*) from public.transactions where user_id=dst::uuid and amount=10)<>1 then raise exception 'restore'; end if;
end $$;
select 'PASS' as backup_rpcs;
rollback;
