import test,{before,after} from 'node:test';
import assert from 'node:assert';
import {spawn} from 'node:child_process';
import {mkdtempSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import WebSocket from 'ws';
const PORT=3199,B=`http://localhost:${PORT}`,sleep=ms=>new Promise(r=>setTimeout(r,ms));let p;
const call=async(path,body,t)=>{const r=await fetch(B+path,{method:body?'POST':'GET',body:body&&JSON.stringify(body),headers:t?{authorization:'Bearer '+t}:{}});return[r.status,await r.json()]};
const newFan=async()=>(await call('/api/auth/signup',{email:`f${Math.random()}@t.com`,password:'secret1',name:'Fan'}))[1];
before(async()=>{
  p=spawn('node',['server.js'],{env:{...process.env,PORT,DB_PATH:join(mkdtempSync(join(tmpdir(),'kb-')),'t.db'),SECRET:'test',ADMIN_EMAIL:'admin@t.com',ADMIN_PASSWORD:'adminpass'}});
  for(let i=0;i<50;i++){try{await fetch(B+'/api/health');break}catch{await sleep(200)}}
  await sleep(3000); // let the simulator bowl a ball
});
after(()=>p.kill());
test('health',async()=>assert.deepEqual((await call('/api/health'))[1],{status:'ok'}));
test('signup, login, duplicate, wrong password',async()=>{
  const e=`u${Date.now()}@t.com`,[s,d]=await call('/api/auth/signup',{email:e,password:'secret1',name:'Asha'});
  assert.equal(s,200);assert.ok(d.token);assert.equal(d.user.role,'fan');
  assert.equal((await call('/api/auth/login',{email:e,password:'secret1'}))[0],200);
  assert.equal((await call('/api/auth/login',{email:e,password:'bad'}))[0],401);
  assert.equal((await call('/api/auth/signup',{email:e,password:'secret1',name:'A'}))[0],409);
});
test('matches and balls with increasing seq',async()=>{
  const [,m]=await call('/api/matches');assert.equal(m.matches[0].id,'demo');assert.ok(m.upcoming.length>=3&&m.upcoming.every(u=>new Date(u.startsAt)>Date.now()));
  const [,d]=await call('/api/matches/demo/balls?since=0'),q=d.balls.map(b=>b.seq);
  assert.ok(q.length>0);assert.deepEqual(q,[...q].sort((a,b)=>a-b));
  const [,e]=await call(`/api/matches/demo/balls?since=${q.at(-1)}`);assert.ok(e.balls.every(b=>b.seq>q.at(-1)));
});
test('predictions: auth, validation, no doubles',async()=>{
  assert.equal((await call('/api/matches/demo/predictions',{bucket:'0-5'}))[0],401);
  const {token}=await newFan(),[,m]=await call('/api/matches');
  assert.equal((await call('/api/matches/demo/predictions',{...m.matches[0].next,bucket:'99'},token))[0],400);
  const n=(await call('/api/matches'))[1].matches[0].next;
  const [s]=await call('/api/matches/demo/predictions',{...n,bucket:'6-10'},token);
  if(s===200)assert.equal((await call('/api/matches/demo/predictions',{...n,bucket:'0-5'},token))[0],409);
  else assert.equal(s,409); // the over just started, so it was locked
  assert.equal((await call('/api/matches/demo/predictions',{innings:1,over:1,bucket:'0-5'},token))[0],409);
  assert.ok(Array.isArray((await call('/api/matches/demo/leaderboard'))[1].leaderboard));
});
test('chat: moderation 422 and rate limit 429',async()=>{
  const {token}=await newFan();
  assert.equal((await call('/api/matches/demo/chat',{text:'you idiot'},token))[0],422);
  assert.equal((await call('/api/matches/demo/chat',{text:'great over!'},token))[0],200);
  const codes=[];for(let i=0;i<7;i++)codes.push((await call('/api/matches/demo/chat',{text:'hi'},token))[0]);
  assert.ok(codes.includes(429));
});
test('ask: answers from data, refuses the rest',async()=>{
  const {token}=await newFan();
  assert.match((await call('/api/matches/demo/ask',{question:'What is the score?'},token))[1].answer,/\d+\/\d+|No balls/);
  assert.match((await call('/api/matches/demo/ask',{question:'Who won the 2011 World Cup?'},token))[1].answer,/can't answer/);
});
test('standings table for the two teams',async()=>{
  const [s,d]=await call('/api/matches/demo/standings');assert.equal(s,200);
  assert.equal(d.table.length,2);assert.ok(d.table.every(r=>r.played===r.won+r.lost+r.tied));assert.ok(Array.isArray(d.results));
});
test('recaps endpoint',async()=>{const [s,d]=await call('/api/matches/demo/recaps');assert.equal(s,200);assert.ok(Array.isArray(d.matches)&&Array.isArray(d.innings))});
test('scorecard for the batters at the crease',async()=>{
  const [s,d]=await call('/api/matches/demo/scorecard');assert.equal(s,200);
  assert.equal(d.card.batters.length,2);assert.ok(d.card.bowler.name);assert.ok(d.card.batters[0].striker);
});
test('simulate is admin only',async()=>{
  const {token}=await newFan();
  assert.equal((await call('/api/matches/demo/simulate',{},token))[0],403);
  const a=(await call('/api/auth/login',{email:'admin@t.com',password:'adminpass'}))[1];
  const [s,d]=await call('/api/matches/demo/simulate',{},a.token);assert.equal(s,200);assert.ok(d.ball.seq);
});
test('websocket sends balls with seq',async()=>{
  const m=await new Promise((res,rej)=>{const w=new WebSocket(`ws://localhost:${PORT}/ws?matchId=demo&since=0`);
    w.on('message',x=>{const d=JSON.parse(x);if(d.type==='ball'){w.close();res(d)}});w.on('error',rej);setTimeout(()=>rej(new Error('timeout')),5000)});
  assert.equal(typeof m.seq,'number');
});
