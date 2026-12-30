-- Customer number allocation and duplicate detection. No existing numbers are changed.
begin;
alter table public.homecare_customers
  add column if not exists legacy_number_conflict boolean default false,
  add column if not exists organization_number text,
  add column if not exists previous_personal_number text,
  add column if not exists customer_number_changed_at timestamptz,
  add column if not exists customer_number_changed_by uuid,
  add column if not exists merged_into_customer_id text,
  add column if not exists merged_at timestamptz,
  add column if not exists merged_by uuid;

create or replace function public.homecare_customer_number_key(p_value text)
returns text language sql immutable set search_path=pg_catalog as $$
  select case when trim(p_value) ~ '^[0-9]{1,30}$' then coalesce(nullif(ltrim(trim(p_value),'0'),''),'0') else nullif(lower(trim(p_value)),'') end
$$;
revoke all on function public.homecare_customer_number_key(text) from public,anon,authenticated;
grant execute on function public.homecare_customer_number_key(text) to service_role;
-- Mark only extra historical rows, not their business identifiers. Keep an indexed
-- representative for each number. Legacy rows remain visible until human review.
with ranked as (
 select id,tenant_id,row_number() over(partition by tenant_id,public.homecare_customer_number_key(personal_number)
 order by created_at,id) as n
 from public.homecare_customers where deleted_at is null and public.homecare_customer_number_key(personal_number) is not null
)
update public.homecare_customers c set legacy_number_conflict=true
from ranked r where c.tenant_id=r.tenant_id and c.id=r.id and r.n>1 and not coalesce(c.legacy_number_conflict,false);
create unique index if not exists homecare_customer_number_unique_live
 on public.homecare_customers(tenant_id,public.homecare_customer_number_key(personal_number))
 where deleted_at is null and not coalesce(legacy_number_conflict,false);

-- The partial index is grandfathering only. This guard also sees the
-- exceptional legacy rows and disallows creating further exceptions.
create or replace function public.homecare_guard_customer_number()
returns trigger language plpgsql security definer set search_path=public,pg_temp as $$
begin
 if tg_op='UPDATE' then
   if new.tenant_id is distinct from old.tenant_id then raise exception 'CUSTOMER_TENANT_IMMUTABLE' using errcode='23514'; end if;
   if new.personal_number is not distinct from old.personal_number and
     not (old.deleted_at is not null and new.deleted_at is null) then
     if coalesce(new.legacy_number_conflict,false) and not coalesce(old.legacy_number_conflict,false) then
      raise exception 'NEW_CUSTOMER_NUMBER_EXCEPTION_FORBIDDEN' using errcode='23514';
     end if;
     return new;
   end if;
 end if;
 -- The existing privileged backup/restore wrapper may recreate grandfathered
 -- historical rows exactly, but the normal application cannot create exceptions.
 if tg_op='INSERT' and current_setting('workcore.operations_restore',true)='1' then return new; end if;
 perform pg_advisory_xact_lock(hashtextextended('workcore-customer:'||new.tenant_id::text,0));
 if coalesce(new.legacy_number_conflict,false) then raise exception 'NEW_CUSTOMER_NUMBER_EXCEPTION_FORBIDDEN' using errcode='23514'; end if;
 if new.deleted_at is null and exists(select 1 from public.homecare_customers c
  where c.tenant_id=new.tenant_id and c.id<>new.id and c.deleted_at is null
  and public.homecare_customer_number_key(c.personal_number)=public.homecare_customer_number_key(new.personal_number)) then
   raise exception 'CUSTOMER_NUMBER_ALREADY_ASSIGNED' using errcode='23505';
 end if;
 return new;
end $$;
revoke all on function public.homecare_guard_customer_number() from public,anon,authenticated;
drop trigger if exists guard_customer_number on public.homecare_customers;
create trigger guard_customer_number before insert or update of tenant_id,personal_number,legacy_number_conflict,deleted_at on public.homecare_customers
 for each row execute function public.homecare_guard_customer_number();

create or replace function public.homecare_customer_identity(p text)
returns text language sql immutable set search_path=pg_catalog as $$
 select nullif(regexp_replace(lower(translate(trim(coalesce(p,'')),'åäöÅÄÖéÉüÜß','aaoaaoeeuus')),'[^[:alnum:]]','','g'),'')
$$;
create or replace function public.homecare_customer_phone_key(p text)
returns text language sql immutable set search_path=pg_catalog as $$
 select case when length(digits)>=7 then right(digits,least(9,length(digits))) end
 from (select regexp_replace(coalesce(p,''),'[^0-9]','','g') digits) s
$$;
-- Suffix comparison is only a warning; never automatic identity resolution.
create or replace function public.homecare_customer_duplicate_candidates(p_tenant uuid,p_input jsonb)
returns jsonb language sql stable security definer set search_path=public,pg_temp as $$
 select coalesce(jsonb_agg(jsonb_build_object('id',c.id,'name',c.name,'company',c.company_name,'personalNumber',c.personal_number,'archived',c.archived) order by c.created_at,c.id),'[]'::jsonb)
 from public.homecare_customers c
 where c.tenant_id=p_tenant and c.deleted_at is null and (
    public.homecare_customer_identity(c.name)=public.homecare_customer_identity(p_input->>'name')
    or public.homecare_customer_identity(c.company_name)=public.homecare_customer_identity(p_input->>'company')
    or public.homecare_customer_identity(c.organization_number)=public.homecare_customer_identity(p_input->>'organizationNumber')
    or lower(trim(nullif(c.portal_login_email,'')))=lower(trim(nullif(p_input->>'identityEmail','')))
    or exists(select 1 from public.homecare_customer_contacts ct where ct.tenant_id=c.tenant_id and ct.customer_id=c.id and ct.deleted_at is null and (
      lower(trim(nullif(ct.email,'')))=lower(trim(nullif(p_input->>'identityEmail','')))
      or exists(select 1 from unnest(array[ct.phone,ct.phone2]) a(phone),unnest(array[p_input->>'identityPhone',p_input->>'identityPhone2']) b(phone)
       where public.homecare_customer_phone_key(a.phone)=public.homecare_customer_phone_key(b.phone))
    ))
    or (not exists(select 1 from public.homecare_customer_contacts ct where ct.tenant_id=c.tenant_id and ct.customer_id=c.id and ct.deleted_at is null) and (
      lower(trim(nullif(c.email,'')))=lower(trim(nullif(p_input->>'identityEmail','')))
      or exists(select 1 from unnest(array[c.phone,c.phone2]) a(phone),unnest(array[p_input->>'identityPhone',p_input->>'identityPhone2']) b(phone)
       where public.homecare_customer_phone_key(a.phone)=public.homecare_customer_phone_key(b.phone))
    ))
 )
$$;
revoke all on function public.homecare_customer_duplicate_candidates(uuid,jsonb) from public,anon,authenticated;
grant execute on function public.homecare_customer_duplicate_candidates(uuid,jsonb) to service_role;

-- Read-only preflight, includes archived live customers; excludes tombstones.
create or replace function public.homecare_customer_number_audit(p_tenant uuid)
returns jsonb language sql stable security definer set search_path=public,pg_temp as $$
 select coalesce(jsonb_agg(to_jsonb(d) order by d.number),'[]'::jsonb) from (
 select public.homecare_customer_number_key(personal_number) number, count(*) count,
 jsonb_agg(jsonb_build_object('id',id,'name',name,'personalNumber',personal_number,'archived',archived,'revision',revision) order by created_at,id) customers
 from public.homecare_customers where tenant_id=p_tenant and deleted_at is null and public.homecare_customer_number_key(personal_number) is not null
 group by public.homecare_customer_number_key(personal_number) having count(*)>1
 ) d
$$;
revoke all on function public.homecare_customer_number_audit(uuid) from public,anon,authenticated;
grant execute on function public.homecare_customer_number_audit(uuid) to service_role;

-- Human-approved repair for distinct customers sharing a historical number.
create or replace function public.homecare_reassign_duplicate_number(p_tenant uuid,p_customer text,p_revision bigint,p_actor uuid)
returns jsonb language plpgsql security definer set search_path=public,pg_temp as $$
declare c public.homecare_customers%rowtype; assigned text;
begin
 if p_actor is null or p_revision is null then raise exception 'CUSTOMER_NUMBER_REVIEW_REQUIRED' using errcode='22023'; end if;
 perform pg_advisory_xact_lock(hashtextextended('workcore-customer:'||p_tenant::text,0));
 lock table public.homecare_billing_items in share row exclusive mode;
 select * into c from public.homecare_customers where tenant_id=p_tenant and id=p_customer and deleted_at is null for update;
 if c.id is null or c.revision<>p_revision then raise exception 'CUSTOMER_NUMBER_REVIEW_REQUIRED' using errcode='23514'; end if;
 if not exists(select 1 from public.homecare_customers x where x.tenant_id=p_tenant and x.id<>c.id and x.deleted_at is null
   and public.homecare_customer_number_key(x.personal_number)=public.homecare_customer_number_key(c.personal_number)) then
   raise exception 'NO_DUPLICATE_CUSTOMER_NUMBER' using errcode='23514'; end if;
 if exists(select 1 from public.homecare_billing_items where tenant_id=p_tenant and customer_id=p_customer
   and (coalesce(invoice_status,'entwurf')<>'entwurf' or nullif(invoice_number,'') is not null)) then
   raise exception 'CUSTOMER_NUMBER_ISSUED_INVOICE' using errcode='23514'; end if;
 select (coalesce(max(case when trim(personal_number) ~ '^[0-9]{1,30}$' then trim(personal_number)::numeric end),0)+1)::text into assigned
   from public.homecare_customers where tenant_id=p_tenant;
 if length(assigned)>30 then raise exception 'CUSTOMER_NUMBER_RANGE_EXHAUSTED' using errcode='22003'; end if;
 assigned:=lpad(assigned,greatest(3,length(assigned)),'0');
 update public.homecare_customers set previous_personal_number=c.personal_number,customer_number_changed_at=now(),
   customer_number_changed_by=p_actor,personal_number=assigned,legacy_number_conflict=false,revision=revision+1 where tenant_id=p_tenant and id=p_customer;
 update public.homecare_customers x set legacy_number_conflict=false,revision=revision+1
 where x.tenant_id=p_tenant and x.deleted_at is null and x.legacy_number_conflict and
   public.homecare_customer_number_key(x.personal_number)=public.homecare_customer_number_key(c.personal_number)
   and not exists(select 1 from public.homecare_customers y where y.tenant_id=p_tenant and y.id<>x.id and y.deleted_at is null and
     public.homecare_customer_number_key(y.personal_number)=public.homecare_customer_number_key(x.personal_number));
 return jsonb_build_object('ok',true,'id',p_customer,'previousNumber',c.personal_number,'number',assigned);
end $$;
revoke all on function public.homecare_reassign_duplicate_number(uuid,text,bigint,uuid) from public,anon,authenticated;
grant execute on function public.homecare_reassign_duplicate_number(uuid,text,bigint,uuid) to service_role;

create or replace function public.homecare_apply_customer_mutation(
  p_mutation_id uuid,
  p_entity_type text,
  p_entity_id text,
  p_operation text,
  p_resource_id text,
  p_tenant_id uuid,
  p_payload jsonb default '{}'::jsonb,
  p_expected_revision bigint default null
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  existing_mutation public.homecare_sync_mutations%rowtype;
  customer_row public.homecare_customers%rowtype;
  contact_row public.homecare_customer_contacts%rowtype;
  response jsonb;
  tenant uuid := p_tenant_id;
  requested_primary boolean;
  candidate_ids jsonb;
  assigned_number text;
begin
  if tenant is null then raise exception 'Mandant fehlt.' using errcode = '22023'; end if;
  if p_entity_type not in ('customer','customer_contact') then
    raise exception 'Nicht unterstützte Kundenmutation: %', p_entity_type using errcode = '22023';
  end if;
  if p_operation not in ('create','update','delete','restore') then
    raise exception 'Unbekannte Kundenoperation: %', p_operation using errcode = '22023';
  end if;

  -- Serialize all customer/contact operations in a tenant, before journal lookup.
  perform pg_advisory_xact_lock(hashtextextended('workcore-customer:' || tenant::text,0));
  perform pg_advisory_xact_lock(hashtext(tenant::text || ':' || p_mutation_id::text));
  select * into existing_mutation from public.homecare_sync_mutations
  where tenant_id = tenant and mutation_id = p_mutation_id;
  if found and existing_mutation.status in ('synced','conflict') then
    return existing_mutation.response_payload;
  end if;
  insert into public.homecare_sync_mutations (
    mutation_id, tenant_id, entity_type, entity_id, operation, status,
    expected_revision, request_payload
  ) values (
    p_mutation_id, tenant, p_entity_type, p_entity_id, p_operation, 'syncing',
    p_expected_revision, coalesce(p_payload, '{}'::jsonb)
  ) on conflict (tenant_id, mutation_id) do update set status='syncing',updated_at=now();

  if p_entity_type = 'customer' then
    select * into customer_row from public.homecare_customers
    where tenant_id=tenant and id=p_entity_id for update;
    if p_operation = 'create' then
      if found then
        response := jsonb_build_object('status','conflict','mutationId',p_mutation_id,'record',to_jsonb(customer_row),'error','Der Kunde existiert bereits.');
      else
        candidate_ids := public.homecare_customer_duplicate_candidates(tenant,p_payload);
        if exists(select 1 from jsonb_array_elements(candidate_ids) candidate
          where not (coalesce(p_payload->'duplicateAcknowledgedIds','[]'::jsonb) @> jsonb_build_array(candidate->>'id'))) then
          response := jsonb_build_object('status','conflict','mutationId',p_mutation_id,
            'error','CUSTOMER_DUPLICATE_REVIEW','record',jsonb_build_object('duplicateCandidates',candidate_ids));
        else
        select (coalesce(max(case when trim(personal_number) ~ '^[0-9]{1,30}$' then trim(personal_number)::numeric end),0)+1)::text
          into assigned_number from public.homecare_customers where tenant_id=tenant;
        if length(assigned_number)>30 then raise exception 'CUSTOMER_NUMBER_RANGE_EXHAUSTED' using errcode='22003'; end if;
        assigned_number := lpad(assigned_number,greatest(3,length(assigned_number)),'0');
        insert into public.homecare_customers (
          id, tenant_id, personal_number, company_name, organization_number, name, email, phone, phone2, address, billing_address,
          billing_address_mode, language, portal_login_email, portal_password,
          portal_status, balance, notes, report_mail_body, weekly_report_mail_body,
          offer_mail_body, order_confirmation_mail_body, work_time_visibility,
          billable, archived, portal_login_history, revision, deleted_at
        ) values (
          p_entity_id, tenant, assigned_number, nullif(p_payload->>'company',''), nullif(trim(p_payload->>'organizationNumber'),''),
          coalesce(nullif(p_payload->>'name',''),'Unbenannter Kunde'), nullif(p_payload->>'identityEmail',''),
          nullif(p_payload->>'identityPhone',''),nullif(p_payload->>'identityPhone2',''),nullif(p_payload->>'address',''),
          nullif(p_payload->>'billingAddress',''), coalesce(nullif(p_payload->>'billingAddressMode',''),'Kundenadresse'),
          coalesce(nullif(p_payload->>'language',''),'Deutsch'), nullif(p_payload->>'portalLoginEmail',''), null,
          coalesce(nullif(p_payload->>'portalStatus',''),'einladen'), coalesce(public.homecare_text_to_numeric(p_payload->>'balance'),0),
          nullif(p_payload->>'notes',''), nullif(p_payload->>'reportMailBody',''),
          nullif(p_payload->>'weeklyReportMailBody',''), nullif(p_payload->>'offerMailBody',''),
          nullif(p_payload->>'orderConfirmationMailBody',''), coalesce(nullif(p_payload->>'workTimeVisibility',''),'service'),
          coalesce((p_payload->>'billable')::boolean,true), coalesce((p_payload->>'archived')::boolean,false),
          case when jsonb_typeof(p_payload->'portalLoginHistory')='array' then p_payload->'portalLoginHistory' else '[]'::jsonb end,
          1, null
        ) returning * into customer_row;
        end if;
      end if;
    elsif not found then
      response := jsonb_build_object('status','conflict','mutationId',p_mutation_id,'error','Der Kunde existiert auf dem Server nicht mehr.');
    elsif customer_row.merged_into_customer_id is not null then
      response := jsonb_build_object('status','conflict','mutationId',p_mutation_id,'record',to_jsonb(customer_row),'error','CUSTOMER_MERGED');
    elsif p_expected_revision is not null and customer_row.revision <> p_expected_revision then
      response := jsonb_build_object('status','conflict','mutationId',p_mutation_id,'record',to_jsonb(customer_row),'error','Der Kunde wurde auf einem anderen Gerät geändert.');
    elsif p_operation = 'delete' then
      if not customer_row.archived then
        response := jsonb_build_object('status','conflict','mutationId',p_mutation_id,'record',to_jsonb(customer_row),'error','Der Kunde muss vor dem Löschen archiviert werden.');
      elsif exists (select 1 from public.homecare_objects where tenant_id=tenant and owner_customer_id=p_entity_id and not archived)
        or exists (select 1 from public.homecare_jobs where tenant_id=tenant and customer_id=p_entity_id and status not in ('erledigt','abgerechnet','storniert'))
        or exists (select 1 from public.homecare_billing_items where tenant_id=tenant and customer_id=p_entity_id and paid_at is null and cancelled_at is null)
        or exists (select 1 from public.homecare_portal_access where tenant_id=tenant and customer_id=p_entity_id and status='active') then
        response := jsonb_build_object('status','conflict','mutationId',p_mutation_id,'record',to_jsonb(customer_row),'error','Aktive abhängige Datensätze verhindern das Löschen dieses Kunden.');
      else
        update public.homecare_customers set deleted_at=now(),revision=revision+1
        where tenant_id=tenant and id=p_entity_id returning * into customer_row;
        update public.homecare_customer_contacts set deleted_at=coalesce(deleted_at,now()),revision=revision+1
        where tenant_id=tenant and customer_id=p_entity_id and deleted_at is null;
      end if;
    elsif p_operation = 'restore' and customer_row.deleted_at is not null and exists (
      select 1 from public.homecare_customers other where other.tenant_id=tenant and other.id<>p_entity_id and other.deleted_at is null
        and public.homecare_customer_number_key(other.personal_number)=public.homecare_customer_number_key(customer_row.personal_number)
    ) then
      response := jsonb_build_object('status','conflict','mutationId',p_mutation_id,'record',to_jsonb(customer_row),'error','CUSTOMER_NUMBER_ALREADY_ASSIGNED');
    elsif p_operation = 'restore' then
      update public.homecare_customers set deleted_at=null,legacy_number_conflict=false,revision=revision+1
      where tenant_id=tenant and id=p_entity_id returning * into customer_row;
    else
      update public.homecare_customers customer set
        company_name=case when p_payload?'company' then nullif(p_payload->>'company','') else customer.company_name end,
        organization_number=case when p_payload?'organizationNumber' then nullif(trim(p_payload->>'organizationNumber'),'') else customer.organization_number end,
        name=case when p_payload?'name' then coalesce(nullif(p_payload->>'name',''),customer.name) else customer.name end,
        address=case when p_payload?'address' then nullif(p_payload->>'address','') else customer.address end,
        billing_address=case when p_payload?'billingAddress' then nullif(p_payload->>'billingAddress','') else customer.billing_address end,
        billing_address_mode=case when p_payload?'billingAddressMode' then coalesce(nullif(p_payload->>'billingAddressMode',''),'Kundenadresse') else customer.billing_address_mode end,
        language=case when p_payload?'language' then coalesce(nullif(p_payload->>'language',''),'Deutsch') else customer.language end,
        portal_login_email=case when p_payload?'portalLoginEmail' then nullif(p_payload->>'portalLoginEmail','') else customer.portal_login_email end,
        portal_status=case when p_payload?'portalStatus' then coalesce(nullif(p_payload->>'portalStatus',''),'einladen') else customer.portal_status end,
        balance=case when p_payload?'balance' then coalesce(public.homecare_text_to_numeric(p_payload->>'balance'),0) else customer.balance end,
        notes=case when p_payload?'notes' then nullif(p_payload->>'notes','') else customer.notes end,
        report_mail_body=case when p_payload?'reportMailBody' then nullif(p_payload->>'reportMailBody','') else customer.report_mail_body end,
        weekly_report_mail_body=case when p_payload?'weeklyReportMailBody' then nullif(p_payload->>'weeklyReportMailBody','') else customer.weekly_report_mail_body end,
        offer_mail_body=case when p_payload?'offerMailBody' then nullif(p_payload->>'offerMailBody','') else customer.offer_mail_body end,
        order_confirmation_mail_body=case when p_payload?'orderConfirmationMailBody' then nullif(p_payload->>'orderConfirmationMailBody','') else customer.order_confirmation_mail_body end,
        work_time_visibility=case when p_payload?'workTimeVisibility' then coalesce(nullif(p_payload->>'workTimeVisibility',''),'service') else customer.work_time_visibility end,
        billable=case when p_payload?'billable' then (p_payload->>'billable')::boolean else customer.billable end,
        archived=case when p_payload?'archived' then (p_payload->>'archived')::boolean else customer.archived end,
        portal_login_history=case when jsonb_typeof(p_payload->'portalLoginHistory')='array' then p_payload->'portalLoginHistory' else customer.portal_login_history end,
        deleted_at=null,revision=revision+1
      where tenant_id=tenant and id=p_entity_id returning * into customer_row;
    end if;
    if response is null then response := jsonb_build_object('status','synced','mutationId',p_mutation_id,'record',to_jsonb(customer_row)); end if;
  else
    select * into contact_row from public.homecare_customer_contacts
    where tenant_id=tenant and id=p_entity_id for update;
    requested_primary := coalesce((p_payload->>'isPrimary')::boolean, contact_row.is_primary, false);
    if exists(select 1 from public.homecare_customers where tenant_id=tenant and id=p_resource_id and merged_into_customer_id is not null) then
      response := jsonb_build_object('status','conflict','mutationId',p_mutation_id,'error','CUSTOMER_MERGED');
    elsif p_operation = 'create' then
      if found then
        response := jsonb_build_object('status','conflict','mutationId',p_mutation_id,'record',to_jsonb(contact_row),'error','Der Ansprechpartner existiert bereits.');
      elsif not exists (select 1 from public.homecare_customers where tenant_id=tenant and id=p_resource_id and deleted_at is null) then
        response := jsonb_build_object('status','conflict','mutationId',p_mutation_id,'error','Der zugehörige Kunde existiert nicht oder wurde gelöscht.');
      else
        if requested_primary then
          update public.homecare_customer_contacts set is_primary=false,revision=revision+1
          where tenant_id=tenant and customer_id=p_resource_id and is_primary and deleted_at is null;
        end if;
        insert into public.homecare_customer_contacts (
          id,tenant_id,customer_id,name,role,email,phone,phone2,notes,is_primary,revision,deleted_at
        ) values (
          p_entity_id,tenant,p_resource_id,coalesce(p_payload->>'name',''),nullif(p_payload->>'role',''),
          nullif(p_payload->>'email',''),nullif(p_payload->>'phone',''),nullif(p_payload->>'phone2',''),
          nullif(p_payload->>'notes',''),requested_primary,1,null
        ) returning * into contact_row;
      end if;
    elsif not found or contact_row.customer_id <> p_resource_id then
      response := jsonb_build_object('status','conflict','mutationId',p_mutation_id,'error','Der Ansprechpartner existiert im Kundenkontext nicht mehr.');
    elsif p_expected_revision is not null and contact_row.revision <> p_expected_revision then
      response := jsonb_build_object('status','conflict','mutationId',p_mutation_id,'record',to_jsonb(contact_row),'error','Der Ansprechpartner wurde auf einem anderen Gerät geändert.');
    elsif p_operation = 'delete' then
      update public.homecare_customer_contacts set deleted_at=now(),is_primary=false,revision=revision+1
      where tenant_id=tenant and id=p_entity_id returning * into contact_row;
    elsif p_operation = 'restore' then
      if requested_primary then
        update public.homecare_customer_contacts set is_primary=false,revision=revision+1
        where tenant_id=tenant and customer_id=p_resource_id and id<>p_entity_id and is_primary and deleted_at is null;
      end if;
      update public.homecare_customer_contacts set deleted_at=null,is_primary=requested_primary,revision=revision+1
      where tenant_id=tenant and id=p_entity_id returning * into contact_row;
    else
      if requested_primary and not contact_row.is_primary then
        update public.homecare_customer_contacts set is_primary=false,revision=revision+1
        where tenant_id=tenant and customer_id=p_resource_id and id<>p_entity_id and is_primary and deleted_at is null;
      end if;
      update public.homecare_customer_contacts contact set
        name=case when p_payload?'name' then coalesce(p_payload->>'name','') else contact.name end,
        role=case when p_payload?'role' then nullif(p_payload->>'role','') else contact.role end,
        email=case when p_payload?'email' then nullif(p_payload->>'email','') else contact.email end,
        phone=case when p_payload?'phone' then nullif(p_payload->>'phone','') else contact.phone end,
        phone2=case when p_payload?'phone2' then nullif(p_payload->>'phone2','') else contact.phone2 end,
        notes=case when p_payload?'notes' then nullif(p_payload->>'notes','') else contact.notes end,
        is_primary=requested_primary,deleted_at=null,revision=revision+1
      where tenant_id=tenant and id=p_entity_id returning * into contact_row;
    end if;
    if response is null then response := jsonb_build_object('status','synced','mutationId',p_mutation_id,'record',to_jsonb(contact_row)); end if;
  end if;

  update public.homecare_sync_mutations set
    applied_at=case when response->>'status'='synced' then now() else null end,
    error=response->>'error',response_payload=response,status=response->>'status',updated_at=now()
  where tenant_id=tenant and mutation_id=p_mutation_id;
  return response;
end;
$$;

revoke all on function public.homecare_apply_customer_mutation(uuid,text,text,text,text,uuid,jsonb,bigint) from public, anon, authenticated;
grant execute on function public.homecare_apply_customer_mutation(uuid,text,text,text,text,uuid,jsonb,bigint) to service_role;

commit;
