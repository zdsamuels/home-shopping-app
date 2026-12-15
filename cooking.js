/* Local kitchen sessions. No remote service or background notification promises. */
(() => {
'use strict';
const $ = id => document.getElementById(id);
const esc = v => escapeHTML(String(v ?? ''));
const key = 'home-shopping-kitchen-v1';
let session = null, draft = null, wake = null, busy = false, editingFromKitchen = false;
const alertKey = 'home-shopping-cooking-alerts';
const modes = ['chime','voice','both','silent'];
let audio = null;
function alertMode(){try{const v=localStorage.getItem(alertKey);return modes.includes(v)?v:'both';}catch{return 'both';}}
function unlockAudio(){if(!['chime','both'].includes(alertMode()))return Promise.resolve();try{const C=window.AudioContext||window.webkitAudioContext;if(!C)return Promise.resolve();audio ||= new C();if(audio.state==='suspended')return audio.resume().catch(()=>{});}catch(e){console.warn(e);}}
function chime(){if(!audio||audio.state!=='running')return false;try{const start=audio.currentTime;[660,880,660].forEach((hz,i)=>{const osc=audio.createOscillator(),gain=audio.createGain(),t=start+i*.22;osc.frequency.value=hz;gain.gain.setValueAtTime(.001,t);gain.gain.exponentialRampToValueAtTime(.18,t+.025);gain.gain.exponentialRampToValueAtTime(.001,t+.19);osc.connect(gain);gain.connect(audio.destination);osc.start(t);osc.stop(t+.2);});return true;}catch(e){console.warn(e);return false;}}
function speak(text){try{if(!window.speechSynthesis||!window.SpeechSynthesisUtterance)return false;const u=new SpeechSynthesisUtterance(text);u.lang='en-US';window.speechSynthesis.speak(u);return true;}catch(e){console.warn(e);return false;}}
function alertText(text){const mode=alertMode();if(mode==='silent')return;const played=['both','chime'].includes(mode)&&chime();if(['both','voice'].includes(mode)){if(played)setTimeout(()=>speak(text),700);else speak(text);}}
function notifyTimers(timers){if(alertMode()==='silent')return;alertText(timers.map(t=>t.action || `Your ${t.name} timer is finished.`).join(' '));}
const uid = () => createId();
const clock = t => new Date(t).toLocaleTimeString([], {hour:'numeric',minute:'2-digit'});
const localDate = t => {const d=new Date(t); return new Date(t-d.getTimezoneOffset()*60000).toISOString().slice(0,16);};
const mins = v => v !== '' && v != null && Number.isFinite(Number(v)) && Number(v)>=0 && Number(v)<=1440 ? Number(v):null;
const content = () => $('kitchen-content');
const message = t => $('kitchen-message').textContent=t;
function load(){try { const s=JSON.parse(localStorage.getItem(key)||'null'); return s?.version===1 && Array.isArray(s.timers) && Array.isArray(s.tasks) ? s:null; } catch(e){return null;}}
function persist(next){if(!next.sessionId)next.sessionId=uid();localStorage.setItem(key,JSON.stringify(next));session=next;}
function open(){showScreen('kitchen');message('Keep the app open for alerts.');}
function list(v){return Array.isArray(v)?v.map(x=>typeof x==='string'?x:String(x?.text||x?.instruction||JSON.stringify(x))):String(v||'').split('\n').filter(Boolean);}
function defaultChoice(g){const ids=ingredientIds(g).filter(id=>itemFor(id));return ids.find(id=>inventoryFor(id)?.status==='good')||ids.find(id=>inventoryFor(id)?.status==='low')||ids[0]||'';}
function validStages(m){return Array.isArray(m?.stages)&&m.stages.length&&m.stages.every(x=>x&&mins(x.minutes)>0&&typeof x.action==='string')&&m.stages.reduce((n,x)=>n+Number(x.minutes),0)<=1440?m.stages.map(x=>({minutes:Number(x.minutes),action:x.action})):[];}
function rowTasks(r,at=null){
 const name=itemFor(r.itemId)?.name||r.label, result=[];
 const add=(label,minutes,extra={})=>{const t={id:uid(),label,at,minutes,done:false,...extra};result.push(t);if(at!==null)at+=minutes*60000;return t;};
 if(mins(r.prep)>0)add(name+': Prep / preheat',Number(r.prep),{phase:'prep'});
 const stages=validStages(itemFor(r.itemId)?.cookingMethods?.[r.methodIndex]);
 const staged=stages.length&&Math.abs(stages.reduce((n,x)=>n+x.minutes,0)-Number(r.cook))<1e-8&&(r.override==null||r.override==='');
 if(mins(r.cook)>0){if(staged){let prior=null;stages.forEach((st,i)=>{prior=add(`${name} · Stage ${i+1}`,st.minutes,{phase:'cook',action:st.action||(i<stages.length-1?name+': stage finished. Start the next stage when ready.':''),previousTaskId:prior?.id||null});});}else add(name,Number(r.cook),{phase:'cook'});}
 if(mins(r.rest)>0)add(name+': Rest / finish',Number(r.rest),{phase:'rest'});
 return result;
}
function taskTimer(t,s=session){return s.timers.find(x=>x.taskId===t.id);}
function taskReady(t,s=session,now=Date.now()){if(taskTimer(t,s)||t.done||t.completedTimer)return false;if(!t.previousTaskId)return true;const prev=s.tasks.find(x=>x.id===t.previousTaskId),timer=prev&&taskTimer(prev,s);return !!prev&&(prev.completedTimer===true||prev.done===true&&!timer||!!timer&&timer.paused===null&&remaining(timer,now)===0);}
function taskButton(t,i){return `<button class="secondary-button" data-start-task="${i}" ${taskReady(t)?'':'disabled'}>${taskTimer(t)?'Started':(t.done||t.completedTimer)?'Done':taskReady(t)?'Start timer':'Waiting for prior stage'}</button>`;}
function methodValues(row){const item=itemFor(row.itemId);const m=item?.cookingMethods?.[row.methodIndex];return {prep:row.prepOverride??m?.prepMinutes??'',cook:row.override??(validStages(m).length?validStages(m).reduce((n,x)=>n+x.minutes,0):m?.minMinutes??m?.maxMinutes??''),rest:row.restOverride??'0',notes:[m?.temperature,m?.notes].filter(Boolean).join(' · ')};}
function recipePlanRows(recipe){
 return (recipe.ingredients||[]).map(g=>{
   const row={label:g.allGroupId?(g.name||'Ingredient'):(g.groupName||g.importLabel||g.name||'Ingredient'),importLabel:g.importLabel||'',allGroupId:g.allGroupId||'',allGroupName:g.allGroupName||g.groupName||'Ingredients',ids:ingredientIds(g).filter(id=>itemFor(id)),itemId:defaultChoice(g),optional:!!g.optional,include:!g.optional,quantity:g.quantity||'',override:g.cookMinutes,prepOverride:g.prepMinutes,restOverride:g.restMinutes,untimed:!!g.untimed,methodIndex:0};
   return {...row,...methodValues(row)};
 });
}
function newPlan(id){
 session=load();if(session){if(!confirm('A cooking session already exists. Resume it instead of replacing it?'))return;open();renderSession();return;}
 const recipe=appRecipes.find(r=>r.id===id);if(!recipe)return;
 draft={recipeId:recipe.id,name:recipe.name,steps:list(recipe.instructions),equipment:list(recipe.equipment),rows:recipePlanRows(recipe),mode:'now',ready:localDate(Date.now()+3600000),buffer:'0',openGroups:new Set()};
 open();renderPlan();
}
function stockText(id){
 const item=itemFor(id);if(!item)return 'Unlinked ingredient';
 const q=quantityInfo(item),state=statusLabel(inventoryFor(id)?.status||'unknown');
 return [state,q?String(q.count)+' '+(q.unit||'units')+(q.kind==='spare'?' spare':''):'Quantity not tracked'].join(' · ');
}
function rowStock(r){
 const state=inventoryFor(r.itemId)?.status||'unknown';
 const style={good:'success-text',low:'warning-text',out:'danger-text'}[state]||'muted';
 const timing=r.untimed?'No timer':mins(r.cook)!==null?Number(r.cook)+' min cook':'No cooking time set';
 return `<span class="${style}">${esc(stockText(r.itemId))}</span> · ${esc(timing)}${r.quantity?' · Recipe: '+esc(r.quantity):''}`;
}
function rowHTML(r,i){
 const methods=itemFor(r.itemId)?.cookingMethods||[],name=r.importLabel&&r.ids.length<=1?r.importLabel:itemFor(r.itemId)?.name||r.label;
 return `<div class="kitchen-choice plan-row" data-row="${i}">
 <div class="plan-row-head"><strong>${esc(r.ids.length>1?r.label:name)}</strong>${r.optional?`<label class="kitchen-check"><input type="checkbox" data-kfield="include" ${r.include?'checked':''}> Include</label>`:''}</div>
 <label ${r.ids.length<=1?'hidden':''}><select aria-label="Choose ${esc(r.label)}" data-kfield="itemId">${r.ids.length?r.ids.map(id=>`<option value="${esc(id)}" ${id===r.itemId?'selected':''}>${esc(itemFor(id)?.name+' — '+stockText(id))}</option>`).join(''):'<option value="">Unlinked ingredient</option>'}</select></label>
 <p class="plan-stock" data-row-stock>${rowStock(r)}</p>
 <details class="compact-section kitchen-settings" ${r.expanded?'open':''}><summary>Cooking settings</summary>
 <label>Method<select data-kfield="methodIndex">${methods.length?methods.map((m,j)=>`<option value="${j}" ${j===r.methodIndex?'selected':''}>${esc(m.method)}</option>`).join(''):'<option value="0">Manual</option>'}</select></label>
 <label class="kitchen-check"><input type="checkbox" data-kfield="untimed" ${r.untimed?'checked':''}> No timer needed</label>
 <div class="kitchen-time-grid">${['prep','cook','rest'].map(k=>`<label>${{prep:'Prep',cook:'Cook',rest:'Rest'}[k]} (min)<input type="number" min="0" max="1440" step="any" data-kfield="${k}" value="${esc(r[k])}" placeholder="0 if none"></label>`).join('')}</div>
 ${r.notes?`<p class="recipe-text muted">${esc(r.notes)}</p>`:''}</details></div>`;
}
function planSections(rows){
 const result=[],byGroup=new Map();
 rows.forEach((r,i)=>{if(!r.allGroupId){result.push({rows:[{r,i}]});return;}let group=byGroup.get(r.allGroupId);if(!group){group={id:r.allGroupId,name:r.allGroupName,rows:[]};byGroup.set(r.allGroupId,group);result.push(group);}group.rows.push({r,i});});
 return result;
}
function groupStatus(group){
 const included=group.rows.filter(({r})=>r.include);
 const counts={good:0,low:0,out:0,unknown:0};
 included.forEach(({r})=>{const state=inventoryFor(r.itemId)?.status;counts[Object.hasOwn(counts,state)?state:'unknown']++;});
 return [counts.good?counts.good+' good':'',counts.low?counts.low+' low':'',counts.out?counts.out+' out':'',counts.unknown?counts.unknown+' not checked':'',!included.length?'None included':''].filter(Boolean).join(' · ');
}
function renderPlanRows(){
 return planSections(draft.rows).map(group=>{
  if(!group.id)return rowHTML(group.rows[0].r,group.rows[0].i);
  const attention=group.rows.some(({r})=>r.include&&!['good'].includes(inventoryFor(r.itemId)?.status));
  return `<details class="compact-section plan-group" data-plan-group="${esc(group.id)}" ${draft.openGroups.has(group.id)?'open':''}><summary>${esc(group.name||'Ingredients')} <span class="${attention?'warning-text':'muted'}" data-plan-group-status>${esc(groupStatus(group))}</span></summary>${group.rows.map(({r,i})=>rowHTML(r,i)).join('')}</details>`;
 }).join('');
}
function readPlan(){
 draft.openGroups=new Set([...content().querySelectorAll('[data-plan-group][open]')].map(el=>el.dataset.planGroup));
 draft.optionsOpen=!!$('kitchen-plan-options')?.open;
 for(const el of content().querySelectorAll('[data-row]'))draft.rows[Number(el.dataset.row)].expanded=el.querySelector('details').open;
 for(const el of content().querySelectorAll('[data-row] [data-kfield]')){const r=draft.rows[Number(el.closest('[data-row]').dataset.row)];const k=el.dataset.kfield;r[k]=el.type==='checkbox'?el.checked:k==='methodIndex'?Number(el.value):el.value;}
 for(const k of ['mode','ready','buffer'])draft[k]=$('kitchen-'+k).value;
}
function renderPlan(){
 draft.openGroups ||= new Set();
 content().innerHTML=`<h2>${esc(draft.name)}</h2>${renderPlanRows()}
 <button class="primary-button" id="kitchen-simple-start" ${draft.mode==='ready'?'hidden':''}>Cook Now</button>
 <details class="compact-section" id="kitchen-plan-options" ${draft.optionsOpen||draft.mode==='ready'?'open':''}><summary>More cooking options</summary>
 <button class="secondary-button" id="kitchen-extra">+ Additional dish or task</button><label>Start option<select id="kitchen-mode"><option value="now" ${draft.mode==='now'?'selected':''}>Start Cooking Now</option><option value="ready" ${draft.mode==='ready'?'selected':''}>Ready By</option></select></label>
 <label id="kitchen-ready-label" ${draft.mode==='now'?'hidden':''}>Desired serving date and time<input id="kitchen-ready" type="datetime-local" value="${esc(draft.ready)}"></label>
 <label>Extra time allowance (minutes)<input id="kitchen-buffer" type="number" min="0" max="1440" step="any" value="${esc(draft.buffer)}"></label>
 <button class="secondary-button" id="kitchen-preview">${draft.mode==='ready'?'Preview schedule':'Plan with timers'}</button>
 <button class="secondary-button" id="kitchen-edit-plan">Edit saved recipe</button></details><div id="kitchen-preview-result"></div>`;
}
function confirmMissingIngredients(){
 const missing=draft.rows.filter(r=>r.include&&!r.manual&&(!itemFor(r.itemId)||inventoryFor(r.itemId)?.status==='out'));
 if(!missing.length)return true;
 return confirm('Some selected ingredients are marked Out or are unlinked:\n'+missing.map(r=>itemFor(r.itemId)?.name||r.label).join(', ')+'\nContinue anyway?');
}
function calculate(rows,mode,ready,buffer,now){
 const chosen=rows.filter(r=>r.include);const timed=chosen.filter(r=>!r.untimed);const b=mins(buffer);if(b===null)throw Error('Enter a valid extra time allowance.');
 for(const r of timed)if(['prep','cook','rest'].some(k=>mins(r[k])===null))throw Error('Enter prep, cook and rest minutes (0 if none) for '+r.label+', or mark checklist only.');
 const longest=Math.max(0,...timed.map(r=>['prep','cook','rest'].reduce((a,k)=>a+Number(r[k]),0)));if(!longest)throw Error('Add at least one timed component or task.');
 const duration=(longest+b)*60000;const end=mode==='ready'?new Date(ready).getTime():now+duration;if(!Number.isFinite(end))throw Error('Choose a valid serving date and time.');const start=end-duration;if(mode==='ready'&&start<now-60000)throw Error('That serving time is too soon for the entered durations. Choose a later time.');
 const tasks=timed.flatMap(r=>rowTasks(r,end-b*60000-['prep','cook','rest'].reduce((a,k)=>a+Number(r[k]),0)*60000));
 return {version:1,recipeId:draft?.recipeId,name:draft?.name||'',start,end,duration,chosen:chosen.map(r=>({id:r.itemId,name:r.importLabel&&r.ids?.length<=1?r.importLabel:itemFor(r.itemId)?.name||r.label,quantity:r.quantity,checked:false})),equipment:(draft?.equipment||[]).map(name=>({name,checked:false})),steps:draft?.steps||[],step:0,tasks:tasks.sort((a,b)=>a.at-b.at),timers:[]};
}
function preview(){readPlan();try{const s=calculate(draft.rows,draft.mode,draft.ready,draft.buffer,Date.now());$('kitchen-preview-result').innerHTML=`<div class="card"><h3>Estimated schedule</h3><p>${Math.round(s.duration/60000*100)/100} min · Start ${esc(new Date(s.start).toLocaleString())} · Ready ${esc(new Date(s.end).toLocaleString())}</p>${s.tasks.map(t=>`<p>${t.at===null?'':esc(clock(t.at))+' — '}${esc(t.label)} (${t.minutes} min)</p>`).join('')}<button class="primary-button" id="kitchen-start">Save plan / open Cooking Mode</button></div>`;}catch(e){$('kitchen-preview-result').textContent=e.message;for(const el of content().querySelectorAll('[data-row]')){const r=draft.rows[Number(el.dataset.row)];if(r.include&&!r.untimed&&['prep','cook','rest'].some(k=>mins(r[k])===null)){el.querySelector("details").open=true;const group=el.closest("[data-plan-group]");if(group)group.open=true;}}}}
function simpleSession(now){const chosen=draft.rows.filter(r=>r.include);return {version:1,recipeId:draft.recipeId,name:draft.name,start:now,end:null,duration:null,chosen:chosen.map(r=>({id:r.itemId,name:r.importLabel&&r.ids?.length<=1?r.importLabel:itemFor(r.itemId)?.name||r.label,quantity:r.quantity,checked:false})),equipment:draft.equipment.map(name=>({name,checked:false})),steps:draft.steps,step:0,tasks:chosen.filter(r=>!r.untimed).flatMap(r=>rowTasks(r)),timers:[]};}
window.returnToKitchen=()=>{if(!editingFromKitchen)return false;editingFromKitchen=false;if(session){open();renderSession();}else if(draft){newPlan(draft.recipeId);}return true;};
function editSavedRecipe(id){if(!id||!appRecipes.some(r=>r.id===id))throw Error('Saved recipe is unavailable.');editingFromKitchen=true;openRecipeEditor(id);}
function remaining(t,now=Date.now()){return Math.max(0,t.paused??t.end-now);}
function displayRemaining(ms){const s=Math.ceil(ms/1000);return `${Math.floor(s/60)}:${String(s%60).padStart(2,'0')}`;}
function timerLanes(s){
 const byId=new Map(s.tasks.map(t=>[t.id,t])),lanes=new Map();
 function root(t){const seen=new Set();while(t.previousTaskId&&byId.has(t.previousTaskId)&&!seen.has(t.id)){seen.add(t.id);t=byId.get(t.previousTaskId);}return t.id;}
 for(const t of s.tasks){
  if(!(t.phase==='cook'||(!t.phase&&/: cook$/i.test(t.label))))continue;
  const id=root(t);if(!lanes.has(id))lanes.set(id,[]);lanes.get(id).push(t);
 }
 return [...lanes.values()];
}
function laneState(s,tasks){
 const timers=tasks.map(t=>({task:t,timer:taskTimer(t,s)})).filter(x=>x.timer);
 const current=timers.findLast(x=>x.timer.paused!==null||remaining(x.timer)>0)||timers.at(-1);
 if(current)return {current,next:tasks.find(t=>t.previousTaskId===current.task.id&&!t.done&&!t.completedTimer&&!taskTimer(t,s))};
 return {ready:tasks.find(t=>taskReady(t,s)),finished:tasks.every(t=>t.done||t.completedTimer)};
}
function timerControls(t,i,optionsKey){
 return `<div class="timer-primary-actions"><button class="secondary-button" data-timer-action="pause" data-index="${i}">${t.paused==null?'Pause':'Resume'}</button><button class="secondary-button" data-timer-action="plus" data-index="${i}">+1 min</button></div>
 <details class="compact-section timer-options" data-session-panel="${esc(optionsKey)}"><summary>Timer options</summary><button class="secondary-button" data-timer-action="minus" data-index="${i}">−1 min</button><button class="timer-remove" data-timer-action="remove" data-index="${i}">Remove timer</button></details>`;
}
function runningCard(t,i,next=null,s=session){
 const expired=t.paused===null&&remaining(t)===0;
 return `<strong>${esc(t.name.replace(/: cook$/i,''))}</strong><div class="kitchen-clock" data-timer-clock="${i}">${displayRemaining(remaining(t))}</div><p class="timer-action-status" data-timer-message="${i}">${expired?esc(t.action||'Finished'):t.paused!==null?'Paused':''}</p>
 ${next?`<button class="primary-button timer-next-stage" data-start-task="${s.tasks.indexOf(next)}" data-next-stage ${taskReady(next,s)?'':'hidden disabled'}>Start next stage · ${displayRemaining(next.minutes*60000)}</button>`:''}
 ${timerControls(t,i,'timer-'+t.id)}`;
}
function renderTimerBoard(s){
 const used=new Set(),lanes=timerLanes(s);
 const cards=lanes.map(tasks=>{
  const state=laneState(s,tasks);
  if(state.current){const {timer}=state.current;used.add(timer.id);return `<div class="timer-board-card">${runningCard(timer,s.timers.indexOf(timer),state.next,s)}</div>`;}
  const t=state.ready;
  if(!t)return `<div class="timer-board-card timer-done"><strong>${esc(tasks[0].label.replace(/ · Stage 1$|: Cook$/i,''))}</strong><span class="muted">${state.finished?'Done':'Waiting for earlier stage'}</span></div>`;
  return `<div class="timer-board-card"><div class="timer-ready-row"><div><strong>${esc(t.label.replace(/: cook$/i,''))}</strong><div class="kitchen-clock">${displayRemaining(t.minutes*60000)}</div></div><button class="primary-button" data-start-task="${s.tasks.indexOf(t)}">Start</button></div>${t.action?`<p class="muted">After timer: ${esc(t.action)}</p>`:''}</div>`;
 });
 for(const [i,t] of s.timers.entries())if(!used.has(t.id))cards.push(`<div class="timer-board-card">${runningCard(t,i,null,s)}</div>`);
 return cards.join('')||'<p class="muted">No saved cooking timers. Add a custom timer below.</p>';
}
function renderSession(){
 if(!session){content().innerHTML='<p>No active session. Open a recipe and choose Cook.</p>';return;}
 const s=session,opened=new Set([...content().querySelectorAll('details[data-session-panel][open]')].map(d=>d.dataset.sessionPanel));
 content().innerHTML=`<h2>${esc(s.name)}</h2>${s.end!==null?`<p>Estimated ready ${esc(new Date(s.end).toLocaleTimeString([],{hour:'numeric',minute:'2-digit'}))}</p>`:''}<p id="kitchen-live" role="status"></p>
 <div id="kitchen-timers">${renderTimerBoard(s)}</div>
 ${s.steps.length?`<details class="compact-section" data-session-panel="instructions" ${opened.has('instructions')?'open':''}><summary>Instructions · Step ${s.step+1} of ${s.steps.length}</summary><p class="recipe-text kitchen-current-step">${esc(s.steps[s.step])}</p><div class="recipe-actions"><button class="secondary-button" id="kitchen-prev" ${s.step===0?'disabled':''}>Previous</button><button class="secondary-button" id="kitchen-next" ${s.step===s.steps.length-1?'disabled':''}>Next</button></div></details>`:''}
 <details class="compact-section" data-session-panel="prep" ${opened.has('prep')?'open':''}><summary>Preparation checklist</summary>${['chosen','equipment'].map(k=>s[k].map((r,i)=>`<label class="kitchen-check"><input type="checkbox" data-check-kind="${k}" data-index="${i}" ${r.checked?'checked':''}>${esc(r.name)} ${esc(r.quantity||'')}</label>`).join('')).join('')}</details>
 <details class="compact-section" data-session-panel="tasks" ${opened.has('tasks')?'open':''}><summary>Cooking schedule and prep timers</summary>${s.tasks.map((t,i)=>`<div class="kitchen-lane"><label class="kitchen-check"><input type="checkbox" data-check-kind="tasks" data-index="${i}" ${t.done?'checked':''}>${t.at===null?'':esc(clock(t.at))+' — '}${esc(t.label)} (${t.minutes} min)</label>${t.phase==='cook'||(!t.phase&&/: cook$/i.test(t.label))?'':taskButton(t,i)}</div>`).join('')}</details>
 <details class="compact-section" data-session-panel="newtimer" ${opened.has('newtimer')?'open':''}><summary>+ Custom timer</summary><label>Timer name<input id="kitchen-timer-name" placeholder="e.g. Pasta"></label><label>Minutes<input id="kitchen-timer-min" type="number" min="0.01" max="1440" step="any"></label><button class="primary-button" id="kitchen-add-timer">Start timer</button></details>
 <button class="primary-button" id="kitchen-finish">Finish / Review inventory</button>
 <details class="compact-section" data-session-panel="options" ${opened.has('options')?'open':''}><summary>Session options</summary><button class="secondary-button" id="kitchen-wake" aria-pressed="${!!wake&&!wake.released}">${wake&&!wake.released?'Screen awake: On':'Keep screen awake: Off'}</button>
 ${s.steps.length?'<button class="secondary-button" id="kitchen-edit-current">Edit current instruction</button>':''}
 ${s.recipeId?'<button class="secondary-button" id="kitchen-edit-active">Edit saved recipe</button><p class="muted">Edits apply next time. Your current steps and timers stay unchanged.</p>':''}<button class="danger-button" id="kitchen-discard">Discard session</button></details>
 <p class="muted">Timers are estimates, not proof of food doneness. Check food independently.</p>`;
 for(const details of content().querySelectorAll('[data-session-panel]'))if(opened.has(details.dataset.sessionPanel))details.open=true;
 tick();
}
function addTimer(name,n,task=null){if(!name.trim()||mins(n)===null||Number(n)<=0)throw Error('Enter a timer name and positive duration.');
 if(task&&!taskReady(task))return;
 if(task?.previousTaskId){const prev=session.tasks.find(x=>x.id===task.previousTaskId),timer=prev&&taskTimer(prev);if(timer&&timer.paused===null&&remaining(timer)===0){prev.completedTimer=true;prev.done=true;session.timers=session.timers.filter(x=>x.id!==timer.id);}}
 session.timers.push({id:uid(),name:name.trim(),end:Date.now()+Number(n)*60000,paused:null,announced:false,...(task?{taskId:task.id,action:task.action||''}:{})});persist(session);renderSession();}
function tick(){
 if(!session)return;const now=Date.now(), due=session.tasks.filter(t=>!t.done&&!taskTimer(t)&&t.at!==null&&t.at<=now&&taskReady(t,session,now)), expired=session.timers.filter(t=>t.paused===null&&remaining(t,now)===0);
 if(activeScreen==='kitchen'&&$('kitchen-live')){const live=$('kitchen-live'),text=[now<session.start?'Start in '+displayRemaining(session.start-now):session.end!==null&&now>=session.end?'Estimated serving time reached.':'',due.length?'Due: '+due.map(t=>t.label).join('; '):''].filter(Boolean).join(' · ');if(live.textContent!==text)live.textContent=text;}
 for(const el of content().querySelectorAll('[data-timer-clock]')){const t=session.timers[Number(el.dataset.timerClock)];if(t){const left=remaining(t,now);el.textContent=displayRemaining(left);el.classList.toggle('timer-expired',left===0&&t.paused===null);}}
 for(const el of content().querySelectorAll('[data-timer-message]')){const t=session.timers[Number(el.dataset.timerMessage)];if(t){const text=t.paused!==null?'Paused':remaining(t,now)===0?(t.action||'Finished'):'';if(el.textContent!==text)el.textContent=text;}}
 for(const b of content().querySelectorAll('[data-start-task]')){const t=session.tasks[Number(b.dataset.startTask)];if(!t)continue;const ready=taskReady(t,session,now);b.disabled=!ready;if(b.hasAttribute('data-next-stage')){b.hidden=!ready;}else if(b.closest('#kitchen-timers')){b.textContent=ready?'Start':t.done||t.completedTimer?'Done':'Waiting';}else b.textContent=taskTimer(t)?'Started':t.done||t.completedTimer?'Done':ready?'Start timer':'Waiting';}
 const fresh=expired.filter(t=>!t.announced);
 if(fresh.length){fresh.forEach(t=>t.announced=true);try{persist(session);if(alertMode()!=='silent'){try{navigator.vibrate?.(300);}catch(e){console.warn(e);}notifyTimers(fresh);}}catch(e){console.error(e);}}
}
async function releaseWake(){if(wake){await wake.release().catch(()=>{});wake=null;}}
// Only unambiguous, matching units are prefilled. Never convert package sizes or spare counts.
function normalizedUnit(v){const u=String(v||'').trim().toLowerCase();const aliases={boxes:'box',jars:'jar',packages:'package',packs:'pack',bags:'bag',bottles:'bottle',cans:'can',cups:'cup',grams:'g',gram:'g',kilograms:'kg',kilogram:'kg',milliliters:'ml',milliliter:'ml',liters:'l',liter:'l',ounces:'oz',ounce:'oz',pounds:'lb',pound:'lb',lbs:'lb',rolls:'roll',pieces:'piece',eggs:'egg',units:'unit'};return aliases[u]||u;}
function suggestedUsage(rows,q){if(q.kind==='spare'||!normalizedUnit(q.unit)||!rows.length)return null;let sum=0;for(const r of rows){const raw=String(r.quantity||'').trim().replace(/([½¼¾⅓⅔⅛])/g,(_,c)=>' '+({'½':'1/2','¼':'1/4','¾':'3/4','⅓':'1/3','⅔':'2/3','⅛':'1/8'}[c])).trim();const m=raw.match(/^(?:(\d+(?:\.\d+)?|\.\d+)|(?:(\d+)\s+)?(\d+)\/(\d+))\s*([a-zA-Z]+)$/);if(!m||normalizedUnit(m[5])!==normalizedUnit(q.unit))return null;const n=m[1]!==undefined?Number(m[1]):Number(m[2]||0)+Number(m[3])/Number(m[4]);if(!Number.isFinite(n)||n<0)return null;sum+=n;}return Number.isFinite(sum)&&sum<=q.count?Math.round(sum*1e8)/1e8:null;}
function review(){if(!session.sessionId)persist(session);const ids=[...new Set(session.chosen.map(x=>x.id).filter(Boolean))];const items=ids.map(itemFor).filter(Boolean);content().innerHTML=`<h2>Finish cooking</h2><p>Review what you used. Blank amounts leave inventory unchanged.</p>${items.map((item,i)=>{const q=quantityInfo(item);if(!q)return `<p class="muted">${esc(item.name)} — quantity not tracked</p>`;const rows=session.chosen.filter(r=>r.id===item.id),suggestion=suggestedUsage(rows,q);return `<div class="kitchen-lane"><strong>${esc(item.name)}</strong><p class="muted">Recipe: ${esc(rows.map(r=>r.quantity||'Not specified').join(' + '))}</p><label for="usage-${i}">Amount used (${esc(q.unit||'units')}${q.kind==='spare'?' spare / unopened':''})</label><input id="usage-${i}" data-review-id="${esc(item.id)}" type="number" min="0" max="${q.count}" step="any" value="${suggestion??''}" placeholder="Leave unchanged" data-original="${q.count}" data-unit="${esc(q.unit||'')}" data-kind="${esc(q.kind||'total')}"><p data-usage-preview>${q.count} → ${suggestion===null?q.count:Math.round((q.count-suggestion)*1e8)/1e8} ${esc(q.unit||'units')}</p>${suggestion===null?'<p class="muted">Enter the amount in your inventory units, if known.</p>':''}</div>`;}).join('')}<button class="primary-button" id="kitchen-confirm-finish">Confirm &amp; finish</button><button class="secondary-button" id="kitchen-skip-finish">Finish without updating inventory</button><button class="secondary-button" id="kitchen-return">Back to cooking</button>`;}
function receiptId(id){return 'kitchen-finish:'+id;}
function transactReceipt(id,changes,undo=false){return new Promise((resolve,reject)=>{const tx=db.transaction(['items','settings'],'readwrite'),items=tx.objectStore('items'),settings=tx.objectStore('settings');let reason,result;const abort=e=>{reason=e;tx.abort();};tx.oncomplete=()=>{window.cloudLocalChanged?.();resolve(result);};tx.onabort=()=>reject(reason||tx.error||Error('Inventory update aborted'));const req=settings.get(receiptId(id));req.onsuccess=()=>{const prior=req.result?.value;if(!undo&&prior){result=prior;return;}if(undo&&(!prior||prior.undone)){result=prior;return;}const entries=undo?prior.changes:changes;const stamp=new Date().toISOString();result=undo?{...prior,undone:true}:{id,changes:[],undone:false};let pending=entries.length;const done=()=>settings.put({id:receiptId(id),value:result});if(!pending){done();return;}for(const c of entries){const r=items.get(c.id);r.onsuccess=()=>{const item=r.result,q=item&&quantityInfo(item);if(!q||q.count!==(undo?c.after:c.before)||(q.unit||'')!==c.unit||(q.kind||'total')!==c.kind||(undo&&item.updatedAt!==c.stamp)){abort(Error('Inventory changed. No changes saved.'));return;}const count=undo?c.before:c.after;items.put({...item,quantityTracking:{...q,count},updatedAt:stamp});if(!undo)result.changes.push({...c,stamp});if(--pending===0)done();};}};});}
let lastReceipt=null;
function renderFinished(){content().innerHTML=`<h2>Enjoy your meal!</h2><p>${lastReceipt?.undone?'Inventory update undone.':lastReceipt?.changes.length?'Inventory updated.':'Cooking finished without changing inventory.'}</p>${lastReceipt?.changes.length&&!lastReceipt.undone?`<div class="card">${lastReceipt.changes.map(c=>`<p>${esc(c.name)}: ${c.before} → ${c.after} ${esc(c.unit)}</p>`).join('')}</div><button class="secondary-button" id="kitchen-undo">Undo inventory update</button>${lastReceipt.changes.some(c=>c.after===0)?'<button class="secondary-button" id="kitchen-restock">Add depleted items to shopping list</button>':''}`:''}<button class="primary-button" data-screen="recipes">Done</button>`;}
async function finish(skip=false){if(!session)return;if(!session.sessionId)persist(session);const changes=[];if(!skip)for(const el of content().querySelectorAll('[data-review-id]')){if(el.validity.badInput)throw Error('Enter a valid amount.');if(el.value===''||Number(el.value)===0)continue;const used=Number(el.value),before=Number(el.dataset.original);if(!Number.isFinite(used)||used<0||used>before||el.validity.badInput)throw Error('Enter an amount between zero and the current count.');changes.push({id:el.dataset.reviewId,name:itemFor(el.dataset.reviewId)?.name||'Item',before,after:Math.round((before-used)*1e8)/1e8,unit:el.dataset.unit,kind:el.dataset.kind});}if(!confirm(skip?'Finish without changing inventory?':'Confirm ingredient usage and finish cooking?'))return;
 lastReceipt=await transactReceipt(session.sessionId,changes);localStorage.removeItem(key);session=null;await releaseWake();renderFinished();await refreshApp();}
function guarded(fn){return async e=>{if(busy)return;busy=true;try{await fn(e);}catch(err){console.error(err);alert(err.message||'Unable to complete cooking action.');}finally{busy=false;}};}
document.addEventListener('DOMContentLoaded',()=>{
 const preference=$('cooking-alert-mode');preference.value=alertMode();
 preference.addEventListener('change',()=>{try{localStorage.setItem(alertKey,preference.value);unlockAudio();$('cooking-alert-status').textContent='Saved on this device.';}catch(e){preference.value=alertMode();$('cooking-alert-status').textContent='Could not save preference.';}});
 $('cooking-alert-test').addEventListener('click',async()=>{if(['chime','both'].includes(alertMode()))await unlockAudio();if(alertMode()==='silent'){$('cooking-alert-status').textContent='Silent mode selected.';return;}$('cooking-alert-status').textContent='Test requested. If you hear nothing, check volume and use a native timer.';alertText('Your test timer is finished.');});
 document.addEventListener('click',unlockAudio,true);
 $('kitchen-global-resume').addEventListener('click',guarded(()=>{editingFromKitchen=false;session=load();open();renderSession();}));session=load();
 $('kitchen-resume').addEventListener('click',guarded(()=>{session=load();open();renderSession();}));
 document.addEventListener('click',e=>{if(e.target.closest('#recipe-editor-form [data-screen=recipes]')&&editingFromKitchen){e.stopImmediatePropagation();window.returnToKitchen();}else if(e.target.closest('[data-screen]')&&activeScreen==='edit-recipe'){editingFromKitchen=false;}},true);
 document.addEventListener('click',guarded(async e=>{const b=e.target.closest('[data-kitchen-recipe]');if(b)newPlan(b.dataset.kitchenRecipe);}));
 content().addEventListener('input',e=>{const el=e.target;if(el.dataset.reviewId){const n=Number(el.value),before=Number(el.dataset.original);el.parentElement.querySelector('[data-usage-preview]').textContent=Number.isFinite(n)&&n>=0&&n<=before?`${before} → ${Math.round((before-n)*1e8)/1e8} ${el.dataset.unit||'units'}`:'Enter a valid amount';}});
 content().addEventListener('change',guarded(e=>{const el=e.target;if(el.dataset.kfield){const k=el.dataset.kfield;readPlan();if(k==='itemId'||k==='methodIndex'){const r=draft.rows[Number(el.closest('[data-row]').dataset.row)];if(k==='itemId')r.methodIndex=0;Object.assign(r,methodValues(r));renderPlan();}else {const row=el.closest('[data-row]');row.querySelector('[data-row-stock]').innerHTML=rowStock(draft.rows[Number(row.dataset.row)]);const section=row.closest('[data-plan-group]');if(section){const group=planSections(draft.rows).find(g=>g.id===section.dataset.planGroup);if(group)section.querySelector('[data-plan-group-status]').textContent=groupStatus(group);}$('kitchen-preview-result').replaceChildren();}}else if(['kitchen-mode','kitchen-ready','kitchen-buffer'].includes(el.id)){$('kitchen-ready-label').hidden=$('kitchen-mode').value==='now';$('kitchen-simple-start').hidden=$('kitchen-mode').value==='ready';$('kitchen-preview').textContent=$('kitchen-mode').value==='ready'?'Preview schedule':'Plan with timers';$('kitchen-preview-result').replaceChildren();}else if(el.dataset.checkKind){const k=el.dataset.checkKind;session[k][Number(el.dataset.index)][k==='tasks'?'done':'checked']=el.checked;persist(session);if(k==='tasks')renderSession();else tick();}}));
 content().addEventListener('click',guarded(async e=>{const b=e.target.closest('button');if(!b)return;switch(b.id){case 'kitchen-extra':{readPlan();const name=prompt('Additional dish or task name:');if(name?.trim()){draft.rows.push({label:name.trim(),ids:[],itemId:'',manual:true,include:true,optional:false,quantity:'',methodIndex:0,prep:'',cook:'',rest:'0'});renderPlan();}break;}case 'kitchen-edit-plan':readPlan();editSavedRecipe(draft.recipeId);break;case 'kitchen-edit-current':{const text=prompt('Edit this instruction for this meal only:',session.steps[session.step]||'');if(text!==null&&text.trim()){const next=JSON.parse(JSON.stringify(session));next.steps[next.step]=text.trim();persist(next);renderSession();}break;}case 'kitchen-edit-active':editSavedRecipe(session.recipeId);break;case 'kitchen-simple-start':readPlan();if(!confirmMissingIngredients())break;persist(simpleSession(Date.now()));renderSession();break;case 'kitchen-preview':preview();break;case 'kitchen-start':readPlan();if(!confirmMissingIngredients())break;persist(calculate(draft.rows,draft.mode,draft.ready,draft.buffer,Date.now()));renderSession();break;case 'kitchen-prev':session.step--;persist(session);renderSession();break;case 'kitchen-next':session.step++;persist(session);renderSession();break;case 'kitchen-add-timer':addTimer($('kitchen-timer-name').value,$('kitchen-timer-min').value);break;case 'kitchen-wake':if(wake&&!wake.released){await releaseWake();renderSession();break;}if(!navigator.wakeLock)throw Error('Screen wake lock is unavailable on this device.');wake=await navigator.wakeLock.request('screen');wake.addEventListener('release',()=>{const b=$('kitchen-wake');if(b){b.textContent='Keep screen awake: Off';b.setAttribute('aria-pressed','false');}});renderSession();break;case 'kitchen-finish':review();break;case 'kitchen-return':renderSession();break;case 'kitchen-confirm-finish':await finish();break;case 'kitchen-skip-finish':await finish(true);break;case 'kitchen-undo':if(lastReceipt&&confirm('Undo these inventory deductions?')){lastReceipt=await transactReceipt(lastReceipt.id,[],true);renderFinished();await refreshApp();}break;case 'kitchen-restock':if(lastReceipt&&!lastReceipt.undone){for(const c of lastReceipt.changes.filter(c=>c.after===0)){const current=await getRecord('items',c.id);if(current&&quantityInfo(current)?.count===0)await addToShoppingList(c.id);}await refreshApp();b.textContent='Added to shopping list';b.disabled=true;}break;case 'kitchen-discard':if(confirm('Discard this session and its timers? Inventory will not change.')){localStorage.removeItem(key);session=null;await releaseWake();renderSession();}break;default:if(b.dataset.startTask!==undefined){const t=session.tasks[Number(b.dataset.startTask)];if(t&&taskReady(t))addTimer(t.label,t.minutes,t);}else if(b.dataset.timerAction){const i=Number(b.dataset.index),t=session.timers[i],now=Date.now();switch(b.dataset.timerAction){case 'pause':if(t.paused===null)t.paused=remaining(t,now);else{t.end=now+t.paused;t.paused=null;}break;case 'plus':case 'minus':{const ms=Math.max(0,remaining(t,now)+(b.dataset.timerAction==='plus'?60000:-60000));if(t.paused!==null)t.paused=ms;else t.end=now+ms;if(ms>0)t.announced=false;break;}case 'remove':{const task=session.tasks.find(x=>x.id===t.taskId);if(task&&t.paused===null&&remaining(t,now)===0){task.completedTimer=true;task.done=true;}session.timers.splice(i,1);break;}}persist(session);renderSession();}}}));
 setInterval(()=>{tick();if(activeScreen!=='kitchen'&&wake)releaseWake();const b=$('kitchen-global-resume');if(b){b.hidden=!session||activeScreen==='kitchen';$('kitchen-banner').hidden=b.hidden;if(!b.hidden){$('kitchen-banner-title').textContent=session.name+' · Cooking in progress';$('kitchen-banner-timers').innerHTML=session.timers.map(t=>`<div class="banner-timer"><span>${esc(t.name)}</span><strong class="${remaining(t)===0?'timer-expired':''}">${remaining(t)===0?esc(t.action||'Finished'):displayRemaining(remaining(t))}${t.paused!==null&&remaining(t)>0?' (paused)':''}</strong></div>`).join('');}}},500);
 document.addEventListener('visibilitychange',()=>{if(!document.hidden)tick();});
});
})();
