(() => {
 'use strict';
 const $=s=>document.querySelector(s), E=window.NetworkEngine;
 const games=window.NETWORK_GAMES||[{game_id:'H1',title:'第一期第一局',data:window.NETWORK_DATA&&{...window.NETWORK_DATA,campaign_events:window.CAMPAIGN_EVENTS||[]}}];
 let data=games[0].data;
 if(!window.d3||!data||!E){$('#inspector-content').textContent='页面资源未完整加载，请重新打开完整页面。';return;}
 let frames=E.buildFrames(data), playerById=new Map(data.players.map(p=>[p.player_id,p]));
 let frameIndex=new Map(frames.map((f,i)=>[f.utterance_id,i]));
 let frameOrder=new Map(data.utterances.map(u=>[u.utterance_id,Number(u.utterance_order)]));
 const phases={campaign:'警长竞选',sheriff_ballot:'警长投票',discussion:'公开讨论',exile_ballot:'放逐投票',last_words:'遗言',night_result:'夜间结果',self_explosion:'自爆与技能事件'};
 const words={support:'支持',suspect:'怀疑',vote:'投票给'};
 const colors={support:'var(--support)',suspect:'var(--suspect)',vote:'var(--vote)'};
 let cursor=E.snapshotIndex(frames,1,data), current, focus=null, selectedEdge=null, reveal=false, playing=false,timer=null;
 const visible={support:true,suspect:true,vote:true};
 let view='replay';
 let basePositions, nodePosition, layoutAnimation;
 let grouped=false, focusGroupId=null, groupFrames=[], evidenceOnly=true, edgePreview=null;
 let hoveredGroupControl=null, keyboardGroupControl=null;
 let stanceGroups=[], groupChanges, memberships=new Map();
 const reducedMotion=window.matchMedia('(prefers-reduced-motion: reduce)');
 function updatePositions(){
   layoutAnimation?.stop();
   basePositions=new Map(data.players.map(p=>{
     const angle=-Math.PI/2+(Number(p.seat)-1)*Math.PI/6;
     return [p.player_id,{x:430+263*Math.cos(angle),y:370+263*Math.sin(angle),angle}];
   }));
   nodePosition=basePositions;
   groupFrames=[];
   focusGroupId=null;
 }
 updatePositions();
 const svg=d3.select('#network'), defs=svg.append('defs');
 for(const layer of Object.keys(colors)){
   defs.append('marker').attr('id','arrow-'+layer).attr('viewBox','0 0 10 10').attr('refX',9).attr('refY',5).attr('markerWidth',5.5).attr('markerHeight',5.5).attr('orient','auto')
     .append('path').attr('d','M0,0 L10,5 L0,10 Z').attr('fill',colors[layer]);
 }
 const graph=svg.append('g');
 const groupLayer=graph.append('g').attr('class','stance-boundaries');
 const edgeLayer=graph.append('g').attr('class','edges');
 const orbit=graph.append('circle').attr('class','orbit').attr('cx',430).attr('cy',370).attr('r',263);
 const center=graph.append('g').attr('aria-hidden','true');
 center.append('circle').attr('cx',430).attr('cy',370).attr('r',43).attr('fill','var(--bg)').attr('opacity',.93);
 center.append('text').attr('class','center-label').attr('x',430).attr('y',367);
 center.append('text').attr('class','center-subtitle').attr('x',430).attr('y',387);
 const nodeLayer=graph.append('g').attr('class','nodes');
 const zoom=d3.zoom().scaleExtent([.65,2.5]).on('zoom',event=>graph.attr('transform',event.transform));
 svg.call(zoom).on('dblclick.zoom',null);

 function name(id){const p=playerById.get(id);return p?`${p.seat}号 · ${p.display_name}`:'未识别玩家';}
 function seat(id){return playerById.get(id)?.seat||'?';}
 function campaignLabel(id){
   const e=current.election;
   if(id===e.sheriff)return '警长';
   if(!e.winner&&e.candidates.includes(id))return e.withdrawn.includes(id)?'已退水':'参选';
   return '';
 }
 function quote(edge){return E.quoteForDisplay(edge.quote,edge.utterance_id,reveal,data);}
 function el(tag,cls,text){const node=document.createElement(tag);if(cls)node.className=cls;if(text!==undefined)node.textContent=text;return node;}
 function toast(text){const n=$('#toast');n.textContent=text;n.classList.add('visible');clearTimeout(toast.timer);toast.timer=setTimeout(()=>n.classList.remove('visible'),2300);}
 function shownEdges(){
   const ballot=frameBallot();
   return current.edges.filter(edge=>visible[edge.layer]&&(edge.layer!=='vote'||ballot));
 }
 function frameBallot(){
   if(current.ballot==='sheriff'&&current.frame.utterance_id!==current.election.elected?.utterance_id)return '';
   return current.ballot;
 }
 function relevant(edge){return !focus||edge.source===focus||edge.target===focus;}
 function choosePlayer(id){focusGroupId=null;selectedEdge=null;focus=focus===id?null:id;render();}
 function chooseEdge(edge){focusGroupId=null;selectedEdge=edge.id;render();}
 function chooseGroup(id,{scrollToEvidence=true}={}){
   pause();
   selectedEdge=null;
   focus=null;
   focusGroupId=focusGroupId===id?null:id;
   render();
   if(focusGroupId&&scrollToEvidence){
     $('#inspector-title').focus({preventScroll:true});
     $('#inspector-title').scrollIntoView({block:'nearest'});
   }
 }
 function reasonLabel(reason){return `共同${words[reason.layer]} ${seat(reason.target)}号`;}
 function groupLabel(group){return group.reasons.map(reasonLabel).join('、');}
 function groupEvidenceIds(group){return new Set(group?.reasons.flatMap(reason=>reason.edges.map(edge=>edge.id)));}
 function graphDisplayEdges(){
   const edges=shownEdges();
   if(!grouped)return edges;
   if(focusGroupId&&!evidenceOnly)return edges;
   const group=stanceGroups.find(item=>item.id===focusGroupId);
   const evidenceIds=groupEvidenceIds(group);
   return edges.filter(edge=>{
     if(edgePreview?.has(edge.id))return true;
     if(group)return evidenceIds.has(edge.id);
     if(edge.layer==='vote'||edge.id===selectedEdge)return true;
     return !selectedEdge&&focus&&relevant(edge);
   });
 }
 function bindEdgePreview(element,edges){
   if(!grouped||!edges.length)return;
   const ids=new Set(edges.map(edge=>edge.id));
   const show=()=>{edgePreview=ids;styleEdges();};
   const clear=()=>{
     if(edgePreview!==ids)return;
     edgePreview=null;
     styleEdges();
   };
   element.addEventListener('pointerenter',show);
   element.addEventListener('pointerleave',clear);
   element.addEventListener('focus',show);
   element.addEventListener('blur',clear);
 }
 function campCode(player){return player.true_camp==='wolf'?'wolf':player.true_camp==='good'?'good':'unknown';}
 function updateGroups(){
   stanceGroups=[];
   groupChanges=null;
   memberships=new Map();
   if(!grouped)return basePositions;

   // Cache from the start of the game, so a jump and a full replay use identical positions.
   for(let i=groupFrames.length;i<=cursor;i++){
     const state=i===cursor?current:E.stateAt(data,frames,i);
     const groups=window.StanceGroups.groupsAt(state,visible);
     const previous=groupFrames[i-1]?.day===state.day?groupFrames[i-1]:null;
     const signature=groups.map(group=>group.id+':'+group.members.join(',')).join('/');
     const positions=signature===previous?.signature?previous.positions:
       window.StanceLayout.positions(basePositions,groups,previous?.positions);
     groupFrames.push({day:state.day,groups,signature,positions,
       changes:window.StanceGroups.groupChanges(previous?.groups||[],groups)});
   }
   const frame=groupFrames[cursor];
   stanceGroups=frame.groups;
   groupChanges=frame.changes;
   for(const group of stanceGroups)for(const member of group.members){
     if(!memberships.has(member))memberships.set(member,[]);
     memberships.get(member).push(group);
   }
   if(!stanceGroups.some(group=>group.id===focusGroupId))focusGroupId=null;
   return frame.positions;
 }
 function renderGroupControls(activeGroup){
   $('#stance-group-controls').hidden=!grouped;
   const evidenceControl=$('#group-evidence-only');
   if(!activeGroup)evidenceOnly=true;
   evidenceControl.disabled=!activeGroup;
   evidenceControl.checked=Boolean(activeGroup)&&evidenceOnly;
   if(!grouped){
     hoveredGroupControl=null;
     keyboardGroupControl=null;
     return;
   }
   const overlapping=[...memberships.values()].filter(value=>value.length>1).length;
   const changes=[];
   if(groupChanges?.joined.size)changes.push(`${groupChanges.joined.size} 人新增归属`);
   if(groupChanges?.left.size)changes.push(`${groupChanges.left.size} 人失去既有归属`);
   $('#stance-group-summary').textContent=stanceGroups.length?
     [`${stanceGroups.length} 个群组`,overlapping?`${overlapping} 人跨群组`:'',...changes].filter(Boolean).join(' · '):
     ['暂无共同立场群组',...changes].join(' · ');
   d3.selectAll('.stance-group-category').each(function(){
     const layer=this.dataset.stanceLayer;
     const mixedLabel=layer==='support'?'兼有怀疑':'兼有支持';
     const entries=stanceGroups.flatMap(group=>{
       const targets=group.reasons.filter(reason=>reason.layer===layer).map(reason=>`${seat(reason.target)}号`);
       return targets.length?[{group,targets,mixed:targets.length<group.reasons.length}]:[];
     });
     const category=d3.select(this);
     category.select('.stance-group-count').text(`${entries.length} 组`);
     category.select('.stance-group-empty').property('hidden',entries.length>0)
       .text(visible[layer]?'暂无群组':'图层已关闭');
     category.select('.stance-group-list').selectAll('button').data(entries,d=>d.group.id).join('button')
       .attr('type','button').attr('class','stance-group-button')
       .attr('data-group-id',({group})=>group.id)
       .attr('aria-pressed',({group})=>String(group.id===focusGroupId))
       .attr('aria-label',({group})=>`${groupLabel(group)}，${group.members.length} 人`)
       .text(({group,targets,mixed})=>`${targets.join('、')} · ${group.members.length} 人${mixed?' · '+mixedLabel:''}`)
       .call(bindGroupPreview)
       .on('click',(_,d)=>chooseGroup(d.group.id,{scrollToEvidence:false}));
   });
 }
 function bindGroupPreview(controls){
   controls.on('pointerenter',event=>{
     if(event.pointerType==='touch')return;
     hoveredGroupControl=event.currentTarget;
     styleGroupPreview();
   }).on('pointerleave',event=>{
     if(hoveredGroupControl!==event.currentTarget)return;
     hoveredGroupControl=null;
     styleGroupPreview();
   }).on('focus',event=>{
     if(!event.currentTarget.matches(':focus-visible'))return;
     keyboardGroupControl=event.currentTarget;
     styleGroupPreview();
   }).on('blur',event=>{
     if(keyboardGroupControl!==event.currentTarget)return;
     keyboardGroupControl=null;
     styleGroupPreview();
   });
 }
 function styleGroupPreview(hulls=groupLayer.selectAll('path.stance-boundary').data(stanceGroups,g=>g.id)){
   const control=[hoveredGroupControl,keyboardGroupControl].find(item=>item?.isConnected);
   const previewId=control?.getAttribute('data-group-id');
   groupLayer.classed('has-outline-preview',Boolean(previewId));
   hulls.classed('is-outline-preview',g=>g.id===previewId);
   const buttons=d3.selectAll('.stance-group-list .stance-group-button')
     .classed('is-group-preview',({group})=>group.id===previewId);
   // Keep the hovered outline under the pointer in its existing hit order.
   if(control?.matches('path.stance-boundary')){
     const button=buttons.filter(({group})=>group.id===previewId).node();
     const list=button?.closest('.stance-group-categories');
     if(list&&list.scrollHeight>list.clientHeight){
       const row=button.getBoundingClientRect(), bounds=list.getBoundingClientRect();
       if(row.top<bounds.top)list.scrollTop+=row.top-bounds.top;
       else if(row.bottom>bounds.bottom)list.scrollTop+=row.bottom-bounds.bottom;
     }
     return;
   }
   hulls.order();
   hulls.filter(g=>g.id===focusGroupId).raise();
   if(previewId)hulls.filter(g=>g.id===previewId).raise();
 }
 function keyActivate(event,fn){if(event.key==='Enter'||event.key===' '){event.preventDefault();fn();}}
 function curve(edge){
   const a=nodePosition.get(edge.source),b=nodePosition.get(edge.target),dx=b.x-a.x,dy=b.y-a.y,length=Math.hypot(dx,dy)||1,ux=dx/length,uy=dy/length;
   const layerOffset={support:-12,suspect:6,vote:25}[edge.layer];
   const bow=Math.min(90,length*.15)+layerOffset;
   const x1=a.x+ux*28,y1=a.y+uy*28,x2=b.x-ux*30,y2=b.y-uy*30;
   const cx=(a.x+b.x)/2-uy*bow,cy=(a.y+b.y)/2+ux*bow;
   return `M${x1},${y1}Q${cx},${cy} ${x2},${y2}`;
 }
 function renderGraph(){
   const targetPositions=updateGroups();
   const activeGroup=stanceGroups.find(group=>group.id===focusGroupId);
   renderGroupControls(activeGroup);
   orbit.attr('visibility',grouped?'hidden':'visible');
   $('#network-description').textContent=grouped?
     '玩家按共同公开立场聚拢。群组轮廓和右侧群组按钮可互相预览，点击可查看成员和证据。':
     '玩家按座位号顺时针排列。选择玩家可以聚焦关系，选择连线可以查看原话。';
   const evidenceIds=groupEvidenceIds(activeGroup);
   const isGroupEvidence=edge=>evidenceIds.has(edge.id);
   graph.classed('is-group-focused',Boolean(activeGroup));
   const hulls=groupLayer.selectAll('path.stance-boundary').data(stanceGroups,g=>g.id).join('path')
     .attr('class',g=>{
       const firstLayer=g.reasons[0].layer;
       const tone=g.reasons.every(reason=>reason.layer===firstLayer)?firstLayer:'mixed';
       return `stance-boundary ${tone}`+(g.id===focusGroupId?' is-active':'')+
         (groupChanges?.changedGroupIds.has(g.id)?' has-changed':'')+(activeGroup&&g!==activeGroup?' is-muted':'');
     })
     .attr('role','button').attr('tabindex',0).attr('data-group-id',g=>g.id).attr('aria-pressed',g=>String(g.id===focusGroupId))
     .attr('aria-label',g=>`${groupLabel(g)}，${g.members.length}人，查看群组证据`)
     .call(bindGroupPreview)
     .on('click',(event,g)=>{event.stopPropagation();chooseGroup(g.id);})
     .on('keydown',(event,g)=>keyActivate(event,()=>chooseGroup(g.id)));
   styleGroupPreview(hulls);
   const edges=shownEdges();
   const groups=edgeLayer.selectAll('g.edge').data(edges,e=>e.id).join(enter=>{
     const g=enter.append('g').attr('class','edge');
     g.append('path').attr('class','edge-visual');
     g.append('path').attr('class','edge-hit').attr('role','button')
       .on('click',(event,e)=>{event.stopPropagation();chooseEdge(e);})
       .on('keydown',(event,e)=>keyActivate(event,()=>chooseEdge(e)))
       .on('pointerenter',function(){d3.select(this.parentNode).select('.edge-visual').attr('opacity',1).attr('stroke-width',3);})
       .on('pointerleave',()=>styleEdges());
     g.append('title');return g;
   });
   groups.classed('is-stance-evidence',isGroupEvidence);
   groups.filter(isGroupEvidence).raise();
   groups.select('.edge-visual').attr('stroke',e=>colors[e.layer]).attr('stroke-dasharray',e=>e.layer==='suspect'?'6 5':e.layer==='vote'?'1 5':null).attr('marker-end',e=>'url(#arrow-'+e.layer+')');
   groups.select('.edge-hit').attr('tabindex',e=>isGroupEvidence(e)||(focus&&relevant(e))?0:-1).attr('aria-label',e=>`${seat(e.source)}号${words[e.layer]}${seat(e.target)}号，${e.timestamp}，查看原话`);
   groups.select('title').text(e=>`${name(e.source)} ${words[e.layer]} ${name(e.target)}\n${e.timestamp}：${quote(e)}`);
   const nodes=nodeLayer.selectAll('g.node').data(data.players,p=>p.player_id).join(enter=>{
     const g=enter.append('g').attr('class','node').attr('role','button').attr('tabindex',0)
       .on('click',(event,p)=>{event.stopPropagation();choosePlayer(p.player_id);})
       .on('keydown',(event,p)=>keyActivate(event,()=>choosePlayer(p.player_id)));
     g.append('circle').attr('class','seat-disc').attr('r',24);
     g.append('text').attr('class','seat-number').text(p=>p.seat);
     g.append('text').attr('class','player-name');g.append('text').attr('class','role-label');g.append('text').attr('class','campaign-label');
     const camp=g.append('g').attr('class','stance-camp-tag').attr('transform','translate(19,-18)').attr('aria-hidden','true');
     camp.append('circle').attr('r',10);
     camp.append('text');
     const out=g.append('g').attr('class','out-indicator').attr('transform','translate(18,18)');
     out.append('circle').attr('class','out-mark').attr('r',7);out.append('path').attr('class','out-cross').attr('d','M-2.5,-2.5 L2.5,2.5 M-2.5,2.5 L2.5,-2.5');
     g.append('title');return g;
   });
   const isSpeaking=p=>p.player_id===current.frame.speaker_id;
   nodes.classed('selected',p=>p.player_id===focus).classed('is-out',p=>current.out.has(p.player_id))
     .classed('is-speaking',isSpeaking)
     .classed('no-stance-group',p=>grouped&&!memberships.has(p.player_id))
     .classed('stance-member',p=>Boolean(activeGroup?.members.includes(p.player_id)))
     .classed('stance-joined',p=>Boolean(groupChanges?.joined.has(p.player_id)))
     .classed('stance-left',p=>Boolean(groupChanges?.left.has(p.player_id)))
     .attr('aria-pressed',p=>String(p.player_id===focus))
     .attr('aria-label',p=>name(p.player_id)+(isSpeaking(p)?'，当前发言':'')+(campaignLabel(p.player_id)?'，'+campaignLabel(p.player_id):'')+
       (current.out.has(p.player_id)?'，已出局':'')+(grouped?`，${memberships.get(p.player_id)?.length||0}个群组`:'')+
       (reveal?'，'+E.roleLabel(p,true):'')+'，聚焦关系');
   nodes.select('.out-indicator').attr('visibility',p=>current.out.has(p.player_id)?'visible':'hidden');
   nodes.select('.player-name').attr('x',p=>labelPosition(p).x).attr('y',p=>labelPosition(p).y).attr('text-anchor',p=>labelPosition(p).anchor).text(p=>p.display_name);
   nodes.select('.role-label').attr('x',p=>labelPosition(p).x).attr('y',p=>labelPosition(p).y+(labelPosition(p).y>20&&campaignLabel(p.player_id)?35:15)).attr('text-anchor',p=>labelPosition(p).anchor).text(p=>E.roleLabel(p,reveal&&!grouped));
   nodes.select('.campaign-label').attr('x',p=>labelPosition(p).x).attr('y',p=>grouped?-36:labelPosition(p).y+(labelPosition(p).y>20?19:-20)).attr('text-anchor',p=>labelPosition(p).anchor).text(p=>campaignLabel(p.player_id));
   const campTags=nodes.select('.stance-camp-tag').attr('visibility',grouped&&reveal?'visible':'hidden')
     .attr('class',p=>`stance-camp-tag ${campCode(p)}${p.camp_status==='confirmed'?' confirmed':''}`);
   campTags.select('text').text(p=>grouped&&reveal?({good:'好',wolf:'狼',unknown:'?'})[campCode(p)]:'');
   nodes.select('title').text(p=>name(p.player_id)+(isSpeaking(p)?' · 当前发言':'')+(campaignLabel(p.player_id)?' · '+campaignLabel(p.player_id):'')+(current.out.has(p.player_id)?' · 已出局':'')+(reveal?'\n'+E.roleLabel(p,true):''));
   center.select('.center-label').text(`第 ${current.day} 天`);
   center.select('.center-subtitle').text(`${12-current.out.size} 人在场`);
   const hasVisibleEdges=edges.some(relevant);
   center.attr('visibility',hasVisibleEdges&&!grouped?'visible':'hidden');
   $('#graph-empty').hidden=hasVisibleEdges;
   const noDiscussion=data.lifecycle_mode==='events'&&!frames.some(f=>Number(f.day)===current.day&&['campaign','discussion'].includes(f.phase)&&f.speaker_id);
   if(!$('#graph-empty').hidden)$('#graph-empty .graph-empty-title').textContent=noDiscussion?'本日没有公开讨论':focus?`${seat(focus)}号当前没有可见连线`:'当前没有可见连线';
   $('#graph-empty .graph-empty-hint').textContent=noDiscussion?'仅记录夜间或终局事件，没有身份立场观测。':'打开关系图层，或拖动时间线查看其他发言。';
   $('#clear-focus').hidden=!focus&&!activeGroup;
   $('#clear-focus').textContent=activeGroup?'取消群组聚焦':'显示所有玩家';
   $('#focus-summary').textContent=activeGroup?`${groupLabel(activeGroup)} · ${activeGroup.members.length} 位成员${evidenceOnly?` · ${evidenceIds.size} 条证据线`:''}`:
     focus?`${name(focus)} · ${edges.filter(relevant).length} 条可见关系`:
     grouped?'悬停右侧原话或关系条目预览连线':'点击玩家聚焦，点击连线查看原话';
   styleEdges();
   moveGraph(targetPositions,nodes,groups,hulls);
 }
 function labelPosition(p){
   if(grouped)return {x:0,y:41,anchor:'middle'};
   const a=basePositions.get(p.player_id).angle,c=Math.cos(a),s=Math.sin(a);
   return {x:c*42,y:s*40+(s>-.2?4:0),anchor:Math.abs(c)<.1?'middle':c>0?'start':'end'};
 }
 function moveGraph(target,nodes,edges,hulls){
   layoutAnimation?.stop();
   const paint=positions=>{
     nodePosition=positions;
     nodes.attr('transform',p=>{
       const {x,y}=positions.get(p.player_id);
       return `translate(${x},${y})`;
     });
     edges.selectAll('path').attr('d',curve);
     hulls.attr('d',group=>window.StanceLayout.hullPath(group.members,positions));
   };
   const source=nodePosition;
   const moving=[...target].some(([id,end])=>{
     const start=source.get(id);
     return start&&(Math.abs(start.x-end.x)>.5||Math.abs(start.y-end.y)>.5);
   });
   if(!moving||reducedMotion.matches){paint(target);return;}
   paint(source);
   layoutAnimation=d3.timer(elapsed=>{
     if(elapsed>=195){paint(target);layoutAnimation.stop();return;}
     const t=d3.easeCubicOut(elapsed/195);
     paint(new Map([...target].map(([id,end])=>{
       const start=source.get(id)||end;
       return [id,{x:start.x+(end.x-start.x)*t,y:start.y+(end.y-start.y)*t}];
     })));
   });
 }
 function styleEdges(){
   const displayed=new Set(graphDisplayEdges().map(edge=>edge.id));
   edgeLayer.selectAll('g.edge')
     .attr('display',edge=>displayed.has(edge.id)?null:'none')
     .classed('is-edge-preview',edge=>Boolean(edgePreview?.has(edge.id)))
     .select('.edge-visual')
     .attr('opacity',edge=>{
       if (selectedEdge) return edge.id === selectedEdge ? 1 : .075;
       if (focus) return relevant(edge) ? .9 : .045;
       if (edge.layer === 'vote') return .73;
       return grouped ? .2 : .43;
     })
     .attr('stroke-width',edge=>{
       if (edge.id === selectedEdge) return 3;
       if (focus && relevant(edge)) return 2.1;
       const isRecent = edge.utterance_id === current.frame.utterance_id;
       if (grouped && edge.layer !== 'vote') return isRecent ? 1.45 : 1.05;
       if (isRecent) return 2.2;
       return edge.layer === 'vote' ? 1.8 : 1.3;
     });
 }
 function speakerCard(id,meta){
   const p=playerById.get(id),card=el('div','speaker-card');
   const circle=el(p?'button':'span','mini-seat',p?p.seat:'·');
   if(p){circle.setAttribute('aria-label',`聚焦${name(id)}`);circle.addEventListener('click',()=>choosePlayer(id));}
   card.append(circle);const detail=el('div','speaker-meta');detail.append(el('strong','',p?name(id):meta||'主持'));
   if(p&&reveal)detail.append(el('span','role-info',E.roleLabel(p,true)));
   if(meta&&p)detail.append(el('p','',meta));card.append(detail);return card;
 }
 function sourceInfo(edge){
   const line=el('div','source-info');line.append(el('span','',edge.utterance_id));
   const jump=el('button','text-button',`跳到 ${edge.timestamp}`);jump.addEventListener('click',()=>{selectedEdge=null;seek(frameIndex.get(edge.utterance_id));});line.append(jump);return line;
 }
 function jumpEvidence(event,label){
   const f=data.utterances.find(u=>u.utterance_id===event.utterance_id),index=frameIndex.get(event.utterance_id);
   const button=el('button','text-button',label||`${f?.timestamp||event.timestamp} 原话`);button.disabled=index===undefined;
   button.title=event.evidence_quote;
   button.addEventListener('click',()=>{
     focus=null;
     if(event.event_type==='sheriff_elected')focusGroupId=null;
     seek(index);
   });
   return button;
 }
 function renderCampaign(){
   const e=current.election,content=$('#campaign-content');content.replaceChildren();
   const winnerVotes=e.votes.filter(v=>v.action==='vote'&&Number(v.is_valid)===1&&v.target===e.winner).length;
   $('#campaign-summary').textContent=e.winner?`${e.candidates.length}人参选 · ${e.withdrawn.length}人退水 · ${seat(e.winner)}号当选（${winnerVotes}票）`:e.candidates.length?`${e.candidates.length}人参选 · 已退水 ${e.withdrawn.length}人`:'尚未开始';
   if(!e.registration){content.append(el('p','empty-note','回放尚未到报名阶段。'));return;}
   const row=(label)=>{const r=el('div','campaign-row');r.append(el('span','campaign-row-label',label));content.append(r);return r;};
   function playerButton(id){const b=el('button','campaign-player',`${seat(id)}号 ${playerById.get(id).display_name}`);b.addEventListener('click',()=>choosePlayer(id));return b;}
   const candidates=row('参选');for(const id of e.candidates)candidates.append(playerButton(id));candidates.append(jumpEvidence(e.registration));
   const withdrawn=row('退水');
   for(const event of [...e.withdrawals].sort((a,b)=>frameOrder.get(a.utterance_id)-frameOrder.get(b.utterance_id))){const f=frames[frameIndex.get(event.utterance_id)];withdrawn.append(jumpEvidence(event,`${seat(event.actor)}号 · ${f.timestamp}`));}
   if(!e.withdrawals.length)withdrawn.append(el('span','campaign-muted','尚未观察到明确退水'));
   if(e.winner){
     const votes=row('选警票');
     for(const id of e.remaining){const voters=e.votes.filter(v=>v.action==='vote'&&Number(v.is_valid)===1&&v.target===id).map(v=>seat(v.voter));
       const result=el('span','campaign-result'+(id===e.winner?' elected':''));result.append(playerButton(id),el('strong','',`${voters.length}票`),el('span','campaign-muted',voters.length?`← ${voters.join('、')}号`:'无人投给'));votes.append(result);
     }
     const abstain=e.votes.filter(v=>v.action==='abstain').map(v=>seat(v.voter));
     if(abstain.length)votes.append(el('span','campaign-muted',`${abstain.join('、')}号弃票`));
     votes.append(jumpEvidence(e.elected));
     content.append(el('p','campaign-note','选警票与身份支持分别记录。参选、退水及投票资格均按本局记录；点击时间核对原话。'));
   }else content.append(el('p','campaign-note','只展示当前已公开的信息；退水名单随发言更新。'));
   if(e.winner&&e.badgeEvent?.event_type!=='sheriff_elected'){const r=row('警徽');r.append(el('span','',e.sheriff?`现任警长：${name(e.sheriff)}`:'警徽已作废'),jumpEvidence(e.badgeEvent));}
   if(e.nomination){const r=row('本日归票');r.append(el('span','',`${seat(e.nomination.actor)}号警长 → ${seat(e.nomination.target)}号`),jumpEvidence(e.nomination));}
 }
 function listEdges(parent,edges,title){
   const heading=el('div','section-label',title);heading.append(el('span','',`${edges.length} 条`));parent.append(heading);
   if(!edges.length){parent.append(el('p','empty-note','当前没有符合条件的关系。可打开其他图层，或查看另一段发言。'));return;}
   const list=el('div','evidence-list');
   for(const edge of edges){
     const button=el('button','evidence-item '+edge.layer);const line=el('span','edge-title');
     line.append(el('span','',`${seat(edge.source)}号`),el('span','edge-verb',words[edge.layer]),el('span','',`${seat(edge.target)}号`),el('time','',edge.timestamp));
     button.append(line,el('small','',quote(edge)));
     bindEdgePreview(button,[edge]);
     button.addEventListener('click',()=>chooseEdge(edge));
     list.append(button);
   }parent.append(list);
 }
 function renderInspector(){
   const content=$('#inspector-content');content.replaceChildren();
   const edge=selectedEdge?shownEdges().find(e=>e.id===selectedEdge):null;
   const group=stanceGroups.find(item=>item.id===focusGroupId);
   $('#clear-edge').hidden=!edge&&!group;
   if(group){
     $('#inspector-title').textContent='群组证据';
     content.append(el('strong','',groupLabel(group)));
     const members=el('div','stance-members');
     for(const id of group.members){
       const player=playerById.get(id);
       const button=el('button','stance-group-button',name(id));
       button.type='button';
       button.addEventListener('click',()=>choosePlayer(id));
       members.append(button);
       if(reveal)button.append(el('small','',E.roleLabel(player,true)));
     }
     content.append(members);
     for(const reason of group.reasons)listEdges(content,reason.edges,reasonLabel(reason)+' · '+playerById.get(reason.target).display_name);
   }else if(edge){
     $('#inspector-title').textContent='关系证据';
     content.append(el('div','edge-kind '+edge.layer,words[edge.layer]+(edge.layer==='vote'?` · ${current.ballot==='sheriff'?'选警票':'放逐票'}`:' · 公开身份立场')));
     content.append(speakerCard(edge.source,`${words[edge.layer]} ${name(edge.target)}`));
     content.append(el('div','quote',quote(edge)),sourceInfo(edge));
     if(Number(edge.event.needs_review))content.append(el('div','notice',edge.event.notes||'这条记录存在指代或转写问题，建议结合原视频核查。'));
     if(edge.layer!=='vote')content.append(el('p','inspector-caption','这条连线表示玩家当时公开表达的立场，不能直接解释为真实内心，也不会因赛后身份而更改。'));
   }else if(focus){
     $('#inspector-title').textContent='玩家关系';
     content.append(speakerCard(focus,current.out.has(focus)?'当前已出局，座位仍保留':'当前仍在场'));
     if(grouped){
       const ownGroups=memberships.get(focus)||[];
       if(ownGroups.length){
         const buttons=el('div','stance-members');
         for(const item of ownGroups){
           const b=el('button','stance-group-button',groupLabel(item));
           b.type='button';b.addEventListener('click',()=>chooseGroup(item.id));buttons.append(b);
         }
         content.append(el('div','section-label',`当前属于 ${ownGroups.length} 个群组`),buttons);
       }
     }
     if(current.election.candidates.includes(focus)){
       const e=current.election,withdrawal=e.withdrawals.find(k=>k.actor===focus),r=el('div','player-election');
       r.append(el('strong','',focus===e.winner?'警长竞选 · 当选警长':withdrawal?'警长竞选 · 已退水':e.winner?'警长竞选 · 最终候选':'警长竞选 · 参选'));
       r.append(jumpEvidence(focus===e.winner?e.elected:withdrawal||e.registration));content.append(r);
     }
     if(!reveal)content.append(el('p','player-overview','身份信息已隐藏。需要赛后比较时，可开启右上方的赛后视角。'));
     const edges=shownEdges().filter(relevant);
     listEdges(content,edges.filter(e=>e.source===focus),'发出的关系');
     listEdges(content,edges.filter(e=>e.target===focus),'收到的关系');
   }else{
     $('#inspector-title').textContent='当前发言';
     const f=current.frame;
     const now=shownEdges().filter(e=>e.utterance_id===f.utterance_id);
     content.append(speakerCard(f.speaker_id,`${f.timestamp} · ${phases[f.phase]||'公开发言'}`));
     if(!f.speaker_id)content.append(el('p','source-info',`${f.timestamp} · ${f.speaker_kind==='host'?'主持播报':'说话人未确认'}`));
     const speech=el('div','quote compact',E.quoteForDisplay(f.raw_text,f.utterance_id,reveal,data));
     if(grouped&&now.length){
       speech.tabIndex=0;
       bindEdgePreview(speech,now);
     }
     content.append(speech);
     const si=el('div','source-info',`${f.utterance_id} · 原稿第 ${f.source_line_start} 行`);content.append(si);
     if(f.phase==='last_words')content.append(el('p','notice','遗言可阅读，但不更新此前投票前的关系快照。'));
     if(now.length)listEdges(content,now,'本段形成的可见关系');
     else content.append(el('p','empty-note',f.phase==='night_result'?'新白天开始，关系已重置。':'本段未形成新的可见连线。下方保留当日此前的最新明确立场。'));
     const recent=shownEdges().filter(e=>e.utterance_id!==f.utterance_id).sort((a,b)=>frameOrder.get(b.utterance_id)-frameOrder.get(a.utterance_id)).slice(0,6);
     if(recent.length)listEdges(content,recent,'最近形成的关系');
   }
   if(frameBallot())for(const note of current.notices)content.append(el('p','notice',note));
 }
 const activity=d3.select('#activity'),scale=d3.scaleLinear().range([8,1192]);
 const cursorLine=activity.append('line').attr('y1',0).attr('y2',43).attr('stroke','var(--primary)').attr('stroke-width',1.6);
 function rebuildTimeline(){
 scale.domain([0,Math.max(1,frames.length-1)]);
 const segments=d3.groups(frames,f=>Number(f.day));
 activity.selectAll('rect.day-segment').data(segments).join('rect').attr('class','day-segment')
   .attr('x',g=>scale(frames.indexOf(g[1][0]))).attr('y',39)
   .attr('width',g=>Math.max(2,scale(frames.indexOf(g[1].at(-1)))-scale(frames.indexOf(g[1][0])))).attr('height',3).attr('rx',1.5).attr('fill','var(--line)');
 activity.selectAll('text.day-label').data(segments.filter(g=>g[1].length>2)).join('text').attr('class','day-label').attr('x',g=>scale(frames.indexOf(g[1][0]))).attr('y',53).attr('font-size',10).attr('fill','var(--muted)').text(g=>`第 ${g[0]} 天`);
 const counts=d3.rollup(data.relation_events.filter(r=>Number(r.main_eligible)===1),rs=>rs.length,r=>r.utterance_id);
 activity.selectAll('line.event-bar').data(frames).join('line').attr('class','event-bar').attr('x1',(f,i)=>scale(i)).attr('x2',(f,i)=>scale(i)).attr('y1',f=>34-Math.min(28,(counts.get(f.utterance_id)||0)*2+3)).attr('y2',34).attr('stroke',f=>f.phase.includes('ballot')?'var(--vote)':'var(--line)').attr('stroke-width',4).attr('stroke-linecap','round');
 cursorLine.raise();
 $('#timeline').max=frames.length-1;
 const controls=$('#day-buttons');controls.replaceChildren(el('span','','每日快照'));
 for(const [day] of segments){const button=el('button','day-button',`第 ${day} 天`);button.dataset.day=day;button.addEventListener('click',()=>seek(E.snapshotIndex(frames,day,data)));controls.append(button);}
 $('#end-time').textContent='/ '+frames.at(-1).timestamp;
 for(const [id,type] of [['jump-campaign','sheriff_candidates'],['jump-election','sheriff_elected']]){
   const event=data.key_events.find(k=>k.event_type===type),button=$('#'+id);button.disabled=!event;
   button.querySelector('time').textContent=event?.timestamp||'未记录';button.dataset.utterance=event?.utterance_id||'';
 }
 }
 activity.on('click',event=>{const [x]=d3.pointer(event,activity.node());seek(Math.round(scale.invert(x)));});
 function render(){
   edgePreview=null;
   current=E.stateAt(data,frames,cursor);
   if(selectedEdge&&!shownEdges().some(e=>e.id===selectedEdge))selectedEdge=null;
   $('#day-heading').textContent=`第 ${current.day} 天`;
   const snapshot=cursor===E.snapshotIndex(frames,current.day,data);
   $('#phase-label').textContent=snapshot?(current.frame.phase==='night_result'?'当日结果快照':'每日快照'):phases[current.frame.phase]||'公开发言';
   const ballot=frameBallot();
   const voteLabel={sheriff:'选警票',exile:'放逐票'}[ballot];
   const stanceCaption=data.lifecycle_mode==='events'?'当前在场玩家的最新明确立场，出局状态随公开事件更新。':'累积至当前发言，保留当天每对玩家的最后明确立场。';
   $('#graph-caption').textContent=voteLabel?`公开立场与${voteLabel}分别呈现，箭头指向对应玩家。`:stanceCaption;
   for(const layer of Object.keys(visible)){
     $('#'+layer+'-count').textContent=layer==='vote'&&!ballot?0:current.edges.filter(edge=>edge.layer===layer).length;
   }
   $('#vote-label').textContent=voteLabel||'投票';
   $('#frame-position').textContent=`${cursor+1} / ${frames.length} 段`;
   $('#current-time').textContent=current.frame.timestamp;
   $('#timeline').value=cursor;
   $('#timeline').setAttribute('aria-valuetext',`第${current.day}天，${current.frame.timestamp}，${phases[current.frame.phase]||'发言'}，第${cursor+1}段`);
   $('#previous').disabled=cursor===0;$('#next').disabled=cursor===frames.length-1;
   document.querySelectorAll('.day-button').forEach(b=>{b.classList.toggle('active',Number(b.dataset.day)===current.day);b.setAttribute('aria-pressed',String(Number(b.dataset.day)===current.day));});
   cursorLine.attr('x1',scale(cursor)).attr('x2',scale(cursor));
   renderCampaign();renderGraph();renderInspector();
 }
 function pause(){playing=false;clearTimeout(timer);timer=null;$('#play span').textContent='播放';$('#play use').setAttribute('href','#i-play');$('#play').setAttribute('aria-label','播放后续发言');}
 function schedule(){clearTimeout(timer);if(!playing)return;timer=setTimeout(()=>{if(cursor>=frames.length-1){pause();toast('已到本局结束');return;}cursor++;selectedEdge=null;render();schedule();},1700/Number($('#speed').value));}
 function start(){if(cursor===frames.length-1)cursor=0;playing=true;$('#play span').textContent='暂停';$('#play use').setAttribute('href','#i-pause');$('#play').setAttribute('aria-label','暂停回放');render();schedule();}
 function seek(index){pause();cursor=Math.max(0,Math.min(frames.length-1,Math.round(Number(index)||0)));selectedEdge=null;render();}
 $('#play').addEventListener('click',()=>playing?pause():start());
 $('#previous').addEventListener('click',()=>seek(cursor-1));$('#next').addEventListener('click',()=>seek(cursor+1));
 $('#timeline').addEventListener('input',event=>seek(event.target.value));
 for(const id of ['jump-campaign','jump-election'])$('#'+id).addEventListener('click',event=>{
   focus=null;
   if(id==='jump-election')focusGroupId=null;
   $('#campaign-details').open=true;
   seek(frameIndex.get(event.currentTarget.dataset.utterance));
 });
 $('#speed').addEventListener('change',schedule);
 $('#restart').addEventListener('click',()=>{pause();cursor=0;selectedEdge=null;focus=null;start();});
 for(const layer of Object.keys(visible))$('#layer-'+layer).addEventListener('change',event=>{
   visible[layer]=event.target.checked;
   if(layer!=='vote')groupFrames=[];
   render();
 });
 $('#group-layout').addEventListener('change',event=>{
   grouped=event.target.checked;
   if(!grouped)focusGroupId=null;
   render();
 });
 $('#group-evidence-only').addEventListener('change',event=>{
   evidenceOnly=event.target.checked;
   render();
 });
 $('#reveal-roles').addEventListener('change',event=>{reveal=event.target.checked;render();});
 $('#clear-focus').addEventListener('click',()=>{focus=null;selectedEdge=null;focusGroupId=null;render();});
 $('#clear-edge').addEventListener('click',()=>{focus=null;selectedEdge=null;focusGroupId=null;render();});
 $('#reset-view').addEventListener('click',()=>{svg.call(zoom.transform,d3.zoomIdentity);});
 svg.on('click.clear',event=>{if(event.target===svg.node()){focus=null;selectedEdge=null;focusGroupId=null;render();}});
 document.addEventListener('keydown',event=>{
   if(view!=='replay'||event.target.closest('input,select,textarea,button,summary,[role="button"],dialog')||$('#method-dialog').open)return;
   if(event.key===' '){event.preventDefault();playing?pause():start();}
   if(event.key==='ArrowLeft'){event.preventDefault();seek(cursor-1);}
   if(event.key==='ArrowRight'){event.preventDefault();seek(cursor+1);}
   if(event.key==='Escape'){focus=null;selectedEdge=null;focusGroupId=null;render();}
 });
 const dialog=$('#method-dialog');$('#method-button').addEventListener('click',()=>dialog.showModal());$('#close-method').addEventListener('click',()=>dialog.close());dialog.addEventListener('click',event=>{if(event.target===dialog){const r=dialog.getBoundingClientRect();if(event.clientX<r.left||event.clientX>r.right||event.clientY<r.top||event.clientY>r.bottom)dialog.close();}});
 function download(name,content,type){const url=URL.createObjectURL(new Blob([content],{type}));const a=el('a');a.href=url;a.download=name;document.body.append(a);a.click();a.remove();setTimeout(()=>URL.revokeObjectURL(url),2000);}
 $('#export-svg').addEventListener('click',()=>{
   const clone=svg.node().cloneNode(true);clone.setAttribute('xmlns','http://www.w3.org/2000/svg');clone.setAttribute('width','860');clone.setAttribute('height','740');
   const style=document.createElementNS('http://www.w3.org/2000/svg','style');
   style.textContent=':root{'+Array.from(['--bg','--ink','--muted','--primary','--support','--suspect','--vote','--line','--subtle','--dead','--white','--focus']).map(k=>k+':'+getComputedStyle(document.documentElement).getPropertyValue(k)+';').join('')+'}'+Array.from(document.styleSheets).flatMap(s=>{try{return Array.from(s.cssRules).map(r=>r.cssText);}catch{return[];}}).join('\n');
   clone.insertBefore(style,clone.firstChild);clone.querySelectorAll('.edge[display="none"], .edge-hit').forEach(p=>p.remove());
   download(`${data.game_id||'H1'}_第${current.day}天_${current.frame.timestamp.replaceAll(':','-')}.svg`,new XMLSerializer().serializeToString(clone),'image/svg+xml;charset=utf-8');toast('已下载当前网络图');
 });
 $('#download-edges').addEventListener('click',()=>{
   const rows=[['game_id','day','timestamp','source','target','layer','evidence_id'],...graphDisplayEdges().filter(relevant).map(e=>[data.game_id||'H1',current.day,current.frame.timestamp,e.source,e.target,e.layer,e.event.event_id||e.event.vote_id])];
   download(`${data.game_id||'H1'}_第${current.day}天_当前边表.csv`,'\uFEFF'+rows.map(r=>r.map(v=>'"'+String(v).replaceAll('"','""')+'"').join(',')).join('\r\n'),'text/csv;charset=utf-8');toast('已下载当前可见关系');
 });
 const selector=$('#game-select');
 for(const game of games){const option=el('option','',game.title);option.value=game.game_id;selector.append(option);}
 function selectGame(id){
   const game=games.find(g=>g.game_id===id);if(!game)return;
   $('#return-dyads').hidden=true;
   pause();data=game.data;frames=E.buildFrames(data);playerById=new Map(data.players.map(p=>[p.player_id,p]));
   frameIndex=new Map(frames.map((f,i)=>[f.utterance_id,i]));frameOrder=new Map(data.utterances.map(u=>[u.utterance_id,Number(u.utterance_order)]));
   cursor=E.snapshotIndex(frames,1,data);focus=null;selectedEdge=null;reveal=false;$('#reveal-roles').checked=false;$('#campaign-details').open=false;
   selector.value=id;$('#game-tag').textContent=id;$('#game-meta').textContent=`${data.players.length} 位玩家 · ${new Set(frames.map(f=>Number(f.day))).size} 个白天`;
   updatePositions();svg.call(zoom.transform,d3.zoomIdentity);rebuildTimeline();render();
   if(view==='analysis')analysis.setGame(data,frames,current.day);
 }
 function showView(next){
   pause();view=next;
   $('#return-dyads').hidden=true;
   $('#analysis-view').hidden=next!=='analysis';
   $('#replay-view').hidden=next!=='replay';
   $('#comparison-view').hidden=next!=='comparison';
   for(const panel of ['replay','analysis','comparison']){
     $('#show-'+panel).setAttribute('aria-pressed',String(next===panel));
   }
   for(const item of [selector.closest('.game-picker'),$('#game-tag'),$('#game-meta')]){
     item.hidden=next==='comparison';
   }
 }
 function openReplay({index,playerId,evidence}){
   const evidenceIndex=evidence?frameIndex.get(evidence.utterance_id):undefined;
   const destination=evidenceIndex??index??cursor;
   focus=playerId||null;
   focusGroupId=null;
   if(playerId){
     for(const layer of ['support','suspect']){
       visible[layer]=true;
       $('#layer-'+layer).checked=true;
     }
     groupFrames=[];
   }
   showView('replay');
   seek(destination);
   if(evidence){
     const edge=current.edges.find(edge=>edge.utterance_id===evidence.utterance_id&&
       ((evidence.event?.event_id&&edge.event.event_id===evidence.event.event_id)||
        (evidence.vote_id&&edge.event.vote_id===evidence.vote_id)));
     if(edge){
       visible[edge.layer]=true;
       $('#layer-'+edge.layer).checked=true;
     if(edge.layer!=='vote')groupFrames=[];
       chooseEdge(edge);
     }
   }
   $('#inspector-title').focus();
   $('#inspector-title').scrollIntoView({block:'nearest'});
 }
 const analysis=window.AnalysisView.create({
   onDay(day){
     focus=null;
     seek(E.snapshotIndex(frames,day,data));
   },
   onReplay:openReplay,
   download,toast
 });
 function openAnalysis(){
   showView('analysis');
   analysis.setGame(data,frames,current.day);
   $('#analysis-title').focus();
 }
 const comparison=window.ComparisonView.create({
   games,
   onDay(id,day,index){
     if(selector.value!==id)selectGame(id);
     focus=null;
     seek(index??E.snapshotIndex(frames,day,data));
     openAnalysis();
   },
   onEvidence(id,evidence){
     if(selector.value!==id)selectGame(id);
     openReplay({evidence});
     $('#return-dyads').hidden=false;
   }
 });
 function openComparison(){
   showView('comparison');
   comparison.render();
   if(!comparison.restoreEvidenceFocus())$('#comparison-title').focus();
 }
 $('#show-analysis').addEventListener('click',openAnalysis);
 $('#show-comparison').addEventListener('click',openComparison);
 $('#return-dyads').addEventListener('click',openComparison);
 $('#show-replay').addEventListener('click',()=>{
   showView('replay');
   render();
 });
 selector.addEventListener('change',event=>selectGame(event.target.value));selectGame(games[0].game_id);
 const narrow=window.matchMedia('(max-width:800px)');
 const resizeCanvas=()=>svg.attr('viewBox',narrow.matches?'80 10 700 730':'0 0 860 740');
 narrow.addEventListener('change',resizeCanvas);resizeCanvas();
 if(window.location.hash==='#comparison'||window.location.hash==='#dyads')openComparison();
 if(window.location.hash==='#dyads')$('#comparison-dyads-title').focus();
})();
