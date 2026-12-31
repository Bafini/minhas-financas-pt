-- Run only on an empty test project under the SQL editor role.
begin;
do $$ begin if exists(select from auth.users) then raise exception 'Requires empty test project'; end if; end $$;
insert into auth.users(id,email,role,aud,email_confirmed_at)
select gen_random_uuid(), n||'@example.invalid','authenticated','authenticated',now() from unnest(array['a','b','c']) n;
insert into public.transactions(user_id,date,amount,macro_group)
select id,current_date,10,'Despesas' from auth.users;
select set_config('test.'||left(email,1),id::text,true) from auth.users;
set local role authenticated;
do $$
declare a uuid:=current_setting('test.a')::uuid; b uuid:=current_setting('test.b')::uuid; c uuid:=current_setting('test.c')::uuid;
begin
 perform set_config('request.jwt.claim.sub',a::text,true);
 begin
  insert into public.partnerships(requester_id,target_id,target_email,status) values(a,b,'b@example.invalid','accepted');
  raise exception 'Expected pending only';
 exception when insufficient_privilege then null; end;
 begin
  insert into public.partnerships(requester_id,target_id,target_email) values(a,b,'c@example.invalid');
  raise exception 'Expected email binding';
 exception when insufficient_privilege then null; end;
 insert into public.partnerships(requester_id,target_id,target_email) values(a,b,'b@example.invalid');
 delete from public.partnerships where status='pending';
 if not found then raise exception 'Cancel failed'; end if;
 insert into public.partnerships(requester_id,target_id,target_email) values(a,b,'b@example.invalid');
 update public.partnerships set status='accepted' where status='pending';
 if found or (select count(*) from public.transactions)<>1 then raise exception 'Pending isolation'; end if;
 perform set_config('request.jwt.claim.sub',b::text,true);
 update public.partnerships set status='rejected' where status='pending';
 if not found then raise exception 'Reject failed'; end if;
 for i in 1..2 loop
  perform set_config('request.jwt.claim.sub',a::text,true);
  insert into public.partnerships(requester_id,target_id,target_email,permission_level)
  values(a,b,'b@example.invalid',case when i=1 then 'read' else 'full' end);
  perform set_config('request.jwt.claim.sub',b::text,true);
  begin
   update public.partnerships set permission_level='full' where status='pending';
   raise exception 'Expected immutable permission';
  exception when insufficient_privilege then null; end;
  update public.partnerships set status='accepted' where status='pending' and requester_email='a@example.invalid';
  if not found or (select count(*) from public.transactions)<>2 then raise exception 'Acceptance'; end if;
  update public.transactions set amount=11 where user_id=a;
  if found<>(i=2) then raise exception 'Recipient write scope'; end if;
  perform set_config('request.jwt.claim.sub',c::text,true);
  if exists(select from public.partnerships) or (select count(*) from public.transactions)<>1
    or public.get_partner_id(a) is not null or public.is_partnership_member(a,b) then raise exception 'Third party isolation'; end if;
  perform set_config('request.jwt.claim.sub',a::text,true);
  update public.transactions set amount=12 where user_id=b;
  if not found then raise exception 'Requester write'; end if;
  if jsonb_array_length(public.backup_export_page('transactions'))<>1 then raise exception 'Export scope'; end if;
  if i=2 then perform set_config('request.jwt.claim.sub',b::text,true); end if;
  update public.partnerships set status='dissolved' where status='accepted';
  if not found or (select count(*) from public.transactions)<>1 then raise exception 'Dissolution'; end if;
 end loop;
end $$;
select 'PASS' as partnership_tests;
rollback;
