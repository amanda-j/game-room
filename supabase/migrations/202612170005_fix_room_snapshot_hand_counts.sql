create or replace function public.get_room_snapshot(p_room_id uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = public, pg_temp
as $$
declare
  v_player uuid := auth.uid();
  v_snapshot jsonb;
begin
  if v_player is null or not public.is_room_member(p_room_id) then
    raise exception 'Player is not in this room.';
  end if;

  select jsonb_build_object(
    'room', jsonb_build_object(
      'id', r.id,
      'code', r.code,
      'status', r.status,
      'host_id', r.host_id
    ),
    'players', (
      select coalesce(jsonb_agg(jsonb_build_object(
        'player_id', rp.player_id,
        'display_name', rp.display_name,
        'seat', rp.seat,
        'connected', rp.connected
      ) order by rp.seat), '[]'::jsonb)
      from public.room_players rp
      where rp.room_id = p_room_id
    ),
    'game', jsonb_build_object(
      'room_id', s.room_id,
      'round', s.round,
      'status', s.status,
      'phase', s.phase,
      'current_turn_player_id', s.current_turn_player_id,
      'version', s.version,
      'out_player_id', s.out_player_id,
      'final_turn_player_id', s.final_turn_player_id,
      'deck_remaining', s.deck_remaining
    ),
    'hand', (
      select coalesce(jsonb_agg(ph.card order by ph.card_id), '[]'::jsonb)
      from public.player_hands ph
      where ph.room_id = p_room_id and ph.player_id = v_player
    ),
    'top_discard', coalesce((
      select d.card from public.discards d
      where d.room_id = p_room_id
      order by d.position desc
      limit 1
    ), 'null'::jsonb),
    'scores', (
      select coalesce(jsonb_agg(jsonb_build_object(
        'player_id', b.player_id,
        'display_name', b.display_name,
        'total', b.total,
        'round_score', b.round_score
      ) order by b.seat), '[]'::jsonb)
      from public.scoreboard b
      where b.room_id = p_room_id
    ),
    'deck_count', s.deck_remaining,
    'hand_counts', (
      select coalesce(jsonb_agg(jsonb_build_object(
        'player_id', counts.player_id,
        'card_count', counts.card_count
      ) order by counts.seat), '[]'::jsonb)
      from (
        select rp.player_id, rp.seat, count(ph.card_id) as card_count
        from public.room_players rp
        left join public.player_hands ph
          on ph.room_id = rp.room_id and ph.player_id = rp.player_id
        where rp.room_id = p_room_id
        group by rp.player_id, rp.seat
      ) counts
    )
  )
  into v_snapshot
  from public.rooms r
  join public.round_state s on s.room_id = r.id
  where r.id = p_room_id;

  if v_snapshot is null then raise exception 'Room not found.'; end if;
  return v_snapshot;
end;
$$;

revoke all on function public.get_room_snapshot(uuid) from public, anon;
grant execute on function public.get_room_snapshot(uuid) to authenticated;

notify pgrst, 'reload schema';
