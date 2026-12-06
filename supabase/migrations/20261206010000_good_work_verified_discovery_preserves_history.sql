-- A discovery result may establish that a posting is still open, but it must
-- not rewrite a profile's earlier match assessment or application history.
-- The Edge Function supplies p_verified_posting only after it has read and
-- matched the public employer page.

revoke all on function public.good_work_save_verified_discovered_job(
  uuid,text,text,text,text,text,text,text,text,numeric,boolean,text,jsonb,numeric
) from service_role;

create function public.good_work_save_verified_discovered_job(
  p_auth_user_id uuid,
  p_profile_key text,
  p_external_id text,
  p_title text,
  p_employer text,
  p_location_text text,
  p_compensation_text text,
  p_source_url text,
  p_query text,
  p_distance numeric,
  p_remote boolean,
  p_employment_type text,
  p_evidence jsonb,
  p_total_score numeric,
  p_verified_posting jsonb
) returns jsonb
language plpgsql security definer
set search_path = pg_catalog, public, job_search
set row_security = off
as $function$
declare
  v_profile_id uuid;
  v_job_id uuid;
  v_url text := btrim(coalesce(p_source_url,''));
  v_title text := btrim(coalesce(p_title,''));
  v_employer text := btrim(coalesce(p_employer,''));
  v_host text;
  v_snapshot text;
begin
  if p_auth_user_id is null then raise exception 'Sign in is required' using errcode='42501'; end if;
  select p.id into v_profile_id
    from job_search.profiles p
    join job_search.profile_members m on m.profile_id=p.id
   where m.auth_user_id=p_auth_user_id and p.profile_key=p_profile_key
   limit 1;
  if v_profile_id is null and exists (
    select 1 from job_search.profile_members m
    join job_search.profiles p on p.id=m.profile_id
    where m.auth_user_id=p_auth_user_id and m.member_role='owner' and p.profile_key='andrew'
  ) then
    select id into v_profile_id from job_search.profiles where profile_key=p_profile_key;
  end if;
  if v_profile_id is null then raise exception 'No permitted Good Work profile matches that key' using errcode='42501'; end if;

  if length(coalesce(p_external_id,'')) not between 1 and 100
     or length(v_title) not between 1 and 300
     or length(v_employer) not between 1 and 200
     or length(v_url) not between 12 and 2048
     or length(coalesce(p_location_text,'')) > 500
     or length(coalesce(p_compensation_text,'')) > 500
     or length(coalesce(p_query,'')) > 200
     or length(coalesce(p_employment_type,'')) > 100
     or (p_distance is not null and (p_distance < 0 or p_distance > 1000))
     or p_total_score is null or p_total_score < 0 or p_total_score > 100
     or jsonb_typeof(coalesce(p_evidence,'[]'::jsonb)) <> 'array'
     or jsonb_array_length(coalesce(p_evidence,'[]'::jsonb)) > 12
     or jsonb_typeof(p_verified_posting) <> 'object'
     or btrim(coalesce(p_verified_posting->>'source_url','')) <> v_url
     or lower(btrim(regexp_replace(coalesce(p_verified_posting->>'title',''),'[^a-z0-9]+',' ','gi')))
          <> lower(btrim(regexp_replace(v_title,'[^a-z0-9]+',' ','gi')))
     or lower(btrim(regexp_replace(coalesce(p_verified_posting->>'employer',''),'[^a-z0-9]+',' ','gi')))
          <> lower(btrim(regexp_replace(v_employer,'[^a-z0-9]+',' ','gi')))
     or length(coalesce(p_verified_posting->>'description','')) not between 100 and 12000
     or length(coalesce(p_verified_posting->>'requirements','')) > 6000 then
    raise exception 'Invalid verified listing details' using errcode='22023';
  end if;
  v_host := lower(substring(v_url from '^https://([^/:?#]+)'));
  if v_host is null or v_host !~ '^[a-z0-9.-]+\.[a-z]{2,}$' or v_host ~ '^[0-9.]+$' then
    raise exception 'Only secure employer posting links can be saved' using errcode='22023';
  end if;

  v_snapshot := jsonb_build_object(
    'provider','VeritaHire public job search',
    'external_id',p_external_id,
    'query',p_query,
    'distance_miles',p_distance,
    'remote',p_remote,
    'employment_type',p_employment_type,
    'posting',p_verified_posting
  )::text;

  insert into job_search.jobs(
    canonical_url,title,employer,location_text,compensation_text,source_type,
    source_url,source_snapshot,checked_at,compliance_status
  ) values(
    v_url,v_title,v_employer,nullif(btrim(coalesce(p_location_text,'')),''),
    nullif(btrim(coalesce(p_compensation_text,'')),''),'employer_career_site',
    v_url,v_snapshot,now(),'public_authorized'
  ) on conflict(canonical_url) do update set
    title=excluded.title,
    employer=excluded.employer,
    location_text=excluded.location_text,
    compensation_text=excluded.compensation_text,
    -- A later provider pass may be less complete. Retain an existing verified
    -- employer posting instead of downgrading it to provider metadata.
    source_snapshot=case
      when position('"posting"' in coalesce(job_search.jobs.source_snapshot,'')) > 0
       and length(coalesce(job_search.jobs.source_snapshot,'')) > 300
      then job_search.jobs.source_snapshot
      else excluded.source_snapshot
    end,
    checked_at=now(),closed_at=null,compliance_status='public_authorized'
  returning id into v_job_id;

  -- Re-discovery must not silently overwrite score dimensions, evidence,
  -- risks, feedback, packet edits, or notes attached to a prior decision.
  insert into job_search.profile_job_scores(
    profile_id,job_id,eligibility_score,fit_score,appeal_score,total_score,
    evidence,risks
  ) values(
    v_profile_id,v_job_id,p_total_score,p_total_score,p_total_score,p_total_score,
    coalesce(p_evidence,'[]'::jsonb),'[]'::jsonb
  ) on conflict(profile_id,job_id) do nothing;

  return jsonb_build_object('ok',true,'job_id',v_job_id);
end;
$function$;

revoke all on function public.good_work_save_verified_discovered_job(
  uuid,text,text,text,text,text,text,text,text,numeric,boolean,text,jsonb,numeric,jsonb
) from public, anon, authenticated;
grant execute on function public.good_work_save_verified_discovered_job(
  uuid,text,text,text,text,text,text,text,text,numeric,boolean,text,jsonb,numeric,jsonb
) to service_role;
