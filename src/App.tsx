import { Fragment, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type PointerEvent as ReactPointerEvent } from "react";
import {
  ArrowDown, ArrowLeft, ArrowRight, Check, ChevronDown, CircleHelp, Club, Crown,
  Plus, RefreshCw, ShieldCheck, Sparkles, Users, X,
} from "lucide-react";
import { gameRegistry } from "./games/registry";
import { canGoOut, wildRankForRound, type Card } from "./games/three-thirteen/rules";
import { distributeIntoRows, moveCardId } from "./games/three-thirteen/hand-order";
import { errorMessage } from "./lib/error-message";
import { ensureAnonymousSession, gameRequest, isSupabaseConfigured, supabase } from "./lib/supabase";
import "./styles.css";

type Screen = "home" | "lobby" | "game" | "summary" | "finished";
type Room = { id: string; code: string; status: string; host_id: string };
type Player = { player_id: string; display_name: string; seat: number; connected: boolean };
type PublicGame = {
  room_id: string;
  round: number;
  status: string;
  phase: string;
  current_turn_player_id: string | null;
  version: number;
  out_player_id: string | null;
  final_turn_player_id: string | null;
  deck_remaining: number;
};
type Score = { player_id: string; display_name: string; total: number; round_score: number };
type RoomData = {
  room: Room;
  players: Player[];
  game: PublicGame;
  scores: Score[];
  hand: Card[];
  top_discard: Card | null;
  deck_count: number;
  hand_counts: { player_id: string; card_count: number }[];
};
type HandPointerDrag = {
  pointerId: number;
  cardId: string;
  startX: number;
  startY: number;
  started: boolean;
  targetIndex: number | null;
  hoveredIndex: number | null;
};

const SUIT_GLYPH: Record<Card["suit"], string> = { clubs: "♣", diamonds: "♦", hearts: "♥", spades: "♠" };
const SUIT_RED = (suit: Card["suit"]) => suit === "hearts" || suit === "diamonds";
const RANK_LABEL: Record<string, string> = { A: "A", J: "J", Q: "Q", K: "K" };
const defaultName = () => window.localStorage.getItem("game-room-name") ?? "";

function App() {
  const [screen, setScreen] = useState<Screen>("home");
  const [selectedGameId, setSelectedGameId] = useState("three-thirteen");
  const [name, setName] = useState(defaultName);
  const [joinCode, setJoinCode] = useState("");
  const [roomData, setRoomData] = useState<RoomData | null>(null);
  const [playerId, setPlayerId] = useState("");
  const [selectedCard, setSelectedCard] = useState<string | null>(null);
  const [newlyDrawnCardId, setNewlyDrawnCardId] = useState<string | null>(null);
  const [draggedCardId, setDraggedCardId] = useState<string | null>(null);
  const [dropTargetIndex, setDropTargetIndex] = useState<number | null>(null);
  const [dragHoveredCardIndex, setDragHoveredCardIndex] = useState<number | null>(null);
  const [handOrder, setHandOrder] = useState<string[]>([]);
  const [handCardsPerRow, setHandCardsPerRow] = useState(1);
  const handCardsRef = useRef<HTMLDivElement>(null);
  const handAreaRef = useRef<HTMLDivElement>(null);
  const handPointerDragRef = useRef<HandPointerDrag | null>(null);
  const suppressHandClickRef = useRef<string | null>(null);
  const roomRefreshTimerRef = useRef<number | null>(null);
  const handSnapshotRef = useRef<{ roomId: string; cardIds: Set<string> } | null>(null);
  const pendingAcquisitionRoomIdRef = useRef<string | null>(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [showScoreboard, setShowScoreboard] = useState(false);
  const [showRules, setShowRules] = useState(false);

  const refreshRoom = useCallback(async (id: string) => {
    if (!supabase) return;
    if (roomRefreshTimerRef.current !== null) {
      window.clearTimeout(roomRefreshTimerRef.current);
      roomRefreshTimerRef.current = null;
    }
    const userId = await ensureAnonymousSession();
    setPlayerId(userId);
    const { data, error: snapshotError } = await supabase.rpc("get_room_snapshot", { p_room_id: id });
    if (snapshotError) throw snapshotError;
    if (!data) throw new Error("That room is no longer available.");
    const snapshot = data as RoomData;
    const hand = snapshot.hand;
    const previousHand = handSnapshotRef.current;
    if (pendingAcquisitionRoomIdRef.current === id && previousHand?.roomId === id) {
      const acquiredCard = hand.find((card) => !previousHand.cardIds.has(card.id));
      if (acquiredCard) {
        setNewlyDrawnCardId(acquiredCard.id);
        pendingAcquisitionRoomIdRef.current = null;
      }
    }
    handSnapshotRef.current = { roomId: id, cardIds: new Set(hand.map((card) => card.id)) };
    setRoomData(snapshot);
    const status = snapshot.game.status;
    setScreen(status === "finished" ? "finished" : status === "summary" ? "summary" : status === "playing" ? "game" : "lobby");
  }, []);

  const scheduleRoomRefresh = useCallback((id: string) => {
    if (roomRefreshTimerRef.current !== null) window.clearTimeout(roomRefreshTimerRef.current);
    roomRefreshTimerRef.current = window.setTimeout(() => {
      roomRefreshTimerRef.current = null;
      void refreshRoom(id).catch((reason) => setError(errorMessage(reason)));
    }, 150);
  }, [refreshRoom]);

  useEffect(() => {
    const savedRoom = window.localStorage.getItem("game-room-room");
    if (!savedRoom || !supabase) return;
    void refreshRoom(savedRoom).catch(() => window.localStorage.removeItem("game-room-room"));
  }, [refreshRoom]);

  useEffect(() => {
    if (!roomData) {
      setHandOrder([]);
      return;
    }
    const savedOrder = window.localStorage.getItem(`game-room-hand-order:${roomData.room.id}`);
    setHandOrder(savedOrder?.split(",").filter(Boolean) ?? []);
  }, [roomData?.room.id]);

  useLayoutEffect(() => {
    const node = handCardsRef.current;
    if (!node || typeof ResizeObserver === "undefined") return;
    const updateRows = () => {
      const card = node.querySelector<HTMLElement>(".hand-card-button");
      if (!card) return;
      const cardWidth = card.getBoundingClientRect().width;
      const cardMargin = Number.parseFloat(getComputedStyle(card).marginLeft) || 0;
      const slot = node.querySelector<HTMLElement>(".hand-drop-slot");
      const slotWidth = slot?.getBoundingClientRect().width ?? 0;
      const slotMargin = slot ? Number.parseFloat(getComputedStyle(slot).marginRight) || 0 : 0;
      const availableWidth = node.clientWidth - 8;
      const firstCardWidth = cardWidth + slotWidth + slotMargin;
      const cardStep = cardWidth + cardMargin + slotWidth + slotMargin;
      const count = slotWidth
        ? Math.floor((availableWidth - firstCardWidth) / cardStep) + 1
        : Math.floor((availableWidth - cardWidth) / cardStep) + 1;
      setHandCardsPerRow((current) => current === Math.max(1, count) ? current : Math.max(1, count));
    };
    const observer = new ResizeObserver(updateRows);
    observer.observe(node);
    updateRows();
    return () => observer.disconnect();
  }, [roomData?.hand.length, selectedCard, draggedCardId, screen]);

  useLayoutEffect(() => {
    const node = handAreaRef.current;
    const felt = node?.parentElement;
    if (!node || !felt) return;
    const updateHeight = () => {
      felt.style.setProperty("--hand-area-height", `${Math.ceil(node.getBoundingClientRect().height)}px`);
    };
    updateHeight();
    if (typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(updateHeight);
    observer.observe(node);
    return () => observer.disconnect();
  }, [roomData?.hand.length, selectedCard, draggedCardId, screen]);

  useEffect(() => {
    const client = supabase;
    if (!roomData || !client) return;
    const channel = client.channel(`room-${roomData.room.id}`)
      .on("postgres_changes", { event: "*", schema: "public", table: "round_state", filter: `room_id=eq.${roomData.room.id}` }, () => scheduleRoomRefresh(roomData.room.id))
      .on("postgres_changes", { event: "*", schema: "public", table: "room_players", filter: `room_id=eq.${roomData.room.id}` }, () => scheduleRoomRefresh(roomData.room.id))
      .on("postgres_changes", { event: "*", schema: "public", table: "player_hands", filter: `room_id=eq.${roomData.room.id}` }, () => scheduleRoomRefresh(roomData.room.id))
      .on("postgres_changes", { event: "*", schema: "public", table: "discards", filter: `room_id=eq.${roomData.room.id}` }, () => scheduleRoomRefresh(roomData.room.id))
      .on("postgres_changes", { event: "*", schema: "public", table: "scoreboard", filter: `room_id=eq.${roomData.room.id}` }, () => scheduleRoomRefresh(roomData.room.id))
      .subscribe();
    return () => {
      if (roomRefreshTimerRef.current !== null) {
        window.clearTimeout(roomRefreshTimerRef.current);
        roomRefreshTimerRef.current = null;
      }
      void client.removeChannel(channel);
    };
  }, [roomData?.room.id, scheduleRoomRefresh]);

  useEffect(() => {
    if (!roomData || !supabase || screen === "home") return;
    const sendHeartbeat = () => {
      if (document.visibilityState === "visible") {
        void gameRequest("heartbeat", { room_id: roomData.room.id }).catch(showError);
      }
    };
    const handleVisibility = () => {
      if (document.visibilityState === "visible") sendHeartbeat();
    };
    const timer = window.setInterval(() => {
      sendHeartbeat();
    }, 45_000);
    document.addEventListener("visibilitychange", handleVisibility);
    return () => {
      window.clearInterval(timer);
      document.removeEventListener("visibilitychange", handleVisibility);
    };
  }, [roomData?.room.id, screen]);

  const showError = (reason: unknown) => setError(errorMessage(reason));
  const doRequest = async (action: string, payload: Record<string, unknown>): Promise<boolean> => {
    setError("");
    setBusy(true);
    try {
      const response = await gameRequest<{ room_id?: string; room?: { id: string; code: string; status: string } }>(action, payload);
      if (response.room_id) {
        window.localStorage.setItem("game-room-room", response.room_id);
        await refreshRoom(response.room_id);
      } else if (response.room?.id) {
        window.localStorage.setItem("game-room-room", response.room.id);
        await refreshRoom(response.room.id);
      } else if (roomData) {
        await refreshRoom(roomData.room.id);
      }
      return true;
    } catch (reason) {
      showError(reason);
      return false;
    } finally {
      setBusy(false);
    }
  };
  const saveName = () => {
    const trimmed = name.trim().slice(0, 24);
    if (!trimmed) return setError("Choose a player name first.");
    window.localStorage.setItem("game-room-name", trimmed);
    setName(trimmed);
  };
  const createRoom = () => {
    saveName();
    if (name.trim()) void doRequest("create_room", { display_name: name.trim().slice(0, 24), game_id: selectedGameId });
  };
  const joinRoom = () => {
    saveName();
    if (name.trim()) void doRequest("join_room", { code: joinCode.trim().toUpperCase(), display_name: name.trim().slice(0, 24) });
  };
  const updateRoom = async (action: string, payload: Record<string, unknown> = {}) => {
    if (!roomData) return;
    const isAcquisition = action === "draw_card" || action === "take_discard";
    if (isAcquisition) pendingAcquisitionRoomIdRef.current = roomData.room.id;
    const succeeded = await doRequest(action, { room_id: roomData.room.id, expected_version: roomData.game.version, ...payload });
    if (action === "discard_card" && succeeded) setNewlyDrawnCardId(null);
    if (isAcquisition && pendingAcquisitionRoomIdRef.current === roomData.room.id) {
      pendingAcquisitionRoomIdRef.current = null;
    }
  };
  const opponent = roomData?.players.find((player) => player.player_id !== playerId);
  const outPlayer = roomData?.players.find((player) => player.player_id === roomData.game.out_player_id);
  const isMyTurn = roomData?.game.current_turn_player_id === playerId;
  const round = roomData?.game.round ?? 1;
  const wild = wildRankForRound(round);
  const orderedHand = useMemo(() => {
    const positions = new Map(handOrder.map((id, index) => [id, index]));
    return [...(roomData?.hand ?? [])].sort((a, b) =>
      (positions.get(a.id) ?? Number.MAX_SAFE_INTEGER) - (positions.get(b.id) ?? Number.MAX_SAFE_INTEGER),
    );
  }, [handOrder, roomData?.hand]);
  const handRows = useMemo(
    () => distributeIntoRows(orderedHand.map((card, index) => ({ card, index })), handCardsPerRow),
    [orderedHand, handCardsPerRow],
  );
  const handOrderKey = roomData ? `game-room-hand-order:${roomData.room.id}` : "";
  const persistHandOrder = (ids: string[]) => {
    const handIds = new Set(roomData?.hand.map((card) => card.id) ?? []);
    const next = ids.filter((id) => handIds.has(id));
    setHandOrder(next);
    if (handOrderKey) window.localStorage.setItem(handOrderKey, next.join(","));
  };
  const moveHandCard = (cardId: string, targetIndex: number) => {
    persistHandOrder(moveCardId(orderedHand.map((card) => card.id), cardId, targetIndex));
  };
  const startHandPointerDrag = (event: ReactPointerEvent<HTMLButtonElement>, cardId: string) => {
    if (event.button !== 0 || !event.isPrimary) return;
    handPointerDragRef.current = {
      pointerId: event.pointerId,
      cardId,
      startX: event.clientX,
      startY: event.clientY,
      started: false,
      targetIndex: null,
      hoveredIndex: null,
    };
    event.currentTarget.setPointerCapture(event.pointerId);
  };
  const updateHandPointerDrag = (event: ReactPointerEvent<HTMLDivElement>) => {
    const drag = handPointerDragRef.current;
    if (!drag || drag.pointerId !== event.pointerId) return;
    if (!drag.started) {
      if (Math.hypot(event.clientX - drag.startX, event.clientY - drag.startY) < 6) return;
      drag.started = true;
      setDraggedCardId(drag.cardId);
      setSelectedCard(drag.cardId);
    }

    event.preventDefault();
    const node = handCardsRef.current;
    const rows = node ? Array.from(node.querySelectorAll<HTMLElement>(".hand-row")) : [];
    if (!rows.length) return;
    const row = rows.map((candidate) => {
      const bounds = candidate.getBoundingClientRect();
      return {
        candidate,
        bounds,
        distance: Math.max(bounds.top - event.clientY, 0, event.clientY - bounds.bottom),
      };
    }).reduce((closest, candidate) => candidate.distance < closest.distance ? candidate : closest).candidate;
    const cards = Array.from(row.querySelectorAll<HTMLButtonElement>(".hand-card-button"))
      .filter((card) => card.dataset.cardId !== drag.cardId)
      .map((card) => ({ card, bounds: card.getBoundingClientRect() }));
    let targetIndex = Number(row.dataset.rowStartIndex ?? 0);
    let hoveredIndex: number | null = null;
    const nextCard = cards.find(({ bounds }) => event.clientX < bounds.left + bounds.width / 2);
    if (nextCard) {
      targetIndex = Number(nextCard.card.dataset.handIndex);
      hoveredIndex = targetIndex;
    } else if (cards.length) {
      const lastCard = cards[cards.length - 1].card;
      targetIndex = Number(lastCard.dataset.handIndex) + 1;
      hoveredIndex = Number(lastCard.dataset.handIndex);
    }
    if (drag.targetIndex !== targetIndex) {
      drag.targetIndex = targetIndex;
      setDropTargetIndex(targetIndex);
    }
    if (drag.hoveredIndex !== hoveredIndex) {
      drag.hoveredIndex = hoveredIndex;
      setDragHoveredCardIndex(hoveredIndex);
    }
  };
  const finishHandPointerDrag = (event: ReactPointerEvent<HTMLDivElement>, cancelled = false) => {
    const drag = handPointerDragRef.current;
    if (!drag || drag.pointerId !== event.pointerId) return;
    handPointerDragRef.current = null;
    if (drag.started && !cancelled && drag.targetIndex !== null) {
      const sourceIndex = orderedHand.findIndex((card) => card.id === drag.cardId);
      moveHandCard(drag.cardId, drag.targetIndex - (sourceIndex < drag.targetIndex ? 1 : 0));
      setSelectedCard(null);
      suppressHandClickRef.current = drag.cardId;
      window.setTimeout(() => {
        if (suppressHandClickRef.current === drag.cardId) suppressHandClickRef.current = null;
      }, 0);
    }
    if (drag.started) setDraggedCardId(null);
    setDropTargetIndex(null);
    setDragHoveredCardIndex(null);
  };
  const handSelectionIndex = orderedHand.findIndex((card) => card.id === selectedCard);
  const selection = roomData?.hand.find((card) => card.id === selectedCard);
  const cardFace = (card: Card, small = false) => (
    <span className={`playing-card ${SUIT_RED(card.suit) ? "red" : ""} ${small ? "small" : ""}`} key={card.id}>
      <span className="card-rank">{RANK_LABEL[card.rank] ?? card.rank}</span>
      <span className="card-suit">{SUIT_GLYPH[card.suit]}</span>
    </span>
  );
  const currentGame = useMemo(() => gameRegistry.find((game) => game.id === selectedGameId)!, [selectedGameId]);

  return (
    <div className="app-shell">
      <header className="topbar">
        <button className="brand" onClick={() => { setScreen("home"); setError(""); }} aria-label="Return to The Game Room home">
          <span className="brand-mark"><Club size={17} fill="currentColor" /></span>
          <span>THE <b>GAME ROOM</b></span>
        </button>
        <div className="topbar-right">
          {screen !== "home" && roomData && <span className="room-pill">ROOM <b>{roomData.room.code}</b></span>}
          <button className="profile-chip" onClick={() => document.getElementById("player-name")?.focus()}>
            <span className="avatar">{(name || "P").charAt(0).toUpperCase()}</span>
            <span>{name || "Your profile"}</span><ChevronDown size={14} />
          </button>
        </div>
      </header>

      {error && <div className="notice" role="alert"><CircleHelp size={17} />{error}<button onClick={() => setError("")} aria-label="Dismiss error"><X size={15} /></button></div>}

      {screen === "home" && (
        <main className="home">
          <section className="hero">
            <div className="hero-copy">
              <span className="eyebrow"><Sparkles size={14} /> A LITTLE LOUNGE FOR TWO</span>
              <h1>THE GAME<br /><em>ROOM</em></h1>
              <p>Your little corner of the internet to play together.</p>
              <div className="profile-entry">
                <label htmlFor="player-name">YOUR PLAYER NAME</label>
                <input id="player-name" value={name} onChange={(event) => setName(event.target.value)} onBlur={saveName} maxLength={24} placeholder="What should we call you?" />
              </div>
            </div>
            <div className="hero-art" aria-hidden="true">
              <div className="lamp-glow" />
              <div className="card-fan">
                <div className="fan-card fan-back"><span>♣</span></div>
                <div className="fan-card fan-mid"><span>♥</span></div>
                <div className="fan-card fan-front"><b>3</b><span>♠</span><small>THIRTEEN</small></div>
              </div>
              <div className="table-stamp">EST. TONIGHT<br /><span>♡</span></div>
            </div>
          </section>
          <section className="games-section">
            <div className="section-heading">
              <div><span className="eyebrow">PICK YOUR PLEASURE</span><h2>The game shelf</h2></div>
              <span className="game-count">{gameRegistry.filter((game) => game.status === "available").length} GAME READY</span>
            </div>
            <div className="game-grid">
              {gameRegistry.map((game) => {
                const Icon = game.icon;
                const available = game.status === "available";
                return (
                  <article className={`game-card ${game.accent} ${available ? "" : "coming"}`} key={game.id}>
                    <div className="game-art">
                      {available ? <><div className="mini-card"><b>3</b><span>♠</span></div><div className="mini-card second"><b>J</b><span>♥</span></div><div className="mini-card third"><b>7</b><span>♣</span></div></> : <Icon size={56} strokeWidth={1.2} />}
                      <span className="availability">{available ? "READY TO PLAY" : "COMING SOON"}</span>
                    </div>
                    <div className="game-info">
                      <div className="game-meta"><span>{game.players}</span><span className="dot" /><span>CLASSIC CARDS</span></div>
                      <h3>{game.title}</h3>
                      <p>{game.description}</p>
                      {available ? <button className="primary-button wide" onClick={() => { setSelectedGameId(game.id); setError(""); setScreen("lobby"); }}><span>Play together</span><ArrowRight size={17} /></button>
                        : <button className="muted-button wide" disabled>On the way</button>}
                    </div>
                  </article>
                );
              })}
            </div>
          </section>
          {roomData && <section className="resume-strip"><div><span className="eyebrow">YOUR TABLE IS SAVED</span><b>Room {roomData.room.code}</b><small>Pick up your game right where you left off.</small></div><button className="primary-button" onClick={() => setScreen(roomData.game.status === "playing" ? "game" : roomData.game.status === "summary" ? "summary" : roomData.game.status === "finished" ? "finished" : "lobby")}>Return to room <ArrowRight size={16} /></button></section>}
          <footer className="home-footer"><ShieldCheck size={15} /> Just the two of you. Always a private table.</footer>
        </main>
      )}

      {screen === "lobby" && (
        <main className="lobby">
          <button className="back-link" onClick={() => setScreen("home")}><ArrowLeft size={16} /> Back to the shelf</button>
          <div className="lobby-title"><div className="game-icon"><Club size={24} /></div><div><span className="eyebrow">GAME LOBBY</span><h1>{currentGame.title}</h1></div><button className="icon-button" onClick={() => setShowRules(true)} aria-label="Game rules"><CircleHelp size={19} /></button></div>
          <p className="lobby-intro">Gather at the table. Create a room for two, or join with your room code.</p>
          <div className="lobby-grid">
            <section className="lobby-card">
              <span className="card-step">01 / HOST</span><h2>Make a room</h2><p>Start a new table and send the code to your favorite person.</p>
              <button className="primary-button wide" disabled={busy || !isSupabaseConfigured} onClick={createRoom}><Plus size={17} /> Create a room</button>
            </section>
            <div className="or-divider">OR</div>
            <section className="lobby-card">
              <span className="card-step">02 / JOIN</span><h2>Have a code?</h2><p>Enter the six-character room code your player shared.</p>
              <div className="join-form"><input aria-label="Room code" maxLength={6} value={joinCode} onChange={(event) => setJoinCode(event.target.value.toUpperCase().replace(/[^A-Z0-9]/g, ""))} placeholder="ROOM CODE" /><button className="primary-button" disabled={busy || joinCode.length !== 6 || !isSupabaseConfigured} onClick={joinRoom}><ArrowRight size={18} /></button></div>
            </section>
          </div>
          {!isSupabaseConfigured && <div className="setup-callout"><ShieldCheck size={18} /><div><b>Private play needs a connection.</b><br />Add your Supabase URL and publishable key to enable online rooms. Setup steps are in the README.</div></div>}
        </main>
      )}

      {screen === "lobby" && roomData && (
        <div className="modal-backdrop" role="presentation">
          <section className="room-modal" role="dialog" aria-modal="true" aria-labelledby="room-title">
            <button className="modal-close" onClick={() => { setRoomData(null); window.localStorage.removeItem("game-room-room"); setScreen("lobby"); }} aria-label="Leave room"><X size={19} /></button>
            <div className="eyebrow">YOUR PRIVATE TABLE</div><h2 id="room-title">Room code <span>{roomData.room.code}</span></h2>
            <p>Share this code with your person. Only two seats at this table.</p>
            <div className="seat-list">{[0, 1].map((seat) => {
              const player = roomData.players.find((item) => item.seat === seat + 1);
              return <div className="seat" key={seat}><span className={`seat-avatar ${player ? "occupied" : ""}`}>{player ? player.display_name.charAt(0).toUpperCase() : <Users size={19} />}</span><div><b>{player?.display_name ?? "Waiting for your player…"}</b><small>{player ? (player.connected ? "At the table" : "Reconnecting") : "Seat open"}</small></div>{player?.player_id === roomData.room.host_id && <Crown size={16} />}</div>;
            })}</div>
            {roomData.players.length < 2 && <div className="waiting-note"><span className="pulse-dot" /> Waiting for one more player</div>}
            <button className="primary-button wide" disabled={busy || roomData.room.host_id !== playerId || roomData.players.length !== 2 || !roomData.players.every((player) => player.connected) || roomData.room.status === "playing"} onClick={() => void updateRoom("start_game")}><Club size={16} /> {roomData.room.host_id === playerId ? "Start Three Thirteen" : "Waiting for host to start"}</button>
            <button className="text-button" onClick={() => { navigator.clipboard?.writeText(roomData.room.code); }}>Copy room code</button>
          </section>
        </div>
      )}

      {(screen === "game" || screen === "summary" || screen === "finished") && roomData && (
        <main className="table-screen">
          <div className="table-heading">
            <button className="back-link" onClick={() => setShowScoreboard(true)}><ArrowLeft size={15} /> Room</button>
            <div className="round-title"><span>ROUND {Math.min(round, 11)} <i>OF 11</i></span><h1>{roomData.game.status === "finished" ? "The final hand" : roomData.game.status === "summary" ? "Round's end" : "Three Thirteen"}</h1></div>
            <button className="score-toggle" onClick={() => setShowScoreboard(true)}>Scoreboard <ChevronDown size={15} /></button>
          </div>
          <div className={`table-felt ${handRows.length > 1 ? `multi-hand-rows hand-row-count-${handRows.length}` : ""}`}>
            <div className="opponent-row">
              {[opponent].map((player) => <div className="opponent" key={player?.player_id ?? "waiting"}><div className="opponent-avatar">{player?.display_name.charAt(0).toUpperCase() ?? "?"}</div><div><b>{player?.display_name ?? "Your player"}</b><small>{roomData.game.current_turn_player_id === player?.player_id ? "Their turn" : player?.connected ? "At the table" : "Reconnecting"}</small></div><span className="card-count">{player ? `${roomData.hand_counts.find((item) => item.player_id === player.player_id)?.card_count ?? 0} cards` : "—"}</span></div>)}
            </div>
            <div className="felt-center">
              <div className="wild-badge"><Sparkles size={14} /><span>WILD THIS ROUND</span><b>{wild}</b></div>
              <div className="piles">
                <div className="pile"><span className="pile-label">DRAW PILE</span><button className="deck-back" disabled={!isMyTurn || roomData.game.phase !== "draw" || busy || roomData.deck_count === 0} onClick={() => void updateRoom("draw_card")} aria-label="Draw a card"><span>✦</span><small>THIRTEEN</small></button><span className="pile-count">{roomData.deck_count} cards</span></div>
                <div className="pile"><span className="pile-label">DISCARD PILE</span><button className="discard-slot" disabled={!roomData.top_discard || !isMyTurn || roomData.game.phase !== "draw" || busy} onClick={() => void updateRoom("take_discard")} aria-label="Pick up the top discard">{roomData.top_discard ? cardFace(roomData.top_discard) : <span className="empty-pile">—</span>}</button><span className="pile-count">{roomData.top_discard ? `Top card · ${roomData.top_discard.rank}${SUIT_GLYPH[roomData.top_discard.suit]}` : "No cards yet"}</span></div>
              </div>
              <div className={`turn-banner ${roomData.game.out_player_id ? "go-out-notice" : ""}`}>
                {roomData.game.out_player_id ? <><Crown size={14} />{roomData.game.status !== "playing"
                  ? `${outPlayer?.display_name ?? "A player"} went out — the round is over.`
                  : roomData.game.out_player_id === playerId
                    ? `You went out! ${opponent?.display_name ?? "Your player"} has one final turn.`
                    : `${outPlayer?.display_name ?? "Your player"} went out! Your final turn — ${roomData.game.phase === "draw" ? "draw a card" : "discard or go out"}`}</>
                  : isMyTurn
                    ? <><span className="turn-dot" />{roomData.game.final_turn_player_id === playerId ? `Your final turn — ${roomData.game.phase === "draw" ? "draw a card" : "discard or go out"}` : roomData.game.phase === "draw" ? "Your turn — draw a card" : "Your turn — discard or go out"}</>
                    : <><span className="turn-dot muted" />{opponent?.display_name ?? "Your player"} is playing</>}
              </div>
            </div>
            <div ref={handAreaRef} className="hand-area">
              <div className="hand-topline"><span>YOUR HAND <b>{roomData.hand.length}</b></span><button className="rules-link" onClick={() => setShowRules(true)}>How to play <CircleHelp size={14} /></button></div>
              <div ref={handCardsRef} className={`hand-cards ${selectedCard || draggedCardId ? "organizing" : ""} ${draggedCardId ? "dragging" : ""}`}
                onPointerMove={updateHandPointerDrag}
                onPointerUp={finishHandPointerDrag}
                onPointerCancel={(event) => finishHandPointerDrag(event, true)}>
                {handRows.map((row, rowIndex) => <div className="hand-row" data-row-start-index={row[0]?.index ?? 0} key={rowIndex}>
                  {row.map(({ card, index }, cardIndex) => <Fragment key={card.id}>
                  {(selectedCard || draggedCardId) && <button className={`hand-drop-slot ${dropTargetIndex === index ? "active" : ""}`} onClick={() => {
                    if (selectedCard) {
                      moveHandCard(selectedCard, index - (handSelectionIndex < index ? 1 : 0));
                      setSelectedCard(null);
                    }
                  }} aria-label={`Place selected card before ${card.rank} of ${card.suit}`} title={`Place before ${card.rank} ${SUIT_GLYPH[card.suit]}`} />}
                  <button className={`hand-card-button ${cardIndex === 0 ? "row-first" : ""} ${card.id === newlyDrawnCardId ? "newly-drawn" : ""} ${selectedCard === card.id ? "selected" : ""} ${SUIT_RED(card.suit) ? "red" : ""} ${dragHoveredCardIndex === index ? "dock-hovered" : ""} ${dragHoveredCardIndex !== null && Math.abs(dragHoveredCardIndex - index) === 1 ? "dock-neighbor" : ""}`}
                    data-card-id={card.id}
                    data-hand-index={index}
                    onPointerDown={(event) => startHandPointerDrag(event, card.id)}
                    onClick={() => {
                      if (suppressHandClickRef.current === card.id) {
                        suppressHandClickRef.current = null;
                        return;
                      }
                      setSelectedCard(selectedCard === card.id ? null : card.id);
                    }}
                    aria-label={`${card.rank} of ${card.suit}${card.id === newlyDrawnCardId ? "; newly drawn" : ""}; drag to organize or select`}
                    aria-pressed={selectedCard === card.id}>
                    {card.id === newlyDrawnCardId && <span className="new-card-badge">NEW</span>}<span className="card-rank">{RANK_LABEL[card.rank] ?? card.rank}</span><span className="card-suit">{SUIT_GLYPH[card.suit]}</span>{card.rank === wild && <span className="wild-mark">WILD</span>}
                  </button>
                </Fragment>)}
                {(selectedCard || draggedCardId) && rowIndex === handRows.length - 1 && <button className={`hand-drop-slot end ${dropTargetIndex === orderedHand.length ? "active" : ""}`} onClick={() => {
                  if (selectedCard) {
                    moveHandCard(selectedCard, orderedHand.length - (handSelectionIndex < orderedHand.length ? 1 : 0));
                    setSelectedCard(null);
                  }
                }} aria-label="Place selected card at the end of your hand" title="Place at end" />}
                </div>)}
                {!roomData.hand.length && <span className="empty-hand">Your cards will appear here.</span>}
              </div>
              <div className="hand-actions">
                {selection && <div className="hand-reorder" aria-label="Organize selected card"><span>MOVE SELECTED</span><button className="reorder-button" disabled={handSelectionIndex <= 0} onClick={() => moveHandCard(selection.id, handSelectionIndex - 1)} aria-label="Move selected card left"><ArrowLeft size={15} /></button><button className="reorder-button" disabled={handSelectionIndex < 0 || handSelectionIndex >= orderedHand.length - 1} onClick={() => moveHandCard(selection.id, handSelectionIndex + 1)} aria-label="Move selected card right"><ArrowRight size={15} /></button></div>}
                {selection && <button className="primary-button" disabled={busy || !isMyTurn || roomData.game.phase !== "discard"} onClick={() => { void updateRoom("discard_card", { card_id: selection.id }); setSelectedCard(null); }}><ArrowDown size={16} /> Discard selected</button>}
                {selection && canGoOut(roomData.hand.filter((card) => card.id !== selection.id), round) && <button className="out-button" disabled={busy || !isMyTurn || roomData.game.phase !== "discard"} onClick={() => { void updateRoom("discard_card", { card_id: selection.id, go_out: true }); setSelectedCard(null); }}><Crown size={16} /> Discard &amp; go out</button>}
                {selection && !canGoOut(roomData.hand.filter((card) => card.id !== selection.id), round) && roomData.game.phase === "discard" && <span className="action-hint">Discarding this card leaves unmatched cards.</span>}
              </div>
              <div className="meld-hint"><span className="hint-dot" /> {draggedCardId ? "The card under your pointer magnifies; the gold slot shows exactly where it will land." : selection ? `Selected ${selection.rank}${SUIT_GLYPH[selection.suit]} — drag it to organize your hand.` : "Drag a card; nearby cards magnify and a gold slot marks the drop position."} To go out, discard one card if needed so your whole remaining hand is valid melds.</div>
            </div>
          </div>
        </main>
      )}

      {screen === "summary" && roomData && <div className="modal-backdrop"><section className="summary-modal"><div className="summary-icon"><Check size={25} /></div><span className="eyebrow">ROUND {round} COMPLETE</span><h2>Nice hand.</h2><p>Unmatched cards count toward your score. Cards in valid combinations stay off the board.</p><ScoreTable scores={roomData.scores} me={playerId} /><button className="primary-button wide" disabled={busy} onClick={() => void updateRoom(round >= 11 ? "complete_game" : "next_round")}>{round >= 11 ? "See final scores" : "Deal the next round"} <ArrowRight size={16} /></button></section></div>}
      {screen === "finished" && roomData && <div className="modal-backdrop"><section className="summary-modal celebration"><div className="confetti">✦　✧　✦</div><div className="summary-icon"><Crown size={26} /></div><span className="eyebrow">THAT'S A WRAP</span><h2>Well played.</h2><p>Lowest score takes the crown. Thanks for sharing the table.</p><ScoreTable scores={roomData.scores} me={playerId} final /><button className="primary-button wide" disabled={busy} onClick={() => void updateRoom("restart_game")}>Start a new game <RefreshCw size={16} /></button></section></div>}

      {showScoreboard && roomData && <div className="side-overlay" onMouseDown={(event) => { if (event.target === event.currentTarget) setShowScoreboard(false); }}><aside className="score-drawer"><button className="modal-close" onClick={() => setShowScoreboard(false)} aria-label="Close scoreboard"><X size={19} /></button><span className="eyebrow">THE SCORE SHEET</span><h2>Scoreboard</h2><p>Lowest total wins after round 11.</p><ScoreTable scores={roomData.scores} me={playerId} /><div className="score-note"><Club size={16} /> Valid melds don't count against your hand. Unmatched wild cards score at face value.</div></aside></div>}

      {showRules && <div className="modal-backdrop" onMouseDown={(event) => { if (event.target === event.currentTarget) setShowRules(false); }}><section className="rules-modal"><button className="modal-close" onClick={() => setShowRules(false)} aria-label="Close rules"><X size={19} /></button><span className="eyebrow">THE HOUSE RULES</span><h2>Three Thirteen</h2><p>Two players, 11 rounds, one very important discard pile.</p><ol><li>Draw from the deck or pick up the top discard.</li><li>After drawing, discard one card. If the rest of your hand is valid melds, use “Discard &amp; go out.” You must discard a card to go out.</li><li>Sets are 3+ cards of one rank. Straights are 3+ consecutive ranks in one suit. Wilds can fill missing cards; Aces are low.</li><li>Rounds use 3 through 13 cards. The current round's rank is wild, starting with 3s.</li><li>When a player goes out, the other player takes one final turn. Only cards that can't be grouped into melds score.</li></ol><div className="rules-callout">Aces are 1 point, face cards are 11–13. Wilds used in melds are excluded; unmatched wilds score at face value. Lowest cumulative score wins.</div><button className="primary-button wide" onClick={() => setShowRules(false)}>Got it <Check size={16} /></button></section></div>}

      {screen === "lobby" && !roomData && <div className="lobby-footnote"><ShieldCheck size={14} /> Your table is private, and only your own cards are visible to you.</div>}
    </div>
  );
}

function ScoreTable({ scores, me, final = false }: { scores: Score[]; me: string; final?: boolean }) {
  const winner = final && scores.length ? [...scores].sort((a, b) => a.total - b.total)[0]?.player_id : "";
  return <div className={`score-table ${final ? "final-scores" : ""}`}>
    <div className="score-head"><span>PLAYER</span>{!final && <span>THIS ROUND</span>}<span>TOTAL</span></div>
    {scores.map((score) => <div className={`score-line ${winner === score.player_id ? "winner" : ""}`} key={score.player_id}><div><span className="score-avatar">{score.display_name.charAt(0).toUpperCase()}</span><b>{score.display_name}{score.player_id === me ? " (you)" : ""}</b>{winner === score.player_id && <Crown size={14} />}</div>{!final && <strong>{score.round_score}</strong>}<span>{score.total}</span></div>)}
    {!scores.length && <div className="score-empty">Scores will appear when the round ends.</div>}
  </div>;
}

export default App;
