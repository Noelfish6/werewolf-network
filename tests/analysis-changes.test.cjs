const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const Engine=require('../dist/engine.js');
const {compareDays,withinDayChanges}=require('../dist/analysis-changes.js');

const pair=(source,target)=>({source,target});
const edge=(source,target,layer,utterance_id)=>({...pair(source,target),layer,utterance_id});

test('daily changes use shared directional opportunities and keep reversals distinct from silence',()=>{
 const before={available:true,aliveIds:['a','b','c','d'],pendingPairs:[],pairs:[pair('a','b'),pair('b','a'),pair('a','c'),pair('a','d'),pair('b','c')],edges:[
  edge('a','b','support','d1-1'),edge('b','a','suspect','d1-2'),edge('a','d','suspect','d1-3'),edge('b','c','support','d1-4'),edge('a','c','support','d1-5'),
 ]};
 const after={available:true,aliveIds:['a','b','c'],pendingPairs:[pair('b','c')],pairs:[pair('a','b'),pair('b','a'),pair('a','c'),pair('c','b')],edges:[
  edge('a','b','suspect','d2-1'),edge('b','a','suspect','d2-2'),edge('c','b','support','d2-3'),
 ]};
 const result=compareDays(before,after);
 assert.equal(result.comparableCount,3);
 assert.deepEqual(result.rows.map(r=>r.kind).sort(),['not_reexpressed','retained','reversed']);
 const reversal=result.rows.find(r=>r.kind==='reversed');
 assert.equal(reversal.before.utterance_id,'d1-1');assert.equal(reversal.after.utterance_id,'d2-1');
 assert.deepEqual(result.excludedEdges.map(r=>r.reason).sort(),['departure','no_shared_opportunity','undetermined']);
 assert.equal(result.layers.support.beforeCount,2);
 assert.equal(result.layers.support.notReexpressed,1);
 assert.equal(result.layers.support.reversedOut,1);
 assert.equal(result.layers.suspect.formed,1);
 assert.equal(result.layers.suspect.reversedIn,1);
 assert.equal(result.layers.suspect.retention,1);
 assert.equal(result.layers.suspect.jaccard,0.5);
});

test('day comparison avoids numeric results for unobserved overlap or empty edge union',()=>{
 const day={available:true,pairs:[pair('a','b')],edges:[]};
 let result=compareDays(day,{...day,available:false});
 assert.equal(result.available,false);assert.equal(result.layers.support.retained,null);
 result=compareDays(day,{...day,pairs:[pair('b','a')]});
 assert.equal(result.available,false);assert.equal(result.layers.support.jaccard,null);
 result=compareDays(day,day);
 assert.equal(result.available,true);assert.equal(result.layers.support.retained,0);assert.equal(result.layers.support.jaccard,null);
});

test('within-day changes separate undetermined, withdrawal, direct reversal and departure',()=>{
 const data={lifecycle_mode:'events',players:[{player_id:'a'},{player_id:'b'}],votes:[],key_events:[],player_status:['a','b'].map(player_id=>({day:1,player_id,alive_at_day_start:1})),utterances:[],relation_events:[]};
 const add=(relation,eligible=1)=>{
  const utterance_order=data.utterances.length+1;
  const utterance_id=`u${utterance_order}`, timestamp=`00:0${utterance_order}`;
  data.utterances.push({day:1,utterance_order,utterance_id,timestamp,phase:'discussion'});
  if(relation)data.relation_events.push({day:1,utterance_order,utterance_id,timestamp,evidence_char_start:0,evidence_quote:relation,source:'a',target:'b',relation,main_eligible:eligible});
 };
 add('support');add('support');add('suspect',0);add('suspect');add('undetermined');add('support');add('retract_support');add('support');add(null);
 data.key_events.push({event_type:'self_explosion',utterance_id:'u9',target:'b'});
 const rows=withinDayChanges(data,Engine.buildFrames(data),1);
 assert.deepEqual(rows.map(r=>r.kind),['formed','reversed','undetermined','formed','withdrawn','formed','excluded']);
 assert.equal(rows[1].before.utterance_id,'u2');assert.equal(rows[1].after.utterance_id,'u4');
 assert.equal(rows[2].after.quote,'undetermined');assert.equal(rows[4].after.quote,'retract_support');
 assert.equal(rows.at(-1).reason,'departure');assert.equal(rows.at(-1).index,8);assert.equal(rows.at(-1).after,null);
});

test('H1 day 2 includes the manually reviewed 30:05 suspicion as a formation',()=>{
 const source=fs.readFileSync(require.resolve('../dist/data.js'),'utf8');
 const data=JSON.parse(source.replace(/^window\.NETWORK_DATA=/,'').replace(/;\s*$/,''));
 const frames=Engine.buildFrames(data);
 const rows=withinDayChanges(data,frames,2);
 const reviewed=rows.find(r=>r.source==='H1-P10'&&r.target==='H1-P09'&&r.after?.timestamp==='30:05');
 assert.equal(reviewed.kind,'formed');assert.equal(reviewed.after.layer,'suspect');
});
