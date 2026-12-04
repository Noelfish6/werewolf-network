(function(root,factory){
  const api=factory();
  if(typeof module==='object'&&module.exports)module.exports=api;
  else root.StanceGroups=api;
})(typeof globalThis!=='undefined'?globalThis:this,function(){
  'use strict';

  const reasonKey=({layer,target})=>layer+'|'+target;

  function groupsAt(state,visible={support:true,suspect:true}){
    const byReason=new Map();
    const inPlay=id=>state.alive.has(id)&&!state.out.has(id);
    for(const edge of state.edges){
      const {layer,source,target}=edge;
      if((layer!=='support'&&layer!=='suspect')||!visible[layer])continue;
      if(source===target||!inPlay(source)||!inPlay(target))continue;
      const key=reasonKey(edge);
      if(!byReason.has(key))byReason.set(key,{layer,target,bySpeaker:new Map()});
      byReason.get(key).bySpeaker.set(source,edge);
    }

    const byMembers=new Map();
    for(const key of [...byReason.keys()].sort()){
      const {layer,target,bySpeaker}=byReason.get(key);
      if(bySpeaker.size<2)continue;
      const members=[...bySpeaker.keys()].sort();
      const memberKey=members.join('|');
      if(!byMembers.has(memberKey))byMembers.set(memberKey,{members,reasons:[]});
      byMembers.get(memberKey).reasons.push({layer,target,edges:members.map(member=>bySpeaker.get(member))});
    }

    return [...byMembers.values()].map(({members,reasons})=>({
      id:reasons.map(reasonKey).join(';'),members,reasons
    })).sort((a,b)=>b.members.length-a.members.length||a.id.localeCompare(b.id));
  }

  function indexReasons(groups){
    const index=new Map();
    for(const group of groups){
      const members=new Set(group.members);
      for(const reason of group.reasons)index.set(reasonKey(reason),{id:group.id,members});
    }
    return index;
  }

  function groupChanges(previous=[],current=[]){
    const before=indexReasons(previous);
    const after=indexReasons(current);
    const joined=new Set(),left=new Set(),changedGroupIds=new Set();
    for(const key of new Set([...before.keys(),...after.keys()])){
      const oldGroup=before.get(key),newGroup=after.get(key);
      let changed=oldGroup?.id!==newGroup?.id;
      for(const member of newGroup?.members||[]){
        if(!oldGroup?.members.has(member)){joined.add(member);changed=true;}
      }
      for(const member of oldGroup?.members||[]){
        if(!newGroup?.members.has(member)){left.add(member);changed=true;}
      }
      if(!changed)continue;
      if(oldGroup)changedGroupIds.add(oldGroup.id);
      if(newGroup)changedGroupIds.add(newGroup.id);
    }
    return {joined,left,changedGroupIds};
  }

  return {groupsAt,groupChanges};
});
