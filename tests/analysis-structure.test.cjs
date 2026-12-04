const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const vm=require('node:vm');
const engine=require('../dist/engine.js');
const {buildStructure,structureAt}=require('../dist/analysis-structure.js');

const context=vm.createContext({window:{}});
for(const file of ['data.js','campaign-events.js','catalog.js']){
  const source=fs.readFileSync(path.join(__dirname,'../dist',file),'utf8');
  vm.runInContext(source,context);
}
const games=JSON.parse(JSON.stringify(context.window.NETWORK_GAMES));
function game(id){return games.find(row=>row.game_id===id).data;}

test('H1 daily metrics account for explicitly undetermined pairs',()=>{
  const data=game('H1');
  const [first,second,third]=buildStructure(data,engine.buildFrames(data));
  assert.deepEqual([first.aliveCount,second.aliveCount,third.aliveCount],[12,10,8]);
  assert.deepEqual([first.opportunityCount,second.opportunityCount,third.opportunityCount],[127,88,56]);
  assert.equal(first.support.edges,31);
  assert.equal(first.suspect.edges,21);
  assert.equal(first.support.density,31/127);
  assert.equal(first.suspect.centralization,63/121);
  assert.equal(first.support.reciprocity,first.support.mutualPairs*2/first.support.reciprocityOpportunities);
  assert.equal(first.players.find(row=>row.id==='H1-P01').suspectIn,7);
  assert.ok(second.edges.some(edge=>edge.event.event_id==='H1-R0153'));
});

test('result-only days are unavailable and missed speech excludes outgoing pairs',()=>{
  const h6=game('H6');
  const h8=game('H8');
  const [,night,partial]=buildStructure(h6,engine.buildFrames(h6));
  assert.equal(night.day,2);
  assert.equal(night.available,false);
  assert.equal(night.aliveCount,9);
  assert.equal(night.opportunityCount,0);
  assert.equal(night.suspect.density,null);
  assert.equal(night.suspect.edges,null);
  const silent=partial.players.find(row=>row.id==='H6-P03');
  assert.equal(silent.outOpportunities,0);
  assert.equal(silent.supportOut,null);
  assert.ok(silent.inOpportunities>0);
  assert.equal(partial.pairs.some(pair=>pair.source===silent.id),false);
  assert.deepEqual(buildStructure(h8,engine.buildFrames(h8)).filter(day=>!day.available).map(day=>day.day),[4,5]);
});

test('a snapshot at the beginning of a day does not count future speakers',()=>{
  const data=game('H1');
  const frames=engine.buildFrames(data);
  const before=structureAt(data,frames,frames.findIndex(frame=>frame.utterance_id==='H1-U051'));
  assert.equal(before.available,false);
  assert.equal(before.opportunityCount,0);
  const after=structureAt(data,frames,frames.findIndex(frame=>frame.utterance_id==='H1-U055'));
  assert.equal(after.suspect.edges,1);
  assert.ok(after.pairs.every(pair=>pair.source==='H1-P10'));
  assert.equal(after.suspect.reciprocity,null);
});
