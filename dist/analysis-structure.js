(function(root,factory){
  if(typeof module==='object'&&module.exports)module.exports=factory(require('./engine.js'));
  else root.AnalysisStructure=factory(root.NetworkEngine);
})(typeof globalThis!=='undefined'?globalThis:this,function(engine){
  'use strict';

  const pairKey=(source,target)=>source+'|'+target;
  const rate=(count,total)=>total?count/total:null;

  function layerStats(edges,players,pairKeys,layer){
    const observed=pairKeys.size>0;
    let reciprocityOpportunities=0;
    let reciprocalEdges=0;
    const edgeKeys=new Set(edges.map(edge=>pairKey(edge.source,edge.target)));
    for(const edge of edges){
      const reverse=pairKey(edge.target,edge.source);
      if(pairKeys.has(reverse))reciprocityOpportunities++;
      if(edgeKeys.has(reverse))reciprocalEdges++;
    }
    const targets=players.filter(player=>player.inOpportunities>0);
    const highestIn=Math.max(0,...targets.map(player=>player[layer+'In']));
    const indegreeGaps=targets.reduce((sum,player)=>sum+highestIn-player[layer+'In'],0);
    // Maximum attainable gap sum under the observed pair mask: fill the
    // target with the most eligible incoming pairs and leave all others empty.
    const largestOpportunity=Math.max(0,...targets.map(player=>player.inOpportunities));
    const centralizationMaximum=Math.max(0,targets.length-1)*largestOpportunity;
    return {
      edges:observed?edges.length:null,
      density:rate(edges.length,pairKeys.size),
      centralization:rate(indegreeGaps,centralizationMaximum),
      centralizationMaximum,
      reciprocity:rate(reciprocalEdges,reciprocityOpportunities),
      reciprocityOpportunities,
      mutualPairs:observed?reciprocalEdges/2:null
    };
  }

  function structureAt(data,frames,index){
    const state=engine.stateAt(data,frames,index);
    const aliveIds=data.players.map(player=>player.player_id).filter(id=>state.alive.has(id));
    const speakers=new Set(frames.slice(0,state.index+1)
      .filter(frame=>Number(frame.day)===state.day&&Number(frame.public_prevote)===1)
      .map(frame=>frame.speaker_id));
    const pairs=[];
    const pendingPairs=[];
    const totals=new Map(aliveIds.map(id=>[id,{
      id,inOpportunities:0,outOpportunities:0,supportIn:0,supportOut:0,suspectIn:0,suspectOut:0
    }]));
    for(const source of aliveIds){
      if(!speakers.has(source))continue;
      for(const target of aliveIds){
        if(source===target)continue;
        const event=state.latest.get(pairKey(source,target));
        if(event?.relation==='undetermined'){
          pendingPairs.push({source,target,event});
          continue;
        }
        pairs.push({source,target});
        totals.get(source).outOpportunities++;
        totals.get(target).inOpportunities++;
      }
    }
    const pairKeys=new Set(pairs.map(pair=>pairKey(pair.source,pair.target)));
    const edges=state.edges.filter(edge=>edge.layer!=='vote'&&pairKeys.has(pairKey(edge.source,edge.target)));
    for(const edge of edges){
      totals.get(edge.source)[edge.layer+'Out']++;
      totals.get(edge.target)[edge.layer+'In']++;
    }
    const players=[...totals.values()];
    for(const player of players){
      if(!player.inOpportunities)player.supportIn=player.suspectIn=null;
      if(!player.outOpportunities)player.supportOut=player.suspectOut=null;
    }
    return {
      day:state.day,
      index:state.index,
      timestamp:state.frame.timestamp,
      utteranceId:state.frame.utterance_id,
      available:pairs.length>0,
      aliveCount:aliveIds.length,
      aliveIds,
      opportunityCount:pairs.length,
      support:layerStats(edges.filter(edge=>edge.layer==='support'),players,pairKeys,'support'),
      suspect:layerStats(edges.filter(edge=>edge.layer==='suspect'),players,pairKeys,'suspect'),
      players,edges,pairs,pendingPairs
    };
  }

  function buildStructure(data,frames=engine.buildFrames(data)){
    const days=[...new Set(frames.map(frame=>Number(frame.day)))];
    return days.map(day=>structureAt(data,frames,engine.snapshotIndex(frames,day,data)));
  }

  return {buildStructure,structureAt};
});
