import test from 'node:test';
import assert from 'node:assert';
import {points,summary,scorecard} from './score.js';
test('prediction points',()=>{assert.equal(points('0-5',4),10);assert.equal(points('6-10',12),3);assert.equal(points('0-5',11),0)});
test('wides add runs, not balls',()=>{const s=summary([{runs:1,legal:false},{runs:4,legal:true}]);assert.equal(s.runs,5);assert.equal(s.overs,'0.1')});
test('scorecard: batter and bowler figures',()=>{
  const balls=[{batter:'A',bowler:'X',runs:4,extra:null,wicket:false,legal:true,over:1},{batter:'A',bowler:'X',runs:1,extra:'Wide',wicket:false,legal:false,over:1},{batter:'A',bowler:'X',runs:0,extra:null,wicket:false,legal:true,over:1}];
  const c=scorecard(balls,'A','B','X');
  assert.equal(c.batters[0].runs,4);assert.equal(c.batters[0].balls,2);assert.equal(c.batters[0].fours,1);
  assert.equal(c.bowler.runs,5);assert.equal(c.bowler.overs,'0.2');
});
