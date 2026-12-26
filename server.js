import http from 'node:http';
import {readFileSync} from 'node:fs';
import {DatabaseSync} from 'node:sqlite';
import {scryptSync,randomBytes,createHmac,timingSafeEqual} from 'node:crypto';
import {WebSocketServer} from 'ws';
import {BUCKETS,points,summary,isOver,scorecard} from './score.js';
import {llm,template,moderate,ask} from './ai.js';

const db=new DatabaseSync(process.env.DB_PATH||'krik.db');
db.exec(`CREATE TABLE IF NOT EXISTS users(id INTEGER PRIMARY KEY,email TEXT UNIQUE,name TEXT,hash TEXT,role TEXT);
CREATE TABLE IF NOT EXISTS balls(seq INTEGER PRIMARY KEY AUTOINCREMENT,innings INT,over INT,data TEXT);
CREATE TABLE IF NOT EXISTS preds(user INT,innings INT,over INT,bucket TEXT,points INT,UNIQUE(user,innings,over));
CREATE TABLE IF NOT EXISTS chat(id INTEGER PRIMARY KEY,user INT,name TEXT,text TEXT);
CREATE TABLE IF NOT EXISTS summaries(innings INTEGER PRIMARY KEY,data TEXT);
CREATE TABLE IF NOT EXISTS matchsum(num INTEGER PRIMARY KEY,data TEXT);`);
const SECRET=process.env.SECRET||randomBytes(32).toString('hex');
const sign=p=>createHmac('sha256',SECRET).update(p).digest('base64url');
const hash=(pw,salt=randomBytes(16).toString('hex'))=>salt+':'+scryptSync(pw,salt,32).toString('hex');
const same=(a,b)=>a.length===b.length&&timingSafeEqual(Buffer.from(a),Buffer.from(b));
const addUser=(email,pw,name,role)=>db.prepare('INSERT INTO users(email,name,hash,role) VALUES(?,?,?,?)').run(email,name,hash(pw),role);
const {ADMIN_EMAIL,ADMIN_PASSWORD}=process.env;
if(ADMIN_EMAIL&&ADMIN_PASSWORD)try{addUser(ADMIN_EMAIL.toLowerCase(),ADMIN_PASSWORD,'Admin','admin')}catch{}

const parse=r=>({...JSON.parse(r.data),seq:r.seq});
const last=()=>{const r=db.prepare('SELECT * FROM balls ORDER BY seq DESC LIMIT 1').get();return r&&parse(r)};
const inningsBalls=i=>db.prepare('SELECT * FROM balls WHERE innings=? ORDER BY seq').all(i).map(parse);
const since=n=>db.prepare('SELECT * FROM balls WHERE seq>? ORDER BY seq').all(n).map(parse);
const nextOver=b=>!b?{innings:1,over:1}:isOver(b.score)||b.over>=20?{innings:b.innings+1,over:1}:{innings:b.innings,over:b.over+1};

const MATCH='RCB v MI';
// One match = two innings (odd innings: first team bats, even: second team). Wins come from stored balls.
function standings(){
  const inn={};
  for(const r of db.prepare('SELECT data FROM balls WHERE seq IN (SELECT MAX(seq) FROM balls GROUP BY innings) ORDER BY seq').all()){const b=JSON.parse(r.data);if(isOver(b.score))inn[b.innings]=b.score.runs}
  const [a,c]=MATCH.split(' v '),mk=team=>({team,played:0,won:0,lost:0,tied:0}),t={[a]:mk(a),[c]:mk(c)},results=[];
  for(let i=1;inn[i]!==undefined&&inn[i+1]!==undefined;i+=2){
    const x=inn[i],y=inn[i+1],score=`${x} v ${y}`;t[a].played++;t[c].played++;
    if(x===y){t[a].tied++;t[c].tied++;results.push({result:'Tied',score})}
    else{const [w,l]=x>y?[a,c]:[c,a];t[w].won++;t[l].lost++;results.push({result:`${w} won`,score})}
  }
  const table=Object.values(t).map(r=>({...r,winPct:r.played?Math.round(r.won*100/r.played):0})).sort((p,q)=>q.won-p.won);
  return{table,results:results.slice(-5).reverse()};
}
const clients=new Set();
const fan=m=>{const s=JSON.stringify(m);for(const c of clients)if(c.readyState===1)c.send(s)};
const BAT=['Arjun','Kabir','Ishaan','Rohan','Dev','Vihaan','Aditya','Nikhil','Sameer','Yash','Farhan'];
const BOWL=['Zaid','Manav','Pranav','Harsh','Irfan'];
async function phrase(facts){
  const t=await llm('Rewrite each fact as one short exciting line. Keep every number exactly. Add no new facts or numbers. Output exactly 3 lines.',facts.join('\n'));
  const out=t?.split('\n').map(x=>x.trim()).filter(Boolean),nums=x=>x.match(/\d+(\.\d+)?/g)||[];
  return out?.length===3&&out.every((l,i)=>nums(l).every(v=>nums(facts[i]).includes(v)))?out:facts; // any invented number is rejected
}
async function matchSummary(m){
  const A=inningsBalls(2*m-1),Z=inningsBalls(2*m),[a,c]=MATCH.split(' v '),x=A.at(-1).score.runs,y=Z.at(-1).score.runs,bat={},bowl={};
  for(const b of [...A,...Z]){bat[b.batter]=(bat[b.batter]||0)+b.runs-(b.extra?1:0);if(b.wicket)bowl[b.bowler]=(bowl[b.bowler]||0)+1}
  const top=o=>Object.entries(o).sort((p,q)=>q[1]-p[1])[0],[p,r]=top(bat),w=top(bowl);
  const facts=[x===y?`${a} ${x} and ${c} ${y}: the match was tied.`:`${a} ${x}, ${c} ${y}: ${x>y?a:c} won by ${Math.abs(x-y)} runs.`,`${p} was the top scorer with ${r} runs.`,w?`${w[0]} took the most wickets: ${w[1]}.`:'No wickets fell in the match.'];
  const lines=await phrase(facts);
  db.prepare('INSERT OR REPLACE INTO matchsum(num,data) VALUES(?,?)').run(m,JSON.stringify(lines));
  fan({type:'summary',match:m,highlights:lines});
}
async function summarise(innings,balls){
  const bat={},bowl={};for(const b of balls){bat[b.batter]=(bat[b.batter]||0)+b.runs-(b.extra?1:0);if(b.wicket)bowl[b.bowler]=(bowl[b.bowler]||0)+1}
  const top=o=>Object.entries(o).sort((a,b)=>b[1]-a[1])[0],n=x=>balls.filter(b=>!b.extra&&b.runs===x).length;
  const s=balls.at(-1).score,[p,r]=top(bat),w=top(bowl);
  const facts=[`${s.runs}/${s.wickets} in ${s.overs} overs, run rate ${s.runRate}.`,`${p} top-scored with ${r} runs.`,`${w?`${w[0]} took ${w[1]} wicket(s). `:''}The innings had ${n(4)} fours and ${n(6)} sixes.`];
  const lines=await phrase(facts);
  db.prepare('INSERT OR REPLACE INTO summaries(innings,data) VALUES(?,?)').run(innings,JSON.stringify(lines));
  fan({type:'summary',innings,highlights:lines});
  if(innings%2===0)matchSummary(innings/2).catch(()=>{});
}
function bowlBall(){
  const p=last(), fresh=!p||isOver(p.score);
  const innings=fresh?(p?p.innings+1:1):p.innings;
  const prior=fresh?[]:inningsBalls(innings);
  const legalBefore=fresh?0:p.score.legal, over=Math.floor(legalBefore/6)+1;
  let striker=fresh?0:p.striker, other=fresh?1:p.other;
  const r=Math.random(), extra=r<.03?'Wide':r<.05?'No ball':null;
  const wicket=!extra&&r>.95;
  const runs=extra?1:wicket?0:[0,0,0,1,1,1,1,2,4,6][Math.random()*10|0];
  const b={innings,over,batter:BAT[striker],bowler:BOWL[(over-1)%5],runs,extra,wicket,legal:!extra};
  b.score=summary([...prior,b]);
  if(wicket)striker=Math.min(Math.max(striker,other)+1,10);
  else if(!extra&&runs%2)[striker,other]=[other,striker];
  const overDone=b.legal&&b.score.legal%6===0;
  if(overDone)[striker,other]=[other,striker];
  Object.assign(b,{striker,other,commentary:template(b)});
  b.seq=Number(db.prepare('INSERT INTO balls(innings,over,data) VALUES(?,?,?)').run(innings,over,JSON.stringify(b)).lastInsertRowid);
  if(overDone||isOver(b.score)){
    const total=[...prior,b].filter(x=>x.over===over).reduce((s,x)=>s+x.runs,0);
    for(const g of db.prepare('SELECT rowid id,bucket FROM preds WHERE innings=? AND over=?').all(innings,over))
      db.prepare('UPDATE preds SET points=? WHERE rowid=?').run(points(g.bucket,total),g.id);
  }
  fan({type:'ball',...b,next:nextOver(b),card:scorecard([...prior,b],BAT[b.striker],BAT[b.other],b.bowler)});
  if(isOver(b.score))summarise(innings,[...prior,b]).catch(()=>{});
  llm('Write one lively cricket commentary line under 18 words using ONLY this data. Add no statistics.',JSON.stringify({batter:b.batter,bowler:b.bowler,runs,extra,wicket})).then(text=>{
    if(!text)return;
    db.prepare('UPDATE balls SET data=? WHERE seq=?').run(JSON.stringify({...b,commentary:text}),b.seq);
    fan({type:'commentary',seq:b.seq,text});
  });
  return b;
}

const fail=(code,error)=>{throw{code,error}};
const body=async req=>{let s='';for await(const c of req){s+=c;if(s.length>4000)fail(413,'Too large')}try{return JSON.parse(s)||{}}catch{fail(400,'Invalid JSON')}};
function auth(req){
  const [p,sig]=(req.headers.authorization||'').replace('Bearer ','').split('.');
  if(!sig||!same(sig,sign(p)))fail(401,'Log in first');
  const t=JSON.parse(Buffer.from(p,'base64url'));
  if(t.exp<Date.now())fail(401,'Session expired');
  // Accounts survive a wiped database: a valid signed token re-creates its user row.
  let row=db.prepare('SELECT id FROM users WHERE id=?').get(t.id)||db.prepare('SELECT id FROM users WHERE email=?').get(t.email);
  if(!row&&t.role!=='admin'){db.prepare('INSERT INTO users(id,email,name,hash,role) VALUES(?,?,?,?,?)').run(t.id,t.email,t.name,'!','fan');row={id:t.id}}
  if(row)t.id=row.id;
  return t;
}
const session=u=>{const user={id:u.id,name:u.name,email:u.email,role:u.role};return{user,token:(p=>p+'.'+sign(p))(Buffer.from(JSON.stringify({...user,exp:Date.now()+365*864e5})).toString('base64url'))}};
const hits=new Map();
function limit(k,max){const now=Date.now(),a=(hits.get(k)||[]).filter(t=>now-t<10000);if(a.length>=max)fail(429,'Slow down a little');hits.set(k,[...a,now])}

async function route(req,url){
  const path=url.pathname, get=req.method==='GET';
  if(path==='/api/health')return{status:'ok'};
  if(path==='/api/matches'){
    // Demo fixtures: always the next few evenings at 7:30 pm IST. A real fixtures API would replace this list.
    const t=new Date();t.setUTCHours(14,0,0,0);if(t<=Date.now())t.setUTCDate(t.getUTCDate()+1);
    const upcoming=['CSK v KKR','DC v SRH','GT v LSG','PBKS v RR'].map((name,i)=>({id:'up'+(i+1),name,startsAt:new Date(+t+i*864e5).toISOString()}));
    return{upcoming,matches:[{id:'demo',name:MATCH,status:'live',score:last()?.score,lastSeq:last()?.seq||0,next:nextOver(last())}]}}
  if(path==='/api/auth/signup'){
    const {email,password,name}=await body(req);
    if(!/^\S+@\S+$/.test(email)||!(password?.length>=6)||!name?.trim())fail(400,'Need a name, valid email and 6+ character password');
    const ex=db.prepare('SELECT id,hash FROM users WHERE email=?').get(email.toLowerCase());
    if(ex?.hash==='!')db.prepare('UPDATE users SET hash=?,name=? WHERE id=?').run(hash(password),name.slice(0,30),ex.id);
    else try{addUser(email.toLowerCase(),password,name.slice(0,30),'fan')}catch{fail(409,'Email already registered')}
    return session(db.prepare('SELECT * FROM users WHERE email=?').get(email.toLowerCase()));
  }
  if(path==='/api/auth/login'){
    const {email,password}=await body(req);
    limit('login:'+email,10);
    const u=db.prepare('SELECT * FROM users WHERE email=?').get(String(email).toLowerCase());
    if(!u)fail(401,'No account found for this email. Please sign up (your account may have been reset).');
    if(u.hash==='!')fail(401,'Please sign up once more to set your password on this server.');
    if(!same(hash(String(password),u.hash.split(':')[0]),u.hash))fail(401,'Wrong password');
    return session(u);
  }
  const m=path.match(/^\/api\/matches\/demo\/(\w+)$/); if(!m)fail(404,'Not found');
  const a=m[1];
  if(get&&a==='balls')return{balls:since(Number(url.searchParams.get('since'))||0)};
  if(get&&a==='scorecard'){const l=last();return l?{innings:l.innings,card:scorecard(inningsBalls(l.innings),BAT[l.striker],BAT[l.other],l.bowler)}:{card:null}}
  if(get&&a==='standings')return standings();
  if(get&&a==='recaps'){
    const mm=db.prepare('SELECT num n,data FROM matchsum ORDER BY num DESC LIMIT 5').all().map(r=>({match:r.n,highlights:JSON.parse(r.data)}));
    const ii=db.prepare('SELECT innings n,data FROM summaries ORDER BY innings DESC LIMIT 5').all().map(r=>({innings:r.n,highlights:JSON.parse(r.data)}));
    return{matches:mm,innings:ii};
  }
  if(get&&a==='summary'){const r=db.prepare('SELECT innings,data FROM summaries ORDER BY innings DESC LIMIT 1').get();return r?{innings:r.innings,highlights:JSON.parse(r.data)}:{highlights:null}}
  if(get&&a==='leaderboard')return{leaderboard:db.prepare('SELECT name,SUM(COALESCE(points,0)) points FROM preds JOIN users ON users.id=preds.user GROUP BY user ORDER BY points DESC LIMIT 10').all()};
  if(get&&a==='chat')return{messages:db.prepare('SELECT name,text FROM chat ORDER BY id DESC LIMIT 30').all().reverse()};
  if(req.method!=='POST')fail(404,'Not found');
  const user=auth(req);
  if(a==='simulate'){if(user.role!=='admin')fail(403,'Admins only');return{ball:bowlBall()}}
  const b=await body(req);
  if(a==='predictions'){
    const n=nextOver(last());
    if(!BUCKETS.includes(b.bucket))fail(400,'Bad bucket');
    if(b.innings!==n.innings||b.over!==n.over)fail(409,`Locked. Predict innings ${n.innings}, over ${n.over}`);
    try{db.prepare('INSERT INTO preds(user,innings,over,bucket) VALUES(?,?,?,?)').run(user.id,n.innings,n.over,b.bucket)}catch{fail(409,'You already predicted this over')}
    return{ok:true};
  }
  const text=String((a==='ask'?b.question:b.text)||'').trim().slice(0,200);
  if(!text)fail(400,'Write something first');
  if(a==='ask'){limit('ask:'+user.id,5);const l=last(),balls=l?inningsBalls(l.innings):[];return{answer:await ask(text,balls,summary(balls))}}
  if(a==='chat'){
    limit('chat:'+user.id,5);
    if(!await moderate(text))fail(422,'Message blocked by moderation');
    db.prepare('INSERT INTO chat(user,name,text) VALUES(?,?,?)').run(user.id,user.name,text);
    fan({type:'chat',name:user.name,text});
    return{ok:true};
  }
  fail(404,'Not found');
}
const server=http.createServer(async(req,res)=>{
  const url=new URL(req.url,'http://x');
  const ST={'/bg-home.jpg':'image/jpeg','/bg-match.jpg':'image/jpeg','/manifest.json':'application/manifest+json','/sw.js':'text/javascript','/icon-192.png':'image/png','/icon-512.png':'image/png'};
  if(ST[url.pathname]){res.writeHead(200,{'content-type':ST[url.pathname],'cache-control':url.pathname==='/sw.js'?'no-cache':'public, max-age=86400'});return res.end(readFileSync(new URL('./public'+url.pathname,import.meta.url)))}
  const page={'/':'home','/login':'home','/match':'index'}[url.pathname];
  if(page){res.setHeader('content-type','text/html; charset=utf-8');return res.end(readFileSync(new URL(`./public/${page}.html`,import.meta.url)))}
  let code=200,out;
  try{out=await route(req,url)}catch(e){code=e.code>=400?e.code:500;out={error:e.error||'Server error'};if(!e.error)console.error(e)}
  res.writeHead(code,{'content-type':'application/json'});res.end(JSON.stringify(out));
});
new WebSocketServer({server,path:'/ws'}).on('connection',(ws,req)=>{
  const q=new URL(req.url,'http://x').searchParams;
  if(q.get('matchId')!=='demo')return ws.close(1008);
  // Synchronous: no ball can be created between replay and subscribe.
  for(const b of since(Number(q.get('since'))||0))ws.send(JSON.stringify({type:'ball',...b,next:nextOver(b)}));
  clients.add(ws);fan({type:'fans',n:clients.size});
  ws.on('close',()=>{clients.delete(ws);fan({type:'fans',n:clients.size})});ws.on('error',()=>{});
  let lastReact=0;
  ws.on('message',m=>{try{const d=JSON.parse(m);if(d.type==='react'&&['🔥','👏','😮','😢'].includes(d.e)&&Date.now()-lastReact>700){lastReact=Date.now();fan({type:'react',e:d.e})}}catch{}});
});
server.listen(process.env.PORT||3000,()=>{console.log('Krikbuzz on :'+(process.env.PORT||3000));setInterval(bowlBall,2500)});
