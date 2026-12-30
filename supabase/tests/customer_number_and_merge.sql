-- Disposable DB only; production never execute this fixture.
begin;
insert into public.homecare_tenants(id,slug,name) values
 ('ca000000-0000-0000-0000-000000000001','integrity-a','Integrity A'),
 ('ca000000-0000-0000-0000-000000000002','integrity-b','Integrity B'),
 ('ca000000-0000-0000-0000-000000000004','integrity-legacy','Legacy number review');
do $$
declare a constant uuid:='ca000000-0000-0000-0000-000000000001';
 b constant uuid:='ca000000-0000-0000-0000-000000000002';
 legacy constant uuid:='ca000000-0000-0000-0000-000000000004';
 result jsonb; original jsonb; preview jsonb; rev bigint;
begin
 original:=public.homecare_apply_customer_mutation('ca100000-0000-0000-0000-000000000001','customer','C-INT-A','create','C-INT-A',a,'{"name":"Melanie","identityPhone":"+46 70 123 45 67","organizationNumber":"556123-4567","personalNumber":"011"}',null);
 if original->'record'->>'personal_number'<>'001' then raise exception 'SERVER_NUMBER_WRONG %',original; end if;
 result:=public.homecare_apply_customer_mutation('ca100000-0000-0000-0000-000000000001','customer','C-INT-A','create','C-INT-A',a,'{}',null);
 if result is distinct from original then raise exception 'REPLAY_WRONG'; end if;
 result:=public.homecare_apply_customer_mutation('ca100000-0000-0000-0000-000000000002','customer','C-INT-B','create','C-INT-B',a,'{"name":"Melanie variant","identityPhone":"0701234567"}',null);
 if result->>'error'<>'CUSTOMER_DUPLICATE_REVIEW' or jsonb_array_length(result->'record'->'duplicateCandidates')<>1 then raise exception 'PHONE_DUPLICATE_NOT_DETECTED %',result; end if;
 result:=public.homecare_apply_customer_mutation('ca100000-0000-0000-0000-000000000022','customer','C-INT-ORG','create','C-INT-ORG',a,'{"name":"Other company","organizationNumber":"5561234567"}',null);
 if result->>'error'<>'CUSTOMER_DUPLICATE_REVIEW' then raise exception 'ORGANIZATION_DUPLICATE_NOT_DETECTED %',result; end if;
 if exists(select 1 from public.homecare_customers where id='C-INT-B') then raise exception 'UNAPPROVED_DUPLICATE_CREATED'; end if;
 result:=public.homecare_apply_customer_mutation('ca100000-0000-0000-0000-000000000003','customer','C-INT-B','create','C-INT-B',a,'{"name":"Melanie variant","identityPhone":"0701234567","duplicateAcknowledgedIds":["C-INT-A"]}',null);
 if result->'record'->>'personal_number'<>'002' then raise exception 'APPROVED_DUPLICATE_FAILED %',result; end if;
 result:=public.homecare_apply_customer_mutation('ca100000-0000-0000-0000-000000000001','customer','C-INT-C','create','C-INT-C',b,'{"name":"Melanie","identityPhone":"0701234567"}',null);
 if result->'record'->>'personal_number'<>'001' then raise exception 'TENANT_NUMBER_SCOPE %',result; end if;
 result:=public.homecare_apply_customer_mutation('ca100000-0000-0000-0000-000000000004','customer','C-INT-A','update','C-INT-A',a,'{"personalNumber":"002","name":"Melanie updated"}',1);
 if result->'record'->>'personal_number'<>'001' then raise exception 'OLD_CLIENT_CHANGED_NUMBER'; end if;
 begin
  insert into public.homecare_customers(id,tenant_id,name,personal_number) values ('C-INT-D',a,'Direct duplicate','0001');
  raise exception 'UNIQUE_GUARD_FAILED';
 exception when unique_violation then null; end;
 insert into public.homecare_customer_contacts(id,tenant_id,customer_id,name,is_primary) values
 ('CON-INT-A',a,'C-INT-A','Target contact',true),('CON-INT-B',a,'C-INT-B','Source contact',true);
 insert into public.homecare_objects(id,tenant_id,name,owner_customer_id) values ('OBJ-INT-B',a,'Source object','C-INT-B');
 insert into public.homecare_jobs(id,tenant_id,customer_id,object_id,title) values ('JOB-INT-B',a,'C-INT-B','OBJ-INT-B','Source job');
 insert into public.homecare_reports(id,tenant_id,customer_id,object_id,job_id,title) values ('REP-INT-B',a,'C-INT-B','OBJ-INT-B','JOB-INT-B','Source report');
 insert into public.homecare_billing_items(id,tenant_id,customer_id,object_id,job_id,report_id,label,invoice_status,amount) values ('BILL-INT-B',a,'C-INT-B','OBJ-INT-B','JOB-INT-B','REP-INT-B','Source draft','entwurf',123);
 insert into public.homecare_portal_messages(id,tenant_id,customer_id,object_id,subject,message) values ('MSG-INT-B',a,'C-INT-B','OBJ-INT-B','Source subject','Source message');
 insert into public.homecare_media(id,tenant_id,owner_type,owner_id,kind,name) values ('MEDIA-INT-B',a,'report','REP-INT-B','image','Source photo');
 preview:=public.homecare_customer_merge_preview(a,'C-INT-B','C-INT-A');
 if (preview->'counts'->>'homecare_objects')::int<>1 or jsonb_array_length(preview->'blockers')<>0 then raise exception 'PREVIEW_FAILED %',preview; end if;
 begin
  perform public.homecare_customer_merge_preview(b,'C-INT-B','C-INT-C');
  raise exception 'CROSS_TENANT_PREVIEW_ALLOWED';
 exception when no_data_found then null; end;
 begin
  perform public.homecare_merge_customers(a,'C-INT-B','C-INT-A',a,preview||'{"sourceRevision":99}');
  raise exception 'STALE_MERGE_ALLOWED';
 exception when check_violation then null; end;
 result:=public.homecare_merge_customers(a,'C-INT-B','C-INT-A',a,preview);
 if not (result->>'ok')::boolean or not exists(select 1 from public.homecare_customers where id='C-INT-B' and deleted_at is not null and merged_into_customer_id='C-INT-A')
   or (select count(*) from public.homecare_customer_contacts where tenant_id=a and customer_id='C-INT-A')<>2
   or (select count(*) from public.homecare_customer_contacts where tenant_id=a and customer_id='C-INT-A' and is_primary)<>1
   or (select owner_customer_id from public.homecare_objects where id='OBJ-INT-B')<>'C-INT-A'
   or (select customer_id from public.homecare_jobs where id='JOB-INT-B')<>'C-INT-A'
   or (select customer_id from public.homecare_reports where id='REP-INT-B')<>'C-INT-A'
   or (select customer_id from public.homecare_billing_items where id='BILL-INT-B')<>'C-INT-A'
   or (select amount from public.homecare_billing_items where id='BILL-INT-B')<>123
   or (select customer_id from public.homecare_portal_messages where id='MSG-INT-B')<>'C-INT-A'
   or (select owner_id from public.homecare_media where id='MEDIA-INT-B')<>'REP-INT-B' then raise exception 'MERGE_LOSS %',result; end if;
 result:=public.homecare_merge_customers(a,'C-INT-B','C-INT-A',a,preview);
 if not (result->>'alreadyMerged')::boolean then raise exception 'MERGE_REPLAY_FAILED'; end if;
 result:=public.homecare_apply_customer_mutation('ca100000-0000-0000-0000-000000000005','customer','C-INT-B','restore','C-INT-B',a,'{}',null);
 if result->>'error'<>'CUSTOMER_MERGED' then raise exception 'MERGED_RESURRECTED'; end if;
 begin
  insert into public.homecare_objects(id,tenant_id,name,owner_customer_id) values ('OBJ-INT-STALE',a,'Stale','C-INT-B');
  raise exception 'STALE_REFERENCE_ALLOWED';
 exception when check_violation then null; end;
 insert into public.homecare_customers(id,tenant_id,name,personal_number) values ('C-INT-ISSUED',a,'Issued customer','005');
 insert into public.homecare_billing_items(id,tenant_id,customer_id,label,invoice_status,invoice_number) values ('BILL-INT-ISSUED',a,'C-INT-ISSUED','Issued','gebucht','INT-1');
 preview:=public.homecare_customer_merge_preview(a,'C-INT-ISSUED','C-INT-A');
 if jsonb_array_length(preview->'blockers')=0 then raise exception 'ISSUED_INVOICE_NOT_BLOCKED'; end if;
 begin
   perform public.homecare_merge_customers(a,'C-INT-ISSUED','C-INT-A',a,preview);
   raise exception 'ISSUED_INVOICE_MERGE_ALLOWED';
 exception when check_violation then null; end;
 -- Simulate a previously backed-up pair; normal inserts cannot create exceptions.
 perform set_config('workcore.operations_restore','1',true);
 insert into public.homecare_customers(id,tenant_id,name,personal_number,legacy_number_conflict) values
 ('LEGACY-KEEP',legacy,'Distinct customer A','011',false),('LEGACY-RENUMBER',legacy,'Distinct customer B','11',true);
 perform set_config('workcore.operations_restore','0',true);
 if jsonb_array_length(public.homecare_customer_number_audit(legacy))<>1 then raise exception 'LEGACY_AUDIT_FAILED'; end if;
 select revision into rev from public.homecare_customers where tenant_id=legacy and id='LEGACY-RENUMBER';
 result:=public.homecare_reassign_duplicate_number(legacy,'LEGACY-RENUMBER',rev,legacy);
 if result->>'number'<>'012' or (select previous_personal_number from public.homecare_customers where id='LEGACY-RENUMBER')<>'11'
    or (select personal_number from public.homecare_customers where id='LEGACY-KEEP')<>'011'
    or jsonb_array_length(public.homecare_customer_number_audit(legacy))<>0 then raise exception 'LEGACY_RENUMBER_FAILED %',result; end if;
 if has_function_privilege('authenticated','public.homecare_merge_customers(uuid,text,text,uuid,jsonb)','EXECUTE') or
   has_function_privilege('anon','public.homecare_reassign_duplicate_number(uuid,text,bigint,uuid)','EXECUTE') then raise exception 'PRIVILEGED_RPC_EXPOSED'; end if;
 result:=public.homecare_create_relational_backup(a,'customer-integrity-fixture');
 if not exists(select 1 from public.homecare_relational_backups bkp, lateral jsonb_array_elements(bkp.payload->'homecare_customers') data
   where bkp.id=(result->>'id')::uuid and data->>'id'='C-INT-B' and data->>'merged_into_customer_id'='C-INT-A') then raise exception 'MERGE_BACKUP_MISSING'; end if;
 if (select count(*) from public.homecare_customers where tenant_id=b and deleted_at is null)<>1 then raise exception 'CROSS_TENANT_MODIFIED'; end if;
end $$;
rollback;
