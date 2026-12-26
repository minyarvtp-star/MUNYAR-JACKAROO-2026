import test from "node:test";
import assert from "node:assert/strict";
import {createGame,getLegalMoves,applyMove,passTurn,getBoardPosition} from "./engine.js";
function card(rank){const g=createGame({seed:5});g.currentCard={id:"test-"+rank,rank};return g}
test("initial state has four players and four base marbles",()=>{const g=createGame({seed:1});assert.equal(g.players.length,4);assert.ok(g.players.every(p=>p.marbles.length===4&&p.marbles.every(v=>v===-1)))});
test("A and K can release a marble",()=>{for(const rank of ["A","K"]){const g=card(rank),m=getLegalMoves(g);assert.equal(m.filter(x=>x.type==="enter").length,4);const n=applyMove(g,m[0]);assert.equal(n.players[0].marbles[0],0);assert.equal(n.turn,1)}});
test("five advances a marble by five spaces",()=>{const g=card("5");g.players[0].marbles[0]=0;const m=getLegalMoves(g)[0];assert.equal(m.to,5);assert.equal(applyMove(g,m).players[0].marbles[0],5)});
test("four moves backwards around the shared track",()=>{const g=card("4");g.players[0].marbles[0]=2;const m=getLegalMoves(g)[0];assert.equal(m.to,62);assert.equal(getBoardPosition(0,m.to).index,62)});
test("forward movement enters home lane only without overshooting",()=>{const g=card("5");g.players[0].marbles[0]=61;const m=getLegalMoves(g)[0];assert.equal(m.to,66);assert.equal(getBoardPosition(0,m.to).index,2);g.players[0].marbles[0]=63;assert.equal(getLegalMoves(g)[0].to,68)});
test("J swaps an opponent marble on a non-safe space",()=>{const g=card("J");g.players[0].marbles[0]=4;g.players[1].marbles[0]=54;const m=getLegalMoves(g)[0];assert.equal(m.type,"swap");const n=applyMove(g,m);assert.equal(n.players[0].marbles[0],6);assert.equal(n.players[1].marbles[0],52)});
test("seven offers legal split moves",()=>{const g=card("7");g.players[0].marbles[0]=3;g.players[0].marbles[1]=10;const m=getLegalMoves(g);assert.ok(m.some(x=>x.type==="split7"&&x.parts.reduce((s,p)=>s+p.steps,0)===7));});
test("landing on an unprotected opponent sends it home",()=>{const g=card("2");g.players[0].marbles[0]=4;g.players[1].marbles[0]=50; // seat 1 global = 16+50 mod 64 = 2
const m=getLegalMoves(g).find(x=>x.marble===0);assert.equal(m.to,6);const n=applyMove(g,m);assert.equal(n.players[1].marbles[0],-1)});
test("cannot pass while a legal move exists",()=>{assert.throws(()=>passTurn(card("A")),/لا يمكن تمرير/)});
