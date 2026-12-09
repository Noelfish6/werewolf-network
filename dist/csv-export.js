(function(root,factory){
  if(typeof module==='object'&&module.exports)module.exports=factory(require('./engine.js'));
  else root.CsvExport=factory(root.NetworkEngine);
})(typeof globalThis!=='undefined'?globalThis:this,function(engine){
  'use strict';

  const speechColumns=[
    'game_id','game_title','day','phase','utterance_id','utterance_order','timestamp','time_seconds',
    'speaker_id','speaker_seat','speaker_name','speaker_kind','source_line_start','raw_text'
  ];
  const edgeColumns=['layer','ballot_type','source','source_name','target','target_name','evidence_id','evidence_quote'];

  function formatRows(rows){
    return '\uFEFF'+rows.map(row=>row.map(value=>{
      let text=String(value??'');
      if(typeof value==='string'&&/^\s*[=+@-]/.test(text))text="'"+text;
      return '"'+text.replaceAll('"','""')+'"';
    }).join(',')).join('\r\n');
  }

  function* replaySegments(data,frames){
    for(const [index,frame] of frames.entries()){
      const state=engine.stateAt(data,frames,index);
      const ballot=engine.displayBallot(state);
      const edges=state.edges.filter(edge=>edge.utterance_id===frame.utterance_id&&(edge.layer!=='vote'||ballot));
      yield {frame,day:state.day,ballot,edges};
    }
  }

  function replayRows(data,frames=engine.buildFrames(data)){
    const rows=[[...speechColumns,...edgeColumns]];
    const players=new Map(data.players.map(player=>[player.player_id,player]));
    const publicText=(text,frame)=>engine.quoteForDisplay(text,frame.utterance_id,false,data);
    for(const {frame,day,ballot,edges} of replaySegments(data,frames)){
      const speaker=players.get(frame.speaker_id);
      const speech=[
        data.game_id??frame.game_id,data.title,day,frame.phase,frame.utterance_id,frame.utterance_order,
        frame.timestamp,frame.time_seconds,frame.speaker_id,speaker?.seat,speaker?.display_name,
        frame.speaker_kind,frame.source_line_start,publicText(frame.raw_text,frame)
      ];
      if(!edges.length)rows.push([...speech,...Array(edgeColumns.length).fill('')]);
      for(const edge of edges){
        rows.push([
          ...speech,edge.layer,edge.layer==='vote'?ballot:'',
          edge.source,players.get(edge.source)?.display_name,edge.target,players.get(edge.target)?.display_name,
          edge.event.event_id??edge.event.vote_id,publicText(edge.quote,frame)
        ]);
      }
    }
    return rows;
  }

  function edgeRows(data,frames=engine.buildFrames(data)){
    const rows=[['game_id','day','timestamp','source','target','layer','evidence_id','utterance_id','ballot_type']];
    for(const {frame,day,ballot,edges} of replaySegments(data,frames)){
      for(const edge of edges){
        rows.push([data.game_id??frame.game_id,day,edge.timestamp,edge.source,edge.target,edge.layer,
          edge.event.event_id??edge.event.vote_id,frame.utterance_id,edge.layer==='vote'?ballot:'']);
      }
    }
    return rows;
  }

  return {formatRows,replayRows,edgeRows};
});
