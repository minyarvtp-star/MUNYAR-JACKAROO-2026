/**
 * MUNYAR JACKAROO — deterministic rules core.
 * Track: 64 shared spaces, four private home lanes (4 spaces each).
 * Teams: seats 0+2 versus 1+3. No UI or network code in this module.
 */
export const SEATS = 4;
export const MARBLES_PER_SEAT = 4;
export const TRACK_SIZE = 64;
export const HOME_SIZE = 4;
export const SAFE_SPACES = new Set([0, 8, 16, 24, 32, 40, 48, 56]);

export const CARD_VALUES = Object.freeze({
  A: "start-or-1", K: "start-or-13", Q: 12, J: "swap", "10": 10,
  "9": 9, "8": 8, "7": "split-7", "6": 6, "5": 5, "4": -4,
  "3": 3, "2": 2
});

const clone = value => structuredClone(value);
const teamOf = seat => seat % 2;
const startOf = seat => seat * 16;
const globalAt = (seat, progress) => (startOf(seat) + progress) % TRACK_SIZE;

export function createGame({ seed = Date.now() } = {}) {
  const deck = [];
  for (const rank of Object.keys(CARD_VALUES)) {
    for (let i = 0; i < 4; i++) deck.push({ id: `${rank}-${i}`, rank });
  }
  // Deterministic Fisher–Yates shuffle for reproducible tests/replays.
  let state = Number(seed) >>> 0 || 1;
  for (let i = deck.length - 1; i > 0; i--) {
    state = (1664525 * state + 1013904223) >>> 0;
    const j = state % (i + 1);
    [deck[i], deck[j]] = [deck[j], deck[i]];
  }
  return {
    version: 1,
    players: Array.from({ length: SEATS }, (_, seat) => ({
      seat, team: teamOf(seat), marbles: Array(MARBLES_PER_SEAT).fill(-1)
    })),
    turn: 0,
    deck,
    discard: [],
    status: "playing",
    winner: null,
    lastAction: null
  };
}

function drawCard(game) {
  if (!game.deck.length) {
    game.deck = game.discard.splice(0);
    // Keep a deterministic order after reshuffle; randomness belongs in the host.
    game.deck.reverse();
  }
  return game.deck.pop() ?? null;
}

function isOccupiedByTeam(game, team, global) {
  return game.players.some(p => p.team === team && p.marbles.some(pos =>
    pos >= 0 && pos < TRACK_SIZE && globalAt(p.seat, pos) === global));
}

function canLand(game, seat, progress) {
  if (progress < 0 || progress >= TRACK_SIZE) return true;
  const global = globalAt(seat, progress);
  // A safe space cannot be occupied by an opponent and cannot be captured.
  const own = game.players[seat].marbles.some(p => p >= 0 && p < TRACK_SIZE && globalAt(seat, p) === global);
  return !own;
}

function pathFor(seat, from, steps) {
  let p = from;
  for (let i = 0; i < steps; i++) {
    if (p < TRACK_SIZE) {
      p++;
      if (p === TRACK_SIZE && steps - i - 1 > HOME_SIZE) return null;
    } else {
      p++;
    }
    if (p > TRACK_SIZE + HOME_SIZE - 1) return null;
  }
  return p;
}

function forwardDestination(from, steps) {
  const dest = from + steps;
  return dest <= TRACK_SIZE + HOME_SIZE - 1 ? dest : null;
}

function moveIsBlocked(game, seat, from, to) {
  if (to === null) return true;
  if (to >= TRACK_SIZE) {
    // Home lane is private. Exact count is required to finish.
    return to > TRACK_SIZE + HOME_SIZE - 1;
  }
  const global = globalAt(seat, to);
  // Friendly marbles block passage/landing. Opponents on safe spaces block too.
  return game.players.some(p => p.marbles.some(pos => {
    if (pos < 0 || pos >= TRACK_SIZE) return false;
    return globalAt(p.seat, pos) === global && (p.team === teamOf(seat) || SAFE_SPACES.has(global));
  }));
}

function simpleMoves(game, seat, card) {
  const rank = card.rank;
  const moves = [];
  const marbles = game.players[seat].marbles;
  if (rank === "A" || rank === "K") {
    for (let marble = 0; marble < 4; marble++) {
      if (marbles[marble] === -1) moves.push({ type: "enter", marble, to: 0 });
    }
  }
  const steps = rank === "4" ? -4 :
    rank === "A" ? 1 : rank === "K" ? 13 :
    ["2","3","5","6","8","9","10","Q"].includes(rank) ? Number(rank === "Q" ? 12 : rank) : null;
  if (steps !== null) {
    for (let marble = 0; marble < 4; marble++) {
      const from = marbles[marble];
      if (from < 0) continue;
      let to;
      if (steps < 0) {
        if (from >= TRACK_SIZE) continue;
        to = from + steps;
        if (to < 0 || moveIsBlocked(game, seat, marble, to)) continue;
      } else {
        to = forwardDestination(from, steps);
        if (to === null || moveIsBlocked(game, seat, marble, to)) continue;
      }
      moves.push({ type: "move", marble, from, to, steps });
    }
  }
  if (rank === "J") {
    for (let marble = 0; marble < 4; marble++) {
      const from = marbles[marble];
      if (from < 0 || from >= TRACK_SIZE) continue;
      for (let otherSeat = 0; otherSeat < 4; otherSeat++) {
        if (otherSeat === seat) continue;
        for (let otherMarble = 0; otherMarble < 4; otherMarble++) {
          const other = game.players[otherSeat].marbles[otherMarble];
          if (other < 0 || other >= TRACK_SIZE) continue;
          const a = globalAt(seat, from), b = globalAt(otherSeat, other);
          if (SAFE_SPACES.has(a) || SAFE_SPACES.has(b) || teamOf(otherSeat) === teamOf(seat)) continue;
          moves.push({ type: "swap", marble, otherSeat, otherMarble, from, other });
        }
      }
    }
  }
  return moves;
}

export function getLegalMoves(game, seat = game.turn, card = game.currentCard) {
  if (game.status !== "playing" || !card || seat !== game.turn) return [];
  if (card.rank === "7") {
    const options = [];
    for (let a = 0; a <= 7; a++) {
      const b = 7 - a;
      for (let m1 = 0; m1 < 4; m1++) for (let m2 = 0; m2 < 4; m2++) {
        if (m1 === m2 && a && b) continue;
        const p1 = game.players[seat].marbles[m1], p2 = game.players[seat].marbles[m2];
        if (a === 0 || (p1 >= 0 && forwardDestination(p1, a) !== null && !moveIsBlocked(game, seat, p1, forwardDestination(p1, a)))) {
          if (b === 0 || (p2 >= 0 && forwardDestination(p2, b) !== null && !moveIsBlocked(game, seat, p2, forwardDestination(p2, b)))) {
            if (a || b) options.push({ type: "split7", parts: [{ marble: m1, steps: a }, { marble: m2, steps: b }].filter(x => x.steps) });
          }
        }
      }
    }
    return options;
  }
  return simpleMoves(game, seat, card);
}

export function beginTurn(game) {
  const next = clone(game);
  if (next.status !== "playing") return next;
  next.currentCard = drawCard(next);
  next.lastAction = { type: "draw", seat: next.turn, card: next.currentCard?.rank ?? null };
  return next;
}

function captureAt(game, seat, global) {
  if (SAFE_SPACES.has(global)) return [];
  const captured = [];
  for (const player of game.players) {
    if (player.team === teamOf(seat)) continue;
    player.marbles = player.marbles.map((pos, index) => {
      if (pos >= 0 && pos < TRACK_SIZE && globalAt(player.seat, pos) === global) {
        captured.push({ seat: player.seat, marble: index });
        return -1;
      }
      return pos;
    });
  }
  return captured;
}

function applySingle(next, seat, action) {
  const player = next.players[seat];
  if (action.type === "enter") {
    if (player.marbles[action.marble] !== -1) throw new Error("هذا الحجر ليس في القاعدة");
    const global = startOf(seat);
    if (isOccupiedByTeam(next, teamOf(seat), global) || isOccupiedByTeam(next, 1 - teamOf(seat), global) && SAFE_SPACES.has(global)) throw new Error("مربع الانطلاق مشغول");
    player.marbles[action.marble] = 0;
    return { captured: [] };
  }
  if (action.type === "move") {
    const from = player.marbles[action.marble];
    if (from !== action.from || from < 0) throw new Error("حالة الحجر تغيرت");
    const to = action.to;
    if (moveIsBlocked(next, seat, from, to)) throw new Error("الحركة محجوبة");
    player.marbles[action.marble] = to;
    const captured = to < TRACK_SIZE ? captureAt(next, seat, globalAt(seat, to)) : [];
    return { captured };
  }
  if (action.type === "swap") {
    const otherPlayer = next.players[action.otherSeat];
    if (player.marbles[action.marble] !== action.from || otherPlayer.marbles[action.otherMarble] !== action.other) throw new Error("حالة الأحجار تغيرت");
    const a = globalAt(seat, action.from), b = globalAt(action.otherSeat, action.other);
    if (SAFE_SPACES.has(a) || SAFE_SPACES.has(b) || teamOf(action.otherSeat) === teamOf(seat)) throw new Error("التبديل غير مسموح");
    player.marbles[action.marble] = (b - startOf(seat) + TRACK_SIZE) % TRACK_SIZE;
    otherPlayer.marbles[action.otherMarble] = (a - startOf(action.otherSeat) + TRACK_SIZE) % TRACK_SIZE;
    return { captured: [] };
  }
  throw new Error("نوع حركة غير معروف");
}

export function applyMove(game, action) {
  const next = clone(game);
  if (next.status !== "playing" || !next.currentCard) throw new Error("لا توجد ورقة فعالة");
  const legal = getLegalMoves(next);
  if (!legal.some(m => JSON.stringify(m) === JSON.stringify(action))) throw new Error("الحركة غير قانونية");
  const captured = [];
  if (action.type === "split7") {
    for (const part of action.parts) {
      const p = next.players[next.turn].marbles[part.marble];
      const to = forwardDestination(p, part.steps);
      if (p < 0 || to === null || moveIsBlocked(next, next.turn, p, to)) throw new Error("تقسيم السبعة غير قانوني");
      next.players[next.turn].marbles[part.marble] = to;
      if (to < TRACK_SIZE) captured.push(...captureAt(next, next.turn, globalAt(next.turn, to)));
    }
  } else {
    captured.push(...applySingle(next, next.turn, action).captured);
  }
  next.discard.push(next.currentCard);
  next.currentCard = null;
  const team = teamOf(next.turn);
  if (next.players.filter(p => p.team === team).every(p => p.marbles.every(pos => pos >= TRACK_SIZE))) {
    next.status = "finished";
    next.winner = team;
  } else {
    next.turn = (next.turn + 1) % SEATS;
  }
  next.lastAction = { type: action.type, seat: game.turn, captured };
  return next;
}

export function passTurn(game) {
  if (game.status !== "playing" || !game.currentCard) throw new Error("لا يوجد دور لتمريره");
  if (getLegalMoves(game).length) throw new Error("لا يمكن تمرير الدور مع وجود حركة قانونية");
  const next = clone(game);
  next.discard.push(next.currentCard);
  next.currentCard = null;
  next.lastAction = { type: "pass", seat: next.turn };
  next.turn = (next.turn + 1) % SEATS;
  return next;
}

export function getBoardPosition(seat, progress) {
  if (progress < 0) return { zone: "base" };
  if (progress >= TRACK_SIZE) return { zone: "home", index: progress - TRACK_SIZE };
  return { zone: "track", index: globalAt(seat, progress) };
}
