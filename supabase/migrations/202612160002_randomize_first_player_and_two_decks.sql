create or replace function public._deal_round(p_room_id uuid, p_round smallint)
returns void
language plpgsql
security definer
set search_path = public
as $$
begin
  delete from public.deck_cards where room_id = p_room_id;
  delete from public.player_hands where room_id = p_room_id;
  delete from public.discards where room_id = p_room_id;
  insert into public.deck_cards (room_id, position, card)
  select p_room_id, row_number() over (order by gen_random_uuid())::smallint,
    jsonb_build_object('id', gen_random_uuid(), 'rank', r.rank, 'suit', s.suit)
  from unnest(array['A','2','3','4','5','6','7','8','9','10','J','Q','K']) as r(rank)
  cross join unnest(array['clubs','diamonds','hearts','spades']) as s(suit)
  cross join generate_series(1, 2) as copies(copy_number);

  insert into public.player_hands (room_id, player_id, card_id, card)
  select p_room_id, rp.player_id, (dc.card->>'id')::uuid, dc.card
  from public.room_players rp
  join public.deck_cards dc
    on dc.room_id = p_room_id
   and dc.position > ((rp.seat - 1) * (p_round + 2))
   and dc.position <= (rp.seat * (p_round + 2))
  where rp.room_id = p_room_id;

  delete from public.deck_cards
  where room_id = p_room_id and position <= (2 * (p_round + 2));
  update public.round_state set deck_remaining = (select count(*) from public.deck_cards where room_id = p_room_id)
  where room_id = p_room_id;
end;
$$;

create or replace function public.start_room_secure(p_actor uuid, p_room_id uuid)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_host uuid;
  v_first uuid;
begin
  perform public._assert_service_role();
  select host_id into v_host from public.rooms where id = p_room_id for update;
  if v_host is null or v_host <> p_actor then raise exception 'Only the host can start the game.'; end if;
  if (select count(*) from public.room_players where room_id = p_room_id) <> 2 then
    raise exception 'Two players are needed to start.';
  end if;
  if (select count(*) from public.room_players where room_id = p_room_id
      and connected and last_seen_at > now() - interval '90 seconds') <> 2 then
    raise exception 'Both players must be connected to start.';
  end if;
  if (select status from public.rooms where id = p_room_id) <> 'lobby' then
    raise exception 'This room has already started.';
  end if;
  select player_id into v_first from public.room_players where room_id = p_room_id order by random() limit 1;
  perform public._deal_round(p_room_id, 1::smallint);
  update public.round_state set round = 1, status = 'playing', phase = 'draw',
    current_turn_player_id = v_first, out_player_id = null, second_out_player_id = null,
    final_turn_player_id = null, version = version + 1, scored = false, updated_at = now()
  where room_id = p_room_id;
  update public.rooms set status = 'playing' where id = p_room_id;
  insert into public.scoreboard (room_id, player_id, display_name, seat)
    select rp.room_id, rp.player_id, rp.display_name, rp.seat from public.room_players rp
    where rp.room_id = p_room_id;
  insert into public.game_events (room_id, actor_id, action, round) values (p_room_id, p_actor, 'game_started', 1);
end;
$$;

create or replace function public.next_round_secure(p_actor uuid, p_room_id uuid)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_state public.round_state%rowtype;
  v_first uuid;
  v_next smallint;
begin
  perform public._assert_service_role();
  if not exists (select 1 from public.room_players where room_id = p_room_id and player_id = p_actor) then
    raise exception 'Player is not in this room.';
  end if;
  select * into v_state from public.round_state where room_id = p_room_id for update;
  if v_state.status <> 'summary' or not v_state.scored then raise exception 'Finish scoring this round first.'; end if;
  if v_state.round >= 11 then raise exception 'The final round is complete.'; end if;
  v_next := v_state.round + 1;
  select player_id into v_first from public.room_players where room_id = p_room_id order by random() limit 1;
  perform public._deal_round(p_room_id, v_next);
  update public.scoreboard set round_score = 0 where room_id = p_room_id;
  update public.round_state set round = v_next, status = 'playing', phase = 'draw',
    current_turn_player_id = v_first, out_player_id = null, second_out_player_id = null,
    final_turn_player_id = null, scored = false, version = version + 1, updated_at = now()
    where room_id = p_room_id;
  update public.rooms set status = 'playing' where id = p_room_id;
  insert into public.game_events (room_id, actor_id, action, round) values (p_room_id, p_actor, 'round_started', v_next);
end;
$$;

create or replace function public.restart_game_secure(p_actor uuid, p_room_id uuid)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_first uuid;
begin
  perform public._assert_service_role();
  if not exists (select 1 from public.room_players where room_id = p_room_id and player_id = p_actor) then
    raise exception 'Player is not in this room.';
  end if;
  if not exists (select 1 from public.round_state where room_id = p_room_id and status = 'finished') then
    raise exception 'Finish the current game before starting a new one.';
  end if;
  select player_id into v_first from public.room_players where room_id = p_room_id order by random() limit 1;
  update public.scoreboard set total = 0, round_score = 0 where room_id = p_room_id;
  perform public._deal_round(p_room_id, 1::smallint);
  update public.round_state set round = 1, status = 'playing', phase = 'draw', current_turn_player_id = v_first,
    out_player_id = null, second_out_player_id = null, final_turn_player_id = null, scored = false,
    version = version + 1, updated_at = now() where room_id = p_room_id;
  update public.rooms set status = 'playing' where id = p_room_id;
  insert into public.game_events (room_id, actor_id, action, round) values (p_room_id, p_actor, 'game_restarted', 1);
end;
$$;

grant select on public.rooms, public.room_players, public.round_state, public.deck_cards,
  public.player_hands, public.discards, public.scoreboard, public.game_events to service_role;
