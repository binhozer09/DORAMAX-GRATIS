-- Associate diagnostic reports with verified Supabase accounts.
-- Unauthenticated reports remain useful for troubleshooting, but cannot trigger catalog changes.
alter table public.player_diagnostics
  add column if not exists reporter_id uuid references auth.users(id) on delete set null;

create index if not exists player_diagnostics_blocked_reporters_idx
  on public.player_diagnostics (video_id, created_at desc)
  where event = 'youtube_player_error'
    and error_code = 150
    and reporter_id is not null;

create or replace function public.replace_video_after_embed_block(p_video_id text, p_error_code integer)
returns jsonb
language plpgsql
security definer
set search_path = public
as $function$
declare
  blocked public.videos%rowtype;
  candidate public.videos%rowtype;
  confirmed_reporters integer := 0;
begin
  if p_error_code is distinct from 150 or p_video_id !~ '^[A-Za-z0-9_-]{11}$' then
    return jsonb_build_object('ok', false, 'reason', 'not_eligible');
  end if;

  perform pg_advisory_xact_lock(hashtext('doramax_video_replacement'));

  select count(distinct reporter_id)
    into confirmed_reporters
  from public.player_diagnostics
  where video_id = p_video_id
    and event = 'youtube_player_error'
    and error_code = 150
    and reporter_id is not null
    and created_at >= now() - interval '24 hours';

  if confirmed_reporters < 3 then
    return jsonb_build_object(
      'ok', true,
      'removed', false,
      'reason', 'awaiting_independent_confirmation',
      'confirmed_reports', confirmed_reporters,
      'required_reports', 3
    );
  end if;

  select * into blocked
  from public.videos
  where id = p_video_id and is_active = true
  for update;

  if not found then
    return jsonb_build_object('ok', true, 'removed', false, 'reason', 'already_inactive_or_unknown');
  end if;

  if blocked.manual_override then
    return jsonb_build_object('ok', true, 'removed', false, 'reason', 'manual_override_protected');
  end if;

  update public.videos set is_active = false, updated_at = now()
  where id = blocked.id;

  select v.* into candidate
  from public.videos v
  where v.is_active = false
    and v.id <> blocked.id
    and coalesce(v.manual_override, false) = false
    and not exists (
      select 1 from public.player_diagnostics d
      where d.video_id = v.id
        and d.event = 'youtube_player_error'
        and d.error_code = 150
    )
  order by v.position desc, v.created_at desc
  limit 1
  for update skip locked;

  if found then
    update public.videos
       set is_active = true,
           position = blocked.position,
           updated_at = now()
     where id = candidate.id;

    insert into public.video_replacement_events
      (removed_video_id, removed_title, replacement_video_id, replacement_title)
    values
      (blocked.id, blocked.title, candidate.id, candidate.title);

    return jsonb_build_object(
      'ok', true, 'removed', true,
      'replacement_added', true,
      'removed_video_id', blocked.id,
      'replacement_video_id', candidate.id,
      'replacement_title', candidate.title
    );
  else
    insert into public.video_replacement_events
      (removed_video_id, removed_title, replacement_video_id, replacement_title)
    values (blocked.id, blocked.title, null, null);

    return jsonb_build_object(
      'ok', true, 'removed', true,
      'replacement_added', false,
      'reason', 'no_unreported_candidate'
    );
  end if;
end;
$function$;

-- Only the Edge Function's service credential may invoke this catalog-changing RPC.
revoke all on function public.replace_video_after_embed_block(text, integer) from public, anon, authenticated;
grant execute on function public.replace_video_after_embed_block(text, integer) to service_role;
