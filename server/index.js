import express from "express";
import http from "node:http";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { randomInt } from "node:crypto";
import cors from "cors";
import helmet from "helmet";
import rateLimit from "express-rate-limit";
import { WebSocketServer, WebSocket } from "ws";
import { createClient } from "@supabase/supabase-js";
import { z } from "zod";
import { createGame, beginTurn, selectCard, getLegalMoves, applyMove, passTurn } from "../src/engine.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(__dirname, "..");
const required = ["SUPABASE_URL", "SUPABASE_ANON_KEY", "SUPABASE_SERVICE_ROLE_KEY"];
for (const key of required) if (!process.env[key]) console.warn(`[config] Missing ${key}; API will return a setup error.`);
const configured = required.every(k => !!process.env[k]);
const adminDb = configured ? createClient(process.env.SUPABASE_URL, process.env.SUPABASE_SERVICE_ROLE_KEY, { auth: { persistSession: false, autoRefreshToken: false } }) : null;
const authDb = configured ? createClient(process.env.SUPABASE_URL, process.env.SUPABASE_ANON_KEY, { auth: { persistSession: false, autoRefreshToken: false } }) : null;

const app = express();
app.disable("x-powered-by");
app.use(helmet({ contentSecurityPolicy: false, crossOriginEmbedderPolicy: false }));
app.use(cors({ origin: (origin, cb) => {
  const allowed = (process.env.CLIENT_ORIGIN || "https://minyarvtp-star.github.io").split(",").map(x => x.trim()).filter(Boolean);
  if (!origin || allowed.includes(origin)) return cb(null, true);
  return cb(new Error("Origin not allowed"));
}, credentials: false }));
app.use(express.json({ limit: "32kb" }));
app.use("/api", rateLimit({ windowMs: 60_000, limit: 90, standardHeaders: "draft-8", legacyHeaders: false }));
app.use(express.static(root, { extensions: ["html"] }));

const fail = (res, status, message) => res.status(status).json({ error: message });
async function authenticate(req, res, next) {
  if (!configured) return fail(res, 503, "الخادم غير مربوط بقاعدة Supabase بعد.");
  const token = (req.headers.authorization || "").replace(/^Bearer\s+/i, "");
  if (!token) return fail(res, 401, "يلزم تسجيل الدخول.");
  const { data, error } = await authDb.auth.getUser(token);
  if (error || !data?.user) return fail(res, 401, "جلسة الدخول غير صالحة.");
  req.user = data.user; req.accessToken = token; next();
}
const createSchema = z.object({ mode: z.enum(["duel", "team"]), rules: z.enum(["classic", "complex"]).default("classic"), displayName: z.string().trim().min(2).max(24) });
const joinSchema = z.object({ displayName: z.string().trim().min(2).max(24) });
const rooms = new Map();
const sockets = new Map();
const code = () => { let s=""; const chars="ABCDEFGHJKLMNPQRSTUVWXYZ23456789"; for(let i=0;i<6;i++) s+=chars[randomInt(chars.length)]; return s; };
const publicRoom = r => ({ code:r.code, mode:r.mode, rules:r.rules, status:r.status, seats:r.seats.map(s=>s?{name:s.name,ready:s.ready}:null), createdAt:r.createdAt });
function gameView(r,userId){
  const state=r?.state;
  if(!state?.players)return null;
  const ownSeat=r.seats.findIndex(s=>s?.userId===userId);
  return {
    turn:state.turn,status:state.status,winner:state.winner,currentCard:state.currentCard?{id:state.currentCard.id,rank:state.currentCard.rank}:null,
    players:state.players.map(p=>({seat:p.seat,team:p.team,name:r.seats[p.seat]?.name||("Player "+(p.seat+1)),marbles:p.marbles,handCount:p.hand.length,hand:p.seat===ownSeat?p.hand:undefined}))
  };
}
const sendError=(ws,message)=>ws.send(JSON.stringify({type:"error",message}));
async function audit(roomCode, actor, event, details = {}) {
  if (!adminDb) return;
  await adminDb.from("game_events").insert({ room_code: roomCode, actor_id: actor || null, event_type: event, details });
}
function broadcast(roomCode, payload) {
  const room=rooms.get(roomCode);
  for (const ws of sockets.get(roomCode) || []) if (ws.readyState === WebSocket.OPEN) {
    const outgoing={...payload};
    if(room && ["match_started","game_updated"].includes(payload.type))outgoing.game=gameView(room,ws.userId);
    ws.send(JSON.stringify(outgoing));
  }
}
async function saveRoom(r) {
  if (!adminDb) return;
  await adminDb.from("game_rooms").upsert({ code:r.code, host_id:r.hostId, mode:r.mode, rules:r.rules, status:r.status, seats:r.seats, state:r.state, updated_at:new Date().toISOString() }, { onConflict:"code" });
}
app.get("/health", (_req,res)=>res.json({ ok:true, service:"munyar-jackaroo", configured, timestamp:new Date().toISOString() }));
app.get("/api/config", (_req,res)=>res.json({ supabaseUrl:process.env.SUPABASE_URL || null, supabaseAnonKey:process.env.SUPABASE_ANON_KEY || null, onlineReady:configured }));

app.post("/api/rooms", authenticate, async (req,res) => {
  const parsed = createSchema.safeParse(req.body);
  if (!parsed.success) return fail(res,400,"بيانات إنشاء الغرفة غير مكتملة.");
  let roomCode; do { roomCode=code(); } while(rooms.has(roomCode));
  const {mode,rules,displayName}=parsed.data;
  const room={ code:roomCode, mode, rules, status:"waiting", hostId:req.user.id, createdAt:new Date().toISOString(), seats:Array(mode==="duel"?2:4).fill(null), state:{ version:1, turn:0, moves:[], started:false } };
  room.seats[0]={ userId:req.user.id, name:displayName, ready:true };
  rooms.set(roomCode,room);
  const {error}=await adminDb.from("game_rooms").insert({ code:room.code,host_id:room.hostId,mode, rules,status:room.status,seats:room.seats,state:room.state });
  if(error){rooms.delete(roomCode);return fail(res,500,"تعذر حفظ الغرفة. تحقق من تطبيق مخطط قاعدة البيانات.");}
  await audit(roomCode,req.user.id,"room_created",{mode,rules});
  res.status(201).json({room:publicRoom(room)});
});

app.post("/api/rooms/:roomCode/join", authenticate, async (req,res) => {
  const parsed=joinSchema.safeParse(req.body); if(!parsed.success)return fail(res,400,"اكتب اسماً من حرفين إلى 24 حرفاً.");
  const roomCode=String(req.params.roomCode||"").toUpperCase();
  let room=rooms.get(roomCode);
  if(!room){const {data,error}=await adminDb.from("game_rooms").select("*").eq("code",roomCode).maybeSingle();if(error||!data)return fail(res,404,"الغرفة غير موجودة أو انتهت.");room={code:data.code,mode:data.mode,rules:data.rules,status:data.status,hostId:data.host_id,seats:data.seats||[],state:data.state||{},createdAt:data.created_at};rooms.set(roomCode,room);}
  if(room.status==="finished"||room.status==="closed")return fail(res,410,"هذه الغرفة مغلقة.");
  if(room.seats.some(s=>s?.userId===req.user.id))return res.json({room:publicRoom(room),game:gameView(room,req.user.id)});
  const free=room.seats.findIndex(s=>!s);
  if(free<0)return fail(res,409,"الغرفة مكتملة.");
  room.seats[free]={userId:req.user.id,name:parsed.data.displayName,ready:false};
  await saveRoom(room); await audit(roomCode,req.user.id,"player_joined",{seat:free});
  broadcast(roomCode,{type:"room_updated",room:publicRoom(room)});
  res.json({room:publicRoom(room),game:gameView(room,req.user.id)});
});

app.get("/api/rooms/:roomCode", authenticate, async(req,res)=>{
 const room=rooms.get(String(req.params.roomCode).toUpperCase());
 if(!room)return fail(res,404,"الغرفة غير موجودة حالياً.");
 if(!room.seats.some(s=>s?.userId===req.user.id))return fail(res,403,"لست عضواً في هذه الغرفة.");
 res.json({room:publicRoom(room),game:gameView(room,req.user.id)});
});

async function requireAdmin(user){
 const {data}=await adminDb.from("game_admins").select("user_id").eq("user_id",user.id).maybeSingle();
 if(data)return true;
 const email=(user.email||"").toLowerCase(), bootstrap=(process.env.ADMIN_BOOTSTRAP_EMAIL||"").toLowerCase();
 if(email && bootstrap && email===bootstrap){
   await adminDb.from("game_admins").upsert({user_id:user.id,role:"super_admin"},{onConflict:"user_id"});
   return true;
 }
 return false;
}
app.get("/api/admin/overview",authenticate,async(req,res)=>{
 if(!await requireAdmin(req.user))return fail(res,403,"صلاحية المشرف مطلوبة.");
 const [{data:active},{data:events},{count:players}]=await Promise.all([
   adminDb.from("game_rooms").select("code,mode,rules,status,created_at,updated_at").in("status",["waiting","active"]).order("created_at",{ascending:false}).limit(100),
   adminDb.from("game_events").select("id,room_code,actor_id,event_type,details,created_at").order("created_at",{ascending:false}).limit(100),
   adminDb.from("game_rooms").select("*",{count:"exact",head:true})
 ]);
 res.json({activeRooms:active||[],recentEvents:events||[],totalRooms:players||0});
});
app.get("/api/admin/rooms/:roomCode/events",authenticate,async(req,res)=>{
 if(!await requireAdmin(req.user))return fail(res,403,"صلاحية المشرف مطلوبة.");
 const {data,error}=await adminDb.from("game_events").select("*").eq("room_code",String(req.params.roomCode).toUpperCase()).order("created_at",{ascending:false}).limit(250);
 if(error)return fail(res,500,"تعذر تحميل سجل المباراة.");
 res.json({events:data||[]});
});

const server=http.createServer(app);
const wss=new WebSocketServer({noServer:true,maxPayload:16*1024});
server.on("upgrade",(req,socket,head)=>{
 const url=new URL(req.url,"http://localhost");
 const allowed=(process.env.CLIENT_ORIGIN||"https://minyarvtp-star.github.io").split(",").map(x=>x.trim()).filter(Boolean);\n if(req.headers.origin&&!allowed.includes(req.headers.origin)){socket.destroy();return;}\n if(url.pathname!=="/ws"){socket.destroy();return;}
 wss.handleUpgrade(req,socket,head,ws=>wss.emit("connection",ws,req));
});
wss.on("connection",ws=>{
 let user=null,room=null,joined=false;
 const authTimeout=setTimeout(()=>{if(!joined)ws.close(4401,"auth timeout");},8000);
 ws.on("message",async raw=>{
  let msg;try{msg=JSON.parse(raw.toString());}catch{return ws.close(4400,"invalid json");}
  if(!joined){
   if(msg.type!=="authenticate"||typeof msg.token!=="string")return ws.close(4401,"authenticate first");
   const {data,error}=await authDb.auth.getUser(msg.token);
   if(error||!data?.user)return ws.close(4401,"invalid token");
   const roomCode=String(msg.roomCode||"").toUpperCase();room=rooms.get(roomCode);
   if(!room||!room.seats.some(s=>s?.userId===data.user.id))return ws.close(4404,"not a room member");
   user=data.user;ws.userId=user.id;joined=true;clearTimeout(authTimeout);
   if(!sockets.has(roomCode))sockets.set(roomCode,new Set());sockets.get(roomCode).add(ws);
   ws.send(JSON.stringify({type:"connected",room:publicRoom(room),game:gameView(room,user.id)}));
   broadcast(roomCode,{type:"presence",userId:user.id,online:true});
   return;
  }
  if(msg.type==="ping"){ws.send(JSON.stringify({type:"pong",at:Date.now()}));return;}
  if(msg.type==="ready"){
   const seat=room.seats.find(s=>s?.userId===user.id);if(!seat)return;
   seat.ready=!!msg.value;await saveRoom(room);await audit(room.code,user.id,"ready_changed",{ready:seat.ready});
   broadcast(room.code,{type:"room_updated",room:publicRoom(room)});return;
  }
  if(msg.type==="start"){
   if(room.hostId!==user.id)return ws.send(JSON.stringify({type:"error",message:"بدء المباراة متاح لمنشئ الغرفة فقط."}));
   if(room.status!=="waiting")return sendError(ws,"الغرفة ليست في حالة انتظار.");
   if(room.seats.some(s=>!s)||room.seats.some(s=>!s.ready))return ws.send(JSON.stringify({type:"error",message:"يجب اكتمال المقاعد وموافقة جميع اللاعبين."}));
   room.status="active";room.state=beginTurn(createGame({playerCount:room.seats.length}));
   await saveRoom(room);await audit(room.code,user.id,"match_started",{mode:room.mode});
   broadcast(room.code,{type:"match_started",room:publicRoom(room)});return;
  }
  if(msg.type==="chat"){
   const text=String(msg.text||"").trim().slice(0,240);if(!text)return;
   await audit(room.code,user.id,"chat_message",{length:text.length});
   broadcast(room.code,{type:"chat",userId:user.id,name:room.seats.find(s=>s?.userId===user.id)?.name,text,at:new Date().toISOString()});return;
  }
  if(msg.type==="select_card"){
   const seat=room.seats.findIndex(s=>s?.userId===user.id);
   if(room.status!=="active"||!room.state?.players)return sendError(ws,"المباراة لم تبدأ بعد.");
   if(seat!==room.state.turn)return sendError(ws,"ليس دورك الآن.");
   try{
     room.state=selectCard(room.state,String(msg.cardId||""));
     await saveRoom(room);
     ws.send(JSON.stringify({type:"card_selected",game:gameView(room,user.id),legalMoves:getLegalMoves(room.state)}));
   }catch(error){sendError(ws,error.message)}
   return;
  }
  if(msg.type==="move"){
   const seat=room.seats.findIndex(s=>s?.userId===user.id);
   if(room.status!=="active"||!room.state?.players)return sendError(ws,"المباراة لم تبدأ بعد.");
   if(seat!==room.state.turn)return sendError(ws,"ليس دورك الآن.");
   if(!msg.action||typeof msg.action!=="object")return sendError(ws,"بيانات الحركة غير صالحة.");
   try{
     room.state=beginTurn(applyMove(room.state,msg.action));
     if(room.state.status==="finished")room.status="finished";
     await saveRoom(room);await audit(room.code,user.id,"move_applied",{actionType:room.state.lastAction?.type,turn:room.state.turn});
     broadcast(room.code,{type:"game_updated",room:publicRoom(room)});
   }catch(error){sendError(ws,error.message)}
   return;
  }
  if(msg.type==="pass"){
   const seat=room.seats.findIndex(s=>s?.userId===user.id);
   if(room.status!=="active"||seat!==room.state?.turn)return sendError(ws,"ليس دورك الآن.");
   try{
     room.state=beginTurn(passTurn(room.state));
     await saveRoom(room);await audit(room.code,user.id,"turn_passed",{turn:room.state.turn});
     broadcast(room.code,{type:"game_updated",room:publicRoom(room)});
   }catch(error){sendError(ws,error.message)}
   return;
  }
 });
 ws.on("close",()=>{clearTimeout(authTimeout);if(joined&&sockets.has(room.code)){sockets.get(room.code).delete(ws);broadcast(room.code,{type:"presence",userId:user.id,online:false});}});
});
const port=Number(process.env.PORT||10000);
server.listen(port,"0.0.0.0",()=>console.log(`MUNYAR JACKAROO server listening on ${port}`));
