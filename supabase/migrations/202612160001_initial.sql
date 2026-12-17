create extension if not exists pgcrypto;

create table public.rooms (
  id uuid primary key default gen_random_uuid(),
  code text not null unique check (code ~ '^[A-Z0-9]{6}$'),
  game_id text not null default 'three-thirteen' check (char_length(game_id) between 1 and 40),
  host_id uuid not null references auth.users(id) on delete cascade,
  status text not null default 'lobby' check (status in ('lobby', 'playing', 'summary', 'finished')),
  created_at timestamptz not null default now()
);

create table public.room_players (
  room_id uuid not null references public.rooms(id) on delete cascade,
  player_id uuid not null references auth.users(id) on delete cascade,
  display_name text not null check (char_length(display_name) between 1 and 24),
  seat smallint not null check (seat in (1, 2)),
  connected boolean not null default true,
  last_seen_at timestamptz not null default now(),
  primary key (room_id, player_id),
  unique (room_id, seat)
);

create table public.round_state (
  room_id uuid primary key references public.rooms(id) on delete cascade,
  round smallint not null default 1 check (round between 1 and 11),
  status text not null default 'lobby' check (status in ('lobby', 'playing', 'summary', 'finished')),
  phase text not null default 'draw' check (phase in ('draw', 'discard')),
  current_turn_player_id uuid references auth.users(id),
  out_player_id uuid references auth.users(id),
  second_out_player_id uuid references auth.users(id),
  final_turn_player_id uuid references auth.users(id),
  version integer not null default 0,
  scored boolean not null default false,
  deck_remaining smallint not null default 0,
  updated_at timestamptz not null default now()
);

create table public.deck_cards (
  room_id uuid not null references public.rooms(id) on delete cascade,
  position smallint not null,
  card jsonb not null,
  primary key (room_id, position)
);

create table public.player_hands (
  room_id uuid not null references public.rooms(id) on delete cascade,
  player_id uuid not null references auth.users(id) on delete cascade,
  card_id uuid not null,
  card jsonb not null,
  primary key (room_id, player_id, card_id)
);

create table public.discards (
  room_id uuid not null references public.rooms(id) on delete cascade,
  position integer not null,
  card jsonb not null,
  primary key (room_id, position)
);

create table public.scoreboard (
  room_id uuid not null references public.rooms(id) on delete cascade,
  player_id uuid not null references auth.users(id) on delete cascade,
  display_name text not null,
  seat smallint not null,
  total integer not null default 0 check (total >= 0),
  round_score integer not null default 0 check (round_score >= 0),
  primary key (room_id, player_id)
);

create table public.game_events (
  id bigint generated always as identity primary key,
  room_id uuid not null references public.rooms(id) on delete cascade,
  actor_id uuid references auth.users(id),
  action text not null,
  round smallint not null,
  created_at timestamptz not null default now()
);

create index room_players_player_idx on public.room_players(player_id);
create index game_events_room_idx on public.game_events(room_id, id);

create or replace function public.is_room_member(p_room_id uuid)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (
    select 1 from public.room_players
    where room_id = p_room_id and player_id = auth.uid()
  );
$$;

alter table public.rooms enable row level security;
alter table public.room_players enable row level security;
alter table public.round_state enable row level security;
alter table public.deck_cards enable row level security;
alter table public.player_hands enable row level security;
alter table public.discards enable row level security;
alter table public.scoreboard enable row level security;
alter table public.game_events enable row level security;

create policy "Room members can read their room" on public.rooms
  for select to authenticated using (public.is_room_member(id));
create policy "Room members can read player names and presence" on public.room_players
  for select to authenticated using (public.is_room_member(room_id));
create policy "Room members can read public turn state" on public.round_state
  for select to authenticated using (public.is_room_member(room_id));
create policy "Players can read only their own cards" on public.player_hands
  for select to authenticated using (player_id = auth.uid() and public.is_room_member(room_id));
create policy "Room members can read the discard pile" on public.discards
  for select to authenticated using (public.is_room_member(room_id));
create policy "Room members can read scores" on public.scoreboard
  for select to authenticated using (public.is_room_member(room_id));
create policy "Room members can read action history" on public.game_events
  for select to authenticated using (public.is_room_member(room_id));

grant select on public.rooms, public.room_players, public.round_state, public.player_hands,
  public.discards, public.scoreboard, public.game_events to authenticated;
grant select on public.rooms, public.room_players, public.round_state, public.deck_cards,
  public.player_hands, public.discards, public.scoreboard, public.game_events to service_role;

create or replace function public.get_hand_counts(p_room_id uuid)
returns table(player_id uuid, card_count bigint)
language plpgsql
stable
security definer
set search_path = public
as $$
begin
  if not public.is_room_member(p_room_id) then return; end if;
  return query
    select rp.player_id, count(ph.card_id)
    from public.room_players rp
    left join public.player_hands ph on ph.room_id = rp.room_id and ph.player_id = rp.player_id
    where rp.room_id = p_room_id
    group by rp.player_id;
end;
$$;

create or replace function public._assert_service_role()
returns void
language plpgsql
security definer
set search_path = public
as $$
begin
  if coalesce(auth.role(), '') <> 'service_role' then
    raise exception 'not authorized';
  end if;
end;
$$;

create or replace function public.create_room_secure(
  p_actor uuid, p_name text, p_code text, p_game_id text default 'three-thirteen'
)
returns uuid
language plpgsql
security definer
set search_path = public
as $$
declare
  v_room uuid;
begin
  perform public._assert_service_role();
  if p_name is null or char_length(trim(p_name)) not between 1 and 24 then
    raise exception 'Choose a name between 1 and 24 characters.';
  end if;
  if not exists (select 1 from auth.users where id = p_actor) then
    raise exception 'Player session is not valid.';
  end if;
  insert into public.rooms (code, host_id, game_id) values (p_code, p_actor, p_game_id) returning id into v_room;
  insert into public.room_players (room_id, player_id, display_name, seat)
    values (v_room, p_actor, trim(p_name), 1);
  insert into public.round_state (room_id) values (v_room);
  return v_room;
end;
$$;

create or replace function public.join_room_secure(p_actor uuid, p_name text, p_code text)
returns uuid
language plpgsql
security definer
set search_path = public
as $$
declare
  v_room uuid;
  v_seat smallint;
begin
  perform public._assert_service_role();
  if p_name is null or char_length(trim(p_name)) not between 1 and 24 then
    raise exception 'Choose a name between 1 and 24 characters.';
  end if;
  select id into v_room from public.rooms where code = upper(trim(p_code)) for update;
  if v_room is null then raise exception 'Room code not found.'; end if;
  if exists (select 1 from public.room_players where room_id = v_room and player_id = p_actor) then
    update public.room_players set connected = true, last_seen_at = now()
      where room_id = v_room and player_id = p_actor;
    return v_room;
  end if;
  if (select status from public.rooms where id = v_room) <> 'lobby' then
    raise exception 'This game has already started.';
  end if;
  if (select count(*) from public.room_players where room_id = v_room) >= 2 then
    raise exception 'This room already has two players.';
  end if;
  select coalesce(max(seat), 0) + 1 into v_seat from public.room_players where room_id = v_room;
  insert into public.room_players (room_id, player_id, display_name, seat)
    values (v_room, p_actor, trim(p_name), v_seat);
  return v_room;
end;
$$;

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
  select player_id into v_first from public.room_players where room_id = p_room_id order by seat limit 1;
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

create or replace function public.apply_action_secure(
  p_actor uuid, p_room_id uuid, p_expected_version integer, p_action text,
  p_card_id uuid default null, p_go_out boolean default false
)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_state public.round_state%rowtype;
  v_other uuid;
  v_card jsonb;
  v_top public.discards%rowtype;
  v_position integer;
begin
  perform public._assert_service_role();
  select * into v_state from public.round_state where room_id = p_room_id for update;
  if not found or v_state.status <> 'playing' then raise exception 'This round is not active.'; end if;
  if v_state.version <> p_expected_version then raise exception 'The table changed. Please try again.'; end if;
  if v_state.current_turn_player_id <> p_actor then raise exception 'It is not your turn.'; end if;
  select player_id into v_other from public.room_players
    where room_id = p_room_id and player_id <> p_actor;
  if v_other is null then raise exception 'Your opponent is no longer in this room.'; end if;

  if p_action in ('draw_card', 'take_discard') then
    if v_state.phase <> 'draw' then raise exception 'Discard before drawing again.'; end if;
    if p_action = 'draw_card' then
      select card into v_card from public.deck_cards
        where room_id = p_room_id order by position limit 1 for update;
      if v_card is null then
        insert into public.deck_cards (room_id, position, card)
        select p_room_id, row_number() over (order by gen_random_uuid())::smallint, d.card
        from public.discards d
        where d.room_id = p_room_id
          and d.position < (select max(position) from public.discards where room_id = p_room_id);
        delete from public.discards
        where room_id = p_room_id
          and position < (select max(position) from public.discards where room_id = p_room_id);
        select card into v_card from public.deck_cards
          where room_id = p_room_id order by position limit 1 for update;
      end if;
      if v_card is null then raise exception 'The draw deck is empty.'; end if;
      delete from public.deck_cards where room_id = p_room_id and position = (
        select position from public.deck_cards where room_id = p_room_id order by position limit 1
      );
    else
      select * into v_top from public.discards where room_id = p_room_id
        order by position desc limit 1 for update;
      if v_top.card is null then raise exception 'There is no discard to pick up.'; end if;
      v_card := v_top.card;
      delete from public.discards where room_id = p_room_id and position = v_top.position;
    end if;
    insert into public.player_hands (room_id, player_id, card_id, card)
      values (p_room_id, p_actor, (v_card->>'id')::uuid, v_card);
    update public.round_state set phase = 'discard', deck_remaining =
      (select count(*) from public.deck_cards where room_id = p_room_id)
      where room_id = p_room_id;
  elsif p_action in ('discard_card', 'declare_out') then
    if v_state.phase <> 'discard' then raise exception 'Draw a card before ending your turn.'; end if;
    if p_action = 'discard_card' then
      delete from public.player_hands where room_id = p_room_id and player_id = p_actor and card_id = p_card_id
      returning card into v_card;
      if v_card is null then raise exception 'That card is not in your hand.'; end if;
      select coalesce(max(position), 0) + 1 into v_position from public.discards where room_id = p_room_id;
      insert into public.discards (room_id, position, card) values (p_room_id, v_position, v_card);
    elsif p_card_id is not null then
      raise exception 'A go-out action does not discard a card.';
    end if;

    if p_go_out or p_action = 'declare_out' then
      delete from public.player_hands where room_id = p_room_id and player_id = p_actor;
      update public.round_state set
        out_player_id = coalesce(out_player_id, p_actor),
        second_out_player_id = case when out_player_id is not null and out_player_id <> p_actor then p_actor else second_out_player_id end,
        final_turn_player_id = v_other,
        current_turn_player_id = v_other,
        phase = case when v_state.final_turn_player_id = p_actor then phase else 'draw' end,
        status = case when v_state.final_turn_player_id = p_actor then 'summary' else 'playing' end,
        version = version + 1, updated_at = now()
      where room_id = p_room_id;
    else
      update public.round_state set
        current_turn_player_id = v_other,
        phase = 'draw',
        status = case when v_state.final_turn_player_id = p_actor then 'summary' else 'playing' end,
        version = version + 1, updated_at = now()
      where room_id = p_room_id;
    end if;
  else
    raise exception 'Unknown game action.';
  end if;
  if p_action in ('draw_card', 'take_discard') then
    update public.round_state set version = version + 1, updated_at = now() where room_id = p_room_id;
  end if;
  insert into public.game_events (room_id, actor_id, action, round)
    values (p_room_id, p_actor, p_action, v_state.round);
  if (select status from public.round_state where room_id = p_room_id) = 'summary' then
    update public.rooms set status = 'summary' where id = p_room_id;
  end if;
end;
$$;

create or replace function public.score_round_secure(p_room_id uuid, p_scores jsonb)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_state public.round_state%rowtype;
  v_score record;
begin
  perform public._assert_service_role();
  select * into v_state from public.round_state where room_id = p_room_id for update;
  if v_state.status <> 'summary' then raise exception 'This round cannot be scored yet.'; end if;
  if v_state.scored then return; end if;
  for v_score in select key::uuid as player_id, value::integer as points from jsonb_each_text(p_scores) loop
    if v_score.points < 0 or v_score.points > 200 then raise exception 'Invalid score.'; end if;
    update public.scoreboard set round_score = v_score.points, total = total + v_score.points
    where room_id = p_room_id and player_id = v_score.player_id;
  end loop;
  update public.round_state set scored = true, version = version + 1, updated_at = now() where room_id = p_room_id;
  update public.rooms set status = 'summary' where id = p_room_id;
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
  select player_id into v_first from public.room_players where room_id = p_room_id order by seat limit 1;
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

create or replace function public.complete_game_secure(p_actor uuid, p_room_id uuid)
returns void
language plpgsql
security definer
set search_path = public
as $$
begin
  perform public._assert_service_role();
  if not exists (select 1 from public.room_players where room_id = p_room_id and player_id = p_actor) then
    raise exception 'Player is not in this room.';
  end if;
  if not exists (select 1 from public.round_state where room_id = p_room_id and round = 11 and status = 'summary' and scored) then
    raise exception 'Complete all 11 rounds before finishing.';
  end if;
  update public.round_state set status = 'finished', version = version + 1, updated_at = now() where room_id = p_room_id;
  update public.rooms set status = 'finished' where id = p_room_id;
  insert into public.game_events (room_id, actor_id, action, round) values (p_room_id, p_actor, 'game_finished', 11);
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
  select player_id into v_first from public.room_players where room_id = p_room_id order by seat limit 1;
  update public.scoreboard set total = 0, round_score = 0 where room_id = p_room_id;
  perform public._deal_round(p_room_id, 1::smallint);
  update public.round_state set round = 1, status = 'playing', phase = 'draw', current_turn_player_id = v_first,
    out_player_id = null, second_out_player_id = null, final_turn_player_id = null, scored = false,
    version = version + 1, updated_at = now() where room_id = p_room_id;
  update public.rooms set status = 'playing' where id = p_room_id;
  insert into public.game_events (room_id, actor_id, action, round) values (p_room_id, p_actor, 'game_restarted', 1);
end;
$$;

create or replace function public.heartbeat_secure(p_actor uuid, p_room_id uuid)
returns void
language plpgsql
security definer
set search_path = public
as $$
begin
  perform public._assert_service_role();
  update public.room_players set connected = false
  where room_id = p_room_id and connected and last_seen_at < now() - interval '90 seconds';
  update public.room_players set connected = true, last_seen_at = now()
  where room_id = p_room_id and player_id = p_actor;
  if not found then raise exception 'Player is not in this room.'; end if;
end;
$$;

revoke all on function public.create_room_secure(uuid, text, text, text) from public, anon, authenticated;
revoke all on function public.join_room_secure(uuid, text, text) from public, anon, authenticated;
revoke all on function public.start_room_secure(uuid, uuid) from public, anon, authenticated;
revoke all on function public.apply_action_secure(uuid, uuid, integer, text, uuid, boolean) from public, anon, authenticated;
revoke all on function public.score_round_secure(uuid, jsonb) from public, anon, authenticated;
revoke all on function public.next_round_secure(uuid, uuid) from public, anon, authenticated;
revoke all on function public.complete_game_secure(uuid, uuid) from public, anon, authenticated;
revoke all on function public.restart_game_secure(uuid, uuid) from public, anon, authenticated;
revoke all on function public.heartbeat_secure(uuid, uuid) from public, anon, authenticated;
revoke all on function public._assert_service_role() from public, anon, authenticated;
revoke all on function public._deal_round(uuid, smallint) from public, anon, authenticated;
revoke all on function public.get_hand_counts(uuid) from public, anon;
grant execute on function public.get_hand_counts(uuid) to authenticated;
grant execute on function public.create_room_secure(uuid, text, text, text) to service_role;
grant execute on function public.join_room_secure(uuid, text, text) to service_role;
grant execute on function public.start_room_secure(uuid, uuid) to service_role;
grant execute on function public.apply_action_secure(uuid, uuid, integer, text, uuid, boolean) to service_role;
grant execute on function public.score_round_secure(uuid, jsonb) to service_role;
grant execute on function public.next_round_secure(uuid, uuid) to service_role;
grant execute on function public.complete_game_secure(uuid, uuid) to service_role;
grant execute on function public.restart_game_secure(uuid, uuid) to service_role;
grant execute on function public.heartbeat_secure(uuid, uuid) to service_role;

do $$
declare t text;
begin
  foreach t in array array['rooms','room_players','round_state','player_hands','discards','scoreboard','game_events']
  loop
    if exists (select 1 from pg_publication where pubname = 'supabase_realtime')
       and not exists (select 1 from pg_publication_tables where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = t) then
      execute format('alter publication supabase_realtime add table public.%I', t);
    end if;
  end loop;
end $$;
