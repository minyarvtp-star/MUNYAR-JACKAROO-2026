import test from "node:test";
import assert from "node:assert/strict";
import { createGame, getLegalMoves, applyMove, passTurn, getBoardPosition } from "./engine.js";

function withCard(rank, turn = 0) {
  const game = createGame({ seed: 7 });
  game.turn = turn;
  game.currentCard = { id: rank + "-test", rank };
  return game;
}

test("creates four seats with four marbles in base", () => {
  const game = createGame({ seed: 1 });
  assert.equal(game.players.length, 4);
  assert.ok(game.players.every(p => p.marbles.length === 4 && p.marbles.every(x => x === -1)));
});

test("A and K can bring a marble out of base", () => {
  for (const rank of ["A", "K"]) {
    const game = withCard(rank);
    const moves = getLegalMoves(game);
    assert.equal(moves.filter(m => m.type === "enter").length, 4);
    const next = applyMove(game, moves[0]);
    assert.equal(next.players[0].marbles[0], 0);
    assert.equal(next.turn, 1);
  }
});

test("number card advances a marble and advances turn", () => {
  const game = withCard("5");
  game.players[0].marbles[0] = 0;
  const move = getLegalMoves(game)[0];
  assert.equal(move.to, 5);
  const next = applyMove(game, move);
  assert.equal(next.players[0].marbles[0], 5);
  assert.equal(next.turn, 1);
});

test("four moves backwards without wrapping through base", () => {
  const game = withCard("4");
  game.players[0].marbles[0] = 2;
  const move = getLegalMoves(game)[0];
  assert.equal(move.to, -2);
  assert.throws(() => applyMove(game, move), /غير قانونية/);
});

test("exact count enters the home lane and cannot overshoot", () => {
  const game = withCard("4");
  game.players[0].marbles[0] = 61;
  const move = getLegalMoves(game)[0];
  assert.equal(move.to, 65);
  const next = applyMove(game, move);
  assert.deepEqual(getBoardPosition(0, next.players[0].marbles[0]), { zone: "home", index: 1 });
});

test("J offers swaps only with opponents on non-safe track spaces", () => {
  const game = withCard("J");
  game.players[0].marbles[0] = 4;
  game.players[1].marbles[0] = 6;
  game.players[1].marbles[1] = 8;
  const moves = getLegalMoves(game);
  assert.equal(moves.length, 1);
  assert.equal(moves[0].type, "swap");
  const next = applyMove(game, moves[0]);
  assert.equal(next.players[0].marbles[0], 6);
  assert.equal(next.players[1].marbles[0], 52);
});

test("cannot pass while a legal move exists", () => {
  const game = withCard("A");
  assert.throws(() => passTurn(game), /لا يمكن تمرير/);
});
