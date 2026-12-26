export const SEATS=4, MARBLES_PER_SEAT=4, TRACK_SIZE=64, HOME_SIZE=4;
export const SAFE_SPACES=new Set([0,8,16,24,32,40,48,56]);
export const CARD_VALUES=Object.freeze({A:1,K:13,Q:12,J:"swap","10":10,"9":9,"8":8,"7":"split7","6":6,"5":5,"4":-4,"3":3,"2":2});
const teamOf=s=>s%2, startOf=s=>s*16, globalAt=(s,p)=>(startOf(s)+p)%64;
const copy=x=>structuredClone(x);
export function createGame({seed=Date.now(),playerCount=4}={}){
 const deck=[]; for(const rank of Object.keys(CARD_VALUES))for(let i=0;i<4;i++)deck.push({id:rank+"-"+i,rank});
 let x=Number(seed)>>>0||1;for(let i=deck.length-1;i>0;i--){x=(1664525*x+1013904223)>>>0;const j=x%(i+1);[deck[i],deck[j]]=[deck[j],deck[i]]}
 if(![2,4].includes(playerCount))throw new Error("عدد اللاعبين يجب أن يكون 2 أو 4");
 const players=Array.from({length:playerCount},(_,seat)=>({seat,team:teamOf(seat),marbles:Array(4).fill(-1),hand:[]}));
 for(let round=0;round<4;round++)for(const p of players)p.hand.push(deck.pop());
 return {version:2,players,turn:0,deck,discard:[],currentCard:null,status:"playing",winner:null,lastAction:null};
}
function draw(game){if(!game.deck.length){game.deck=game.discard.splice(0).reverse()}return game.deck.pop()??null}
export function beginTurn(game){const n=copy(game);if(n.status!=="playing")return n;
 if(n.players.every(p=>p.hand.length===0)){for(let round=0;round<4;round++)for(const p of n.players){const c=draw(n);if(c)p.hand.push(c)}}
 n.currentCard=null;n.lastAction={type:"turn",seat:n.turn};return n}
export function selectCard(game,cardId){const n=copy(game);if(n.status!=="playing")throw Error("المباراة منتهية");const card=n.players[n.turn].hand.find(c=>c.id===cardId);if(!card)throw Error("هذه الورقة ليست بيد اللاعب الحالي");n.currentCard=card;return n}
function occupants(game,seat,progress){if(progress<0||progress>=64)return[];const g=globalAt(seat,progress),out=[];for(const p of game.players)p.marbles.forEach((v,i)=>{if(v>=0&&v<64&&globalAt(p.seat,v)===g)out.push({seat:p.seat,marble:i,team:p.team})});return out}
function pathClear(game,seat,marble,from,steps){
 const dir=Math.sign(steps),count=Math.abs(steps);let p=from;
 for(let i=0;i<count;i++){
  if(dir>0){p++;if(p===64){if(i!==count-1&&count-i-1>4)return null}else if(p>67)return null}
  else {if(p>=64)return null;p=(p-1+64)%64}
  if(p<64){const occ=occupants(game,seat,p).filter(o=>!(o.seat===seat&&o.marble===marble));if(occ.some(o=>o.team===teamOf(seat)))return null;if(i<count-1&&occ.length)return null;if(i===count-1&&occ.length&&SAFE_SPACES.has(globalAt(seat,p)))return null}else if(game.players[seat].marbles.some((v,index)=>index!==marble&&v===p))return null
 }
 return p;
}
function candidateMove(game,seat,marble,rank){
 const from=game.players[seat].marbles[marble],out=[];
 if(from===-1&&(rank==="A"||rank==="K")){
  const g=startOf(seat),occ=occupants(game,seat,0);
  if(!occ.some(o=>o.team===teamOf(seat))&&!occ.some(o=>SAFE_SPACES.has(g)&&o.team!==teamOf(seat)))out.push({type:"enter",marble,to:0});
 }
 if(from>=0&&from<64){
  const steps=rank==="4"?-4:rank==="A"?1:rank==="K"?13:["2","3","5","6","8","9","10","Q"].includes(rank)?Number(rank==="Q"?12:rank):null;
  if(steps!==null){const to=pathClear(game,seat,marble,from,steps);if(to!==null)out.push({type:"move",marble,from,to,steps})}
 }
 return out;
}
function split7Moves(game,seat){
 const out=[],players=game.players[seat].marbles;
 for(let a=0;a<=7;a++){const b=7-a;
  for(let m1=0;m1<4;m1++)for(let m2=0;m2<4;m2++){
   if(a&&b&&m1===m2)continue;
   const parts=[];let shadow=copy(game),ok=true;
   for(const [m,steps] of [[m1,a],[m2,b]]){if(!steps)continue;const from=shadow.players[seat].marbles[m];if(from<0||from>=64){ok=false;break}const to=pathClear(shadow,seat,m,from,steps);if(to===null){ok=false;break}shadow.players[seat].marbles[m]=to;
    if(to<64&&!SAFE_SPACES.has(globalAt(seat,to))){const landing=globalAt(seat,to);for(const opponent of shadow.players){if(opponent.team===teamOf(seat))continue;opponent.marbles=opponent.marbles.map(v=>v>=0&&v<64&&globalAt(opponent.seat,v)===landing?-1:v)}}
    parts.push({marble:m,steps})}
   if(ok&&parts.length)out.push({type:"split7",parts});
  }
 }
 return [...new Map(out.map(m=>[JSON.stringify(m),m])).values()];
}
export function getLegalMoves(game,seat=game.turn,card=game.currentCard){
 if(game.status!=="playing"||!card||seat!==game.turn)return[];
 if(card.rank==="7")return split7Moves(game,seat);
 const out=[];for(let m=0;m<4;m++)out.push(...candidateMove(game,seat,m,card.rank));
 if(card.rank==="J"){
  const own=game.players[seat].marbles;
  for(let m=0;m<4;m++){const from=own[m];if(from<0||from>=64)continue;const a=globalAt(seat,from);
   for(let os=0;os<game.players.length;os++){if(os===seat||teamOf(os)===teamOf(seat))continue;
    game.players[os].marbles.forEach((other,om)=>{if(other<0||other>=64)return;const b=globalAt(os,other);if(SAFE_SPACES.has(a)||SAFE_SPACES.has(b))return;out.push({type:"swap",marble:m,otherSeat:os,otherMarble:om,from,other})});
   }
  }
 }
 return out;
}
function capture(game,seat,progress){if(progress<0||progress>=64)return[];const g=globalAt(seat,progress);if(SAFE_SPACES.has(g))return[];const hit=[];for(const p of game.players){if(p.team===teamOf(seat))continue;p.marbles=p.marbles.map((v,i)=>{if(v>=0&&v<64&&globalAt(p.seat,v)===g){hit.push({seat:p.seat,marble:i});return -1}return v})}return hit}
function applyPart(game,seat,marble,steps){const from=game.players[seat].marbles[marble];if(from<0||from>=64)throw Error("الحجر غير موجود على المسار");const to=pathClear(game,seat,marble,from,steps);if(to===null)throw Error("المسار محجوب أو الحركة تتجاوز المنزل");game.players[seat].marbles[marble]=to;return to<64?capture(game,seat,to):[]}
export function applyMove(game,action){
 const n=copy(game);if(n.status!=="playing"||!n.currentCard)throw Error("لا توجد ورقة فعالة");
 const legal=getLegalMoves(n);if(!legal.some(m=>JSON.stringify(m)===JSON.stringify(action)))throw Error("الحركة غير قانونية");
 const seat=n.turn,captured=[];
 if(action.type==="enter"){if(n.players[seat].marbles[action.marble]!==-1)throw Error("الحجر ليس في القاعدة");n.players[seat].marbles[action.marble]=0}
 else if(action.type==="move")captured.push(...applyPart(n,seat,action.marble,action.steps));
 else if(action.type==="split7"){for(const p of action.parts)captured.push(...applyPart(n,seat,p.marble,p.steps))}
 else if(action.type==="swap"){
  const a=n.players[seat],b=n.players[action.otherSeat];if(a.marbles[action.marble]!==action.from||b.marbles[action.otherMarble]!==action.other)throw Error("تغيرت حالة الأحجار");
  a.marbles[action.marble]=(globalAt(action.otherSeat,action.other)-startOf(seat)+64)%64;
  b.marbles[action.otherMarble]=(globalAt(seat,action.from)-startOf(action.otherSeat)+64)%64;
 }
 n.players[seat].hand=n.players[seat].hand.filter(c=>c.id!==n.currentCard.id);n.discard.push(n.currentCard);n.currentCard=null;
 if(n.players.filter(p=>p.team===teamOf(seat)).every(p=>p.marbles.every(v=>v>=64))){n.status="finished";n.winner=teamOf(seat)}else n.turn=(seat+1)%n.players.length;
 n.lastAction={type:action.type,seat,captured};return n;
}
export function passTurn(game){if(game.status!=="playing"||!game.currentCard)throw Error("لا يوجد دور لتمريره");if(getLegalMoves(game).length)throw Error("لا يمكن تمرير الدور مع وجود حركة قانونية");const n=copy(game);n.players[n.turn].hand=n.players[n.turn].hand.filter(c=>c.id!==n.currentCard.id);n.discard.push(n.currentCard);n.currentCard=null;n.lastAction={type:"pass",seat:n.turn};n.turn=(n.turn+1)%n.players.length;return n}
export function getBoardPosition(seat,progress){if(progress<0)return{zone:"base"};if(progress>=64)return{zone:"home",index:progress-64};return{zone:"track",index:globalAt(seat,progress)}}
