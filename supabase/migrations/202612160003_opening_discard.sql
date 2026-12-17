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

  insert into public.discards (room_id, position, card)
  select p_room_id, 1, card
  from public.deck_cards
  where room_id = p_room_id
  order by position
  limit 1;

  delete from public.deck_cards
  where room_id = p_room_id
    and position = (select min(position) from public.deck_cards where room_id = p_room_id);

  update public.round_state
  set deck_remaining = (select count(*) from public.deck_cards where room_id = p_room_id)
  where room_id = p_room_id;
end;
$$;
