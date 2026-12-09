const {test}=require('node:test');
const assert=require('node:assert/strict');
const {readFileSync}=require('node:fs');
const {join}=require('node:path');
const {runInNewContext}=require('node:vm');
const E=require('../dist/engine.js');
const {csvParse,csvParseRows}=require('../dist/vendor/d3.v7.min.js');
const {formatRows,replayRows,edgeRows}=require('../dist/csv-export.js');

const window={};
for(const script of ['data.js','campaign-events.js','catalog.js']){
  runInNewContext(readFileSync(join(__dirname,'../dist',script),'utf8'),{window});
}

for(const {game_id,data} of window.NETWORK_GAMES){
  test(`${game_id}: replay CSV covers every frame and its new public edges`,()=>{
    const frames=E.buildFrames(data);
    const exported=csvParse(formatRows(replayRows(data,frames)).slice(1));
    const byUtterance=Map.groupBy(exported,row=>row.utterance_id);
    assert.deepEqual([...byUtterance.keys()],Array.from(frames,frame=>frame.utterance_id));
    for(const [index,frame] of frames.entries()){
      const state=E.stateAt(data,frames,index);
      const rows=byUtterance.get(frame.utterance_id);
      const newEdges=state.edges.filter(edge=>edge.utterance_id===frame.utterance_id&&(
        edge.layer!=='vote'||state.ballot!=='sheriff'||frame.utterance_id===state.election.elected?.utterance_id
      ));
      assert.equal(rows.length,newEdges.length||1);
      for(const row of rows){
        assert.equal(row.game_id,game_id);
        assert.equal(row.timestamp,frame.timestamp);
        assert.equal(row.speaker_id,frame.speaker_id||'');
        assert.equal(row.raw_text,E.quoteForDisplay(frame.raw_text,frame.utterance_id,false,data));
      }
      assert.deepEqual(rows.filter(row=>row.layer).map(row=>[row.layer,row.source,row.target,row.evidence_id,row.evidence_quote]),
        newEdges.map(edge=>[edge.layer,edge.source,edge.target,edge.event.event_id||edge.event.vote_id,
          E.quoteForDisplay(edge.quote,frame.utterance_id,false,data)]));
    }
    if(game_id==='H1'){
      const [reviewed]=byUtterance.get('H1-U055').filter(row=>row.evidence_id==='H1-R0153');
      assert.equal(reviewed.speaker_name,'酒神');
      assert.equal(reviewed.target,'H1-P09');
      const ballot=byUtterance.get('H1-U017').find(row=>row.layer==='vote');
      assert.notEqual(ballot.speaker_id,ballot.source);
      assert.equal(ballot.ballot_type,'sheriff');
    }
  });
}

test('game edge CSV includes every originating edge once, across all playback days',()=>{
  const fields=['game_id','day','timestamp','source','target','layer','evidence_id','utterance_id','ballot_type'];
  for(const {game_id,data} of window.NETWORK_GAMES){
    const replay=csvParse(formatRows(replayRows(data)).slice(1));
    const exported=csvParse(formatRows(edgeRows(data)).slice(1));
    assert.deepEqual(exported.columns,fields);
    const expected=replay.filter(row=>row.layer).map(row=>Object.fromEntries(fields.map(field=>[field,row[field]])));
    assert.deepEqual(Array.from(exported),expected,game_id);
    assert.equal(new Set(exported.map(row=>row.evidence_id)).size,exported.length,game_id);
    assert.ok(new Set(exported.map(row=>row.day)).size>1,game_id);
  }
});

test('CSV preserves speech punctuation and line breaks when opened as a table',()=>{
  const speech='一号说：“我同意”, "原话"\n第二行';
  const csv=formatRows([['raw_text','optional'],[speech,''],['=未执行的原句',null]]);
  assert.ok(csv.startsWith('\uFEFF'));
  assert.ok(csv.includes('\r\n'));
  assert.deepEqual(csvParseRows(csv.slice(1)),[['raw_text','optional'],[speech,''],["'=未执行的原句",'']]);
});
