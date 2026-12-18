# The Game Room

A private, two-player card-game lounge. The frontend is a static React/TypeScript site deployed to GitHub Pages; Supabase Auth, Postgres, Edge Functions, and Realtime provide online rooms and server-authoritative game state. There is no service-role key in the browser.

## What is included

- A responsive lounge homepage and registry-driven game shelf.
- Three Thirteen: 11 rounds, with hand sizes 3–13 and wild ranks 3–King.
- Two-seat room creation/joining with six-character codes.
- Randomized first player at the start of each round.
- One face-up opening discard after each deal, available to the first player.
- Private hand organization by drag-and-drop or move buttons, restored in the same browser.
- Server-validated draws, discards, go-outs, final turns, and scores.
- Private hands enforced by Row Level Security; opponents can see only hand counts.
- Realtime updates and persistent anonymous Supabase sessions for same-browser refresh/reconnect.
- Round and final score sheets.
- Supabase schema migration and GitHub Pages deployment workflow.

## Free services and dependencies

The project uses the free tiers of GitHub Pages and Supabase. It does not use a paid API or require a paid dependency. Supabase free-tier limits and availability are controlled by Supabase and may change; check its current plan limits before relying on the service. Google Fonts are an optional external font source; the site falls back to system fonts if unavailable.

## Local development

Requirements: Node.js 20+ and npm.

1. Install dependencies:

   ```sh
   npm install
   ```

2. Copy `.env.example` to `.env.local` and set your Supabase project URL and publishable/anon key. These two frontend values are public configuration; never put the Supabase service-role key in a `VITE_` variable or in this repository.

3. Start the development server:

   ```sh
   npm run dev
   ```

4. Run the card-rule tests and production build:

   ```sh
   npm test
   npm run build
   ```

Without Supabase configuration, the homepage remains usable, while room actions stay disabled rather than pretending to provide multiplayer.

## Create and configure Supabase

1. Create a free Supabase project at [supabase.com](https://supabase.com/).
2. In **Authentication → Sign In / Providers** (or the current Auth settings UI), enable anonymous sign-ins. Each browser receives a persisted anonymous player identity.
3. Install the Supabase CLI and authenticate:

   ```sh
   npx supabase login
   npx supabase link --project-ref YOUR_PROJECT_REF
   ```

4. Apply the database schema:

   ```sh
   npx supabase db push
   ```

   If you already ran the initial migration manually in the SQL Editor, first sync the migration history so `db push` does not try to create those tables again:

   ```sh
   npx supabase migration repair 202612160001 --status applied --remote=YOUR_PROJECT_REF
   ```

   Then run `npx supabase db push --remote=YOUR_PROJECT_REF` to apply any newer migrations.

5. Deploy the server-authoritative Edge Function:

   ```sh
   npx supabase functions deploy game-room
   ```

   Supabase supplies `SUPABASE_URL` and `SUPABASE_SERVICE_ROLE_KEY` to Edge Functions. Do not copy the service-role key into the website, GitHub variables, or `.env.local`.

   To apply later database updates, including the consolidated private room snapshot RPC, run `npx supabase db push --remote=YOUR_PROJECT_REF`.

6. In the Supabase project API settings, copy the **Project URL** and **publishable/anon key** into `.env.local` as `VITE_SUPABASE_URL` and `VITE_SUPABASE_ANON_KEY`.
7. Test with two different browsers/devices: one player creates a room, the other enters its six-character code, then the host starts once both seats are present.

The migration creates the Realtime publication entries when `supabase_realtime` is available. If you recreate that publication manually, include `round_state`, `room_players`, `player_hands`, `discards`, and `scoreboard`. RLS limits hand reads to the authenticated owner; game actions are applied only through the Edge Function and restricted service-role database procedures.

## Publish on GitHub Pages

1. Create a GitHub repository for this project and push the contents of this folder to its `main` branch.
2. In the repository, open **Settings → Secrets and variables → Actions → Variables** and add:
   - `VITE_SUPABASE_URL` — the Supabase Project URL.
   - `VITE_SUPABASE_ANON_KEY` — the public publishable/anon key.
3. In **Settings → Pages**, choose **GitHub Actions** as the build and deployment source.
4. Push to `main` or run **Actions → Deploy to GitHub Pages → Run workflow**.

The workflow builds the static site and deploys it automatically. Its base URL is derived from the repository name, including the root-site case (`username.github.io`). No Supabase secret/service-role key is needed by GitHub Actions.

## Three Thirteen rules implemented

- 11 rounds: round 1 deals 3 cards, increasing by one card each round through 13 cards in round 11. The wild rank starts at 3 and advances through King.
- A meld is a set of at least three cards of one rank, or a straight of at least three consecutive cards in one suit. Wilds can fill missing ranks; Aces are low.
- After dealing, the top card of the remaining deck is flipped face-up to start the discard pile. The first player can choose it or draw from the deck. Thereafter, choose either the draw deck or top discard. After drawing, discard one card; if the cards left in hand form valid melds, use “Discard & go out.” A player must discard to go out. The server independently validates a go-out claim.
- After a player goes out, the opponent takes exactly one final turn. A player who also goes out scores zero.
- For each non-winner, the server finds the lowest deadwood score by grouping any valid melds in their remaining hand; only unmatched cards count. Aces score 1, number cards their face value, and J/Q/K score 11/12/13. Wild cards used in a valid meld are excluded from scoring; unmatched wilds score their face value. Totals accumulate, and the lowest total wins.
- If the deck is exhausted, the discard pile is shuffled back into it except for its visible top card. If there are no cards available to draw, the action is rejected with a clear error.
- Cards are not laid down during play: hands remain private, and combinations are evaluated for going out or round scoring only.

## Adding another game

Game tiles come from `src/games/registry.ts`; the homepage renders entries from that registry. Keep each game's rules in its own `src/games/<game-id>/` module, then register its metadata and UI/room action handler. For an online game, also add its server-side action validation and persistence behavior; never trust a client-submitted game outcome or put hidden state in a public table. The first version's Supabase room procedures and game screen are deliberately Three Thirteen-specific, so adding another playable game requires registering its server module as well as its frontend module.

## Security notes

- The publishable/anon key is intended to be exposed in a static frontend; Row Level Security is the boundary, not key secrecy.
- The service-role key exists only in Supabase's Edge Function environment.
- `player_hands` has a select policy limited to `auth.uid()`. The deck has no client select policy. Room events, turn state, discards, names, and scores are shared with room members.
- RPCs that mutate rooms, hands, deck, turns, and scores are not executable by browser roles. The Edge Function validates the caller's Supabase session and game claims before invoking them.
- Refresh/reconnect works when the same browser retains its Supabase anonymous session and room pointer. Clearing browser storage loses that anonymous identity; use another browser only for the other seat.
