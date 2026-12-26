export const BUCKETS=['0-5','6-10','11+'];
export const bucketOf=r=>r<=5?'0-5':r<=10?'6-10':'11+';
export const points=(guess,runs)=>[10,3,0][Math.abs(BUCKETS.indexOf(guess)-BUCKETS.indexOf(bucketOf(runs)))];
export function summary(balls){
  const runs=balls.reduce((s,b)=>s+b.runs,0), wickets=balls.filter(b=>b.wicket).length, legal=balls.filter(b=>b.legal).length;
  return {runs,wickets,legal,overs:`${Math.floor(legal/6)}.${legal%6}`,runRate:legal?+(runs*6/legal).toFixed(2):0};
}
export const isOver=s=>s.wickets>=10||s.legal>=120;

// Figures for the two batters at the crease and the current bowler (one innings of balls).
export function scorecard(balls,striker,other,bowler){
  const bat=n=>{const m=balls.filter(b=>b.batter===n),faced=m.filter(b=>b.extra!=='Wide').length,runs=m.reduce((s,b)=>s+b.runs-(b.extra?1:0),0),f=x=>m.filter(b=>!b.extra&&b.runs===x).length;
    return{name:n,runs,balls:faced,fours:f(4),sixes:f(6),sr:faced?+(runs*100/faced).toFixed(2):0}};
  const m=balls.filter(b=>b.bowler===bowler),legal=m.filter(b=>b.legal).length,runs=m.reduce((s,b)=>s+b.runs,0),byOver={};
  for(const b of m)(byOver[b.over]??=[]).push(b);
  const maidens=Object.values(byOver).filter(o=>o.filter(b=>b.legal).length===6&&o.every(b=>b.runs===0)).length;
  return{batters:[{...bat(striker),striker:true},bat(other)],bowler:{name:bowler,overs:`${Math.floor(legal/6)}.${legal%6}`,maidens,runs,wickets:m.filter(b=>b.wicket).length,eco:legal?+(runs*6/legal).toFixed(2):0}};
}
