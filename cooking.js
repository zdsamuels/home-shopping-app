/* Local kitchen sessions. No remote service or background notification promises. */
(() => {
'use strict';
const $ = id => document.getElementById(id);
const esc = v => escapeHTML(String(v ?? ''));
const key = 'home-shopping-kitchen-v1';
let session = null, draft = null, wake = null, busy = false, editingFromKitchen = false;
const alertKey = 'home-shopping-cooking-alerts';
const reminderKey = 'home-shopping-schedule-reminders';
const reminderModes = ['both','visual','off'];
const reminderLead = 3*60000, checkInLead = 2*60000;
function reminderMode(){try{const v=localStorage.getItem(reminderKey);return reminderModes.includes(v)?v:'both';}catch{return 'both';}}
const modes = ['chime','voice','both','silent'];
let audio = null;
function alertMode(){try{const v=localStorage.getItem(alertKey);return modes.includes(v)?v:'both';}catch{return 'both';}}
function unlockAudio(){if(!['chime','both'].includes(alertMode()))return Promise.resolve();try{const C=window.AudioContext||window.webkitAudioContext;if(!C)return Promise.resolve();audio ||= new C();if(audio.state==='suspended')return audio.resume().catch(()=>{});}catch(e){console.warn(e);}}
function chime(){if(!audio||audio.state!=='running')return false;try{const start=audio.currentTime;[660,880,660].forEach((hz,i)=>{const osc=audio.createOscillator(),gain=audio.createGain(),t=start+i*.22;osc.frequency.value=hz;gain.gain.setValueAtTime(.001,t);gain.gain.exponentialRampToValueAtTime(.18,t+.025);gain.gain.exponentialRampToValueAtTime(.001,t+.19);osc.connect(gain);gain.connect(audio.destination);osc.start(t);osc.stop(t+.2);});return true;}catch(e){console.warn(e);return false;}}
function speak(text){try{if(!window.speechSynthesis||!window.SpeechSynthesisUtterance)return false;const u=new SpeechSynthesisUtterance(text);u.lang='en-US';window.speechSynthesis.speak(u);return true;}catch(e){console.warn(e);return false;}}
function alertText(text){const mode=alertMode();if(mode==='silent')return;const played=['both','chime'].includes(mode)&&chime();if(['both','voice'].includes(mode)){if(played)setTimeout(()=>speak(text),700);else speak(text);}}
function timerAnnouncement(t){return t.action || `Your ${t.name} timer is finished.`;}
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
function defaultChoice(g){
 const ids=ingredientIds(g).filter(id=>itemFor(id));
 const usable=id=>{const item=itemFor(id),q=item?.quantityTracking;return !(q?.kind!=='spare'&&q?.count===0)&&(typeof freshnessState!=='function'||!freshnessNeedsCheck(freshnessState(item,inventoryFor(id))));};
 const good=id=>inventoryFor(id)?.status==='good',low=id=>inventoryFor(id)?.status==='low';
 const near=id=>typeof freshnessState==='function'&&freshnessState(itemFor(id),inventoryFor(id)).state==='soon';
 return ids.find(id=>good(id)&&usable(id)&&near(id))||ids.find(id=>low(id)&&usable(id)&&near(id))||ids.find(id=>good(id)&&usable(id))||ids.find(id=>low(id)&&usable(id))||ids.find(good)||ids.find(low)||ids[0]||'';
}
function validStages(m){return Array.isArray(m?.stages)&&m.stages.length&&m.stages.every(x=>x&&mins(x.minutes)>0&&typeof x.action==='string')&&m.stages.reduce((n,x)=>n+Number(x.minutes),0)<=1440?m.stages.map(x=>({minutes:Number(x.minutes),action:x.action,...(x.label?{label:String(x.label)}:{}),...(x.temperature?{temperature:String(x.temperature)}:{})})):[];}
function savedRecipeMethod(row){
 return typeof recipeMethodFor==='function'?recipeMethodFor(row,row.itemId):null;
}
function selectedMethod(row){
 return row.methodIndex===-1?savedRecipeMethod(row):itemFor(row.itemId)?.cookingMethods?.[row.methodIndex];
}
function defaultMethodIndex(row){return savedRecipeMethod(row)?-1:0;}
function choosePlanMethod(row,resetSelection=false){
 if(resetSelection)row.methodIndex=defaultMethodIndex(row);
 row.untimed=row.methodIndex===-1?false:!!row.baseUntimed;
 Object.assign(row,methodValues(row));
}
function rowTasks(r,at=null){
 const name=itemFor(r.itemId)?.name||r.label, result=[];
 const method=selectedMethod(r);
 const methodName=String(method?.method||'').trim();
 const boil=/^boil$/i.test(methodName);
 let prior=null;
 const add=(label,minutes,extra={})=>{
  const t={id:uid(),label,at,minutes,done:false,component:name,previousTaskId:prior?.id||null,...extra};
  result.push(t);prior=t;if(at!==null)at+=minutes*60000;return t;
 };
 if(mins(r.prep)>0)add(name+': '+(boil?'Boil water':'Prep / preheat'),Number(r.prep),{
  phase:'prep',phaseLabel:boil?'Boil water':'Prep / preheat',notes:String(method?.notes||''),
  action:boil?'Check whether the water is boiling.':'Check preparation.'
 });
 const stages=validStages(method);
 const staged=stages.length&&Math.abs(stages.reduce((n,x)=>n+x.minutes,0)-Number(r.cook))<1e-8&&(r.methodIndex===-1||r.override==null||r.override==='');
 if(mins(r.cook)>0){
  if(staged)stages.forEach((st,i)=>{const label=st.label||'Stage '+(i+1);add(name+' · '+label,st.minutes,{phase:'cook',phaseLabel:st.label||((methodName?methodName+' · ':'')+label),temperature:st.temperature||'',notes:[method?.temperature?'Method temperature: '+method.temperature:'',method?.notes].filter(Boolean).join(' · '),action:st.action||(i<stages.length-1?name+': stage finished. Start the next stage when ready.':'')});});
  else add(name+': '+(boil?'Cook':methodName||'Cook'),Number(r.cook),{phase:'cook',phaseLabel:boil?'Cook':methodName||'Cook',temperature:String(method?.temperature||''),notes:String(method?.notes||'')});
 }
 if(mins(r.rest)>0)add(name+': Rest / finish',Number(r.rest),{phase:'rest',phaseLabel:'Rest / finish'});
 return result;
}
function taskTimer(t,s=session){return s.timers.find(x=>x.taskId===t.id);}
function taskReady(t,s=session,now=Date.now()){if(taskTimer(t,s)||t.done||t.completedTimer)return false;if(!t.previousTaskId)return true;const prev=s.tasks.find(x=>x.id===t.previousTaskId),timer=prev&&taskTimer(prev,s);return !!prev&&(prev.completedTimer===true||prev.done===true&&!timer||!!timer&&timer.paused===null&&remaining(timer,now)===0);}
function methodValues(row){
 const m=selectedMethod(row),specific=row.methodIndex===-1&&!!m,stages=validStages(m);
 return {prep:(specific?m.prepMinutes:row.prepOverride??m?.prepMinutes)??'',
  cook:(specific?(stages.length?stages.reduce((n,x)=>n+x.minutes,0):m.minMinutes):row.override??(stages.length?stages.reduce((n,x)=>n+x.minutes,0):m?.minMinutes??m?.maxMinutes))??'',
  rest:(specific?m.restMinutes:row.restOverride)??'0',
  notes:[m?.temperature,m?.notes].filter(Boolean).join(' · ')};
}
function recipePlanRows(recipe){
 return (recipe.ingredients||[]).map(g=>{
   const row={label:g.allGroupId?(g.name||'Ingredient'):(g.groupName||g.importLabel||g.name||'Ingredient'),importLabel:g.importLabel||'',allGroupId:g.allGroupId||'',allGroupName:g.allGroupName||g.groupName||'Ingredients',ids:ingredientIds(g).filter(id=>itemFor(id)),itemId:defaultChoice(g),optional:!!g.optional,include:!g.optional,quantity:g.quantity||'',baseQuantity:g.quantity??'',override:g.cookMinutes,prepOverride:g.prepMinutes,restOverride:g.restMinutes,baseUntimed:!!g.untimed,untimed:!!g.untimed,recipeMethods:Array.isArray(g.recipeMethods)?g.recipeMethods:[],methodIndex:0};
   choosePlanMethod(row,true);return row;
 });
}
function applyPlanServings(target){
 if(!draft?.baseServings)return;
 draft.servings=target;
 for(const row of draft.rows){
  if(row.manual)continue;
  const result=scaleRecipeQuantity(row.baseQuantity,draft.baseServings,target);
  row.quantity=result.quantity;row.quantityNeedsReview=result.needsReview;
 }
}
function newPlan(id){
 session=load();if(session){if(!confirm('A cooking session already exists. Resume it instead of replacing it?'))return;open();renderSession();return;}
 const recipe=appRecipes.find(r=>r.id===id);if(!recipe)return;
 const approved=typeof validInstructionPlan==='function'?validInstructionPlan(recipe):null;
 const reviewedSteps=approved?.steps||[];
 draft={recipeId:recipe.id,name:recipe.name,instructionSteps:reviewedSteps,steps:approved?reviewedSteps.map((s,i)=>(s.section&&(i===0||s.section!==reviewedSteps[i-1].section)?s.section+'\n':'')+s.text):list(recipe.instructions),equipment:list(recipe.equipment),rows:recipePlanRows(recipe),mode:'now',ready:localDate(Date.now()+3600000),buffer:'0',openGroups:new Set(),baseServings:validRecipeServings(recipe.servings),servings:recipeServingTarget(recipe)};
 if(typeof equipmentDraftFor==='function'){
  draft.equipmentGroups=equipmentDraftFor(recipe,appItems);
  draft.equipmentUnreviewed=savedEquipmentRequirements(recipe)===null;
  draft.equipmentChoices=defaultEquipmentChoices(draft.equipmentGroups);
 }
 applyPlanServings(draft.servings);open();renderPlan();
}
function stockText(id){
 const item=itemFor(id);if(!item)return 'Unlinked ingredient';
 const q=quantityInfo(item),state=statusLabel(inventoryFor(id)?.status||'unknown');
 return [state,q?quantityLabel(q.count,q.unit||'unit')+(q.kind==='spare'?' spare':''):'Quantity not tracked',typeof freshnessWarning==='function'?freshnessWarning(item,inventoryFor(id)):''].filter(Boolean).join(' · ');
}
function rowStock(r){
 const state=inventoryFor(r.itemId)?.status||'unknown';
 const style=typeof freshnessState==='function'&&freshnessNeedsCheck(freshnessState(itemFor(r.itemId),inventoryFor(r.itemId)))?'warning-text':({good:'success-text',low:'warning-text',out:'danger-text'}[state]||'muted');
 const method=selectedMethod(r);
 const timing=r.untimed?'No timer':[mins(r.prep)>0?'Prep '+displayRemaining(Number(r.prep)*60000):'',mins(r.cook)>0?'Cook '+displayRemaining(Number(r.cook)*60000):'',mins(r.rest)>0?'Rest '+displayRemaining(Number(r.rest)*60000):''].filter(Boolean).join(' · ')||'No timer set';
 return `<span class="${style}">${esc(stockText(r.itemId))}</span> · ${r.methodIndex===-1&&method?esc(method.method)+' · ':''}${esc(timing)}${r.quantity?' · Recipe: '+esc(r.quantity):''}${r.quantityNeedsReview?' · Original amount — review':''}`;
}
function rowHTML(r,i){
 const profile=savedRecipeMethod(r),methods=itemFor(r.itemId)?.cookingMethods||[],name=r.importLabel&&r.ids.length<=1?r.importLabel:itemFor(r.itemId)?.name||r.label;
 return `<div class="kitchen-choice plan-row" data-row="${i}">
 <div class="plan-row-head"><strong>${esc(r.ids.length>1?r.label:name)}</strong>${r.optional?`<label class="kitchen-check"><input type="checkbox" data-kfield="include" ${r.include?'checked':''}> Include</label>`:''}</div>
 <label ${r.ids.length<=1?'hidden':''}><select aria-label="Choose ${esc(r.label)}" data-kfield="itemId">${r.ids.length?r.ids.map(id=>`<option value="${esc(id)}" ${id===r.itemId?'selected':''}>${esc(itemFor(id)?.name+' — '+stockText(id))}</option>`).join(''):'<option value="">Unlinked ingredient</option>'}</select></label>
 <p class="plan-stock" data-row-stock>${rowStock(r)}</p>
 <details class="compact-section kitchen-settings" ${r.expanded?'open':''}><summary>Cooking settings</summary>
 <label>Method<select data-kfield="methodIndex">${profile?`<option value="-1" ${r.methodIndex===-1?'selected':''}>Recipe: ${esc(profile.method)}</option>`:''}${methods.length?methods.map((m,j)=>`<option value="${j}" ${j===r.methodIndex?'selected':''} >${esc(m.method)} (item)</option>`).join(''):`<option value="0" ${r.methodIndex===0?'selected':''}>Manual</option>`}</select></label>
 <label class="kitchen-check"><input type="checkbox" data-kfield="untimed" ${r.untimed?'checked':''}> No timer needed</label>
 <div class="kitchen-time-grid">${['prep','cook','rest'].map(k=>`<label>${{prep:'Prep',cook:'Cook',rest:'Rest'}[k]} (min)<input type="number" min="0" max="1440" step="any" data-kfield="${k}" value="${esc(r[k])}" placeholder="0 if none" ${k==='cook'&&r.methodIndex===-1&&validStages(profile).length?'readonly':''}></label>`).join('')}</div>
 ${r.methodIndex===-1&&validStages(profile).length?`<p class="muted">${profile.stages.length} saved stages. Adjust individual stage times in Full schedule &amp; activity after starting Cooking Mode.</p>`:''}${r.notes?`<p class="recipe-text muted">${esc(r.notes)}</p>`:''}</details></div>`;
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
 for(const el of content().querySelectorAll('[data-equipment-choice]')){draft.equipmentChoices[Number(el.dataset.equipmentChoice)]=Number(el.value);}
 for(const k of ['mode','ready','buffer'])draft[k]=$('kitchen-'+k).value;
}
function renderPlan(){
 draft.openGroups ||= new Set();
 content().innerHTML=`<h2>${esc(draft.name)}</h2>${draft.baseServings?recipeServingControl(draft.baseServings,draft.servings,'id="kitchen-servings"'):""}${draft.baseServings&&draft.servings!==draft.baseServings?`<p class="muted">${esc(servingScaleNote)}</p>`:""}${draft.instructionSteps?.some(s=>s.timer)?'<p class="muted">Reviewed instruction timers are ready in Cook Now. Ingredient timers are separate: start only what your recipe needs. Automatic scheduling is not available for reviewed instruction timers yet.</p>':''}${renderPlanRows()}
 ${draft.equipmentGroups?.length?equipmentReadinessHTML(draft.equipmentGroups,{recipeId:draft.recipeId,selected:draft.equipmentChoices,unreviewed:draft.equipmentUnreviewed}):''}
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
 if(missing.length&&!confirm('Some selected ingredients are marked Out or are unlinked:\n'+missing.map(r=>itemFor(r.itemId)?.name||r.label).join(', ')+'\nContinue anyway?'))return false;
 if(typeof freshnessState==='function'){
  const flagged=draft.rows.filter(r=>r.include&&!r.manual&&r.itemId&&freshnessNeedsCheck(freshnessState(itemFor(r.itemId),inventoryFor(r.itemId))));
  if(flagged.length&&!confirm('Check these food dates before using anything:\n'+[...new Set(flagged.map(r=>itemFor(r.itemId)?.name+': '+freshnessWarning(itemFor(r.itemId),inventoryFor(r.itemId))))].join('\n')+'\nDo not use food if safety is uncertain. Continue to the cooking plan?'))return false;
 }
 if(draft.equipmentGroups?.length){
  const selected=selectedEquipment(draft.equipmentGroups,draft.equipmentChoices);
  const issues=selected.map(o=>({o,state:equipmentAvailability(o)})).filter(x=>!x.state.ready);
  if(draft.equipmentUnreviewed||issues.length){
   const message=(draft.equipmentUnreviewed?'Equipment suggestions are not yet confirmed. Review the original recipe.\n':'')+
   issues.map(x=>equipmentOptionLabel(x.o)+': '+x.state.label).join('\n');
   if(!confirm('Check required equipment:\n'+message+'\nContinue anyway?'))return false;
  }
 }
 return true;
}
function sessionEquipment(draft){
 if(!draft?.equipmentGroups)return (draft?.equipment||[]).map(name=>({name,checked:false}));
 return equipmentSessionRows(draft.equipmentGroups,draft.equipmentChoices,draft.equipmentUnreviewed);
}
function protectedEquipment(draft){
 return (draft?.equipmentGroups||[]).flatMap(g=>g.options.filter(o=>o.kind==='reusable'&&o.itemId).map(o=>o.itemId));
}
function calculate(rows,mode,ready,buffer,now){
 if(draft?.instructionSteps?.some(s=>s.timer))throw Error('Reviewed instruction timers require Cook Now for this version. Their sequence and timing are not automatically scheduled.');
 const chosen=rows.filter(r=>r.include);const candidates=chosen.filter(r=>!r.untimed);const b=mins(buffer);if(b===null)throw Error('Enter a valid extra time allowance.');
 for(const r of candidates)if(['prep','cook','rest'].some(k=>r[k]!==''&&r[k]!=null&&mins(r[k])===null))throw Error('Enter valid prep, cook and rest minutes for '+r.label+', or mark No timer needed.');
 // An estimate is based on user-entered times only. Blank durations are not inferred.
 const timed=candidates.map(r=>({...r,prep:mins(r.prep)??0,cook:mins(r.cook)??0,rest:mins(r.rest)??0})).filter(r=>r.prep>0||r.cook>0||r.rest>0);
 const longest=Math.max(0,...timed.map(r=>['prep','cook','rest'].reduce((a,k)=>a+Number(r[k]),0)));if(!longest)throw Error('No cooking times have been set. Enter a duration in Cooking settings, or choose Cook Now and use a custom timer.');
 const duration=(longest+b)*60000;const end=mode==='ready'?new Date(ready).getTime():now+duration;if(!Number.isFinite(end))throw Error('Choose a valid serving date and time.');const start=end-duration;if(mode==='ready'&&start<now-60000)throw Error('That serving time is too soon for the entered durations. Choose a later time.');
 const tasks=timed.flatMap(r=>rowTasks(r,end-b*60000-['prep','cook','rest'].reduce((a,k)=>a+Number(r[k]),0)*60000));
 return {version:1,recipeId:draft?.recipeId,name:draft?.name||'',...(draft?.baseServings?{baseServings:draft.baseServings,servings:draft.servings}:{}),start,end,duration,smartSchedule:{version:1,mode,target:end,buffer:b*60000},chosen:chosen.map(r=>({id:r.itemId,name:r.importLabel&&r.ids?.length<=1?r.importLabel:itemFor(r.itemId)?.name||r.label,quantity:r.quantity,checked:false,...(r.quantityNeedsReview?{quantityNeedsReview:true}:{})})),equipment:sessionEquipment(draft),protectedEquipmentIds:protectedEquipment(draft),steps:draft?.steps||[],step:0,reviewedInstructions:!!draft?.instructionSteps?.length,tasks:tasks.sort((a,b)=>a.at-b.at),timers:[]};
}
function preview(){
 readPlan();const result=$('kitchen-preview-result');
 try{
  const s=calculate(draft.rows,draft.mode,draft.ready,draft.buffer,Date.now());
  result.innerHTML=`<div class="card"><h3>Estimated schedule</h3><p class="muted">Based only on entered times, assuming dishes can run in parallel. Untimed preparation is not estimated. Start each timer yourself.</p><p>${displayRemaining(s.duration)} total (min:sec) · Start ${esc(new Date(s.start).toLocaleString())} · Ready ${esc(new Date(s.end).toLocaleString())}</p>${s.tasks.map(t=>`<p>${t.at===null?'':esc(clock(t.at))+' — '}${esc(t.label)} (${displayRemaining(t.minutes*60000)})</p>`).join('')}<button class="primary-button" id="kitchen-start">Start with this plan</button></div>`;
 }catch(e){
  result.textContent=e.message;
  for(const el of content().querySelectorAll('[data-row]')){
   const r=draft.rows[Number(el.dataset.row)];
   if(r.include&&!r.untimed&&['prep','cook','rest'].some(k=>r[k]!==''&&r[k]!=null&&mins(r[k])===null)){el.querySelector("details").open=true;const group=el.closest("[data-plan-group]");if(group)group.open=true;}
  }
 }
 result.setAttribute('tabindex','-1');result.focus({preventScroll:true});result.scrollIntoView({block:'center'});
}
function instructionTasks(steps){
 return (steps||[]).flatMap((step,index)=>{
  const timer=step.timer;if(!timer||mins(timer.minutes)===null||Number(timer.minutes)<=0)return [];
  return [{id:uid(),label:'Step '+(index+1)+' · '+timer.label,minutes:Number(timer.minutes),at:null,done:false,phase:'cook',phaseLabel:timer.label,instructionStep:index,sourceDuration:timer.sourceDuration||'',temperature:timer.temperature||'',action:'Step '+(index+1)+' timer finished. Check the recipe instruction.'}];
 });
}
function simpleSession(now){
 const chosen=draft.rows.filter(r=>r.include);
 const candidates=chosen.filter(r=>!r.untimed);
 for(const r of candidates)if(['prep','cook','rest'].some(k=>r[k]!==''&&r[k]!=null&&mins(r[k])===null))throw Error('Enter valid prep, cook and rest minutes for '+r.label+', or mark No timer needed.');
 if(!draft.instructionSteps?.some(s=>s.timer)&&candidates.some(r=>['prep','cook','rest'].some(k=>mins(r[k])>0)))return calculate(draft.rows,'now','',0,now);
 return {version:1,recipeId:draft.recipeId,name:draft.name,...(draft.baseServings?{baseServings:draft.baseServings,servings:draft.servings}:{}),start:now,end:null,duration:null,chosen:chosen.map(r=>({id:r.itemId,name:r.importLabel&&r.ids?.length<=1?r.importLabel:itemFor(r.itemId)?.name||r.label,quantity:r.quantity,checked:false,...(r.quantityNeedsReview?{quantityNeedsReview:true}:{})})),equipment:sessionEquipment(draft),protectedEquipmentIds:protectedEquipment(draft),steps:draft.steps,step:0,reviewedInstructions:!!draft.instructionSteps?.length,tasks:[...instructionTasks(draft.instructionSteps),...candidates.flatMap(r=>rowTasks(r))],timers:[]};
}
window.returnToKitchen=()=>{if(!editingFromKitchen)return false;editingFromKitchen=false;if(session){open();renderSession();}else if(draft){newPlan(draft.recipeId);}return true;};
function editSavedRecipe(id){if(!id||!appRecipes.some(r=>r.id===id))throw Error('Saved recipe is unavailable.');editingFromKitchen=true;openRecipeEditor(id);}
function remaining(t,now=Date.now()){return Math.max(0,t.paused??t.end-now);}
function displayRemaining(ms){const s=Math.ceil(ms/1000);return `${Math.floor(s/60)}:${String(s%60).padStart(2,'0')}`;}
function timerLanes(s){
 const byId=new Map(s.tasks.map(t=>[t.id,t])),lanes=new Map();
 function root(t){const seen=new Set();while(t.previousTaskId&&byId.has(t.previousTaskId)&&!seen.has(t.id)){seen.add(t.id);t=byId.get(t.previousTaskId);}return t.id;}
 for(const t of s.tasks){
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
// Only explicit durations and the saved within-dish stage order are used.
function smartForecast(s,now=Date.now()){
 const plan=s?.smartSchedule;
 if(plan?.version!==1||!['now','ready'].includes(plan.mode)||!Number.isFinite(plan.target)||!Number.isFinite(plan.buffer)||plan.buffer<0)return null;
 const entries=new Map(),lanes=[],paused=[];
 for(const tasks of timerLanes(s)){
  const started=tasks.some(t=>t.startedAt!=null||t.done||t.completedTimer||taskTimer(t,s));
  let cursor=now;const pending=[];
  for(const task of tasks){
   if(task.done||task.completedTimer)continue;
   const timer=taskTimer(task,s);
   if(timer){
    if(timer.paused!==null){paused.push(task);cursor+=Math.max(0,timer.paused);}
    else cursor=Math.max(cursor,timer.end);
    // A timer ending is not confirmation that food is finished.
    continue;
   }
   const duration=Math.max(0,Number(task.minutes)*60000);
   if(!Number.isFinite(duration))return null;
   pending.push({task,at:cursor,duration});
   cursor+=duration;
  }
  const unfinished=tasks.some(t=>!t.done&&!t.completedTimer);
  if(unfinished)lanes.push({started,pending,finish:cursor});
 }
 const open=lanes.length>0;
 // Cook Now moves with the remaining work; Ready By preserves the goal unless it is no longer feasible.
 const earliest=Math.max(now,...lanes.map(l=>l.finish));
 const finish=plan.mode==='ready'?Math.max(earliest,plan.target-plan.buffer):earliest;
 if(!paused.length)for(const lane of lanes){
  const shift=lane.started?0:finish-lane.finish;
  for(const e of lane.pending)entries.set(e.task.id,{task:e.task,at:e.at+shift,duration:e.duration});
 }
 const ready=[...entries.values()].filter(e=>taskReady(e.task,s,now)).sort((a,b)=>a.at-b.at);
 const upcoming=[...entries.values()].sort((a,b)=>a.at-b.at);
 const expired=s.timers.some(t=>t.taskId&&t.paused===null&&remaining(t,now)===0);
 return {plan,entries,ready,upcoming,open,paused,expired,finish,estimated:plan.mode==='ready'?Math.max(finish,plan.target):finish+plan.buffer};
}
function forecastLabel(f,now=Date.now()){
 if(!f)return '';
 if(!f.open)return 'All timed stages marked done';
 const target=f.plan.mode==='ready'?'Serving goal '+clock(f.plan.target)+' · ':'';
 if(f.paused.length)return target+'Estimate paused';
 const estimate=f.estimated;
 return target+(f.plan.mode==='ready'&&estimate>f.plan.target+1000?'Revised estimate ':'Estimated ready ')+clock(estimate)+(f.expired?' · Check finished timers':'');
}
function taskScheduleLabel(t,s,forecast,now=Date.now()){
 if(t.completedAt!=null)return 'Done '+clock(t.completedAt);
 if(t.startedAt!=null&&taskTimer(t,s))return 'Started '+clock(t.startedAt);
 if(forecast){
  const entry=forecast.entries.get(t.id);
  return entry?(taskReady(t,s,now)&&entry.at<=now+250?'Suggested now':'Suggested '+clock(entry.at)):forecast.paused.length&&!t.done&&!t.completedTimer?'Estimate paused':'';
 }
 return t.at!=null&&!s.planAdjusted?'Planned '+clock(t.at):'';
}
function checkInTime(s,f,now=Date.now()){
 // A check-in is only a reminder about timed events; never permission to leave food unattended.
 if(!f||!f.open||f.paused.length||s.timers.some(t=>t.paused!==null||remaining(t,now)===0))return null;
 const next=Math.min(...f.ready.map(e=>e.at),...s.timers.map(t=>t.end));
 if(!Number.isFinite(next)||next-now<=checkInLead+1000||next-now-checkInLead>1440*60000)return null;
 return next-checkInLead;
}
function scheduleReminders(s,f,now=Date.now()){
 if(!f||reminderMode()==='off'||f.paused.length||document.hidden)return [];
 const ledger=s.scheduleNotices||(s.scheduleNotices={});
 const events=[];
 for(const e of f.ready){
  const flags=Object.hasOwn(ledger,e.task.id)?ledger[e.task.id]:{};
  // Rearm only after a substantial postponement, not minute-by-minute drift.
  if(e.at>now+reminderLead+60000){if(flags.soon||flags.due){delete ledger[e.task.id];events.push({taskId:e.task.id,rearmed:true,quiet:true});}continue;}
  if(e.at>now+reminderLead)continue;
  const due=e.at<=now+250;
  if(flags.due||(!due&&flags.soon))continue;
  ledger[e.task.id]={...flags,soon:true,due:due||!!flags.due};
  // The preceding timer has its own completion sound. Don't send a second alert for that same transition.
  const prev=e.task.previousTaskId&&s.tasks.find(t=>t.id===e.task.previousTaskId);
  const previousTimer=prev&&taskTimer(prev,s);
  events.push({taskId:e.task.id,due,quiet:!!(previousTimer&&remaining(previousTimer,now)===0),text:due?'Suggested now: '+e.task.label:'Get ready for '+e.task.label+' in about '+Math.max(1,Math.ceil((e.at-now)/60000))+' minutes.'});
 }
 return events;
}
function taskTitle(t){
 // Older saved sessions need no migration; their original labels remain visible.
 return t?.component||t?.label||'Timer';
}
function phaseTitle(t){
 if(!t)return '';
 return t.phaseLabel||(t.phase==='prep'?'Prep / preheat':t.phase==='rest'?'Rest / finish':t.phase==='cook'?'Cook':'');
}
function finishLabel(task){
 return task?.phase==='prep'?(/boil water/i.test(task.phaseLabel||'')?'Water ready':'Prep ready'):'Done';
}
function timerControls(t,i,optionsKey,task){
 const expired=t.paused===null&&remaining(t)===0;
 return `<div class="timer-primary-actions"><button class="secondary-button" data-timer-action="pause" data-index="${i}" ${expired?'disabled':''}>${t.paused==null?'Pause':'Resume'}</button><button class="secondary-button" data-timer-action="plus" data-index="${i}">+1 min</button><button class="secondary-button timer-ack" data-timer-action="complete" data-index="${i}">${finishLabel(task)}</button></div>
 <details class="compact-section timer-options" data-session-panel="${esc(optionsKey)}"><summary>Timer options</summary><button class="secondary-button" data-timer-action="set" data-index="${i}">Set remaining time</button><button class="secondary-button" data-timer-action="minus" data-index="${i}">−1 min</button><button class="timer-remove" data-timer-action="remove" data-index="${i}">Remove timer</button>${task?.notes?`<p class="recipe-text muted">${esc(task.notes)}</p>`:''}</details>`;
}
function timerWallTime(t,now=Date.now()){
 if(t.paused!==null)return 'Paused';
 return (remaining(t,now)===0?'Timer ended at ':'Ends at ')+clock(t.end);
}
function runningCard(t,i,next=null,s=session){
 const expired=t.paused===null&&remaining(t)===0,task=s.tasks.find(x=>x.id===t.taskId);
 return `<strong>${esc(task?taskTitle(task):t.name)}</strong>${task?.component&&task.phaseLabel?'<p class="timer-phase">'+esc(phaseTitle(task))+'</p>':''}${task?.temperature?`<p class="muted timer-temperature">${esc(task.temperature)}</p>`:''}<div class="kitchen-clock" data-timer-clock="${i}">${displayRemaining(remaining(t))}</div><p class="timer-wall-time muted" data-timer-wall="${i}">${esc(timerWallTime(t))}</p><p class="timer-action-status" data-timer-message="${i}">${expired?esc(t.action||'Timer finished'):''}</p>
 ${next?`<p class="timer-following muted" data-next-hint="${s.tasks.indexOf(next)}" ${taskReady(next,s)?'hidden':''}>Next: ${esc(phaseTitle(next)||next.label)} · ${displayRemaining(next.minutes*60000)}</p><button class="primary-button timer-next-stage" data-start-task="${s.tasks.indexOf(next)}" data-next-stage ${taskReady(next,s)?'':'hidden disabled'}>Start ${esc(phaseTitle(next)||'next stage')} · ${displayRemaining(next.minutes*60000)}</button>`:''}
 ${timerControls(t,i,'timer-'+t.id,task)}`;
}
function renderTimerBoard(s){
 const forecast=smartForecast(s);
 const used=new Set(),active=[],ready=[],waiting=[];
 for(const tasks of timerLanes(s)){
  const state=laneState(s,tasks);
  if(state.current){
   const {timer}=state.current;used.add(timer.id);
   const card=`<div class="timer-board-card timer-running">${runningCard(timer,s.timers.indexOf(timer),state.next,s)}</div>`;
   active.push(card);continue;
  }
  const t=state.ready;
  if(!t){if(!state.finished)waiting.push(`<p class="muted">${esc(taskTitle(tasks[0]))} · Waiting for earlier stage</p>`);continue;}
  const next=tasks.find(x=>x.previousTaskId===t.id);
  ready.push(`<div class="timer-board-card timer-ready"><div class="timer-ready-row"><div><strong>${esc(taskTitle(t))}</strong><p class="timer-phase">${esc(t.component?phaseTitle(t):t.instructionStep!=null?'Reviewed instruction timer':phaseTitle(t))}</p><span class="timer-ready-duration">${displayRemaining(t.minutes*60000)}</span><span class="muted timer-planned-time" data-live-task-time="${s.tasks.indexOf(t)}">${taskScheduleLabel(t,s,forecast)?' · '+esc(taskScheduleLabel(t,s,forecast)):''}</span></div><button class="primary-button" data-start-task="${s.tasks.indexOf(t)}">Start</button></div>${next?`<p class="muted timer-following">Next: ${esc(phaseTitle(next)||next.label)} · ${displayRemaining(next.minutes*60000)}</p>`:''}${t.instructionStep!=null?`<p class="muted timer-following">Recipe: ${esc(t.sourceDuration)}${t.temperature?' · '+esc(t.temperature):''}</p>`:t.temperature?`<p class="muted timer-following">${esc(t.temperature)}</p>`:''}${t.phase==='prep'?`<button type="button" class="timer-ready-skip" data-complete-task="${s.tasks.indexOf(t)}">${/boil water/i.test(t.phaseLabel||'')?'Water is already boiling':'Prep already done'}</button>`:''}</div>`);
 }
 for(const [i,t] of s.timers.entries())if(!used.has(t.id))active.push(`<div class="timer-board-card timer-running">${runningCard(t,i,null,s)}</div>`);
 const complete=s.tasks.filter(t=>t.done||t.completedTimer);
 return (active.length?'<div class="timer-active-list"><h3>Active timers</h3>'+active.join('')+'</div>':'')+
  (ready.length?'<div class="timer-ready-list"><h3>Ready to start</h3>'+ready.join('')+'</div>':'')+
  waiting.join('')+
  (!active.length&&!ready.length&&!waiting.length?'<p class="muted">'+(complete.length?'All planned timers acknowledged.':'No saved cooking timers. Add a custom timer below.')+'</p>':'');
}
function completeTask(task,now=Date.now(),timer=null){
 if(!task)return;
 task.done=true;task.completedTimer=!!timer;task.completedAt=now;
 if(timer&&timer.paused===null&&remaining(timer,now)===0)task.timerEndedAt=timer.end;
}
function taskHistory(s){
 return s.tasks.filter(t=>t.startedAt!=null||t.completedAt!=null||t.done||t.completedTimer).map(t=>{
  const detail=[t.startedAt!=null?'Started '+clock(t.startedAt):'',t.timerEndedAt!=null?'Timer ended '+clock(t.timerEndedAt):'',t.completedAt!=null?'Marked done '+clock(t.completedAt):t.done||t.completedTimer?'Done':''].filter(Boolean);
  return `<p class="kitchen-history-row"><strong>${esc(t.label)}</strong><span class="muted">${esc(detail.join(' · '))}</span></p>`;
 }).join('')||'<p class="muted">No recorded activity yet.</p>';
}
function nextScheduleHint(s,now=Date.now(),forecast=smartForecast(s,now)){
 if(reminderMode()==='off')return '';
 if(forecast){
  if(forecast.paused.length)return 'Schedule reminders paused until you resume or finish the paused stage.';
  if(!forecast.open)return '';
  const e=forecast.ready[0]?.at<=now+250?forecast.ready[0]:forecast.upcoming[0];
  if(!e)return '';
  const canStart=taskReady(e.task,s,now),more=forecast.ready.filter(x=>x.at<=now+250).length-1;
  if(canStart&&e.at<=now+250)return 'Suggested now: '+e.task.label+(more>0?' · '+more+' more due':'');
  if(!canStart&&e.at<=now)return 'Next: '+e.task.label+' after the current stage.';
  return 'Coming up: '+e.task.label+' at '+clock(e.at)+' (in '+displayRemaining(e.at-now)+')';
 }
 if(s.planAdjusted)return 'Timing adjusted. Original schedule no longer reflects the current timers.';
 const ready=s.tasks.filter(t=>t.at!=null&&taskReady(t,s,now)).sort((a,b)=>a.at-b.at);
 if(!ready.length)return '';
 const t=ready[0],more=ready.filter(x=>x.at<=now).length-1;
 return t.at<=now?'Suggested now: '+t.label+(more>0?' · '+more+' more due':''):
  'Coming up: '+t.label+' at '+clock(t.at)+' (in '+displayRemaining(t.at-now)+')';
}
function renderSession(){
 if(!session){content().innerHTML='<p>No active session. Open a recipe and choose Cook.</p>';return;}
 const s=session,forecast=smartForecast(s),firstRender=!content().querySelector('#kitchen-timers'),opened=new Set([...content().querySelectorAll('details[data-session-panel][open]')].map(d=>d.dataset.sessionPanel));
 const customName=$('kitchen-timer-name')?.value||'',customMinutes=$('kitchen-timer-min')?.value||'';
 const step=Number.isInteger(s.step)?Math.min(Math.max(s.step,0),Math.max(s.steps.length-1,0)):0;
 content().innerHTML=`<h2 class="kitchen-meal-title">${esc(s.name)}</h2>${s.servings?`<p class="muted">Servings: ${esc(s.servings)}${s.baseServings!==s.servings?" (scaled)":""}</p>`:""}${s.baseServings&&s.servings!==s.baseServings?`<p class="muted">${esc(servingScaleNote)}</p>`:""}${forecast?`<p class="muted" id="kitchen-estimate">${esc(forecastLabel(forecast))}</p>`:s.end!=null?`<p class="muted">${s.planAdjusted?'Original estimated ready':'Estimated ready'} ${esc(clock(s.end))}</p>`:''}<p id="kitchen-live" role="status"></p>
 ${s.steps.length?`<details class="kitchen-step-panel compact-section" data-session-panel="instructions" ${opened.has('instructions')||firstRender?'open':''}><summary>Step ${step+1} of ${s.steps.length}</summary><p class="recipe-text kitchen-current-step">${esc(s.steps[step])}</p><div class="kitchen-step-actions"><button class="secondary-button" id="kitchen-prev" ${step===0?'disabled':''}>Previous</button><button class="primary-button" id="kitchen-next" ${step===s.steps.length-1?'hidden':''}>Next step</button></div>${step<s.steps.length-1?`<p class="muted kitchen-next-text">Up next: ${esc(s.steps[step+1])}</p>`:''}</details>`:''}
 <div id="kitchen-timers">${renderTimerBoard(s)}</div>
 <p id="kitchen-up-next" class="muted">${esc(nextScheduleHint(s,Date.now(),forecast))}</p><p id="kitchen-schedule-announcement" class="sr-only" role="status" aria-live="polite"></p>
 <details class="compact-section" data-session-panel="prep" ${opened.has('prep')?'open':''}><summary>Ingredients &amp; equipment</summary>${['chosen','equipment'].map(k=>(s[k]||[]).map((r,i)=>`<label class="kitchen-check"><input type="checkbox" data-check-kind="${k}" data-index="${i}" ${r.checked?'checked':''}>${esc(r.name)} ${esc(r.quantity||'')}${r.quantityNeedsReview?' · Original amount — review':''}</label>`).join('')).join('')}</details>
 <details class="compact-section" data-session-panel="tasks" ${opened.has('tasks')?'open':''}><summary>Full schedule &amp; activity</summary><p class="muted">${forecast?'Suggestions update as timers change. Timed dishes are treated as parallel; review other steps yourself. Estimates exclude untimed work.' :s.planAdjusted?'Displayed schedule times are from the original plan.':'Timers start only when you choose.'}</p>${s.tasks.map((t,i)=>`<div class="kitchen-lane"><label class="kitchen-check"><input type="checkbox" data-check-kind="tasks" data-index="${i}" ${t.done?'checked':''} ${taskTimer(t,s)||t.completedTimer?'disabled':''}>${esc(t.label)} (${displayRemaining(t.minutes*60000)})</label><p class="muted" data-schedule-task="${i}">${esc(taskScheduleLabel(t,s,forecast))}</p>${t.temperature?`<p class="muted">${esc(t.temperature)}</p>`:''}${!t.done&&!t.completedTimer&&!taskTimer(t,s)?`<button type="button" class="secondary-button" data-edit-task-time="${i}">Adjust stage time</button>`:''}${t.notes?`<p class="muted recipe-text">${esc(t.notes)}</p>`:''}</div>`).join('')}<h3>Activity</h3>${taskHistory(s)}</details>
 <details class="compact-section" data-session-panel="newtimer" ${opened.has('newtimer')?'open':''}><summary>+ Custom timer</summary><label>Timer name<input id="kitchen-timer-name" value="${esc(customName)}" placeholder="e.g. Pasta"></label><label>Minutes<input id="kitchen-timer-min" type="number" min="0.01" max="1440" step="any" value="${esc(customMinutes)}"></label><button class="primary-button" id="kitchen-add-timer">Start timer</button></details>
 <button class="primary-button" id="kitchen-finish">Finish cooking</button>
 <details class="compact-section" data-session-panel="options" ${opened.has('options')?'open':''}><summary>Session options</summary><button class="secondary-button" id="kitchen-wake" aria-pressed="${!!wake&&!wake.released}">${wake&&!wake.released?'Screen awake: On':'Keep screen awake: Off'}</button>
 ${forecast?`<div id="kitchen-check-in"><p id="kitchen-check-in-text" class="muted"></p><button class="secondary-button" id="kitchen-check-in-start" hidden>Set check-in timer</button><p class="muted">Optional reminder before the next timed event. Follow your recipe and stay near anything that needs attention.</p></div>`:''}${s.steps.length?'<button class="secondary-button" id="kitchen-edit-current">Edit current instruction</button>':''}
 ${s.recipeId?'<button class="secondary-button" id="kitchen-edit-active">Edit saved recipe</button><p class="muted">Edits apply next time. Your current steps and timers stay unchanged.</p>':''}<button class="danger-button" id="kitchen-discard">Discard session</button></details>
 <p class="muted kitchen-safety-note">Timers are reminders, not proof of food doneness.</p>`;
 for(const details of content().querySelectorAll('[data-session-panel]'))if(opened.has(details.dataset.sessionPanel))details.open=true;
 tick();
}
function addTimer(name,n,task=null,checkIn=false){
 if(!name.trim()||mins(n)===null||Number(n)<=0)throw Error('Enter a timer name and positive duration.');
 if(task&&!taskReady(task))return;
 const now=Date.now();
 if(task?.previousTaskId){
  const prev=session.tasks.find(x=>x.id===task.previousTaskId),timer=prev&&taskTimer(prev);
  if(timer&&timer.paused===null&&remaining(timer,now)===0){completeTask(prev,now,timer);session.timers=session.timers.filter(x=>x.id!==timer.id);}
 }
 if(task)task.startedAt=now;
 session.timers.push({id:uid(),name:name.trim(),end:now+Number(n)*60000,startedAt:now,paused:null,announced:false,...(checkIn?{checkIn:true,action:'Check your cooking plan.'}:{}),...(task?{taskId:task.id,action:task.action||''}:{})});
 persist(session);renderSession();
}
function parseTimerDuration(raw){
 if(typeof raw!=='string'||!raw.trim())return null;
 const text=raw.trim(),clockText=text.match(/^(\d+):([0-5]\d)$/);
 const n=clockText?Number(clockText[1])+Number(clockText[2])/60:/^\d+(?:\.\d+)?$/.test(text)?Number(text):NaN;
 return Number.isFinite(n)&&n>0&&n<=1440?n:null;
}
function noteTimingAdjustment(s=session){
 if(s.end!=null&&!s.smartSchedule)s.planAdjusted=true;
}
function changeTimerRemaining(i,minutes,now=Date.now()){
 const timer=session.timers[i];if(!timer||mins(minutes)===null||Number(minutes)<=0)return false;
 const ms=Math.round(Number(minutes)*60000);
 if(timer.paused!==null)timer.paused=ms;else timer.end=now+ms;
 timer.announced=false;noteTimingAdjustment();persist(session);return true;
}
function changeTaskDuration(i,minutes){
 const task=session.tasks[i];if(!task||taskTimer(task)||task.done||task.completedTimer||mins(minutes)===null||Number(minutes)<=0)return false;
 task.minutes=Number(minutes);noteTimingAdjustment();persist(session);return true;
}
function askDuration(label,ms){
 const text=prompt(label+' (minutes:seconds or decimal minutes)',displayRemaining(ms));
 if(text===null)return null;
 const duration=parseTimerDuration(text);
 if(duration===null)throw Error('Enter a positive duration, for example 3:15 or 3.25, up to 1440 minutes.');
 return duration;
}
function completeTimerAt(i,now=Date.now()){
 const timer=session.timers[i];if(!timer)return false;
 const task=session.tasks.find(x=>x.id===timer.taskId);
 if(remaining(timer,now)>0&&!confirm('Mark '+(task?.label||timer.name)+' done before the timer ends?'))return false;
 completeTask(task,now,timer);session.timers.splice(i,1);return true;
}
function tick(){
 if(!session)return;const now=Date.now(),forecast=smartForecast(session,now),expired=session.timers.filter(t=>t.paused===null&&remaining(t,now)===0);
 if(activeScreen==='kitchen'&&$('kitchen-live')){
  const live=$('kitchen-live'),text=forecast?'':(!session.planAdjusted&&now<session.start?'Start in '+displayRemaining(session.start-now):session.end!=null&&!session.planAdjusted&&now>=session.end?'Estimated serving time reached.':'');
  if(live.textContent!==text)live.textContent=text;
  const hint=$('kitchen-up-next'),next=nextScheduleHint(session,now,forecast);if(hint&&hint.textContent!==next)hint.textContent=next;
  const estimate=$('kitchen-estimate'),label=forecastLabel(forecast,now);if(estimate&&estimate.textContent!==label)estimate.textContent=label;
  const check=$('kitchen-check-in-text'),button=$('kitchen-check-in-start');
  if(check&&button){const at=checkInTime(session,forecast,now),exists=session.timers.some(t=>t.checkIn&&remaining(t,now)>0);const label=exists?'Check-in timer running.':at===null?'No clear gap between timed tasks right now.':'Next check-in in '+displayRemaining(at-now)+' · '+clock(at);if(check.textContent!==label)check.textContent=label;button.hidden=exists||at===null;}
 
 }
 for(const el of content().querySelectorAll('[data-live-task-time],[data-schedule-task]')){
  const ready=el.dataset.liveTaskTime!==undefined,t=session.tasks[Number(ready?el.dataset.liveTaskTime:el.dataset.scheduleTask)];
  if(t){let text=taskScheduleLabel(t,session,forecast,now);if(ready&&text)text=' · '+text;if(el.textContent!==text)el.textContent=text;}
 }
 for(const el of content().querySelectorAll('[data-timer-clock]')){const t=session.timers[Number(el.dataset.timerClock)];if(t){const left=remaining(t,now);el.textContent=displayRemaining(left);el.classList.toggle('timer-expired',left===0&&t.paused===null);}}
 for(const el of content().querySelectorAll('[data-timer-wall]')){const t=session.timers[Number(el.dataset.timerWall)];if(t){const text=timerWallTime(t,now);if(el.textContent!==text)el.textContent=text;}}
 for(const el of content().querySelectorAll('[data-timer-message]')){const t=session.timers[Number(el.dataset.timerMessage)];if(t){const text=t.paused===null&&remaining(t,now)===0?(t.action||'Timer finished'):'';if(el.textContent!==text)el.textContent=text;}}
 for(const el of content().querySelectorAll('[data-next-hint]')){const next=session.tasks[Number(el.dataset.nextHint)];if(next)el.hidden=taskReady(next,session,now);}
 for(const el of content().querySelectorAll('[data-timer-action="pause"]')){const t=session.timers[Number(el.dataset.index)];if(t)el.disabled=t.paused===null&&remaining(t,now)===0;}
 for(const b of content().querySelectorAll('[data-start-task]')){const t=session.tasks[Number(b.dataset.startTask)];if(!t)continue;const ready=taskReady(t,session,now);b.disabled=!ready;if(b.hasAttribute('data-next-stage')){b.hidden=!ready;}else if(b.closest('#kitchen-timers')){b.textContent=ready?'Start':t.done||t.completedTimer?'Done':'Waiting';}else b.textContent=taskTimer(t)?'Started':t.done||t.completedTimer?'Done':ready?'Start timer':'Waiting';}
 const fresh=expired.filter(t=>!t.announced);
 const notices=scheduleReminders(session,forecast,now);
 if(fresh.length||notices.length){
  fresh.forEach(t=>t.announced=true);
  try{
   persist(session);
   const announcement=$('kitchen-schedule-announcement');if(announcement&&notices.some(n=>!n.rearmed))announcement.textContent=notices.filter(n=>!n.rearmed).map(n=>n.text).join(' ');
   const spoken=[...fresh.map(timerAnnouncement),...(reminderMode()==='both'?notices.filter(n=>!n.quiet).map(n=>n.text):[])];
   if(spoken.length&&alertMode()!=='silent'){try{navigator.vibrate?.(300);}catch(e){console.warn(e);}alertText(spoken.join(' '));}
  }catch(e){console.error(e);}
 }

}
async function releaseWake(){if(wake){await wake.release().catch(()=>{});wake=null;}}
// Only unambiguous, matching units are prefilled. Never convert package sizes or spare counts.
function normalizedUnit(v){const u=String(v||'').trim().toLowerCase();const aliases={boxes:'box',jars:'jar',packages:'package',packs:'pack',bags:'bag',bottles:'bottle',cans:'can',cups:'cup',grams:'g',gram:'g',kilograms:'kg',kilogram:'kg',milliliters:'ml',milliliter:'ml',liters:'l',liter:'l',ounces:'oz',ounce:'oz',pounds:'lb',pound:'lb',lbs:'lb',rolls:'roll',pieces:'piece',eggs:'egg',units:'unit'};return aliases[u]||u;}
function suggestedUsage(rows,q){if(q.kind==='spare'||!normalizedUnit(q.unit)||!rows.length||rows.some(r=>r.quantityNeedsReview))return null;let sum=0;for(const r of rows){const raw=String(r.quantity||'').trim().replace(/([½¼¾⅓⅔⅛])/g,(_,c)=>' '+({'½':'1/2','¼':'1/4','¾':'3/4','⅓':'1/3','⅔':'2/3','⅛':'1/8'}[c])).trim();const m=raw.match(/^(?:(\d+(?:\.\d+)?|\.\d+)|(?:(\d+)\s+)?(\d+)\/(\d+))\s*([a-zA-Z]+)$/);if(!m||normalizedUnit(m[5])!==normalizedUnit(q.unit))return null;const n=m[1]!==undefined?Number(m[1]):Number(m[2]||0)+Number(m[3])/Number(m[4]);if(!Number.isFinite(n)||n<0)return null;sum+=n;}return Number.isFinite(sum)&&sum<=q.count?Math.round(sum*1e8)/1e8:null;}
function reusableCookingItem(item){
 if(!item)return false;
 if(typeof itemEquipmentKind==='function')return itemEquipmentKind(item)==='reusable';
 return item.usageType==='reusable'||(!item.usageType&&String(item.category||'').toLowerCase()==='equipment');
}
function cookingUsageRows(s){
 const protectedIds=new Set([...(s.protectedEquipmentIds||[]),...(s.equipment||[]).filter(r=>r.kind==='reusable'&&r.id).map(r=>r.id)]);
 const map=new Map(),ignored=[];
 for(const r of s.chosen||[]){
  if(!r.id)continue;
  const item=itemFor(r.id);
  if(!item)continue;
  if(protectedIds.has(r.id)||reusableCookingItem(item)){if(!ignored.includes(item.name))ignored.push(item.name);continue;}
  if(!map.has(r.id))map.set(r.id,{item,rows:[],supplies:[]});
  map.get(r.id).rows.push(r);
 }
 for(const r of s.equipment||[]){
  if(r.kind!=='consumable'||r.unreviewed||!r.id)continue;
  const item=itemFor(r.id),option={name:r.requirementName||r.name,itemId:r.id,kind:r.kind,amount:r.amount||'',specification:r.specification||''};
  if(!item||protectedIds.has(r.id)||reusableCookingItem(item)||(typeof equipmentItemCompatibility==='function'&&equipmentItemCompatibility(option,item)))continue;
  // If the same disposable supply is also listed as an ingredient, retain
  // both sources for review but never suggest subtracting it twice.
  if(!map.has(r.id))map.set(r.id,{item,rows:[],supplies:[]});
  map.get(r.id).supplies.push(option);
 }
 return {entries:[...map.values()],ignored};
}
function review(){
 if(!session.sessionId)persist(session);
 const {entries,ignored}=cookingUsageRows(session);
 content().innerHTML=`<h2>Finish cooking</h2><p>Review what you used. Blank amounts leave inventory unchanged.</p>${ignored.length?'<p class="muted">Reusable equipment is not deducted.</p>':''}${entries.map(({item,rows,supplies},i)=>{
 const q=quantityInfo(item);
 if(!q)return `<p class="muted">${esc(item.name)} — quantity not tracked</p>`;
 let suggestion=rows.length?suggestedUsage(rows,q):null;
 if(supplies.length){
  const amounts=supplies.map(o=>equipmentUsageAmount(o,item));
  // Repeated mentions can be the same supply. Require manual confirmation
  // when two source rows or a supply and ingredient refer to one item.
  suggestion=!rows.length&&supplies.length===1&&amounts[0]!==null&&amounts[0]<=q.count?amounts[0]:null;
 }
 const recipeAmounts=[...rows.map(r=>r.quantity||'Not specified'),...supplies.map(r=>r.amount||'Not specified')];
 return `<div class="kitchen-lane"><strong>${esc(item.name)}</strong><p class="muted">${supplies.length?'Consumable supply':'Recipe'}: ${esc(recipeAmounts.join(' + '))}${rows.some(r=>r.quantityNeedsReview)?' · Original amount — review':''}</p><label for="usage-${i}">Amount used (${esc(unitTitle(quantityUnitDefinition(q.unit||'unit')?.plural||'units'))}${q.kind==='spare'?' spare / unopened':''})</label><input id="usage-${i}" data-review-id="${esc(item.id)}" type="number" min="0" max="${q.count}" step="any" value="${suggestion??''}" placeholder="Leave unchanged" data-original="${q.count}" data-unit="${esc(q.unit||'')}" data-kind="${esc(q.kind||'total')}"><p data-usage-preview>${esc(quantityLabel(q.count,q.unit||'unit'))} → ${esc(quantityLabel(suggestion===null?q.count:Math.round((q.count-suggestion)*1e8)/1e8,q.unit||'unit'))}</p>${suggestion===null?'<p class="muted">Enter the amount in your inventory units, if known.</p>':''}</div>`;
 }).join('')}<button class="primary-button" id="kitchen-confirm-finish">Confirm &amp; finish</button><button class="secondary-button" id="kitchen-skip-finish">Finish without updating inventory</button><button class="secondary-button" id="kitchen-return">Back to cooking</button>`;
}
function receiptId(id){return 'kitchen-finish:'+id;}
function transactReceipt(id,changes,undo=false){
    return new Promise((resolve,reject)=>{
        const tx=db.transaction(['items','inventory','settings'],'readwrite');
        const items=tx.objectStore('items'),inventory=tx.objectStore('inventory'),settings=tx.objectStore('settings');
        let reason,result;
        const abort=e=>{reason=e;tx.abort();};
        tx.oncomplete=()=>{window.cloudLocalChanged?.();resolve(result);};
        tx.onabort=()=>reject(reason||tx.error||Error('Inventory update aborted'));
        const req=settings.get(receiptId(id));
        req.onsuccess=()=>{
            const prior=req.result?.value;
            if(!undo&&prior){result=prior;return;}
            if(undo&&(!prior||prior.undone)){result=prior;return;}
            const entries=undo?prior.changes:changes,stamp=new Date().toISOString();
            result=undo?{...prior,undone:true}:{id,changes:[],undone:false};
            let pending=entries.length;
            const done=()=>settings.put({id:receiptId(id),value:result});
            if(!pending){done();return;}
            const stock=inventory.getAll();
            stock.onsuccess=()=>{
                const stockByItem=new Map(stock.result.map(row=>[row.itemId,row]));
                for(const c of entries){
                    const r=items.get(c.id);
                    r.onsuccess=()=>{
                        const item=r.result,q=item&&quantityInfo(item),previous=stockByItem.get(c.id);
                        if(!undo&&(reusableCookingItem(item)||c.supplyRequirements?.some(o=>typeof equipmentItemCompatibility==='function'&&equipmentItemCompatibility(o,item)))){abort(Error('Equipment changed. No changes saved.'));return;}
                        if(!q||q.count!==(undo?c.after:c.before)||(q.unit||'')!==c.unit||(q.kind||'total')!==c.kind||(undo&&item.updatedAt!==c.stamp)){
                            abort(Error('Inventory changed. No changes saved.'));return;
                        }
                        // Restore an automatic status change only if its saved record is still unchanged.
                        if(undo&&c.stockChange&&(!previous||previous.id!==c.stockChange.id||previous.updatedAt!==c.stamp||previous.status!=='out')){
                            abort(Error('Inventory status changed. No changes saved.'));return;
                        }
                        const count=undo?c.before:c.after,next={...item,quantityTracking:{...q,count},updatedAt:stamp};
                        items.put(next);
                        if(undo&&c.stockChange){
                            if(c.stockChange.before)inventory.put({...c.stockChange.before,updatedAt:stamp});
                            else inventory.delete(c.stockChange.id);
                        }else{
                            const patch=zeroStockPatch(next,previous,stamp);
                            if(patch)inventory.put(patch);
                            if(!undo)result.changes.push({...c,stamp,...(patch?{stockChange:{id:patch.id,before:previous||null}}:{})});
                        }
                        if(--pending===0)done();
                    };
                }
            };
        };
    });
}
let lastReceipt=null, lastMealName="";
function renderFinished(){content().innerHTML=`<h2>Enjoy your meal!</h2><p>${lastReceipt?.undone?'Inventory update undone.':lastReceipt?.changes.length?'Inventory updated.':'Cooking finished without changing inventory.'}</p>${lastReceipt?.changes.length&&!lastReceipt.undone?`<div class="card">${lastReceipt.changes.map(c=>`<p>${esc(c.name)}: ${c.before} → ${c.after} ${esc(c.unit)}</p>`).join('')}</div><button class="secondary-button" id="kitchen-undo">Undo inventory update</button>${lastReceipt.changes.some(c=>c.after===0)?(lastReceipt.changes.some(c=>c.after===0&&!shoppingListHasItem(c.id))?'<button class="secondary-button" id="kitchen-restock">Add depleted items to shopping list</button>':'<span class="recipe-on-list"><span aria-hidden="true">✓</span> Depleted items on list</span>'):''}`:''}<button class="secondary-button" id="kitchen-log-leftovers">+ Log Leftovers</button><button class="primary-button" data-screen="recipes">Done</button>`;}
async function finish(skip=false){if(!session)return;if(!session.sessionId)persist(session);const changes=[];const eligible=skip?new Map():new Map(cookingUsageRows(session).entries.map(x=>[x.item.id,x]));if(!skip)for(const el of content().querySelectorAll('[data-review-id]')){if(el.validity.badInput)throw Error('Enter a valid amount.');if(el.value===''||Number(el.value)===0)continue;const used=Number(el.value),before=Number(el.dataset.original);const entry=eligible.get(el.dataset.reviewId);if(!entry)throw Error('Equipment or inventory changed. Return to the review.');if(!Number.isFinite(used)||used<0||used>before||el.validity.badInput)throw Error('Enter an amount between zero and the current count.');changes.push({id:el.dataset.reviewId,name:itemFor(el.dataset.reviewId)?.name||'Item',before,after:Math.round((before-used)*1e8)/1e8,unit:el.dataset.unit,kind:el.dataset.kind,...(entry.supplies.length?{supplyRequirements:entry.supplies}:{})});}if(!confirm(skip?'Finish without changing inventory?':'Confirm inventory usage and finish cooking?'))return;
 lastReceipt=await transactReceipt(session.sessionId,changes);lastMealName=session.name||"";localStorage.removeItem(key);session=null;await releaseWake();renderFinished();await refreshApp();}
function guarded(fn){return async e=>{if(busy)return;busy=true;try{await fn(e);}catch(err){console.error(err);alert(err.message||'Unable to complete cooking action.');}finally{busy=false;}};}
document.addEventListener('DOMContentLoaded',()=>{
 const preference=$('cooking-alert-mode');preference.value=alertMode();
 const reminders=$('cooking-reminder-mode');reminders.value=reminderMode();
 reminders.addEventListener('change',()=>{try{localStorage.setItem(reminderKey,reminders.value);unlockAudio();$('cooking-alert-status').textContent='Saved on this device.';tick();}catch(e){reminders.value=reminderMode();$('cooking-alert-status').textContent='Could not save preference.';}});
 preference.addEventListener('change',()=>{try{localStorage.setItem(alertKey,preference.value);unlockAudio();$('cooking-alert-status').textContent='Saved on this device.';}catch(e){preference.value=alertMode();$('cooking-alert-status').textContent='Could not save preference.';}});
 $('cooking-alert-test').addEventListener('click',async()=>{if(['chime','both'].includes(alertMode()))await unlockAudio();if(alertMode()==='silent'){$('cooking-alert-status').textContent='Silent mode selected.';return;}$('cooking-alert-status').textContent='Test requested. If you hear nothing, check volume and use a native timer.';alertText('Your test timer is finished.');});
 document.addEventListener('click',unlockAudio,true);
 $('kitchen-global-resume').addEventListener('click',guarded(()=>{editingFromKitchen=false;session=load();open();renderSession();}));session=load();
 $('kitchen-resume').addEventListener('click',guarded(()=>{session=load();open();renderSession();}));
 document.addEventListener('click',e=>{if(e.target.closest('#recipe-editor-form [data-screen=recipes]')&&editingFromKitchen){e.stopImmediatePropagation();window.returnToKitchen();}else if(e.target.closest('[data-screen]')&&activeScreen==='edit-recipe'){editingFromKitchen=false;}},true);
 document.addEventListener('click',guarded(async e=>{const b=e.target.closest('[data-kitchen-recipe]');if(b)newPlan(b.dataset.kitchenRecipe);}));
 content().addEventListener('input',e=>{const el=e.target;if(el.dataset.reviewId){const n=Number(el.value),before=Number(el.dataset.original);el.parentElement.querySelector('[data-usage-preview]').textContent=Number.isFinite(n)&&n>=0&&n<=before?`${quantityLabel(before,el.dataset.unit||'unit')} → ${quantityLabel(Math.round((before-n)*1e8)/1e8,el.dataset.unit||'unit')}`:'Enter a valid amount';}});
 content().addEventListener('change',guarded(e=>{const el=e.target;if(el.dataset.equipmentChoice!==undefined&&draft&&!session){readPlan();const section=el.closest('.equipment-readiness');if(section){const rows=equipmentReadiness(draft.equipmentGroups),required=rows.filter(r=>!r.group.optional),ready=rows.filter((r,i)=>!r.group.optional&&r.options[draft.equipmentChoices[i]]?.ready).length;section.querySelector('summary').textContent='Required equipment · '+(required.length?ready+' of '+required.length+' ready':'Optional only');}$('kitchen-preview-result').replaceChildren();return;}if(el.id==='kitchen-servings'){
  readPlan();const target=validRecipeServings(el.value),recipe=appRecipes.find(r=>r.id===draft.recipeId);
  if(!target){el.value=draft.servings;alert('Enter a whole number of servings from 1 to 1000.');return;}
  if(target===draft.servings)return;
  if(recipe&&validRecipeServings(recipe.servings)===draft.baseServings)setRecipeServingTarget(recipe,target);
  applyPlanServings(target);renderPlan();
 }else if(el.dataset.kfield){const k=el.dataset.kfield;readPlan();if(k==='itemId'||k==='methodIndex'){const r=draft.rows[Number(el.closest('[data-row]').dataset.row)];choosePlanMethod(r,k==='itemId');renderPlan();}else {const row=el.closest('[data-row]');row.querySelector('[data-row-stock]').innerHTML=rowStock(draft.rows[Number(row.dataset.row)]);const section=row.closest('[data-plan-group]');if(section){const group=planSections(draft.rows).find(g=>g.id===section.dataset.planGroup);if(group)section.querySelector('[data-plan-group-status]').textContent=groupStatus(group);}$('kitchen-preview-result').replaceChildren();}}else if(['kitchen-mode','kitchen-ready','kitchen-buffer'].includes(el.id)){$('kitchen-ready-label').hidden=$('kitchen-mode').value==='now';$('kitchen-simple-start').hidden=$('kitchen-mode').value==='ready';$('kitchen-preview').textContent=$('kitchen-mode').value==='ready'?'Preview schedule':'Plan with timers';$('kitchen-preview-result').replaceChildren();}else if(el.dataset.checkKind){const k=el.dataset.checkKind;const row=session[k][Number(el.dataset.index)];if(k==='tasks'){if(taskTimer(row)||row.completedTimer){renderSession();return;}if(el.checked){if(!taskReady(row)){renderSession();return;}completeTask(row);}else{if(session.tasks.some(t=>t.previousTaskId===row.id&&(t.done||t.completedTimer||taskTimer(t)))){alert('A later stage has already started.');renderSession();return;}row.done=false;delete row.completedAt;}persist(session);renderSession();}else{row.checked=el.checked;persist(session);tick();}}}));
 content().addEventListener('click',guarded(async e=>{const b=e.target.closest('button');if(!b)return;
 if(b.dataset.equipmentShop!==undefined&&draft&&!session){
  readPlan();if(await handleEquipmentShopping(b)){const recipe=appRecipes.find(r=>r.id===draft.recipeId);draft.equipmentGroups=equipmentDraftFor(recipe,appItems);renderPlan();const section=content().querySelector('.equipment-readiness');if(section)section.open=true;}return;
 }
 if(b.dataset.servingStep!==undefined&&draft?.baseServings&&!session){readPlan();const target=draft.servings+Number(b.dataset.servingStep);if(validRecipeServings(target)){const recipe=appRecipes.find(r=>r.id===draft.recipeId);if(recipe&&validRecipeServings(recipe.servings)===draft.baseServings)setRecipeServingTarget(recipe,target);applyPlanServings(target);renderPlan();}return;}
 switch(b.id){case 'kitchen-extra':{readPlan();const name=prompt('Additional dish or task name:');if(name?.trim()){draft.rows.push({label:name.trim(),ids:[],itemId:'',manual:true,include:true,optional:false,quantity:'',methodIndex:0,prep:'',cook:'',rest:'0'});renderPlan();}break;}case 'kitchen-edit-plan':readPlan();editSavedRecipe(draft.recipeId);break;case 'kitchen-edit-current':{const text=prompt('Edit this instruction for this meal only:',session.steps[session.step]||'');if(text!==null&&text.trim()){const next=JSON.parse(JSON.stringify(session));next.steps[next.step]=text.trim();persist(next);renderSession();}break;}case 'kitchen-edit-active':editSavedRecipe(session.recipeId);break;case 'kitchen-simple-start':readPlan();if(!confirmMissingIngredients())break;persist(simpleSession(Date.now()));renderSession();break;case 'kitchen-preview':preview();break;case 'kitchen-start':readPlan();if(!confirmMissingIngredients())break;persist(calculate(draft.rows,draft.mode,draft.ready,draft.buffer,Date.now()));renderSession();break;case 'kitchen-prev':session.step--;persist(session);renderSession();break;case 'kitchen-next':session.step++;persist(session);renderSession();break;case 'kitchen-add-timer':{const name=$('kitchen-timer-name').value,n=$('kitchen-timer-min').value;addTimer(name,n);$('kitchen-timer-name').value='';$('kitchen-timer-min').value='';break;}case 'kitchen-check-in-start':{const now=Date.now(),at=checkInTime(session,smartForecast(session,now),now);if(at!==null&&!session.timers.some(t=>t.checkIn&&remaining(t,now)>0))addTimer('Check cooking plan',(at-now)/60000,null,true);else renderSession();break;}case 'kitchen-wake':if(wake&&!wake.released){await releaseWake();renderSession();break;}if(!navigator.wakeLock)throw Error('Screen wake lock is unavailable on this device.');wake=await navigator.wakeLock.request('screen');wake.addEventListener('release',()=>{const b=$('kitchen-wake');if(b){b.textContent='Keep screen awake: Off';b.setAttribute('aria-pressed','false');}});renderSession();break;case 'kitchen-finish':review();break;case 'kitchen-return':renderSession();break;case 'kitchen-confirm-finish':await finish();break;case 'kitchen-skip-finish':await finish(true);break;case 'kitchen-log-leftovers':openLeftoverEditor({name:lastMealName,returnScreen:'kitchen'});break;case 'kitchen-undo':if(lastReceipt&&confirm('Undo these inventory deductions?')){lastReceipt=await transactReceipt(lastReceipt.id,[],true);renderFinished();await refreshApp();}break;case 'kitchen-restock':if(lastReceipt&&!lastReceipt.undone){for(const c of lastReceipt.changes.filter(c=>c.after===0)){const current=await getRecord('items',c.id);if(current&&quantityInfo(current)?.count===0)await addToShoppingList(c.id,{preserveExisting:true});}await refreshApp();b.textContent='Added to shopping list';b.disabled=true;}break;case 'kitchen-discard':if(confirm('Discard this session and its timers? Inventory will not change.')){localStorage.removeItem(key);session=null;await releaseWake();renderSession();}break;default:if(b.dataset.editTaskTime!==undefined){const i=Number(b.dataset.editTaskTime),t=session.tasks[i];if(t&&!t.done&&!t.completedTimer&&!taskTimer(t)){const n=askDuration('Adjust '+t.label,t.minutes*60000);if(n!==null&&changeTaskDuration(i,n))renderSession();}}else if(b.dataset.completeTask!==undefined){const t=session.tasks[Number(b.dataset.completeTask)];if(t&&taskReady(t)&&confirm('Mark '+t.label+' ready without starting a timer?')){completeTask(t);persist(session);renderSession();}}else if(b.dataset.startTask!==undefined){const t=session.tasks[Number(b.dataset.startTask)];if(t&&taskReady(t))addTimer(t.label,t.minutes,t);}else if(b.dataset.timerAction){const i=Number(b.dataset.index),t=session.timers[i],now=Date.now();switch(b.dataset.timerAction){case 'set':{const n=askDuration('Set remaining time for '+t.name,remaining(t,now));if(n===null)return;if(changeTimerRemaining(i,n))renderSession();return;}case 'complete':if(!completeTimerAt(i,now))return;break;case 'pause':if(t.paused===null)t.paused=remaining(t,now);else{t.end=now+t.paused;t.paused=null;}break;case 'plus':case 'minus':{const ms=Math.max(0,remaining(t,now)+(b.dataset.timerAction==='plus'?60000:-60000));if(t.paused!==null)t.paused=ms;else t.end=now+ms;if(ms>0)t.announced=false;noteTimingAdjustment();break;}case 'remove':{const task=session.tasks.find(x=>x.id===t.taskId);if(task&&t.paused===null&&remaining(t,now)===0){completeTask(task,now,t);}session.timers.splice(i,1);break;}}persist(session);renderSession();}}}));
 setInterval(()=>{tick();if(activeScreen!=='kitchen'&&wake)releaseWake();const b=$('kitchen-global-resume');if(b){b.hidden=!session||activeScreen==='kitchen';$('kitchen-banner').hidden=b.hidden;if(!b.hidden){$('kitchen-banner-title').textContent=session.name+' · Cooking in progress';const next=$('kitchen-banner-next'),hint=nextScheduleHint(session);if(next.textContent!==hint)next.textContent=hint;$('kitchen-banner-timers').innerHTML=session.timers.map(t=>`<div class="banner-timer"><span>${esc(t.name)}</span><strong class="${remaining(t)===0?'timer-expired':''}">${remaining(t)===0?esc(t.action||'Finished'):displayRemaining(remaining(t))}${t.paused!==null&&remaining(t)>0?' (paused)':''}</strong></div>`).join('');}}},500);
 document.addEventListener('visibilitychange',()=>{if(!document.hidden)tick();});
});
})();
