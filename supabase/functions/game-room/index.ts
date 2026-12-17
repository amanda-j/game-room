import { createClient } from "https://esm.sh/@supabase/supabase-js@2";
import { canGoOut, minimumDeadwood, type Card } from "../_shared/three-thirteen.ts";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, apikey, content-type, x-client-info",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};

const service = createClient(
  Deno.env.get("SUPABASE_URL")!,
  Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!,
  { auth: { persistSession: false, autoRefreshToken: false } },
);

function respond(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...corsHeaders, "Content-Type": "application/json" },
  });
}

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : "The request could not be completed.";
}

async function rpc(name: string, args: Record<string, unknown>) {
  const { data, error } = await service.rpc(name, args);
  if (error) throw new Error(error.message);
  return data;
}

async function getRoomState(roomId: string) {
  const { data, error } = await service.from("round_state").select("*").eq("room_id", roomId).single();
  if (error) throw new Error(error.message);
  return data;
}

async function getHand(roomId: string, playerId: string): Promise<Card[]> {
  const { data, error } = await service.from("player_hands").select("card").eq("room_id", roomId).eq("player_id", playerId);
  if (error) throw new Error(error.message);
  return (data ?? []).map((row) => row.card as Card);
}

async function scoreCompletedRound(roomId: string) {
  const state = await getRoomState(roomId);
  if (state.status !== "summary" || state.scored) return;
  const [{ data: players, error: playersError }, { data: hands, error: handsError }] = await Promise.all([
    service.from("room_players").select("player_id").eq("room_id", roomId),
    service.from("player_hands").select("player_id,card").eq("room_id", roomId),
  ]);
  if (playersError) throw new Error(playersError.message);
  if (handsError) throw new Error(handsError.message);
  const outPlayers = new Set([state.out_player_id, state.second_out_player_id].filter(Boolean));
  const points: Record<string, number> = {};
  for (const player of players ?? []) {
    const cards = (hands ?? []).filter((row) => row.player_id === player.player_id).map((row) => row.card as Card);
    points[player.player_id] = outPlayers.has(player.player_id) ? 0 : minimumDeadwood(cards, state.round);
  }
  await rpc("score_round_secure", { p_room_id: roomId, p_scores: points });
}

Deno.serve(async (request) => {
  if (request.method === "OPTIONS") return new Response("ok", { headers: corsHeaders });
  if (request.method !== "POST") return respond({ error: "Use POST for game actions." }, 405);

  try {
    const authorization = request.headers.get("Authorization");
    const token = authorization?.replace(/^Bearer\s+/i, "");
    if (!token) return respond({ error: "A player session is required." }, 401);
    const { data: authData, error: authError } = await service.auth.getUser(token);
    if (authError || !authData.user) return respond({ error: "Your player session has expired. Refresh and try again." }, 401);

    const body = await request.json() as Record<string, unknown>;
    const actor = authData.user.id;
    const action = String(body.action ?? "");
    const displayName = String(body.display_name ?? "").trim().slice(0, 24);
    const roomId = String(body.room_id ?? "");

    if (action === "create_room") {
      if (!displayName) throw new Error("Choose a player name first.");
      const gameId = String(body.game_id ?? "three-thirteen");
      if (gameId !== "three-thirteen") throw new Error("That game is not registered on the server yet.");
      const code = Array.from(crypto.getRandomValues(new Uint8Array(6)))
        .map((value) => "ABCDEFGHJKLMNPQRSTUVWXYZ23456789"[value % 32])
        .join("");
      const created = await rpc("create_room_secure", {
        p_actor: actor, p_name: displayName, p_code: code, p_game_id: gameId,
      });
      return respond({ room_id: created, code });
    }

    if (action === "join_room") {
      if (!displayName) throw new Error("Choose a player name first.");
      const joined = await rpc("join_room_secure", {
        p_actor: actor, p_name: displayName, p_code: String(body.code ?? ""),
      });
      return respond({ room_id: joined });
    }

    if (!roomId) throw new Error("A room is required.");
    if (action === "start_game") {
      await rpc("start_room_secure", { p_actor: actor, p_room_id: roomId });
    } else if (action === "next_round") {
      await rpc("next_round_secure", { p_actor: actor, p_room_id: roomId });
    } else if (action === "complete_game") {
      await rpc("complete_game_secure", { p_actor: actor, p_room_id: roomId });
    } else if (action === "restart_game") {
      await rpc("restart_game_secure", { p_actor: actor, p_room_id: roomId });
    } else if (action === "heartbeat") {
      await rpc("heartbeat_secure", { p_actor: actor, p_room_id: roomId });
      await scoreCompletedRound(roomId);
    } else if (["draw_card", "take_discard", "discard_card", "declare_out"].includes(action)) {
      const state = await getRoomState(roomId);
      if (state.current_turn_player_id !== actor) throw new Error("It is not your turn.");
      if (Number(body.expected_version) !== state.version) throw new Error("The table changed. Please try again.");
      let cardId: string | null = null;
      let goOut = action === "declare_out";
      if (action === "declare_out") {
        const hand = await getHand(roomId, actor);
        if (!canGoOut(hand, state.round)) throw new Error("Your whole hand must form valid combinations to go out.");
      }
      if (action === "discard_card") {
        cardId = String(body.card_id ?? "");
        const hand = await getHand(roomId, actor);
        if (!hand.some((card) => card.id === cardId)) throw new Error("That card is not in your hand.");
        const remainder = hand.filter((card) => card.id !== cardId);
        goOut = body.go_out === true || remainder.length === 0;
        if (goOut && !canGoOut(remainder, state.round)) {
          throw new Error("After discarding, your whole hand must form valid combinations to go out.");
        }
      }
      await rpc("apply_action_secure", {
        p_actor: actor,
        p_room_id: roomId,
        p_expected_version: Number(body.expected_version),
        p_action: action,
        p_card_id: cardId,
        p_go_out: goOut,
      });
      await scoreCompletedRound(roomId);
    } else {
      throw new Error("Unknown game action.");
    }

    return respond({ ok: true, room_id: roomId });
  } catch (error) {
    return respond({ error: messageOf(error) }, 400);
  }
});
