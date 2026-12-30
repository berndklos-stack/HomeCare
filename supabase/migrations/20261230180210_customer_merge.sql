begin;
-- Explicitly list relational customer references. Do not rewrite issued invoice
-- snapshots, retired stock history or permission grants.
create or replace function public.homecare_customer_merge_preview(p_tenant uuid,p_source text,p_target text)
returns jsonb language plpgsql stable security definer set search_path=public,pg_temp as $$
declare s public.homecare_customers%rowtype; t public.homecare_customers%rowtype; counts jsonb:='{}'; blockers jsonb:='[]'; item record; n bigint;
begin
 if p_source=p_target or p_tenant is null then raise exception 'INVALID_CUSTOMER_PAIR' using errcode='22023'; end if;
 select * into s from public.homecare_customers where tenant_id=p_tenant and id=p_source and deleted_at is null;
 select * into t from public.homecare_customers where tenant_id=p_tenant and id=p_target and deleted_at is null;
 if s.id is null or t.id is null or s.merged_into_customer_id is not null or t.merged_into_customer_id is not null then
  raise exception 'CUSTOMER_NOT_FOUND' using errcode='P0002';
 end if;
 for item in select * from (values
 ('homecare_objects','owner_customer_id'),('homecare_jobs','customer_id'),('homecare_reports','customer_id'),
 ('homecare_billing_items','customer_id'),('homecare_portal_messages','customer_id'),
 ('homecare_customer_contacts','customer_id'),('homecare_customer_service_conditions','customer_id'),
 ('homecare_inventory_movements','customer_id'),('homecare_portal_access','customer_id')) v(tbl,col)
 loop
  execute format('select count(*) from public.%I where tenant_id=$1 and %I=$2',item.tbl,item.col) into n using p_tenant,p_source;
  counts:=counts||jsonb_build_object(item.tbl,n);
 end loop;
 select count(*) into n from public.homecare_media where tenant_id=p_tenant and owner_type='customer' and owner_id=p_source;
 counts:=counts||jsonb_build_object('homecare_media',n);
 if exists(select 1 from public.homecare_billing_items where tenant_id=p_tenant and customer_id=p_source and invoice_status<>'entwurf') then
  blockers:=blockers||jsonb_build_array('ISSUED_INVOICES: choose the invoiced customer as target; issued records remain immutable');
 end if;
 if exists(select 1 from public.homecare_inventory_movements where tenant_id=p_tenant and customer_id=p_source) then
  blockers:=blockers||jsonb_build_array('LEGACY_STOCK_HISTORY: choose the customer with stock history as target');
 end if;
 if exists(select 1 from public.homecare_portal_access where tenant_id=p_tenant and customer_id in(p_source,p_target) and status='active') then
  blockers:=blockers||jsonb_build_array('ACTIVE_PORTAL_ACCESS: review and revoke access before merging');
 end if;
 if exists(select 1 from public.homecare_customer_service_conditions a join public.homecare_customer_service_conditions b
  on a.tenant_id=b.tenant_id and a.service_id=b.service_id where a.tenant_id=p_tenant and a.customer_id=p_source and b.customer_id=p_target and a.deleted_at is null and b.deleted_at is null) then
  blockers:=blockers||jsonb_build_array('OVERLAPPING_CUSTOMER_CONDITIONS: review conditions before merging');
 end if;
 -- Fail closed if a newer schema introduces unhandled customer foreign keys.
 for item in
  select distinct c.conrelid::regclass::text as tbl
  from pg_constraint c where c.contype='f' and c.confrelid='public.homecare_customers'::regclass
 loop
  if regexp_replace(item.tbl,'^public\.','') not in ('homecare_objects','homecare_jobs','homecare_reports','homecare_billing_items','homecare_portal_messages','homecare_customer_contacts','homecare_customer_service_conditions','homecare_inventory_movements','homecare_portal_access') then
   blockers:=blockers||jsonb_build_array('UNKNOWN_CUSTOMER_REFERENCE: '||item.tbl);
  end if;
 end loop;
 return jsonb_build_object('sourceId',s.id,'targetId',t.id,'sourceRevision',s.revision,'targetRevision',t.revision,'counts',counts,'blockers',blockers);
end $$;
revoke all on function public.homecare_customer_merge_preview(uuid,text,text) from public,anon,authenticated;
grant execute on function public.homecare_customer_merge_preview(uuid,text,text) to service_role;

create or replace function public.homecare_merge_customers(p_tenant uuid,p_source text,p_target text,p_actor uuid,p_preview jsonb)
returns jsonb language plpgsql security definer set search_path=public,pg_temp as $$
declare checked jsonb; s public.homecare_customers%rowtype; t public.homecare_customers%rowtype;
begin
 if p_actor is null then raise exception 'MERGE_ACTOR_REQUIRED' using errcode='22023'; end if;
 perform pg_advisory_xact_lock(hashtextextended('workcore-customer:'||p_tenant::text,0));
 -- Same lock order for all merges, and prevent a new reference between preview
 -- verification and moving records. Scope writes below to precisely one tenant.
 lock table public.homecare_customers,public.homecare_customer_contacts,public.homecare_customer_service_conditions,
   public.homecare_objects,public.homecare_jobs,public.homecare_reports,public.homecare_billing_items,
   public.homecare_portal_messages,public.homecare_portal_access,public.homecare_inventory_movements,public.homecare_media
   in share row exclusive mode;
 select * into s from public.homecare_customers where tenant_id=p_tenant and id=p_source for update;
 if s.merged_into_customer_id=p_target then
  return jsonb_build_object('ok',true,'alreadyMerged',true,'sourceId',p_source,'targetId',p_target);
 end if;
 checked:=public.homecare_customer_merge_preview(p_tenant,p_source,p_target);
 if checked is distinct from p_preview or jsonb_array_length(checked->'blockers')>0 then
  raise exception 'MERGE_REVIEW_REQUIRED' using errcode='23514';
 end if;
 select * into t from public.homecare_customers where tenant_id=p_tenant and id=p_target for update;
 -- Keep the selected target's master data. Every source field remains retained
 -- in the source tombstone; primary contacts become secondary, never deleted.
 update public.homecare_customer_contacts set is_primary=false
  where tenant_id=p_tenant and customer_id=p_source and is_primary
   and exists(select 1 from public.homecare_customer_contacts x where x.tenant_id=p_tenant and x.customer_id=p_target and x.deleted_at is null and x.is_primary);
 update public.homecare_customer_contacts set customer_id=p_target where tenant_id=p_tenant and customer_id=p_source;
 update public.homecare_customer_service_conditions set customer_id=p_target where tenant_id=p_tenant and customer_id=p_source;
 update public.homecare_objects set owner_customer_id=p_target where tenant_id=p_tenant and owner_customer_id=p_source;
 update public.homecare_jobs set customer_id=p_target where tenant_id=p_tenant and customer_id=p_source;
 update public.homecare_reports set customer_id=p_target where tenant_id=p_tenant and customer_id=p_source;
 update public.homecare_billing_items set customer_id=p_target where tenant_id=p_tenant and customer_id=p_source;
 update public.homecare_portal_messages set customer_id=p_target where tenant_id=p_tenant and customer_id=p_source;
 update public.homecare_media set owner_id=p_target where tenant_id=p_tenant and owner_type='customer' and owner_id=p_source;
 -- Inactive portal grants deliberately remain associated with their historical
 -- identity instead of granting a potentially broader scope to another user.
 update public.homecare_customers set archived=true,deleted_at=now(),merged_into_customer_id=p_target,merged_at=now(),merged_by=p_actor
  where tenant_id=p_tenant and id=p_source;
 -- Mark the target changed and remove its legacy exception only if unique.
 update public.homecare_customers c set legacy_number_conflict=case when exists(
   select 1 from public.homecare_customers x where x.tenant_id=c.tenant_id and x.id<>c.id and x.deleted_at is null
   and public.homecare_customer_number_key(x.personal_number)=public.homecare_customer_number_key(c.personal_number)) then c.legacy_number_conflict else false end,
   revision=revision+1 where tenant_id=p_tenant and id=p_target;
 return jsonb_build_object('ok',true,'sourceId',p_source,'targetId',p_target,'counts',checked->'counts');
end $$;
revoke all on function public.homecare_merge_customers(uuid,text,text,uuid,jsonb) from public,anon,authenticated;
grant execute on function public.homecare_merge_customers(uuid,text,text,uuid,jsonb) to service_role;

-- Subsequent stale mutations must not put references back on merged customers.
create or replace function public.homecare_reject_merged_customer_reference()
returns trigger language plpgsql security definer set search_path=public,pg_temp as $$
declare cid text; merged text;
begin
 cid:=to_jsonb(new)->>tg_argv[0];
 if cid is null then return new; end if;
 if tg_op='UPDATE' and (to_jsonb(old)->>tg_argv[0]) is not distinct from cid then return new; end if;
 select merged_into_customer_id into merged from public.homecare_customers where tenant_id=new.tenant_id and id=cid for share;
 if merged is not null then raise exception 'CUSTOMER_MERGED' using errcode='23514'; end if;
 return new;
end $$;
revoke all on function public.homecare_reject_merged_customer_reference() from public,anon,authenticated;
do $$ declare r record; begin
 for r in select * from (values ('homecare_objects','owner_customer_id'),('homecare_jobs','customer_id'),
 ('homecare_reports','customer_id'),('homecare_billing_items','customer_id'),('homecare_portal_messages','customer_id'),
 ('homecare_customer_contacts','customer_id'),('homecare_customer_service_conditions','customer_id'),('homecare_portal_access','customer_id')) v(tbl,col)
 loop
 execute format('drop trigger if exists reject_merged_customer_reference on public.%I',r.tbl);
 execute format('create trigger reject_merged_customer_reference before insert or update of %I on public.%I for each row execute function public.homecare_reject_merged_customer_reference(%L)',r.col,r.tbl,r.col);
 end loop;
end $$;
commit;
