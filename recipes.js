/* Recipe and item-detail features. Existing records remain compatible. */
const field = id => document.getElementById(id);
const lines = value => value.split('\n').map(s => s.trim()).filter(Boolean);
const asLines = value => Array.isArray(value) ? value.map(x => typeof x === 'string' ? x : JSON.stringify(x)).join('\n') : String(value ?? '');
let editingRecipe = null;
let recipeGroupMetadata = new WeakMap();

function ingredientIds(ingredient) {
    return [...new Set([ingredient.itemId, ...(Array.isArray(ingredient.alternativeItemIds) ? ingredient.alternativeItemIds : [])].filter(Boolean))];
}
function recipeGroupState(group) {
    const ids = ingredientIds(group);
    const statuses = ids.map(id => itemFor(id) ? inventoryFor(id)?.status || 'unknown' : 'unknown');
    return statuses.includes('good') ? 'good' : statuses.includes('low') ? 'low' : statuses.length && statuses.every(s => s === 'out') ? 'out' : 'unknown';
}
function quantityInfo(item) {
    const q = item.quantityTracking;
    return q && typeof q.count === 'number' && Number.isFinite(q.count) && q.count >= 0 ? q : null;
}
function renderQuantity(item) {
    const q = quantityInfo(item);
    const unit=item.quantityTracking?.unit||"";
    const spare=item.quantityTracking?.kind==="spare";
    const label=quantityLabel(q?.count??0,unit);
    const suffix=spare?" spare quantity":" quantity";
    const name=escapeHTML(item.name);
    const detail=[spare?"Spare":"",q?"":"Not counted"].filter(Boolean).join(" · ");
    return `<div class="quantity-controls"><button type="button" class="secondary-button" data-action="quantity-adjust" data-id="${escapeHTML(item.id)}" data-delta="-1" aria-label="Decrease ${name}${suffix}" ${!q||q.count===0?'disabled':''}>−</button><button type="button" class="secondary-button quantity-value ${q?'':'quantity-unrecorded'}" data-action="quantity-set" data-id="${escapeHTML(item.id)}" aria-label="${name}${suffix}: ${q?escapeHTML(label):'not counted'}. Enter an exact amount." title="${q?escapeHTML(label):'Not counted; tap to set the amount'}">${escapeHTML(label)}</button><button type="button" class="secondary-button" data-action="quantity-adjust" data-id="${escapeHTML(item.id)}" data-delta="1" aria-label="Increase ${name}${suffix}">+</button></div>${detail?`<div class="quantity-unit-caption">${escapeHTML(detail)}</div>`:""}`;
}
async function adjustItemQuantity(id, delta) {
    return changeTrackedQuantity(id,delta);
}
async function setItemQuantity(id) {
    const item=await getRecord("items",id);
    if(!item||item.trackInventory===false)return;
    const q=quantityInfo(item);
    const value=prompt("Enter "+(item.quantityTracking?.kind==="spare"?"spare / unopened":"total on hand")+" quantity for "+item.name+(item.quantityTracking?.unit?" ("+unitTitle(item.quantityTracking.unit)+")":"")+".",q?String(q.count):"");
    if(value===null||!String(value).trim())return;
    const count=Number(value);
    if(!Number.isFinite(count)||count<0){alert("Enter a number of zero or more.");return;}
    return changeTrackedQuantity(id,0,count);
}
function unitPickerValue(prefix,raw="",suggested=false){
    const input=field(prefix+"-unit"),picker=field(prefix+"-unit-picker"),custom=field(prefix+"-unit-custom"),hint=field(prefix+"-unit-hint");
    if(!input||!picker||!custom||!hint)return;
    // Keep saved units byte-for-byte, including older plural or custom labels.
    const unit=String(raw||"");
    const matched=findQuantityUnit(activeQuantityUnits,unit);
    const option=unit&&!matched?'<option value="__saved__">Current: '+escapeHTML(unitTitle(unit))+'</option>':"";
    picker.innerHTML='<option value="">No unit selected</option>'+activeQuantityUnits.map(u=>'<option value="'+escapeHTML("unit:"+unitKey(u.singular))+'">'+escapeHTML(unitTitle(u.singular))+'</option>').join("")+option+'<option value="__custom__">Custom…</option>';
    input.value=unit;
    if(picker.dataset)picker.dataset.savedUnit=unit;
    picker.value=unit?(matched?"unit:"+unitKey(matched.singular):"__saved__"):"";
    custom.hidden=true; input.required=false;
    hint.hidden=!suggested||!unit;
    updateQuantityFormUnit(prefix);
}
let addUnitProduct=null;
function suggestAddUnit(product=null){
    const input=field("add-unit"),picker=field("add-unit-picker"),name=field("item-name")?.value.trim()||"";
    if(!input||!picker||input.dataset?.userEdited==="true")return;
    if(product)addUnitProduct={name,product};
    if(addUnitProduct&&addUnitProduct.name!==name)addUnitProduct=null;
    const existing=appItems.find(i=>String(i.name).trim().toLowerCase()===name.toLowerCase());
    const suggested=existing?existing.quantityTracking?.unit||"":allowedQuantitySuggestion({name,category:field("add-item-category")?.value||""},addUnitProduct?.product);
    unitPickerValue("add",suggested,!existing&&!!suggested);
}
function refreshQuickUnitPicker(){
    const input=field("add-unit"),picker=field("add-unit-picker");
    if(!input||!picker)return;
    if(input.dataset.userEdited!=="true"){suggestAddUnit();return;}
    if(picker.value!=="__custom__")unitPickerValue("add",input.value);
}
function resetQuickQuantityControls(){
    addUnitProduct=null;
    for(const id of ["add-unit","add-count-kind"]){const el=field(id);if(el?.dataset)delete el.dataset.userEdited;}
    unitPickerValue("add", "");
    updateQuantityForm("add");
}
function updateQuantityFormUnit(prefix){
    const label=field(prefix+"-count-unit"),input=field(prefix+"-count"),unit=field(prefix+"-unit");
    if(!label||!input||!unit)return;
    const def=quantityUnitDefinition(unit.value),count=input.value===""?0:Number(input.value);
    label.textContent=def?unitTitle(count===1?def.singular:def.plural):"";
    label.hidden=!def;
}
function updateQuantityForm(prefix){
    const input=field(prefix+"-count"),minus=field(prefix+"-count-minus"),hint=field(prefix+"-count-hint");
    if(!input||!minus||!hint)return;
    const count=input.value===""?null:Number(input.value);
    minus.disabled=count===null||!Number.isFinite(count)||count<=0;
    hint.textContent=count===null?"Not counted yet.":"";
    updateQuantityFormUnit(prefix);
    if(prefix==="edit")syncEditQuantityStatus(input.dataset?.lastCount==="");
    if(input.dataset)input.dataset.lastCount=input.value;
}
// A stepper only changes draft form fields. Save/Cancel still control persistence.
function stepQuantityForm(prefix,delta){
    const input=field(prefix+"-count"),n=input.value===""?null:Number(input.value);
    if(![1,-1].includes(delta)||n===null&&delta<0||n!==null&&(!Number.isFinite(n)||n<0))return;
    const count=n===null?1:Math.max(0,Math.round((n+delta)*1e8)/1e8);
    if(!Number.isFinite(count))return;
    input.value=String(count);
    updateQuantityForm(prefix);
}
function setupQuantityControls(){
    for(const prefix of ["add","edit"]){
        const unit=field(prefix+"-unit"),picker=field(prefix+"-unit-picker"),custom=field(prefix+"-unit-custom"),hint=field(prefix+"-unit-hint");
        const count=field(prefix+"-count"),kind=field(prefix+"-count-kind");
        picker.addEventListener("change",()=>{
            unit.dataset.userEdited="true";
            hint.hidden=true;
            const value=picker.value;
            custom.hidden=value!=="__custom__";unit.required=value==="__custom__";
            if(value==="__custom__"){unit.value="";unit.focus();}
            else unit.value=value==="__saved__"?(picker.dataset.savedUnit||""):(activeQuantityUnits.find(r=>"unit:"+unitKey(r.singular)===value)?.singular||"");
            updateQuantityFormUnit(prefix);
        });
        unit.addEventListener("input",()=>{unit.dataset.userEdited="true";hint.hidden=true;updateQuantityFormUnit(prefix);});
        count.addEventListener("input",()=>updateQuantityForm(prefix));
        kind.addEventListener("change",()=>{kind.dataset.userEdited="true";updateQuantityForm(prefix);});
        field(prefix+"-count-minus").addEventListener("click",()=>stepQuantityForm(prefix,-1));
        field(prefix+"-count-plus").addEventListener("click",()=>stepQuantityForm(prefix,1));
    }
    field("item-name").addEventListener("input",()=>suggestAddUnit());
    field("add-category-picker").addEventListener("change",()=>suggestAddUnit());
    field("add-item-category").addEventListener("input",()=>suggestAddUnit());
    resetQuickQuantityControls();
}
function quickQuantityPatch(extras,existing,unitTouched=false,kindTouched=false){
    const q=extras.quantityTracking,old=existing?.quantityTracking;
    if(!existing)return q.count!==null||q.unit||q.kind==="spare"?q:null;
    // A Quick Add with a blank count cannot erase existing quantity/spare mode.
    const next={...old,count:q.count===null?old?.count??null:q.count,
        unit:unitTouched?q.unit:old?.unit||q.unit||"",
        kind:kindTouched||!old?q.kind:old.kind==="spare"?"spare":"total"};
    if(!old&&next.count===null&&!next.unit&&next.kind!=="spare"&&!unitTouched&&!kindTouched)return null;
    return JSON.stringify(next)===JSON.stringify(old)?null:next;
}

const COOKING_PRESETS=['Bake','Broil','Roast','Microwave','Pan sear','Sauté','Boil','Simmer','Steam','Grill','Air fry','Slow cook','Pressure cook','Blend','Mix','Toast','No cooking required'];
function cookingPresetHTML(method=''){
    const preset=COOKING_PRESETS.includes(method),custom=!!method&&!preset;
    return `<label>Method<select class="method-preset"><option value="">Choose method…</option>${COOKING_PRESETS.map(name=>`<option ${name===method?'selected':''} value="${escapeHTML(name)}">${escapeHTML(name)}</option>`).join('')}<option value="__custom__" ${custom?'selected':''}>Custom…</option></select></label><label class="method-custom-label" ${custom?'':'hidden'}>Custom method<input class="method-name" value="${escapeHTML(method)}" placeholder="Enter method"></label>`;
}
function appendCookingMethod(method = {}, container = "item-cooking-methods") {
    const row = document.createElement('fieldset');
    row.className = 'cooking-method';
    row.innerHTML = `<legend>Cooking method</legend>${cookingPresetHTML(method.method||'')}<label>Preparation minutes<input class="method-prep" type="number" min="0" step="any" value="${escapeHTML(method.prepMinutes ?? '')}"></label><label>Minimum cooking minutes<input class="method-min" type="number" min="0" step="any" value="${escapeHTML(method.minMinutes ?? '')}"></label><details class="compact-section"><summary>More method settings</summary><label>Maximum cooking minutes (optional)<input class="method-max" type="number" min="0" step="any" value="${escapeHTML(method.maxMinutes ?? '')}"></label><label>Temperature (optional, include unit)<input class="method-temp" value="${escapeHTML(method.temperature || '')}"></label><label>Package instructions / notes<textarea class="method-notes">${escapeHTML(method.notes || '')}</textarea></label></details><details class="compact-section"><summary>Cooking stages (optional)</summary><p class="muted">Add stages for flipping, stirring or other actions. Stage durations replace the minimum and maximum for this method unless a recipe has a specific cooking time. Start each next stage yourself.</p><div class="method-stage-list"></div><button type="button" class="secondary-button method-add-stage">+ Add stage</button></details><button type="button" class="danger-button">Remove Method</button>`;
    const selector=row.querySelector('.method-preset'),custom=row.querySelector('.method-name');
    selector.addEventListener('change',()=>{
        const isCustom=selector.value==='__custom__';
        row.querySelector('.method-custom-label').hidden=!isCustom;
        if(isCustom){custom.value='';custom.focus();}
        else custom.value=selector.value;
    });
    row.querySelector('.danger-button').addEventListener('click',()=>row.remove());
    const stageList = row.querySelector('.method-stage-list');
    const appendStage = (stage = {}) => {
        const el = document.createElement('div'); el.className='method-stage';
        el.innerHTML = `<label>Minutes<input type="number" min="0.01" max="1440" step="any" class="stage-minutes" value="${escapeHTML(stage.minutes??'')}"></label><label>Announce when finished<input class="stage-action" placeholder="e.g. Time to flip the chicken" value="${escapeHTML(stage.action||'')}"></label><button type="button" class="timer-remove">Remove stage</button>`;
        el.querySelector('button').addEventListener('click',()=>el.remove());stageList.append(el);
    };
    (Array.isArray(method.stages)?method.stages:[]).forEach(appendStage);
    row.querySelector('.method-add-stage').addEventListener('click',()=>appendStage());
    field(container).append(row);
}
function populateItemExtras(item) {
    const q = quantityInfo(item);
    field('edit-count').value = q?.count ?? '';
    field('edit-unit').value = item.quantityTracking?.unit || '';
    unitPickerValue('edit',item.quantityTracking?.unit||'');
    field('edit-count-kind').value = item.quantityTracking?.kind === 'spare' ? 'spare' : 'total';
    field('item-cooking-methods').replaceChildren();
    (Array.isArray(item.cookingMethods) ? item.cookingMethods : []).forEach(method => appendCookingMethod(method));
}
function readItemExtras(prefix = 'edit') {
    const count = field(prefix+'-count').value;
    const cookingMethods = [];
    for (const row of field(prefix === 'edit' ? 'item-cooking-methods' : 'quick-cooking-methods').querySelectorAll('.cooking-method')) {
        const v = cls => row.querySelector(cls).value.trim();
        const number = cls => v(cls) === '' ? null : Number(v(cls));
        const stages = [];
        for (const el of row.querySelectorAll('.method-stage')) {
            const raw=el.querySelector('.stage-minutes').value, action=el.querySelector('.stage-action').value.trim();
            if (!raw || !Number.isFinite(Number(raw)) || Number(raw)<0.01 || Number(raw)>1440) { alert('Enter a positive duration for each cooking stage, or remove the unused stage.'); return null; }
            stages.push({minutes:Number(raw),action});
        }
        if (stages.reduce((n,x)=>n+x.minutes,0)>1440) {alert('Total stage time must be at most 1440 minutes.');return null;}
        const method = v('.method-name'), prepMinutes = number('.method-prep'), minMinutes = number('.method-min'), maxMinutes = number('.method-max'), temperature = v('.method-temp'), notes = v('.method-notes');
        if (!method && prepMinutes === null && minMinutes === null && maxMinutes === null && !temperature && !notes && !stages.length) continue;
        if (!method || [prepMinutes,minMinutes,maxMinutes].some(n => n !== null && (!Number.isFinite(n) || n < 0)) || (maxMinutes !== null && (minMinutes === null || maxMinutes < minMinutes))) {
            alert('Enter a method name and valid cooking times. The maximum cannot be less than the minimum.'); return null;
        }
        cookingMethods.push({method,prepMinutes,minMinutes,maxMinutes,temperature,notes,...(stages.length?{stages}: {})});
    }
    if (count !== '' && (!Number.isFinite(Number(count)) || Number(count)<0)) {alert('Enter a nonnegative quantity.');return null;}
    return {quantityTracking:{count:count === '' ? null : Number(count),unit:canonicalQuantityUnit(field(prefix+'-unit').value),kind:field(prefix+'-count-kind').value},cookingMethods};
}
function cookingSummary(item) {
    return (Array.isArray(item?.cookingMethods) ? item.cookingMethods : []).map(m => {
        const time = Array.isArray(m.stages)&&m.stages.length ? `${m.stages.reduce((n,x)=>n+Number(x.minutes),0)} min · ${m.stages.length} stages` : m.minMinutes == null ? '' : `${m.minMinutes}${m.maxMinutes != null && m.maxMinutes !== m.minMinutes ? '–'+m.maxMinutes : ''} min`;
        return [m.method,time,m.temperature,m.prepMinutes != null ? `prep ${m.prepMinutes} min` : '',m.notes].filter(Boolean).join(' · ');
    }).join('\n');
}
// Recipe-specific methods are stored per selected item, never on inventory items.
function recipeMethodFor(ingredient,itemId) {
    const methods=Array.isArray(ingredient?.recipeMethods)?ingredient.recipeMethods:[];
    const profile=methods.find(m=>m&&(m.itemId||null)===(itemId||null));
    if(!profile)return null;
    try{return normalizeRecipeMethod(profile,itemId);}catch{return null;}
}
function normalizeRecipeMethod(raw,itemId) {
    if(!raw||typeof raw.method!=='string'||!raw.method.trim())throw Error('Choose a cooking method or enter a custom method name.');
    const number=(value,label)=>{
        if(value===null||value===undefined||value==='')return null;
        if(typeof value!=='number'&&typeof value!=='string')throw Error('Enter a valid '+label+' (0–1440 minutes).');
        const n=Number(value);
        if(!Number.isFinite(n)||n<0||n>1440)throw Error('Enter a valid '+label+' (0–1440 minutes).');
        return n;
    };
    const stages=(Array.isArray(raw.stages)?raw.stages:[]).map(stage=>{
        if(!stage)throw Error('Enter a duration for each cooking stage.');
        const minutes=number(stage.minutes,'stage duration');
        if(minutes===null||minutes<0.01)throw Error('Each stage needs a positive duration. Remove unused stages.');
        return {minutes,label:String(stage.label||'').trim(),temperature:String(stage.temperature||'').trim(),action:String(stage.action||'').trim()};
    });
    if(stages.reduce((sum,stage)=>sum+stage.minutes,0)>1440)throw Error('Total stage time must be at most 1440 minutes.');
    return {itemId:itemId||null,method:raw.method.trim(),prepMinutes:number(raw.prepMinutes,'prep time'),
        minMinutes:stages.length?null:number(raw.minMinutes,'cook time'),restMinutes:number(raw.restMinutes,'rest time'),
        temperature:String(raw.temperature||'').trim(),notes:String(raw.notes||'').trim(),stages};
}
function recipeMethodSummary(profile) {
    if(!profile)return '';
    const cook=profile.stages?.length?profile.stages.reduce((sum,stage)=>sum+stage.minutes,0):profile.minMinutes;
    return [profile.method,profile.prepMinutes>0?'prep '+profile.prepMinutes+' min':'',cook>0?'cook '+cook+' min':'',
        profile.stages?.length?profile.stages.length+' stages':'',profile.restMinutes>0?'rest '+profile.restMinutes+' min':''].filter(Boolean).join(' · ');
}
function recipeMethodControls(profile, defaults) {
    const v=profile||{};
    return `<details class="compact-section recipe-method"><summary>${profile?'Recipe cooking: '+escapeHTML(recipeMethodSummary(profile)):'Cooking method for this recipe'}</summary>
        <label class="recipe-editor-check"><input type="checkbox" class="recipe-method-enabled" ${profile?'checked':''}>Customize for this recipe</label>
        <div class="recipe-method-fields" ${profile?'':'hidden'}>
          ${defaults.length?`<div class="recipe-copy-method"><label>Copy an inventory method (optional)<select class="recipe-method-copy-choice">${defaults.map((m,i)=>`<option value="${i}">${escapeHTML(m.method||'Method '+(i+1))}</option>`).join('')}</select></label><button type="button" class="secondary-button recipe-method-copy">Copy</button></div>`:''}
          ${cookingPresetHTML(v.method||'')}
          <div class="kitchen-time-grid">
          <label>Prep (min)<input type="number" class="recipe-method-prep" min="0" max="1440" step="any" value="${escapeHTML(v.prepMinutes??'')}" placeholder="0"></label>
          <label>Cook (min)<input type="number" class="recipe-method-cook" min="0" max="1440" step="any" value="${escapeHTML(v.minMinutes??'')}" placeholder="0"></label>
          <label>Rest (min)<input type="number" class="recipe-method-rest" min="0" max="1440" step="any" value="${escapeHTML(v.restMinutes??'')}" placeholder="0"></label>
          </div>
          <details class="compact-section recipe-method-stages"><summary>Cooking stages</summary><p class="muted">Stages replace the total cook time. Each starts when you choose.</p><div class="recipe-stage-list"></div><button type="button" class="secondary-button recipe-stage-add">+ Add stage</button></details>
          <details class="compact-section"><summary>Temperature &amp; notes</summary><label>Temperature (include unit, optional)<input class="recipe-method-temperature" value="${escapeHTML(v.temperature||'')}"></label><label>Notes<textarea class="recipe-method-notes">${escapeHTML(v.notes||'')}</textarea></label></details>
          <p class="muted">Only this recipe uses these settings. Blank times create no timer.</p>
        </div></details>`;
}
function appendRecipeStage(panel,stage={}) {
    const el=document.createElement('div');el.className='recipe-method-stage';
    el.innerHTML=`<label>Stage name (optional)<input class="recipe-stage-label" value="${escapeHTML(stage.label||'')}" placeholder="e.g. First side or Broil"></label><label>Minutes<input class="recipe-stage-minutes" type="number" min="0.01" max="1440" step="any" value="${escapeHTML(stage.minutes??'')}"></label><label>When timer ends<input class="recipe-stage-action" placeholder="e.g. Flip the chicken" value="${escapeHTML(stage.action||'')}"></label><label>Temperature (optional)<input class="recipe-stage-temperature" value="${escapeHTML(stage.temperature||'')}"></label><button type="button" class="timer-remove">Remove stage</button>`;
    el.querySelector('button').addEventListener('click',()=>{el.remove();updateRecipeMethodControls(panel);});
    panel.querySelector('.recipe-stage-list').append(el);
}
function updateRecipeMethodControls(panel) {
    const enabled=panel.querySelector('.recipe-method-enabled').checked,fields=panel.querySelector('.recipe-method-fields');
    fields.hidden=!enabled;
    for(const control of fields.querySelectorAll('input,select,textarea,button'))control.disabled=!enabled;
    const hasStages=!!panel.querySelector('.recipe-method-stage');
    const cook=panel.querySelector('.recipe-method-cook');
    cook.disabled=!enabled||hasStages;
    cook.closest('label').hidden=hasStages;
    panel.querySelector('.recipe-method-stages > summary').textContent=hasStages?'Cooking stages · '+panel.querySelectorAll('.recipe-method-stage').length:'Cooking stages';
    const selector=panel.querySelector('.method-preset'),custom=panel.querySelector('.method-name');
    panel.querySelector('.method-custom-label').hidden=selector.value!=='__custom__';
    custom.disabled=!enabled||selector.value!=='__custom__';
    const name=selector.value==='__custom__'?custom.value.trim():selector.value;
    panel.querySelector('summary').textContent=enabled?(name?'Recipe cooking: '+name:'Recipe cooking: custom'):'Cooking method for this recipe';
}
function wireRecipeMethod(row,profile,defaults) {
    const panel=row.querySelector('.recipe-method');
    const selector=panel.querySelector('.method-preset'),custom=panel.querySelector('.method-name');
    const set=(cls,value)=>{panel.querySelector(cls).value=value??'';};
    const fill=method=>{
        const name=method.method||'';
        selector.value=COOKING_PRESETS.includes(name)?name:name?'__custom__':'';
        custom.value=COOKING_PRESETS.includes(name)?'':name;
        set('.recipe-method-prep',method.prepMinutes);
        set('.recipe-method-cook',method.minMinutes??method.maxMinutes);
        set('.recipe-method-rest',method.restMinutes);
        set('.recipe-method-temperature',method.temperature);
        set('.recipe-method-notes',method.notes);
        panel.querySelector('.recipe-stage-list').replaceChildren();
        for(const stage of Array.isArray(method.stages)?method.stages:[])appendRecipeStage(panel,stage);
        updateRecipeMethodControls(panel);
    };
    panel.querySelector('.recipe-method-enabled').addEventListener('change',()=>updateRecipeMethodControls(panel));
    selector.addEventListener('change',()=>{if(selector.value==='__custom__'){custom.value='';updateRecipeMethodControls(panel);custom.focus();}else updateRecipeMethodControls(panel);});
    custom.addEventListener('input',()=>updateRecipeMethodControls(panel));
    panel.querySelector('.recipe-method-copy')?.addEventListener('click',()=>{
        const method=defaults[Number(panel.querySelector('.recipe-method-copy-choice').value)];if(!method)return;
        const populated=selector.value||panel.querySelector('.recipe-method-stage')||['.recipe-method-prep','.recipe-method-cook','.recipe-method-rest','.recipe-method-temperature','.recipe-method-notes'].some(cls=>panel.querySelector(cls).value!=='');
        if(populated&&!confirm('Replace the custom settings with a copy of this inventory method? The inventory item itself will not change.'))return;
        fill(method);
    });
    panel.querySelector('.recipe-stage-add').addEventListener('click',()=>{appendRecipeStage(panel);updateRecipeMethodControls(panel);});
    if(profile)fill(profile);else updateRecipeMethodControls(panel);
}
function readRecipeMethod(row) {
    const panel=row.querySelector('.recipe-method');
    if(!panel||!panel.querySelector('.recipe-method-enabled').checked)return null;
    const value=cls=>panel.querySelector(cls).value;
    const selected=value('.method-preset');
    try{return normalizeRecipeMethod({method:selected==='__custom__'?value('.method-name'):selected,
        prepMinutes:value('.recipe-method-prep'),minMinutes:value('.recipe-method-cook'),restMinutes:value('.recipe-method-rest'),
        temperature:value('.recipe-method-temperature'),notes:value('.recipe-method-notes'),
        stages:[...panel.querySelectorAll('.recipe-method-stage')].map(el=>({label:el.querySelector('.recipe-stage-label').value,
            minutes:el.querySelector('.recipe-stage-minutes').value,action:el.querySelector('.recipe-stage-action').value,temperature:el.querySelector('.recipe-stage-temperature').value}))},pickedId(row));}
    catch(e){panel.open=true;panel.querySelector('.recipe-method-stages').open=true;throw e;}
}
function encodedRecipeMethods(rows) {
    return rows.map(readRecipeMethod).filter(Boolean);
}
// All-inclusive sections are stored as separate, ordinary ingredient records.
// Older app versions therefore still require every member rather than treating them as substitutes.
function recipeEditorSections(ingredients) {
    const sections=[], byGroup=new Map();
    for(const g of ingredients || []){
        if(g.allGroupId && ingredientIds(g).length<=1){
            let section=byGroup.get(g.allGroupId);
            if(!section){section={mode:'all',groupId:g.allGroupId,groupName:g.allGroupName||g.groupName||'',members:[]};byGroup.set(g.allGroupId,section);sections.push(section);}
            section.members.push(g);
        } else sections.push({mode:'one',ingredient:g});
    }
    return sections;
}
const memberMetadata=new WeakMap();
function ingredientFields(g={}, prefix='group') {
    const v=k=>escapeHTML(g[k]??'');
    return `<label>Recipe quantity (optional)<input class="${prefix}-quantity" value="${v('quantity')}" placeholder="e.g. 1 box"></label>
        <label class="recipe-editor-check"><input type="checkbox" class="${prefix}-optional" ${g.optional?'checked':''}>Optional ingredient</label>
        ${g.importedLine?`<details class="compact-section"><summary>Imported ingredient details</summary><p class="recipe-text">${escapeHTML(g.importedLine)}</p><label>Ingredient description<input class="${prefix}-import-label" value="${v('importLabel')||v('name')}"></label><label>Section<input class="${prefix}-import-section" value="${v('importSection')}"></label><label>Preparation / notes<input class="${prefix}-import-preparation" value="${v('importPreparation')}"></label></details>`:''}
        <details class="compact-section"><summary>Default timing options</summary><p class="muted">Used when the selected ingredient has no recipe-specific method.</p>
        <label>Cooking minutes (blank = item time)<input type="number" min="0" max="1440" step="any" class="${prefix}-cook" value="${v('cookMinutes')}"></label>
        <label>Prep minutes (blank = item time)<input type="number" min="0" max="1440" step="any" class="${prefix}-prep" value="${v('prepMinutes')}"></label>
        <label>Rest minutes<input type="number" min="0" max="1440" step="any" class="${prefix}-rest" value="${v('restMinutes')}"></label>
        <label class="recipe-editor-check"><input type="checkbox" class="${prefix}-untimed" ${g.untimed?'checked':''}>No timer needed with default methods</label></details>`;
}
function readIngredientFields(el,prefix){
    const val=k=>el.querySelector('.'+prefix+'-'+k).value;
    const num=k=>val(k)===''?null:Number(val(k));
    const importedSection=el.querySelector('.'+prefix+'-import-section'),importedPrep=el.querySelector('.'+prefix+'-import-preparation');
    return {...(importedSection?{importSection:importedSection.value.trim(),importPreparation:importedPrep.value.trim(),importLabel:el.querySelector('.'+prefix+'-import-label')?.value.trim()||''}:{}),quantity:val('quantity').trim(),optional:el.querySelector('.'+prefix+'-optional').checked,untimed:el.querySelector('.'+prefix+'-untimed').checked,cookMinutes:num('cook'),prepMinutes:num('prep'),restMinutes:num('rest')};
}
function pickedRows(group){return [...group.querySelectorAll('.recipe-picked')];}
function pickedId(row){return row.dataset.itemId;}
// Reorder actual group nodes, rather than recreating their forms or saved metadata.
let reorderingGroups=false, groupDrag=null;
function recipeGroupNodes(){return [...field('recipe-editor-ingredients').children].filter(el=>el.classList.contains('recipe-group-wrap'));}
function reorderGroupAt(wrapper,index){
    const parent=field('recipe-editor-ingredients'),list=recipeGroupNodes();
    const old=list.indexOf(wrapper);
    if(old<0)return false;
    const target=Math.max(0,Math.min(list.length-1,index));
    if(old===target)return false;
    const remaining=list.filter(node=>node!==wrapper);
    parent.insertBefore(wrapper,remaining[target]||null);
    refreshReorderControls();
    const text=wrapper.querySelector('summary')?.textContent||'Ingredient group';
    field('recipe-reorder-status').textContent=text+' moved to position '+(target+1)+' of '+list.length+'.';
    return true;
}
function refreshReorderControls(){
    const list=recipeGroupNodes(),toggle=field('recipe-reorder-toggle');
    if(reorderingGroups&&list.length<2){reorderingGroups=false;endGroupDrag(false);}
    toggle.hidden=list.length<2;
    toggle.textContent=reorderingGroups?'Done reordering':'Reorder groups';
    toggle.setAttribute('aria-pressed',String(reorderingGroups));
    field('recipe-editor-ingredients').classList.toggle('is-reordering',reorderingGroups);
    list.forEach((node,i)=>{
        const controls=node.querySelector('.group-order-controls');
        controls.hidden=!reorderingGroups;
        controls.querySelector('.group-up').disabled=i===0;
        controls.querySelector('.group-down').disabled=i===list.length-1;
    });
}
function setGroupReordering(on){
    endGroupDrag(false);
    reorderingGroups=on&&recipeGroupNodes().length>1;
    if(reorderingGroups)recipeGroupNodes().forEach(node=>{node.querySelector('.ingredient-group').open=false;});
    refreshReorderControls();
    field('recipe-reorder-status').textContent=reorderingGroups?'Drag the handle or use the arrows to move a group.':'';
}
function removeIngredientGroup(group){
    endGroupDrag(false);
    const wrapper=group.closest('.recipe-group-wrap');
    if(wrapper)wrapper.remove();else group.remove();
    refreshReorderControls();
}
function removePickedIngredient(group,row){
    if(!row)return false;
    if(pickedRows(group).length===1){
        if(confirm('Remove the last ingredient and this group from the recipe? Inventory will stay unchanged.')){removeIngredientGroup(group);return true;}
        // Cancel keeps the ingredient, including restoring its checkbox.
        renderIngredientPicker(group);return false;
    } else {row.remove();updateIngredientSummary(group);}
    renderIngredientPicker(group);return true;
}
function targetSlot(rectangles,y){
    const index=rectangles.findIndex(rect=>y<(rect.top+rect.bottom)/2);
    return index<0?rectangles.length:index;
}
function updateGroupDrag(){
    const drag=groupDrag;if(!drag||!drag.moved)return;
    const others=recipeGroupNodes().filter(node=>node!==drag.wrapper);
    drag.index=targetSlot(others.map(node=>node.getBoundingClientRect()),drag.y);
    for(const node of others){node.classList.remove('group-drop-before','group-drop-after');}
    if(others[drag.index])others[drag.index].classList.add('group-drop-before');
    else if(others.length)others.at(-1).classList.add('group-drop-after');
}
function dragScroll(){
    if(!groupDrag||!groupDrag.moved)return;
    const edge=85,y=groupDrag.y,height=window.innerHeight;
    const amount=y<edge?-Math.min(18,edge-y):y>height-edge?Math.min(18,y-height+edge):0;
    if(amount){window.scrollBy(0,amount);updateGroupDrag();}
    groupDrag.frame=requestAnimationFrame(dragScroll);
}
function endGroupDrag(commit){
    const drag=groupDrag;if(!drag)return;
    groupDrag=null;
    if(drag.frame!=null)cancelAnimationFrame(drag.frame);
    if(drag.handle.hasPointerCapture?.(drag.pointerId))drag.handle.releasePointerCapture(drag.pointerId);
    drag.wrapper.classList.remove('group-drag-source');
    for(const node of recipeGroupNodes())node.classList.remove('group-drop-before','group-drop-after');
    if(commit&&drag.moved)reorderGroupAt(drag.wrapper,drag.index);
}
function wireGroupOrder(wrapper){
    const handle=wrapper.querySelector('.group-drag-handle');
    const move=delta=>{
        const i=recipeGroupNodes().indexOf(wrapper),focused=document.activeElement;
        if(reorderGroupAt(wrapper,i+delta)&&wrapper.contains(focused))(focused.disabled?handle:focused).focus();
    };
    wrapper.querySelector('.group-up').addEventListener('click',()=>move(-1));
    wrapper.querySelector('.group-down').addEventListener('click',()=>move(1));
    handle.addEventListener('keydown',e=>{if(e.key==='Escape'){endGroupDrag(false);return;}if(e.key==='ArrowUp'||e.key==='ArrowDown'){e.preventDefault();move(e.key==='ArrowUp'?-1:1);}});
    handle.addEventListener('pointerdown',e=>{
        if(!reorderingGroups||!e.isPrimary||(e.pointerType==='mouse'&&e.button!==0))return;
        endGroupDrag(false);e.preventDefault();
        groupDrag={wrapper,handle,pointerId:e.pointerId,startY:e.clientY,y:e.clientY,index:recipeGroupNodes().indexOf(wrapper),moved:false,frame:null};
        try{handle.setPointerCapture(e.pointerId);}catch{endGroupDrag(false);}
    });
    handle.addEventListener('pointermove',e=>{
        const d=groupDrag;if(!d||d.pointerId!==e.pointerId||d.handle!==handle)return;
        d.y=e.clientY;
        if(!d.moved&&Math.abs(d.y-d.startY)>=5){d.moved=true;wrapper.classList.add('group-drag-source');d.frame=requestAnimationFrame(dragScroll);}
        updateGroupDrag();
    });
    handle.addEventListener('pointerup',e=>{if(groupDrag?.pointerId===e.pointerId){groupDrag.y=e.clientY;updateGroupDrag();endGroupDrag(true);}});
    handle.addEventListener('pointercancel',()=>endGroupDrag(false));
    handle.addEventListener('lostpointercapture',()=>{if(groupDrag?.handle===handle)endGroupDrag(false);});
}
function appendAlternative(group, id='', fallbackName='', member={}) {
    if(!id&&!fallbackName)return;
    if(id&&pickedRows(group).some(row=>pickedId(row)===id))return;
    const row=document.createElement('div');row.className='recipe-picked';
    row.dataset.itemId=id; memberMetadata.set(row,member);
    const title=itemFor(id)?.name || fallbackName || 'Missing ingredient';
    const source=recipeGroupMetadata.get(group)?.ingredient||{};
    const profile=recipeMethodFor(member,id)||recipeMethodFor(source,id);
    const defaults=(Array.isArray(itemFor(id)?.cookingMethods)?itemFor(id).cookingMethods:[]).filter(m=>m&&typeof m.method==='string');
    row.dataset.itemName=title;
    row.innerHTML=`<div class="recipe-picked-header"><strong>${escapeHTML(title)}${!itemFor(id)?' (not linked)':''}</strong><button type="button" class="timer-remove remove-picked" aria-label="Remove ${escapeHTML(title)}">Remove</button></div><div class="member-fields">${ingredientFields(member,'member')}</div>${recipeMethodControls(profile,defaults)}`;
    wireRecipeMethod(row,profile,defaults);
    row.querySelector('.remove-picked').addEventListener('click',()=>removePickedIngredient(group,row));
    group.querySelector('.recipe-options').append(row);
    applyGroupMode(group);
}
function renderIngredientPicker(group) {
    const query=group.querySelector('.ingredient-search').value.trim().toLowerCase(), selected=new Set(pickedRows(group).map(pickedId));
    const matches=sortItems(appItems).filter(item=>String(item.name||'').toLowerCase().includes(query));
    const results=group.querySelector('.ingredient-results');results.replaceChildren();
    for(const item of matches){
        const label=document.createElement('label');label.className='recipe-editor-check ingredient-result';
        const input=document.createElement('input');input.type='checkbox';input.checked=selected.has(item.id);
        const text=document.createElement('span');text.textContent=item.name;
        input.addEventListener('change',()=>{
            if(input.checked)appendAlternative(group,item.id);
            else {removePickedIngredient(group,pickedRows(group).find(row=>pickedId(row)===item.id));return;}
            updateIngredientSummary(group);
        });label.append(input,text);results.append(label);
    }
    if(!matches.length){const p=document.createElement('p');p.className='muted';p.textContent='No matching items.';results.append(p);}
}
function applyGroupMode(group) {
    const all=group.querySelector('.group-mode').value==='all';
    const shared=group.querySelector('.shared-fields');shared.hidden=all;
    for(const control of shared.querySelectorAll('input'))control.disabled=all;
    for(const row of pickedRows(group)){
        const member=row.querySelector('.member-fields');member.hidden=!all;
        for(const control of member.querySelectorAll('input'))control.disabled=!all;
    }
}
function appendIngredientGroup(ingredient={},expand=true,section=null) {
    const group=document.createElement('details');group.className='ingredient-group compact-section';group.open=expand;
    const isAll=section?.mode==='all';
    recipeGroupMetadata.set(group,{ingredient,groupId:section?.groupId || createId()});
    group.innerHTML=`<summary>Ingredient</summary><label>Group name (optional)<input class="group-name" value="${escapeHTML(isAll?section.groupName:ingredient.groupName||'')}" placeholder="e.g. Finishing ingredients"></label>
      <label>How to use these ingredients<select class="group-mode"><option value="one">Choose one</option><option value="all" ${isAll?'selected':''}>Include all</option></select></label>
      <div class="recipe-options"></div>
      <details class="compact-section ingredient-picker"><summary>Find ingredients</summary><div class="ingredient-search-row"><input type="search" aria-label="Search inventory" class="ingredient-search" placeholder="Search or scroll"><button type="button" class="secondary-button ingredient-clear" aria-label="Clear ingredient search">×</button></div><div class="ingredient-results"></div></details>
      <div class="shared-fields">${ingredientFields(ingredient)}</div>
      <button type="button" class="danger-button remove-group">Remove group</button>`;
    const mode=group.querySelector('.group-mode');let previousMode=mode.value;
    mode.addEventListener('change',()=>{
        if(pickedRows(group).length>1&&!confirm(mode.value==='all'?'Include every selected item? Set the quantity and timing separately for each item. Shared alternative settings will not be applied to every item.':'Treat these items as alternatives? Individual quantities and timing will be replaced by the shared settings.')){mode.value=previousMode;return;}
        if(pickedRows(group).length===1){
            const row=pickedRows(group)[0];
            const from=mode.value==='all'?group:row,fromPrefix=mode.value==='all'?'group':'member';
            const to=mode.value==='all'?row:group,toPrefix=mode.value==='all'?'member':'group';
            for(const k of ['quantity','cook','prep','rest','untimed','optional']){const a=from.querySelector('.'+fromPrefix+'-'+k),b=to.querySelector('.'+toPrefix+'-'+k);if(a.type==='checkbox')b.checked=a.checked;else b.value=a.value;}
        }
        previousMode=mode.value;applyGroupMode(group);updateIngredientSummary(group);
    });
    group.querySelector('.remove-group').addEventListener('click',()=>{if(confirm('Remove this ingredient group from the recipe? Inventory items will stay unchanged.'))removeIngredientGroup(group);});
    if(isAll){for(const member of section.members){appendAlternative(group,ingredientIds(member)[0]||'',member.name||'Unknown ingredient',member);}}
    else {const ids=ingredientIds(ingredient);if(ids.length)ids.forEach(id=>appendAlternative(group,id,ingredient.name,ids.length===1?ingredient:{}));else if(ingredient.name)appendAlternative(group,'',ingredient.name,ingredient);}
    const picker=group.querySelector('.ingredient-picker');picker.open=expand&&!pickedRows(group).length;
    picker.addEventListener('toggle',()=>{if(picker.open)renderIngredientPicker(group);});
    group.querySelector('.ingredient-search').addEventListener('input',()=>renderIngredientPicker(group));
    group.querySelector('.ingredient-search').addEventListener('keydown',e=>{if(e.key==='Enter')e.preventDefault();});
    group.querySelector('.ingredient-clear').addEventListener('click',()=>{const input=group.querySelector('.ingredient-search');input.value='';renderIngredientPicker(group);input.focus();});
    group.addEventListener('input',()=>updateIngredientSummary(group));
    group.addEventListener('change',()=>updateIngredientSummary(group));
    applyGroupMode(group);updateIngredientSummary(group);
    const wrapper=document.createElement('div');wrapper.className='recipe-group-wrap';
    wrapper.innerHTML='<div class="group-order-controls" hidden><button type="button" class="secondary-button group-drag-handle" aria-label="Drag group to reorder, or use arrow keys" title="Drag to reorder">☰</button><button type="button" class="secondary-button group-up" aria-label="Move group up">↑</button><button type="button" class="secondary-button group-down" aria-label="Move group down">↓</button></div>';
    wrapper.append(group);field('recipe-editor-ingredients').append(wrapper);wireGroupOrder(wrapper);refreshReorderControls();
    if(picker.open)renderIngredientPicker(group);
}
function updateIngredientSummary(group) {
    const names=pickedRows(group).map(row=>row.dataset.itemName);
    const label=group.querySelector('.group-name').value.trim(),all=group.querySelector('.group-mode').value==='all';
    group.querySelector('summary').textContent=[label||names.slice(0,2).join(all?' + ':' / ')||'New ingredient',names.length>1?(all?'Include all':'Choose one')+' · '+names.length+' items':'',!all&&group.querySelector('.group-optional').checked?'Optional':''].filter(Boolean).join(' · ');
}
function encodeEditorGroup(group){
    const meta=recipeGroupMetadata.get(group)||{},old=meta.ingredient||{},rows=pickedRows(group);
    const all=group.querySelector('.group-mode').value==='all',name=group.querySelector('.group-name').value.trim();
    if(!rows.length)throw Error('Choose an ingredient or remove the empty group.');
    if(all){
        return rows.map(row=>{
            const id=pickedId(row),original=memberMetadata.get(row)||{};
            return {...original,itemId:id||null,alternativeItemIds:[],name:itemFor(id)?.name||row.dataset.itemName,groupName:name,allGroupId:meta.groupId,allGroupName:name,...readIngredientFields(row,'member'),recipeMethods:encodedRecipeMethods([row])};
        });
    }
    if(rows.length>1&&rows.some(row=>!pickedId(row)))throw Error('Replace or remove the unlinked ingredient before adding alternatives.');
    const ids=rows.map(pickedId).filter(Boolean);
    const source=rows.length===1&&old.itemId==null?memberMetadata.get(rows[0])||old:old;
    const {allGroupId,allGroupName,...original}=source;
    return [{...original,itemId:ids[0]||null,alternativeItemIds:ids.slice(1),name:itemFor(ids[0])?.name||rows[0].dataset.itemName,groupName:name,...readIngredientFields(group,'group'),recipeMethods:encodedRecipeMethods(rows)}];
}
// Equipment requirements are independent of ingredients. They never invent
// substitutions, dimensions, stock levels or cooking times.
const EQUIPMENT_KINDS=['ingredient','reusable','consumable'];
const EQUIPMENT_PATTERNS=[
 ['air fryer',/\bair[ -]?fryers?\b/gi],['pizza oven',/\bpizza ovens?\b/gi],
 ['stand mixer',/\bstand mixers?\b/gi],['hand mixer',/\bhand mixers?\b/gi],
 ['food processor',/\bfood processors?\b/gi],['slow cooker',/\b(?:slow cookers?|crock[ -]?pots?)\b/gi],
 ['pressure cooker',/\b(?:pressure cookers?|instant pots?)\b/gi],
 ['Dutch oven',/\bdutch ovens?\b/gi],['microwave',/\bmicrowave ovens?\b|\bmicrowaves?\b(?!\s+for)/gi],
 ['oven',/\bovens?\b(?![ -](?:safe|proof))/gi],['grill',/\bgrills?\b(?!\s+(?:marks?|for|until))/gi],
 ['roasting pan',/\b(?:turkey )?roasting pans?\b/gi],['baking sheet',/\b(?:baking sheets?|sheet pans?|cookie sheets?|baking trays?)\b/gi],
 ['baking pan',/\b(?:baking pans?|baking dish(?:es)?|cake pans?|brownie pans?)\b/gi],
 ['loaf pan',/\bloaf pans?\b/gi],['muffin tin',/\bmuffin (?:tins?|pans?)\b/gi],
 ['springform pan',/\bspringform pans?\b/gi],['pizza pan',/\bpizza pans?\b/gi],
 ['pizza stone',/\bpizza stones?\b/gi],['pizza peel',/\bpizza peels?\b/gi],
 ['saucepan',/\bsauce[ -]?pans?\b/gi],['skillet',/\b(?:frying pans?|skillets?|fry pans?)\b/gi],
 ['pan',/\bpans?\b(?![ -]sear)/gi],['mixing bowl',/\bmixing bowls?\b/gi],
 ['bowl',/\bbowls?\b/gi],['stockpot',/\bstock[ -]?pots?\b/gi],['pot',/\bpots?\b(?!\s+(?:roast|pies?))/gi],
 ['blender',/\b(?:immersion )?blenders?\b/gi],['colander',/\b(?:colanders?|strainers?)\b/gi],
 ['dough hook',/\bdough hooks?\b/gi],['rolling pin',/\brolling pins?\b/gi],
 ['meat thermometer',/\b(?:meat |food |instant[ -]read )?thermometers?\b/gi],
 ['wire rack',/\b(?:wire|cooling) racks?\b/gi],['cutting board',/\bcutting boards?\b/gi],
 ['measuring cup',/\bmeasuring cups?\b/gi],['measuring spoon',/\bmeasuring spoons?\b/gi],
 ['whisk',/\bwhisks?\b/gi],['spatula',/\bspatulas?\b/gi],['wooden spoon',/\bwooden spoons?\b/gi],['ladle',/\bladles?\b/gi],['peeler',/\bpeelers?\b/gi],['tongs',/\btongs\b/gi],
 ['knife',/\b(?:chef'?s? )?knives\b|\b(?:chef'?s? )?knife\b/gi],
 ['parchment paper',/\bparchment paper\b/gi],['aluminum foil',/\b(?:alumin(?:um|ium) foil|tin[ -]?foil)\b/gi],
 ['plastic wrap',/\b(?:plastic wrap|cling film)\b/gi],['cooking twine',/\b(?:kitchen|butcher'?s?|cooking) twine\b/gi]
];
const EQUIP_DIMENSION=/(\d+(?:\.\d+)?)\s*(?:[- ]?(?:inches?|in\.?|cm|centimeters?)|["″])?\s*(?:[x×]|-?by-?)\s*(\d+(?:\.\d+)?)\s*(?:[- ]?(inches?|in\.?|cm|centimeters?)|(["″]))?|\b(\d+(?:\.\d+)?)\s*(?:[- ]?(inches?|in\.?|cm|centimeters?)|(["″]))/i;
function equipmentDimensions(value){
    const m=String(value||'').match(EQUIP_DIMENSION);
    if(!m)return '';
    const unit=m[3]||m[6]||(/\bcm\b|centimeters?/i.test(m[0])?'cm':'in');
    return [Number(m[1]||m[5]),...(m[2]?[Number(m[2])]:[])].sort((a,b)=>a-b).join('x')+(/^(?:cm|centimeter)/i.test(unit)?'cm':'in');
}
function equipmentClass(value){
    const text=String(value||'');
    for(const [key,pattern] of EQUIPMENT_PATTERNS){pattern.lastIndex=0;if(pattern.test(text))return key;}
    return '';
}
function equipmentKind(name){
    return /\b(?:disposable|single[ -]use|parchment paper|alumin(?:um|ium) foil|tin[ -]?foil|plastic wrap|cling film|twine)\b|\bfoil\s+(?:roasting |baking )?pans?\b/i.test(name)?'consumable':'reusable';
}
function itemEquipmentKind(item){
    if(!item)return '';
    if(EQUIPMENT_KINDS.includes(item.usageType))return item.usageType;
    // Old generic equipment is protected by default, not rewritten on upgrade.
    if(String(item.category||'').toLowerCase()==='equipment')return equipmentKind(item.name);
    return '';
}
function equipmentOption(raw){
    const name=String(raw?.name??'').trim();
    return {name,itemId:typeof raw?.itemId==='string'&&raw.itemId?raw.itemId:null,
        kind:raw?.kind==='consumable'?'consumable':'reusable',
        specification:String(raw?.specification??'').trim(),
        amount:typeof raw?.amount==='string'?raw.amount.trim():'',};
}
function equipmentOptionLabel(o){return [o.name,o.specification&&'('+o.specification+')',o.amount&&'· '+o.amount].filter(Boolean).join(' ');}
function equipmentGroupLabel(g){return g.options.map(equipmentOptionLabel).join(' OR ')+(g.optional?' (optional)':'');}
function equipmentMatchKey(o){
    const combined=o.name+' '+o.specification;
    return [equipmentClass(combined)||importNameKey(o.name),equipmentDimensions(combined),
        ['nonstick','cast iron','glass','metal','ceramic','round','square','rectangular'].filter(x=>x==='nonstick'?/\bnon[ -]?stick\b/i.test(combined):new RegExp('\\b'+x.replace(' ','[ -]')+'\\b','i').test(combined)).join(','),o.kind].join('|');
}
function equipmentItemCompatibility(option,item){
    if(!item)return 'Unlinked — review';
    const type=itemEquipmentKind(item);
    if(type&&type!==option.kind)return 'Different item type — review';
    const need=option.name+' '+option.specification,have=item.name+' '+(item.equipmentSpecification||'');
    const dim=equipmentDimensions(option.specification)||equipmentDimensions(option.name),actual=equipmentDimensions(item.equipmentSpecification)||equipmentDimensions(item.name);
    if(equipmentDimensions(option.specification)&&equipmentDimensions(option.name)&&equipmentDimensions(option.specification)!==equipmentDimensions(option.name))return 'Conflicting recipe dimensions — review';
    if(equipmentDimensions(item.equipmentSpecification)&&equipmentDimensions(item.name)&&equipmentDimensions(item.equipmentSpecification)!==equipmentDimensions(item.name))return 'Conflicting inventory dimensions — review';
    if(dim&&dim!==actual)return actual?'Size differs · '+(item.equipmentSpecification||item.name):'Size not verified';
    if(/\bnon[ -]?stick\b/i.test(need)&&!/\bnon[ -]?stick\b/i.test(have))return 'Nonstick surface not verified';
    for(const material of ['cast iron','glass','metal','ceramic','round','square','rectangular']){
        const pattern=new RegExp('\\b'+material.replace(' ','[ -]')+'\\b','i');
        if(pattern.test(need)&&!pattern.test(have))return material+' requirement not verified';
    }

    const a=equipmentClass(need),b=equipmentClass(have);
    if(importNameKey(option.name)!==importNameKey(item.name)&&(!a||!b||a!==b)){
        // A generic "pan", "pot" or "bowl" can be explicitly linked, but
        // a specific type is not silently replaced with a generic one.
        if(!(a==='pan'&&/pan|skillet/.test(b)||a==='pot'&&/pot|oven/.test(b)||a==='bowl'&&b==='mixing bowl'))return 'Different item — review';
    }
    // Arbitrary typed specification is a requirement, not a guessed match.
    const extra=String(option.specification||'').replace(EQUIP_DIMENSION,'').trim();
    if(extra&&!importNameKey(have).includes(importNameKey(extra)))return 'Specification not verified';
    return '';
}
function equipmentExactMatch(option,items){
    const candidates=items.filter(item=>!equipmentItemCompatibility(option,item)&&
        (importNameKey(item.name)===importNameKey(option.name)||
         equipmentMatchKey(option)===equipmentMatchKey({name:item.name,specification:item.equipmentSpecification||'',kind:itemEquipmentKind(item)||equipmentKind(item.name)})));
    return candidates.length===1?candidates[0]:null;
}
function equipmentAvailability(option,lookup=itemFor,stock=inventoryFor){
    const item=option.itemId?lookup(option.itemId):null;
    const issue=equipmentItemCompatibility(option,item);
    if(issue)return {item,ready:false,missing:!item||stock(item.id)?.status==='out',label:issue};
    const q=item.quantityTracking, state=stock(item.id)?.status||'unknown';
    if(state==='out'||q?.kind!=='spare'&&q?.count===0)return {item,ready:false,missing:true,label:'Out'};
    const amount=option.kind==='reusable'&&/^\d+$/.test(option.amount)?Number(option.amount):equipmentUsageAmount(option,item);
    if(amount!==null&&q?.kind!=='spare'&&typeof q?.count==='number'&&q.count<amount)return {item,ready:false,missing:true,label:'Not enough on hand'};
    if(state==='good'&&amount!==null&&amount>1&&(q?.kind==='spare'||typeof q?.count!=='number'))return {item,ready:false,missing:false,label:'Quantity not checked'};
    return {item,ready:state==='good',missing:false,label:state==='good'?'Available':state==='low'?'Low — review':'Not checked'};
}
function equipmentUsageAmount(option,item){
    // Only suggest a deduction in identical, explicitly stated inventory
    // units, or a stated count of individual items. Never convert packages.
    const q=item?.quantityTracking;
    if(!q||q.kind==='spare'||option.kind!=='consumable'||itemEquipmentKind(item)==='reusable')return null;
    const m=String(option.amount||'').match(/^(\d+(?:\.\d+)?)\s*(.*?)$/);
    if(!m||Number(m[1])<=0)return null;
    const unit=String(q.unit||'').toLowerCase(),requested=m[2].toLowerCase();
    if(requested){
        const same=typeof canonicalQuantityUnit==='function'?canonicalQuantityUnit(unit)===canonicalQuantityUnit(requested):unit===requested;
        if(!unit||!same)return null;
    }else if(!/^(?:unit|piece|pan)s?$/.test(unit))return null;
    return Number(m[1]);
}
function equipmentFromText(source,{explicit=false,items=[]}={}){
    const result=[];
    const clean=normalizeImportedMarkup(String(source||''));
    let methodSpecific=false;
    const hasAlternativeMethods=(clean.match(/(?:^|\n)\s*(?:[\w -]+) method\s*:/gi)||[]).length>1;
    for(const raw of clean.split(/\n|(?<=[.!?])\s+(?=[A-Z])/)){
        const line=stripImportedListMarker(raw);if(!line||importedWebsiteChrome(line))continue;
        if(hasAlternativeMethods&&/^[\w -]+ method\s*:/i.test(line))methodSpecific=true;
        const hits=[];
        for(const [,pattern] of EQUIPMENT_PATTERNS){
            for(const m of line.matchAll(new RegExp(pattern.source,pattern.flags))){
                if(hits.some(h=>m.index<h.end&&m.index+m[0].length>h.start))continue;
                // A bare action ("whisk together", "microwave for ...",
                // "grill until ...") is not an explicit tool name.
                const before=line.slice(0,m.index),after=line.slice(m.index+m[0].length);
                if(!explicit&&/^(?:whisk|microwave|grill)$/i.test(m[0])&&!/\b(?:a|an|the|your|with|in|on|using|preheat)\s*$/i.test(before))continue;
                if(!explicit&&/^(?:pot|pan|bowl)$/i.test(m[0])&&!/\b(?:a|an|the|your|in|into|on|with|to|of|or|and|use)\b(?:\s+[\w\d"″×.-]+){0,7}\s*$/i.test(before))continue;
                let prefix=before.match(/(?:\b(?:disposable|single[ -]use|non[ -]?stick|cast[ -]iron|glass|metal|ceramic|round|square|rectangular|foil|large|small|medium)\s+|\b\d+(?:\.\d+)?\s*(?:["″]|(?:-?inch(?:es)?|cm))?\s*(?:[x×]|-?by-?)\s*\d+(?:\.\d+)?\s*(?:["″]|(?:-?inch(?:es)?|cm))?\s+|\b\d+(?:\.\d+)?\s*(?:["″]|-?inch(?:es)?|cm)\s+)+$/i)?.[0]||'';
                const start=m.index-prefix.length,end=m.index+m[0].length;
                const name=(prefix+m[0]).trim();
                const countPrefix=line.slice(0,start).match(/\b(\d+|a|an|one|two|three)\s+$/i)?.[1]?.toLowerCase();
                const measuredPrefix=line.slice(0,start).match(/\b(\d+(?:\.\d+)?)\s+(sheets?|rolls?|pieces?|units?)\s+of\s*$/i);
                const kind=equipmentKind(name),amount=kind==='consumable'&&measuredPrefix?measuredPrefix[1]+' '+measuredPrefix[2]:(countPrefix&&!/^(?:a|an|one)$/.test(countPrefix)||kind==='consumable'&&countPrefix)?({a:'1',an:'1',one:'1',two:'2',three:'3'}[countPrefix]||countPrefix):'';
                const option={name,itemId:null,kind,specification:'',amount};
                option.itemId=equipmentExactMatch(option,items)?.id||null;
                hits.push({start,end,option});
            }
        }
        hits.sort((a,b)=>a.start-b.start);
        if(explicit&&!hits.length){const name=line.trim();if(name&&name.length<=200){const option={name,itemId:null,kind:equipmentKind(name),specification:'',amount:''};option.itemId=equipmentExactMatch(option,items)?.id||null;hits.push({start:0,end:line.length,option});}}
        for(let i=0;i<hits.length;i++){
            const first=hits[i];const options=[first.option];
            while(i+1<hits.length&&/^\s*(?:,\s*)?or\s+(?:(?:a|an|the|your)\s+)?$/i.test(line.slice(hits[i].end,hits[i+1].start))){options.push(hits[++i].option);}
            const conditional=/\b(?:optional|if (?:you (?:have|own)|available|desired)|if using|if needed)\b/i;
            const after=line.slice(hits[i].end,hits[i+1]?.start??line.length);
            const optional=methodSpecific||/^if\b/i.test(line)&&conditional.test(line)||conditional.test(after)||/\boptional\s*$/i.test(line.slice(0,first.start));
            const group={options,optional,source:line.slice(0,500)};
            const key=options.map(equipmentMatchKey).sort().join(' OR ');
            const prior=result.find(g=>g.options.map(equipmentMatchKey).sort().join(' OR ')===key);
            if(!prior&&result.length<80)result.push(group);
            else if(prior){if(!optional)prior.optional=false;for(const opt of prior.options){const other=options.find(o=>equipmentMatchKey(o)===equipmentMatchKey(opt));if(other&&!opt.amount&&other.amount)opt.amount=other.amount;}}
        }
    }
    return result;
}
function mergeEquipmentSuggestions(base,more){
    const seen=new Set(base.map(g=>g.options.map(equipmentMatchKey).sort().join(' OR ')));
    return [...base,...more.filter(g=>{const key=g.options.map(equipmentMatchKey).sort().join(' OR ');if(seen.has(key))return false;seen.add(key);return true;})];
}
function savedEquipmentRequirements(recipe){
    if(!Array.isArray(recipe?.equipmentRequirements))return null;
    return recipe.equipmentRequirements.flatMap(g=>{
        if(!g||!Array.isArray(g.options))return [];
        const options=g.options.filter(Boolean).map(equipmentOption).filter(o=>o.name);
        return options.length?[{options,optional:g.optional===true,source:typeof g.source==='string'?g.source:''}]:[];
    });
}
function equipmentDraftFor(recipe,items=[]){
    const saved=savedEquipmentRequirements(recipe);
    if(saved!==null)return saved;
    const legacy=lines(asLines(recipe?.equipment)).map(line=>{
        const source=stripImportedListMarker(normalizeImportedMarkup(line));
        const options=splitImportTopLevel(source,/^\s+or\s+/i).filter(Boolean).map(name=>{const option=equipmentOption({name,kind:equipmentKind(name)});option.itemId=equipmentExactMatch(option,items)?.id||null;return option;});
        return {options,optional:/\boptional\b/i.test(source),source};
    }).filter(group=>group.options.length);
    return mergeEquipmentSuggestions(legacy,equipmentFromText(asLines(recipe?.instructions),{items}));
}
function equipmentReadiness(groups,lookup=itemFor,stock=inventoryFor){
    return groups.map(group=>({group,options:group.options.map(option=>({option,...equipmentAvailability(option,lookup,stock)}))})).map(row=>({...row,ready:row.options.some(o=>o.ready)}));
}
function equipmentNearMatches(option,items){
    const needed=equipmentClass(option.name);
    if(!needed)return [];
    return items.filter(item=>{
        const kind=itemEquipmentKind(item),actual=equipmentClass(item.name);
        return (!kind||kind===option.kind)&&(actual===needed||needed==='pan'&&/pan|skillet/.test(actual)||actual==='pan'&&/pan|skillet/.test(needed));
    }).slice(0,3);
}
function equipmentReadinessHTML(groups,{recipeId='',selected=null,unreviewed=false}={}){
    if(!groups.length)return '';
    const rows=equipmentReadiness(groups),required=rows.filter(r=>!r.group.optional),ready=rows.filter((r,i)=>!r.group.optional&&(selected?r.options[selected[i]]?.ready:r.ready)).length;
    const attention=ready!==required.length||unreviewed;
    return '<details class="compact-section equipment-readiness" '+(selected&&attention?'open':'')+'><summary>Required equipment · '+(unreviewed?'Review detected equipment':required.length?ready+' of '+required.length+' ready':'Optional only')+'</summary>'+
        (unreviewed?'<p class="muted">Suggestions from the original recipe — edit to confirm. No supplies will be deducted from suggestions.</p>':'')+
        rows.map(({group,options},i)=>{
            const choice=selected?.[i];
            return '<div class="equipment-readiness-row"><strong>'+escapeHTML(equipmentGroupLabel(group))+'</strong>'+
              (selected&&!unreviewed&&(options.length>1||group.optional)?'<label>Use for this meal<select data-equipment-choice="'+i+'">'+(group.optional?'<option value="-1" '+(choice===-1?'selected':'')+'>Skip optional equipment</option>':'')+options.map((o,j)=>'<option value="'+j+'" '+(choice===j?'selected':'')+'>'+escapeHTML(equipmentOptionLabel(o.option))+'</option>').join('')+'</select></label>':'')+
              options.map((o,j)=>'<div class="equipment-option-status"><span class="'+(o.ready?'success-text':o.missing?'danger-text':'warning-text')+'">'+escapeHTML([options.length>1?o.option.name:'',o.item&&o.item.name!==o.option.name?o.item.name:'',o.label].filter(Boolean).join(' · '))+'</span>'+
                (!unreviewed&&recipeId&&!o.ready?(o.item&&!equipmentItemCompatibility(o.option,o.item)&&shoppingListHasItem(o.item.id)?'<span class="recipe-on-list">✓ On list</span>':o.missing||!o.item||equipmentItemCompatibility(o.option,o.item)?'<button type="button" class="secondary-button" data-equipment-shop="'+i+':'+j+'" data-equipment-recipe="'+escapeHTML(recipeId)+'">+ Shop '+escapeHTML(o.option.name)+'</button>':''):'')+'</div>'+(!o.item?equipmentNearMatches(o.option,appItems).map(item=>'<p class="muted equipment-near-match">Inventory: '+escapeHTML(item.name+(item.equipmentSpecification?' · '+item.equipmentSpecification:'')+' — '+(equipmentItemCompatibility(o.option,item)||'Possible match; link in Edit Recipe'))+'</p>').join(''):'')).join('')+
              (group.source?'<details class="equipment-source"><summary>Original wording</summary><p class="recipe-text">'+escapeHTML(group.source)+'</p></details>':'')+'</div>';
        }).join('')+'</details>';
}
function defaultEquipmentChoices(groups){
    return equipmentReadiness(groups).map(r=>r.group.optional?-1:Math.max(0,r.options.findIndex(o=>o.ready)));
}
function selectedEquipment(groups,choices){return groups.flatMap((g,i)=>g.options[choices[i]]?[g.options[choices[i]]]:[]);}
function equipmentSessionRows(groups,choices,unreviewed=false){
    return selectedEquipment(groups,choices).map(o=>({name:equipmentOptionLabel(o),id:unreviewed?null:o.itemId,kind:o.kind,amount:o.amount,specification:o.specification,requirementName:o.name,checked:false,unreviewed}));
}
function equipmentEditorGroupStatus(g){
    return g.options.every(o=>o.name&&o.itemId&&equipmentAvailability(o).ready)?'Available':g.options.some(o=>o.name&&o.itemId&&equipmentAvailability(o).ready)?'An option available':'Review';
}
function equipmentEditorHTML(groups,items){
    const choices=items.slice().sort((a,b)=>a.name.localeCompare(b.name));
    return groups.map(g=>'<details class="equipment-edit-group" '+(g.options.some(o=>!o.name)?'open':'')+'><summary>'+escapeHTML(equipmentGroupLabel(g).replace(/^\s*$/,'New equipment'))+' · '+equipmentEditorGroupStatus(g)+'</summary><div class="equipment-edit-head"><label class="kitchen-check"><input type="checkbox" class="equipment-optional" '+(g.optional?'checked':'')+'> Optional</label><button type="button" class="secondary-button" data-equipment-remove>Remove</button></div>'+
       g.options.map((o,i)=>'<div class="equipment-edit-option">'+(i?'<span class="muted">OR</span>':'')+'<label>Equipment or supply<input class="equipment-name" value="'+escapeHTML(o.name)+'" maxlength="200" placeholder="e.g. 9 × 9-inch baking pan"></label>'+
       '<label>Type<select class="equipment-kind"><option value="reusable" '+(o.kind==='reusable'?'selected':'')+'>Reusable equipment</option><option value="consumable" '+(o.kind==='consumable'?'selected':'')+'>Consumable supply</option></select></label>'+
       '<label>Link inventory item<select class="equipment-item"><option value="">Keep unlinked</option>'+choices.map(item=>'<option value="'+escapeHTML(item.id)+'" '+(item.id===o.itemId?'selected':'')+'>'+escapeHTML(item.name)+'</option>').join('')+(o.itemId&&!choices.some(x=>x.id===o.itemId)?'<option value="'+escapeHTML(o.itemId)+'" selected>Missing inventory item</option>':'')+'</select></label>'+
       '<p class="muted equipment-editor-status">'+escapeHTML(o.name?equipmentAvailability(o).label:'Choose or enter equipment')+'</p><label>Specification (optional)<input class="equipment-spec" maxlength="160" value="'+escapeHTML(o.specification)+'" placeholder="e.g. 9 × 9 inches"></label>'+
       '<label>Amount (optional)<input class="equipment-amount" maxlength="80" value="'+escapeHTML(o.amount)+'" placeholder="e.g. 1 or 2 sheets"></label>'+
       (i?'<button type="button" class="secondary-button" data-equipment-remove-option>Remove alternative</button>':'')+'</div>').join('')+
       '<button type="button" class="secondary-button" data-equipment-add-option>+ OR alternative</button>'+
       (g.source?'<details class="equipment-source"><summary>Original wording</summary><p class="recipe-text">'+escapeHTML(g.source)+'</p></details>':'')+'<input type="hidden" class="equipment-original" value="'+escapeHTML(g.source||'')+'"></details>').join('');
}
function readEquipmentEditor(container,strict=true){
    return [...container.querySelectorAll('.equipment-edit-group')].flatMap(group=>{
        const options=[...group.querySelectorAll('.equipment-edit-option')].flatMap(row=>{
            const get=sel=>row.querySelector(sel).value;
            const o=equipmentOption({name:get('.equipment-name'),itemId:get('.equipment-item'),kind:get('.equipment-kind'),specification:get('.equipment-spec'),amount:get('.equipment-amount')});
            if(!o.name&&strict)throw Error('Name every equipment option, or remove the empty row.');
            if(strict&&o.itemId){const item=itemFor(o.itemId),type=itemEquipmentKind(item);if(!item)throw Error('An equipment item is missing. Choose another item or keep it unlinked.');if(type&&type!==o.kind)throw Error('Item type differs for '+o.name+'. Change the type or link a different item.');}
            return [o];
        });
        if(strict){const ids=options.map(o=>o.itemId).filter(Boolean);if(new Set(ids).size!==ids.length)throw Error('Choose a different inventory item for each OR alternative.');}
        return options.length?[{options,optional:group.querySelector('.equipment-optional').checked,source:group.querySelector('.equipment-original').value}]:[];
    });
}
function renderEquipmentEditor(container,groups){
    container.innerHTML=equipmentEditorHTML(groups,appItems);
}
function blankEquipmentGroup(){return {options:[equipmentOption({})],optional:false,source:''};}
function setupEquipmentEditor(container,addButton,detectButton,source){
    addButton.addEventListener('click',()=>{const groups=readEquipmentEditor(container,false);groups.push(blankEquipmentGroup());renderEquipmentEditor(container,groups);});
    detectButton?.addEventListener('click',()=>{const groups=readEquipmentEditor(container,false);const text=source();renderEquipmentEditor(container,mergeEquipmentSuggestions(groups,equipmentFromText(text,{items:appItems})));container._equipmentSource=text;});
    container.addEventListener('click',event=>{
        const b=event.target.closest('button');if(!b)return;
        const group=b.closest('.equipment-edit-group');if(!group)return;
        const i=[...container.querySelectorAll('.equipment-edit-group')].indexOf(group),groups=readEquipmentEditor(container,false);
        const removing=b.hasAttribute('data-equipment-remove');
        if(removing)groups.splice(i,1);
        else if(b.hasAttribute('data-equipment-add-option'))groups[i].options.push(equipmentOption({}));
        else if(b.hasAttribute('data-equipment-remove-option'))groups[i].options.splice([...group.querySelectorAll('.equipment-edit-option')].indexOf(b.closest('.equipment-edit-option')),1);
        else return;
        renderEquipmentEditor(container,groups);
        if(!removing){const next=container.querySelectorAll('.equipment-edit-group')[i];if(next)next.open=true;}
    });
    container.addEventListener('change',event=>{
        const input=event.target,group=input.closest('.equipment-edit-group');if(!group)return;
        if(input.classList.contains('equipment-item')){
            const row=input.closest('.equipment-edit-option'),item=itemFor(input.value);
            if(item){
                if(!row.querySelector('.equipment-name').value.trim()){
                    row.querySelector('.equipment-name').value=item.name;
                    const kind=itemEquipmentKind(item);if(kind==='consumable'||kind==='reusable')row.querySelector('.equipment-kind').value=kind;
                }
            }
        }
        const i=[...container.querySelectorAll('.equipment-edit-group')].indexOf(group),g=readEquipmentEditor(container,false)[i];
        if(g){
            group.querySelector('summary').textContent=equipmentGroupLabel(g)+' · '+equipmentEditorGroupStatus(g);
            [...group.querySelectorAll('.equipment-editor-status')].forEach((label,j)=>{label.textContent=g.options[j].name?equipmentAvailability(g.options[j]).label:'Choose or enter equipment';});
        }
    });
}
// Create and link a missing requirement only after an explicit shopping action.
// One transaction preserves existing shopping quantity, checked state and note.
function shopEquipmentRequirement(recipeId,groupIndex,optionIndex,expected){
    return new Promise((resolve,reject)=>{
        const tx=db.transaction(['recipes','items','inventory','shoppingList'],'readwrite');
        const recipes=tx.objectStore('recipes'),items=tx.objectStore('items'),inventory=tx.objectStore('inventory'),shopping=tx.objectStore('shoppingList');
        const rs=recipes.get(recipeId),is=items.getAll(),ss=shopping.getAll();
        let pending=3,result,err,changed=false;
        const apply=()=>{if(--pending)return;try{
            const recipe=rs.result,groups=savedEquipmentRequirements(recipe),option=groups?.[groupIndex]?.options?.[optionIndex];
            if(!option||JSON.stringify(option)!==JSON.stringify(expected))throw Error('Recipe equipment changed. Reopen the recipe and try again.');
            let item=option.itemId?is.result.find(x=>x.id===option.itemId):null;
            if(item&&equipmentItemCompatibility(option,item))item=null;
            if(!item){
                item=equipmentExactMatch(option,is.result);
                if(!item){
                    const name=[option.name,option.specification].filter(Boolean).join(' ');
                    if(is.result.some(x=>importNameKey(x.name)===importNameKey(name)))throw Error('An item with this name exists but needs review. Link or correct it in Edit Recipe.');
                    item={id:createId(),name,category:'Equipment',usageType:option.kind,equipmentSpecification:option.specification,storage:'',notes:'',trackInventory:true,restock:true,storeLocations:{},updatedAt:new Date().toISOString()};
                    if(typeof allowedQuantitySuggestion==='function'){const unit=allowedQuantitySuggestion(item);if(unit)item.quantityTracking={count:null,kind:'total',unit};}
                    items.add(item);inventory.add({id:item.id,itemId:item.id,status:'unknown',updatedAt:item.updatedAt});changed=true;
                }
                option.itemId=item.id;recipes.put({...recipe,equipmentRequirements:groups,updatedAt:new Date().toISOString()});changed=true;
            }
            if(!ss.result.some(entry=>entry.itemId===item.id)){
                shopping.add({id:createId(),itemId:item.id,quantity:equipmentUsageAmount(option,item)??1,checked:false,addedDate:localDate(),updatedAt:new Date().toISOString()});changed=true;
            }
            result=item;
        }catch(e){err=e;tx.abort();}};
        rs.onsuccess=apply;is.onsuccess=apply;ss.onsuccess=apply;
        tx.oncomplete=()=>{if(changed)window.cloudLocalChanged?.();resolve(result);};
        tx.onabort=()=>reject(err||tx.error||Error('Shopping list update cancelled.'));
        tx.onerror=()=>{};
    });
}
async function handleEquipmentShopping(button){
    const recipe=appRecipes.find(r=>r.id===button.dataset.equipmentRecipe),[i,j]=button.dataset.equipmentShop.split(':').map(Number);
    const option=savedEquipmentRequirements(recipe)?.[i]?.options?.[j];if(!option)return;
    if((!option.itemId||equipmentItemCompatibility(option,itemFor(option.itemId)))&&!confirm('Link or create “'+option.name+'” and add it to your shopping list? A new item is marked Not checked.'))return;
    button.disabled=true;
    try{await shopEquipmentRequirement(recipe.id,i,j,option);await refreshApp();return true;}
    catch(error){alert(error.message||'Unable to add equipment.');}
    finally{button.disabled=false;}
}

function openRecipeEditor(id) {
    editingRecipe = id ? appRecipes.find(r=>r.id===id) : null;
    if (id && !editingRecipe) return;
    const recipe = editingRecipe || {};
    const deleteButton = field('recipe-delete');
    deleteButton.hidden = !editingRecipe || activeScreen === 'kitchen';
    deleteButton.dataset.id = editingRecipe?.id || '';
    field('recipe-editor-title').textContent = id ? 'Edit Recipe' : 'New Recipe';
    for (const [key,value] of Object.entries({'recipe-name':recipe.name,'recipe-description':recipe.description,'recipe-servings':recipe.servings,'recipe-source':recipe.sourceUrl,'recipe-instructions':asLines(recipe.instructions),'recipe-notes':recipe.notes})) field(key).value = value ?? '';
    const equipmentReview=field('recipe-equipment');
    renderEquipmentEditor(equipmentReview,equipmentDraftFor(recipe,appItems));equipmentReview._equipmentSource=field('recipe-instructions').value;
    const stepContainer=field('recipe-step-review');stepContainer.replaceChildren();stepContainer._stepSource=null;
    const savedSteps=validInstructionPlan(recipe);
    if(savedSteps)renderInstructionReview(stepContainer,asLines(recipe.instructions),savedSteps);
    setGroupReordering(false);field('recipe-editor-ingredients').replaceChildren(); recipeGroupMetadata = new WeakMap();refreshReorderControls();
    field('recipe-editor-form').querySelectorAll('details').forEach(d=>d.open=false);
    if(savedEquipmentRequirements(recipe)===null&&equipmentReview.querySelector('.equipment-edit-group'))equipmentReview.closest('details').open=true;
    recipeEditorSections(recipe.ingredients).forEach(section=>appendIngredientGroup(section.ingredient||{},false,section));
    showScreen('edit-recipe');
}
async function saveRecipeEditor(event) {
    event.preventDefault();
    const name = field('recipe-name').value.trim(); if (!name) return;
    const ingredients = [];
    for (const group of field('recipe-editor-ingredients').querySelectorAll('.ingredient-group')) {
        try{ingredients.push(...encodeEditorGroup(group));}
        catch(e){group.open=true;alert(e.message);return;}
    }
    const previous = editingRecipe || {};
    const current = editingRecipe ? await getRecord("recipes", editingRecipe.id) : null;
    if(editingRecipe&&!current){alert("This recipe was removed. Return to Recipes before editing again.");return;}
    const equipmentReview=field('recipe-equipment'),source=field('recipe-instructions').value;
    if(equipmentReview._equipmentSource!==source){
        const before=readEquipmentEditor(equipmentReview,false),after=mergeEquipmentSuggestions(before,equipmentFromText(source,{items:appItems}));
        equipmentReview._equipmentSource=source;
        if(after.length>before.length){renderEquipmentEditor(equipmentReview,after);equipmentReview.closest('details').open=true;alert('New equipment mentions were found. Review them, then save again.');return;}
    }
    let equipmentRequirements;try{equipmentRequirements=readEquipmentEditor(equipmentReview);}catch(error){equipmentReview.closest('details').open=true;alert(error.message);return;}
    const instructions=field('recipe-instructions').value===asLines(previous.instructions)?previous.instructions??[]:field('recipe-instructions').value.split('\n');
    const instructionPlan=readInstructionReview(field('recipe-step-review'),asLines(instructions));
    await saveRecord('recipes',{...previous,favorite:current?.favorite===true,instructionPlan,name,description:field('recipe-description').value.trim(),servings:readRecipeServings(field('recipe-servings').value),sourceUrl:field('recipe-source').value.trim(),ingredients,instructions,equipment:equipmentRequirements.map(equipmentGroupLabel),equipmentRequirements,...(savedEquipmentRequirements(previous)===null&&previous.equipment?.length?{originalEquipmentText:asLines(previous.equipment)}:{}),notes:field('recipe-notes').value.trim(),draft:false,createdAt:previous.createdAt || new Date().toISOString()});
    await refreshApp(); if (!window.returnToKitchen?.()) showScreen('recipes');
}
async function removeRecipe(id) {
    const recipe = appRecipes.find(r=>r.id===id);
    if (recipe && confirm(`Delete recipe "${recipe.name}"? Inventory items will not be deleted.`)) {
        await deleteRecord('recipes',id);
        editingRecipe = null;
        showScreen('recipes');
    }
}
// Preserve the existing bulk action's confirmed-Out semantics and explicit
// alternative selection. An already-listed alternative satisfies a choice group.
function unlistedRecipeCandidates(group) {
    if (group.optional || recipeGroupState(group)!=="out") return [];
    const candidates=ingredientIds(group).filter(id=>itemFor(id) && itemFor(id).restock!==false);
    return candidates.some(shoppingListHasItem)?[]:candidates;
}
function recipeShoppingAction(item,status) {
    if(!item)return "";
    if(shoppingListHasItem(item.id))return '<span class="recipe-on-list" role="status"><span aria-hidden="true">✓</span> On list</span>';
    if(item.restock===false||status==="good")return "";
    return `<button type="button" class="secondary-button" data-action="add-recipe-shopping" data-id="${escapeHTML(item.id)}">+ Shop ${escapeHTML(item.name)}</button>`;
}
async function shopRecipe(id) {
    const recipe = appRecipes.find(r=>r.id===id); if (!recipe) return;
    const selected = new Set();
    for (const group of recipe.ingredients || []) {
        const candidates=unlistedRecipeCandidates(group);
        if (!candidates.length) continue;
        if(candidates.some(id=>selected.has(id))) continue;
        // Do not silently pick a substitute: ask which to buy if more than one.
        if (candidates.length === 1) selected.add(candidates[0]);
        else {
            const answer=prompt('Choose one ingredient to buy (number), or Cancel to skip:\n'+candidates.map((id,i)=>`${i+1}. ${itemFor(id).name}`).join('\n'),'1');
            if(answer!==null&&/^\d+$/.test(answer.trim())&&candidates[Number(answer)-1])selected.add(candidates[Number(answer)-1]);
        }
    }
    if(!selected.size)return;
    let added=false;
    for (const itemId of selected) if(await addToShoppingList(itemId,{preserveExisting:true}))added=true;
    if(added)showScreen('shopping');
}
function repeatedRecipeAmounts(groups){
    const totals=new Map();
    const gcd=(a,b)=>b?gcd(b,a%b):a;
    for(const g of groups){
        if(g.optional||ingredientIds(g).length!==1)continue;
        const key=g.itemId, amount=String(g.quantity??'').trim();
        if(!totals.has(key))totals.set(key,{name:itemFor(key)?.name||g.name,entries:[],labels:[]});
        totals.get(key).entries.push(g.quantityNeedsReview?null:amount);totals.get(key).labels.push(g.importLabel||g.name||'');
    }
    const results=[];
    for(const entry of totals.values()){
        if(entry.entries.length<2||entry.entries.some(x=>x===null))continue;
        const parsed=entry.entries.map(text=>{
            const match=text.match(/^(?:(\d+)\s+)?(\d+)(?:\/(\d+)|\.(\d+))?(?:\s+(teaspoons?|tsp\.?|tablespoons?|tbsp\.?|cups?|grams?|g|ounces?|oz\.?|ml|lbs?|pounds?))?$/i);
            if(!match)return null;
            const [,whole,n,d,decimal,unit='']=match;if(whole&&!d)return null;const den=d?Number(d):decimal?10**decimal.length:1;
            const num=(whole?Number(whole)*den:0)+(decimal?Number(n)*den+Number(decimal):Number(n));
            if(!Number.isSafeInteger(num)||!Number.isSafeInteger(den)||den<1||den>10000)return null;
            const u=unit.toLowerCase().replace(/\./g,'');const canonical=/^(tsp|teaspoons?)$/.test(u)?'tsp':/^(tbsp|tablespoons?)$/.test(u)?'tbsp':/^cups?$/.test(u)?'cup':/^(grams?|g)$/.test(u)?'g':/^(ounces?|oz)$/.test(u)?'oz':/^(lbs?|pounds?)$/.test(u)?'lb':u;
            return {num,den,unit:canonical};
        });
        let total=entry.entries.map(x=>x||'unspecified').join(' + ');
        if(new Set(entry.labels.map(importNameKey)).size>1)total=entry.entries.map((amount,i)=>[amount||'unspecified',entry.labels[i]].join(' ')).join(' + ');
        else if(parsed.every(p=>p&&p.unit===parsed[0].unit)){
            let n=0,d=1;for(const p of parsed){n=n*p.den+p.num*d;d*=p.den;const div=gcd(n,d);n/=div;d/=div;}
            if(Number.isSafeInteger(n)&&Number.isSafeInteger(d)&&d>0){const whole=Math.floor(n/d),rest=n%d;total=(rest?(whole?whole+' ':'')+rest+'/'+d:String(whole))+(parsed[0].unit?' '+parsed[0].unit:'');}
        }
        results.push({name:entry.name,total});
    }
    return results;
}
// Favorites are stored with the recipe so they survive reloads, backups and sync.
function favoriteRecipeOrder(recipes){
    return [...recipes.filter(r=>r.favorite===true),...recipes.filter(r=>r.favorite!==true)];
}
function recipeFavoriteButton(recipe){
    const favorite=recipe.favorite===true,label=(favorite?'Remove ':'Add ')+recipe.name+(favorite?' from favorites':' to favorites');
    return '<button type="button" class="secondary-button recipe-favorite" data-recipe-favorite="'+escapeHTML(recipe.id)+'" aria-label="'+escapeHTML(label)+'" title="'+escapeHTML(label)+'" aria-pressed="'+favorite+'">'+(favorite?'★':'☆')+'</button>';
}
function toggleRecipeFavorite(id){
    return new Promise((resolve,reject)=>{
        const tx=db.transaction("recipes","readwrite"),store=tx.objectStore("recipes");
        let result=null;
        tx.oncomplete=()=>{if(result)window.cloudLocalChanged?.();resolve(result);};
        tx.onerror=()=>reject(tx.error);
        tx.onabort=()=>reject(tx.error||Error("Favorite update canceled."));
        const request=store.get(id);
        request.onsuccess=()=>{
            const current=request.result;
            if(!current)return;
            result={...current,favorite:current.favorite!==true,updatedAt:new Date().toISOString()};
            store.put(result);
        };
    });
}

// Explicit allowlist: only recipe content and ingredient names/cooking fields.
// Do not copy item records, statuses, purchases, locations, personal notes, or IDs.
function shareRecipeValue(value){
    return typeof value==="string"?value.trim():typeof value==="number"&&Number.isFinite(value)?String(value):"";
}
function shareRecipeLines(value){
    if(Array.isArray(value))return value.flatMap(row=>{
        const text=typeof row==="string"?row:typeof row?.text==="string"?row.text:typeof row?.instruction==="string"?row.instruction:"";
        return text.split(/\r?\n/);
    });
    return typeof value==="string"?value.split(/\r?\n/):[];
}
function shareRecipeSource(value){
    if(typeof value!=="string"||!value.trim())return "";
    try{
        const url=new URL(value.trim());
        return ["https:","http:"].includes(url.protocol)&&!url.username&&!url.password?url.href:"";
    }catch{return "";}
}
function shareDuration(value){
    if(value===null||value===undefined||value===""||typeof value!=="number"&&typeof value!=="string")return null;
    const n=Number(value);
    return Number.isFinite(n)&&n>=0&&n<=1440?n:null;
}
function formatShareMinutes(value){
    if(Number.isInteger(value))return value+" min";
    const seconds=value*60;
    if(Math.abs(seconds-Math.round(seconds))<1e-7){
        const n=Math.round(seconds),minutes=Math.floor(n/60),rest=n%60;
        return [minutes?minutes+" min":"",rest?rest+" sec":""].filter(Boolean).join(" ")||"0 min";
    }
    return value+" min";
}
function shareIngredientTiming(group,item,id){
    const specific=recipeMethodFor(group,id),method=specific||(Array.isArray(item?.cookingMethods)?item.cookingMethods[0]:null);
    if(group.untimed&&!specific)return [];
    const prep=shareDuration(specific?method.prepMinutes:group.prepMinutes??method?.prepMinutes);
    const rest=shareDuration(specific?method.restMinutes:group.restMinutes);
    const possibleStages=Array.isArray(method?.stages)?method.stages:[];
    const stages=possibleStages.length&&possibleStages.every(stage=>stage&&shareDuration(stage.minutes)>0&&typeof stage.action==="string")&&possibleStages.reduce((n,stage)=>n+Number(stage.minutes),0)<=1440?possibleStages:[];
    const stageTotal=stages.reduce((n,stage)=>n+Number(stage.minutes),0);
    const override=specific?null:shareDuration(group.cookMinutes);
    const staged=!!stages.length&&(specific||group.cookMinutes==null||group.cookMinutes==="");
    const cook=staged?stageTotal:shareDuration(specific?method.minMinutes:override??(stages.length?stageTotal:method?.minMinutes??method?.maxMinutes));
    const max=!specific&&override===null&&!staged?shareDuration(method?.maxMinutes):null;
    const name=shareRecipeValue(method?.method),temperature=shareRecipeValue(method?.temperature);
    const desc=[name,temperature,prep>0?"Prep "+formatShareMinutes(prep):"",
        staged?"Cook "+formatShareMinutes(stageTotal)+" in stages":cook>0?"Cook "+formatShareMinutes(cook)+(max!==null&&max>cook?"–"+formatShareMinutes(max):""):"",
        rest>0?"Rest "+formatShareMinutes(rest):""].filter(Boolean);
    const details=desc.length?[desc.join(" · ")]:[];
    if(staged)stages.forEach((stage,i)=>{
        details.push((shareRecipeValue(stage.label)||"Stage "+(i+1))+": "+formatShareMinutes(Number(stage.minutes))+
            (shareRecipeValue(stage.temperature)?" · "+shareRecipeValue(stage.temperature):"")+
            (shareRecipeValue(stage.action)?" · "+shareRecipeValue(stage.action):""));
    });
    // Notes saved specifically with this recipe are cooking directions;
    // unrelated inventory-item method notes are deliberately omitted.
    if(specific&&specific.notes)details.push(specific.notes);
    return details;
}
function buildRecipeShare(recipe,items=appItems,target=recipeServingTarget(recipe)){
    const view=scaledRecipeView(recipe,target);
    const inventoryNames=new Map(items.map(item=>[item.id,item]));
    const ingredients=[];
    for(const group of view.groups){
        if(!group)continue;
        const ids=ingredientIds(group);
        const names=ids.map((id,i)=>shareRecipeValue(inventoryNames.get(id)?.name)||(i===0?shareRecipeValue(group.name):"")||"Unlinked ingredient");
        const amount=shareRecipeValue(group.quantity),alternatives=ids.length>1;
        const originalLabel=shareRecipeValue(group.importLabel),originalAlternatives=/\s+or\s+/i.test(originalLabel);
        const name=alternatives?(originalAlternatives?originalLabel:names.join(" OR ")):originalLabel||names[0]||shareRecipeValue(group.name)||shareRecipeValue(group.groupName)||"Unlinked ingredient";
        const groupTitle=alternatives&&shareRecipeValue(group.groupName)?shareRecipeValue(group.groupName)+": ":"";
        const line=groupTitle+[amount,name].filter(Boolean).join(" ")+(alternatives||originalAlternatives?" (choose one)":"")+(group.optional?" (optional)":"");
        const section=[shareRecipeValue(group.importSection),group.allGroupId?shareRecipeValue(group.allGroupName||group.groupName):""].filter(Boolean).filter((value,i,all)=>all.indexOf(value)===i).join(" — ");
        const details=[];
        if(group.quantityNeedsReview)details.push("Original amount — review for this batch.");
        if(shareRecipeValue(group.importPreparation))details.push(shareRecipeValue(group.importPreparation));
        for(const [i,id] of (ids.length?ids:[null]).entries()){
            const timings=shareIngredientTiming(group,inventoryNames.get(id),id);
            if(timings.length)details.push(...(alternatives?[names[i]+": "+timings[0],...timings.slice(1).map(t=>"  "+t)]:timings));
        }
        ingredients.push({section,line,details});
    }
    const plan=validInstructionPlan(recipe);
    const timers=(plan?.steps||[]).filter(step=>step.timer).map(step=>({
        label:shareRecipeValue(step.timer.label),duration:formatShareMinutes(step.timer.minutes),
        instruction:step.text
    }));
    return {title:shareRecipeValue(recipe.name)||"Recipe",
        servings:shareRecipeValue(view.servings??recipe.servings),scalingNote:view.active?servingScaleNote:"",description:shareRecipeValue(recipe.description),
        ingredients,instructions:shareRecipeLines(recipe.instructions),equipment:savedEquipmentRequirements(recipe)?.map(equipmentGroupLabel)??shareRecipeLines(recipe.equipment).map(x=>x.trim()).filter(Boolean),
        source:shareRecipeSource(recipe.sourceUrl),timers};
}
function shareRecipeSections(doc){
    const groups=[];
    for(const ingredient of doc.ingredients){
        const last=groups.at(-1);
        if(last&&last.title===ingredient.section)last.rows.push(ingredient);
        else groups.push({title:ingredient.section,rows:[ingredient]});
    }
    return groups;
}
function recipeSharePlainText(doc){
    const blocks=[doc.title,doc.servings?"Servings: "+doc.servings:"",doc.scalingNote,doc.description];
    if(doc.ingredients.length){
        const text=shareRecipeSections(doc).map(section=>[section.title,...section.rows.map(row=>["☐ "+row.line,...row.details.map(detail=>"   "+detail)].join("\n"))].filter(Boolean).join("\n")).join("\n\n");
        blocks.push("INGREDIENTS\n"+text);
    }else blocks.push("INGREDIENTS\nNo ingredients saved.");
    if(doc.equipment.length)blocks.push("EQUIPMENT\n"+doc.equipment.map(x=>"• "+x).join("\n"));
    blocks.push("INSTRUCTIONS\n"+(doc.instructions.join("\n").trim()||"No instructions saved."));
    if(doc.timers.length)blocks.push("SAVED INSTRUCTION TIMERS\n"+doc.timers.map(t=>t.label+": "+t.duration+"\n   "+t.instruction).join("\n"));
    if(doc.source)blocks.push("Source: "+doc.source);
    return blocks.filter(Boolean).join("\n\n")+"\n";
}
function recipeShareHTML(doc){
    const esc=escapeHTML;
    const groups=shareRecipeSections(doc);
    return '<h2>'+esc(doc.title)+'</h2>'+
        (doc.servings?'<p class="share-servings">Servings: '+esc(doc.servings)+'</p>':"")+
        (doc.scalingNote?'<p class="share-paragraph">'+esc(doc.scalingNote)+'</p>':"")+
        (doc.description?'<p class="share-paragraph">'+esc(doc.description)+'</p>':"")+
        '<h3>Ingredients</h3>'+
        (groups.length?groups.map(section=>(section.title?'<h4>'+esc(section.title)+'</h4>':"")+
            '<ul class="share-ingredient-list">'+section.rows.map(row=>'<li><span>'+esc(row.line)+'</span>'+
                row.details.map(detail=>'<div class="share-ingredient-detail">'+esc(detail)+'</div>').join("")+'</li>').join("")+'</ul>').join(""):'<p>No ingredients saved.</p>')+
        (doc.equipment.length?'<h3>Equipment</h3><ul>'+doc.equipment.map(x=>'<li>'+esc(x)+'</li>').join("")+'</ul>':"")+
        '<h3>Instructions</h3><div class="share-instructions">'+esc(doc.instructions.join("\n").trim()||"No instructions saved.")+'</div>'+
        (doc.timers.length?'<h3>Saved instruction timers</h3><ul>'+doc.timers.map(t=>'<li><strong>'+esc(t.label+": "+t.duration)+'</strong><div class="share-paragraph">'+esc(t.instruction)+'</div></li>').join("")+'</ul>':"")+
        (doc.source?'<p class="share-source">Source: <a href="'+esc(doc.source)+'" target="_blank" rel="noopener noreferrer">'+esc(doc.source)+'</a></p>':"");
}
let sharedRecipeDocument=null;
function openRecipeShare(id){
    const recipe=appRecipes.find(r=>r.id===id);
    if(!recipe)return;
    sharedRecipeDocument=buildRecipeShare(recipe);
    field("recipe-share-preview").innerHTML=recipeShareHTML(sharedRecipeDocument);
    field("recipe-share-text").value=recipeSharePlainText(sharedRecipeDocument);
    field("recipe-share-text-options").open=false;
    field("recipe-share-message").textContent="";
    field("recipe-share-native").hidden=typeof navigator.share!=="function";
    showScreen("recipe-share");
}
function selectRecipeShareText(){
    const textarea=field("recipe-share-text");
    field("recipe-share-text-options").open=true;
    textarea.focus();textarea.select();textarea.setSelectionRange(0,textarea.value.length);
}
function recipeShareFilename(title){
    return (String(title||"Recipe").replace(/[<>:"/\\|?*\x00-\x1f]/g,"-").trim().replace(/^\.+/,"").slice(0,100)||"Recipe")+".txt";
}
function setupRecipeSharing(){
    const message=()=>field("recipe-share-message");
    field("recipe-share-native").addEventListener("click",async()=>{
        if(!sharedRecipeDocument)return;
        try{await navigator.share({title:sharedRecipeDocument.title,text:recipeSharePlainText(sharedRecipeDocument)});message().textContent="";}
        catch(error){message().textContent=error.name==="AbortError"?"Share canceled.":"Sharing is unavailable here. Copy or download the recipe instead.";}
    });
    field("recipe-share-copy").addEventListener("click",async()=>{
        if(!sharedRecipeDocument)return;
        try{
            if(!navigator.clipboard?.writeText)throw Error("Clipboard unavailable");
            await navigator.clipboard.writeText(recipeSharePlainText(sharedRecipeDocument));
            message().textContent="Recipe copied.";
        }catch{selectRecipeShareText();message().textContent="Select Copy to copy the highlighted recipe text.";}
    });
    field("recipe-share-download").addEventListener("click",()=>{
        if(!sharedRecipeDocument)return;
        try{
            const url=URL.createObjectURL(new Blob([recipeSharePlainText(sharedRecipeDocument)],{type:"text/plain;charset=utf-8"}));
            const a=document.createElement("a");a.href=url;a.download=recipeShareFilename(sharedRecipeDocument.title);document.body.append(a);a.click();a.remove();
            setTimeout(()=>URL.revokeObjectURL(url),1000);
        }catch{selectRecipeShareText();message().textContent="Download unavailable. Copy the selected recipe instead.";}
    });
    field("recipe-share-print").addEventListener("click",()=>{
        if(!sharedRecipeDocument||activeScreen!=="recipe-share")return;
        if(typeof window.print!=="function"){message().textContent="Printing is unavailable here. Copy or download the recipe instead.";return;}
        try{window.print();}catch{message().textContent="Printing is unavailable here. Copy or download the recipe instead.";}
    });
}

// Serving changes are a transient view of the original recipe, never a rewrite.
const recipeServingTargets=new Map();
function validRecipeServings(value){
    if(typeof value!=='number'&&(typeof value!=='string'||!/^\d+$/.test(value.trim())))return null;
    const n=Number(value);return Number.isInteger(n)&&n>=1&&n<=1000?n:null;
}
function readRecipeServings(value){
    if(value==null||String(value).trim()==='')return null;
    const n=validRecipeServings(value);if(n===null)throw Error('Enter a whole number of servings from 1 to 1000.');return n;
}
function recipeServingTarget(recipe){
    const base=validRecipeServings(recipe.servings),entry=recipeServingTargets.get(recipe.id);
    return base&&entry?.base===base?entry.target:base;
}
function setRecipeServingTarget(recipe,value){
    const base=validRecipeServings(recipe.servings),target=validRecipeServings(value);
    if(!base||!target)throw Error('Enter a whole number of servings from 1 to 1000.');
    if(base===target)recipeServingTargets.delete(recipe.id);else recipeServingTargets.set(recipe.id,{base,target});
    return target;
}
function scaleRecipeQuantity(value,base,target){
    const quantity=String(value??'');
    const unchanged={quantity,needsReview:false},review={quantity,needsReview:true};
    if(!validRecipeServings(base)||!validRecipeServings(target)||Number(base)===Number(target)||!quantity.trim())return unchanged;
    if(quantity.length>200)return review;
    const glyphs={'¼':'1/4','½':'1/2','¾':'3/4','⅐':'1/7','⅑':'1/9','⅒':'1/10','⅓':'1/3','⅔':'2/3','⅕':'1/5','⅖':'2/5','⅗':'3/5','⅘':'4/5','⅙':'1/6','⅚':'5/6','⅛':'1/8','⅜':'3/8','⅝':'5/8','⅞':'7/8'};
    const normalized=quantity.replace(/[¼½¾⅐-⅞]/g,c=>' '+glyphs[c]).replace(/⁄/g,'/').trim().replace(/\s+/g,' ');
    const num='(?:\\d+ \\d+/\\d+|\\d+/\\d+|\\d+(?:\\.\\d+)?|\\.\\d+)';
    const match=normalized.match(new RegExp('^('+num+')(?:\\s*([-–—−]|to)\\s*('+num+'))?\\s*([a-zA-Z.]+(?: [a-zA-Z.]+)?)?$','i'));
    if(!match)return review;
    const [,first,separator,second,unit='']=match;
    // Only known units (and plain counts) are scaled. Package-size expressions,
    // alternative amounts, qualitative directions and embedded instructions need review.
    const units=/^(?:(?:small|medium|large) )?(?:cups?|teaspoons?|tablespoons?|tsp\.?|tbsp\.?|ml|l|liters?|litres?|g|kg|grams?|kilograms?|oz\.?|ounces?|lbs?\.?|pounds?|pinch(?:es)?|dash(?:es)?|cloves?|slices?|pieces?|cans?|jars?|bottles?|bags?|boxes?|packages?|packets?|sticks?|ribs?|stalks?|heads?|bunch(?:es)?|sprigs?|leaves|leaf|eggs?|servings?|pints?|quarts?|gallons?|fl oz\.?)$/i;
    if(unit&&!units.test(unit))return review;
    function ratio(s){
        if(!s||s.length>30)return null;
        const f=s.match(/^(?:(\d+) )?(\d+)\/(\d+)$/),d=s.match(/^(\d*)\.(\d+)$/);
        let n,den;
        if(f){den=BigInt(f[3]);if(!den)return null;n=BigInt(f[1]||0)*den+BigInt(f[2]);}
        else if(d){den=10n**BigInt(d[2].length);n=BigInt(d[1]||0)*den+BigInt(d[2]);}
        else{n=BigInt(s);den=1n;}
        n*=BigInt(Number(target));den*=BigInt(Number(base));
        function gcd(a,b){while(b){[a,b]=[b,a%b];}return a;}
        const div=gcd(n,den);n/=div;den/=div;
        if(n>1000000000n||den>100000n)return null;
        return {n,den};
    }
    function format({n,den}){const w=n/den,r=n%den;return r?(w?w+' ':'')+r+'/'+den:String(w);}
    const a=ratio(first),b=second?ratio(second):null;
    if(!a||(second&&!b)||(b&&a.n*b.den>b.n*a.den))return review;
    let suffix=unit;
    const lastAmount=b||a,singular=lastAmount.n>0n&&lastAmount.n<=lastAmount.den;
    const pairs=[['cup','cups'],['teaspoon','teaspoons'],['tablespoon','tablespoons'],['liter','liters'],['litre','litres'],['gram','grams'],['kilogram','kilograms'],['ounce','ounces'],['pound','pounds'],['pinch','pinches'],['dash','dashes'],['clove','cloves'],['slice','slices'],['piece','pieces'],['can','cans'],['jar','jars'],['bottle','bottles'],['bag','bags'],['box','boxes'],['package','packages'],['packet','packets'],['stick','sticks'],['rib','ribs'],['stalk','stalks'],['head','heads'],['bunch','bunches'],['sprig','sprigs'],['leaf','leaves'],['egg','eggs'],['serving','servings'],['pint','pints'],['quart','quarts'],['gallon','gallons']];
    const words=unit.split(' '),last=words.at(-1),pair=pairs.find(p=>p.includes(last.toLowerCase()));
    if(pair){let word=pair[singular?0:1];if(last===last.toUpperCase())word=word.toUpperCase();else if(last[0]===last[0].toUpperCase())word=word[0].toUpperCase()+word.slice(1);words[words.length-1]=word;suffix=words.join(' ');}
    return {quantity:format(a)+(b?' '+separator+' '+format(b):'')+(suffix?' '+suffix:''),needsReview:false};
}
const servingScaleNote='Ingredient amounts are scaled. Original directions, temperatures and times are unchanged; review them for this batch.';
function scaledRecipeView(recipe,target=recipeServingTarget(recipe)){
    const base=validRecipeServings(recipe.servings),servings=base?(validRecipeServings(target)||base):null,active=!!base&&base!==servings;
    const groups=(recipe.ingredients||[]).map(g=>{
        if(!active||!g)return g;
        const result=scaleRecipeQuantity(g.quantity,base,servings);
        return {...g,quantity:result.quantity,quantityNeedsReview:result.needsReview};
    });
    return {base,servings,active,groups};
}
function recipeServingControl(base,servings,attributes=''){
    return base?'<div class="serving-control"><span>Servings</span><div class="serving-stepper"><button type="button" class="secondary-button" data-serving-step="-1" aria-label="Fewer servings" '+(servings<=1?"disabled":"")+'>−</button><input type="number" aria-label="Servings" inputmode="numeric" min="1" max="1000" step="1" '+attributes+' value="'+escapeHTML(String(servings))+'"><button type="button" class="secondary-button" data-serving-step="1" aria-label="More servings" '+(servings>=1000?"disabled":"")+'>+</button></div><span class="muted">Original: '+escapeHTML(String(base))+'</span></div>':'<p class="muted">Set original servings in Edit Recipe to scale amounts.</p>';
}

function renderRecipes() {
    const container = field('recipe-list');
    const openDetails = container.querySelector('.recipe-library-details:not([hidden])');
    const openId = openDetails?.closest('.recipe-card')?.dataset.recipeId;
    const equipmentOpen = !!openDetails?.querySelector('.equipment-readiness[open]');
    container.innerHTML = favoriteRecipeOrder(appRecipes).map(recipe=> {
        const view=scaledRecipeView(recipe);
        const groups = view.groups;
        const required = groups.filter(g=>!g.optional);const repeatedAmounts=repeatedRecipeAmounts(groups);
        const ready = required.filter(g=>recipeGroupState(g)==='good').length;
        const attention=typeof freshnessState==="function"?[...new Set(groups.flatMap(ingredientIds))].filter(id=>freshnessNeedsCheck(freshnessState(itemFor(id),inventoryFor(id)))).length:0;
        const eqGroups=equipmentDraftFor(recipe,appItems),eqUnreviewed=savedEquipmentRequirements(recipe)===null;
        const eqAttention=eqUnreviewed?eqGroups.length:equipmentReadiness(eqGroups).filter(row=>!row.group.optional&&!row.ready).length;
        const summary = (required.length ? `${ready} of ${required.length} required ingredients/groups marked Good` : 'No required ingredients listed')+(attention?" · Check "+attention+" food date"+(attention===1?"":"s"):"")+(eqAttention?" · Review equipment":"");
        return `<article class="recipe-card recipe-library-card" data-recipe-id="${escapeHTML(recipe.id)}" data-recipe-name="${escapeHTML(recipe.name)}"><div class="recipe-top"><button type="button" class="recipe-open" aria-expanded="${openId===recipe.id}" data-recipe-toggle><span class="recipe-library-title">${escapeHTML(recipe.name)}</span><span class="muted recipe-library-meta">${escapeHTML(summary)}</span></button>${recipeFavoriteButton(recipe)}<button type="button" class="primary-button recipe-quick-cook" data-kitchen-recipe="${escapeHTML(recipe.id)}">Cook</button></div><div class="recipe-library-details" ${openId===recipe.id?'':'hidden'}><div class="recipe-library-body"><button type="button" class="secondary-button recipe-share-open" data-recipe-share="${escapeHTML(recipe.id)}">Share recipe</button>${recipeServingControl(view.base,view.servings,'data-recipe-servings="'+escapeHTML(recipe.id)+'"')}${view.active?`<p class="muted">${escapeHTML(servingScaleNote)}</p>`:''}${recipe.description?`<p class="recipe-text">${escapeHTML(recipe.description)}</p>`:''}
        ${groups.map((g,index)=>{const state=recipeGroupState(g), ids=ingredientIds(g);return `${g.importSection&&g.importSection!==groups[index-1]?.importSection?`<h4 class="import-section-heading">${escapeHTML(g.importSection)}</h4>`: ''}<div class="recipe-ingredient"><div class="item-details"><div class="item-name">${escapeHTML((g.allGroupId?itemFor(ids[0])?.name:g.groupName) || g.importLabel || ids.map(id=>itemFor(id)?.name || g.name || 'Missing item').join(' OR ') || g.name || 'Unlinked ingredient')}</div><div class="item-meta">${escapeHTML([g.allGroupId?g.allGroupName:'',g.quantity].filter(Boolean).join(' · '))}${g.quantityNeedsReview?' · Original amount — review':''}${g.optional?' · Optional':''}${g.cookMinutes!=null?` · Default recipe time ${escapeHTML(g.cookMinutes)} min`:''}</div>${g.importPreparation?`<div class="item-meta">${escapeHTML(g.importPreparation)}</div>`:''}${g.importedLine?`<details class="compact-section"><summary>Original ingredient</summary><p class="recipe-text">${escapeHTML(g.importedLine)}</p></details>`:''}${ids.map(id=>{const item=itemFor(id);const s=inventoryFor(id)?.status || 'unknown';const profile=recipeMethodFor(g,id),info=profile?recipeMethodSummary(profile):cookingSummary(item);return `<div class="item-meta">${escapeHTML(item?.name || g.name || 'Missing item')} · ${escapeHTML(statusLabel(s))}${typeof freshnessBadge==='function'&&item?freshnessBadge(item,inventoryFor(id)):''}${info?`<div class="recipe-text">${escapeHTML(info)}</div>`:''}</div>${recipeShoppingAction(item,s)}`;}).join('')}</div><strong class="${{good:'success-text',low:'warning-text',out:'danger-text'}[state]||'muted'}">${escapeHTML(statusLabel(state))}</strong></div>`;}).join('')}
        ${repeatedAmounts.length?`<details class="compact-section"><summary>Combined amounts for shopping</summary>${repeatedAmounts.map(x=>`<p>${escapeHTML(x.name)}: ${escapeHTML(x.total)}</p>`).join('')}</details>`:''}${recipe.importedIngredientText?`<details class="compact-section"><summary>Original ingredient list</summary><p class="recipe-text">${escapeHTML(recipe.importedIngredientText)}</p></details>`:''}${equipmentReadinessHTML(eqGroups,{recipeId:recipe.id,unreviewed:eqUnreviewed})}${recipe.instructions?.length?`<h4>Instructions</h4><p class="recipe-text">${escapeHTML(asLines(recipe.instructions))}</p>`:''}${recipe.importedInstructionText?`<details class="compact-section"><summary>Original pasted instructions</summary><p class="recipe-text">${escapeHTML(recipe.importedInstructionText)}</p></details>`:''}${recipe.notes?`<p class="recipe-text">${escapeHTML(recipe.notes)}</p>`:''}${recipe.sourceUrl?`<p class="recipe-text">Source: ${escapeHTML(recipe.sourceUrl)}</p>`:''}
        <div class="recipe-actions"><button type="button" class="primary-button" data-kitchen-recipe="${escapeHTML(recipe.id)}">Cook</button><button class="secondary-button" data-action="edit-recipe" data-id="${escapeHTML(recipe.id)}">Edit Recipe</button></div><button class="primary-button" data-action="shop-recipe" data-id="${escapeHTML(recipe.id)}" ${groups.some(g=>unlistedRecipeCandidates(g).length)?'':'disabled'}>${groups.some(g=>unlistedRecipeCandidates(g).length)?'Add Missing Ingredients':'No unlisted Out ingredients'}</button><p class="muted">Availability is based on status, not measured ingredient amounts. Review Low and Not checked items individually.</p></div></div></article>`;
    }).join('') || '<p class="empty-state">No saved recipes yet.</p>';
    if(equipmentOpen){const section=container.querySelector('.recipe-library-details:not([hidden]) .equipment-readiness');if(section)section.open=true;}
    filterRecipeLibrary();
}
function filterRecipeLibrary() {
    const container = field('recipe-list');
    const query = field('recipe-search').value.trim().toLocaleLowerCase();
    const cards = [...container.querySelectorAll('.recipe-library-card')];
    for (const card of cards) card.hidden = !card.dataset.recipeName.toLocaleLowerCase().includes(query);
    container.querySelector('.recipe-no-results')?.remove();
    if (cards.length && cards.every(card=>card.hidden)) {
        const p = document.createElement('p'); p.className='empty-state recipe-no-results'; p.textContent='No matching recipes.'; container.append(p);
    }
}
function setupRecipeEditor() {
    field('recipe-search').addEventListener('input',filterRecipeLibrary);
    field('recipe-list').addEventListener('change',event=>{
        const input=event.target;
        if(input.dataset.recipeServings===undefined)return;
        const recipe=appRecipes.find(r=>r.id===input.dataset.recipeServings);
        if(!recipe)return;
        try{
            if(validRecipeServings(input.value)===recipeServingTarget(recipe))return;
            setRecipeServingTarget(recipe,input.value);renderRecipes();
        }catch(error){input.value=recipeServingTarget(recipe);alert(error.message);}
    });
    field('recipe-list').addEventListener('click',async event=>{
        const equipmentShop=event.target.closest('[data-equipment-shop]');if(equipmentShop){await handleEquipmentShopping(equipmentShop);return;}
        const step=event.target.closest('[data-serving-step]');
        if(step){
            const input=step.closest('.serving-control').querySelector('input');
            const recipe=appRecipes.find(r=>r.id===input.dataset.recipeServings);
            if(recipe){const target=recipeServingTarget(recipe)+Number(step.dataset.servingStep);if(validRecipeServings(target)){setRecipeServingTarget(recipe,target);renderRecipes();}}
            return;
        }
        const favorite=event.target.closest('[data-recipe-favorite]');
        if(favorite){
            if(favorite.disabled)return;
            const id=favorite.dataset.recipeFavorite,focused=document.activeElement===favorite;
            favorite.disabled=true;
            try{
                const updated=await toggleRecipeFavorite(id);
                if(updated){
                    const index=appRecipes.findIndex(recipe=>recipe.id===id);
                    if(index>=0)appRecipes[index]=updated;
                    renderRecipes();
                    if(focused)[...field('recipe-list').querySelectorAll('[data-recipe-favorite]')].find(button=>button.dataset.recipeFavorite===id)?.focus();
                }else await refreshApp();
            }catch(error){console.error(error);alert('Unable to update favorite.');}
            finally{favorite.disabled=false;}
            return;
        }
        const share=event.target.closest('[data-recipe-share]');
        if(share){openRecipeShare(share.dataset.recipeShare);return;}
        const button=event.target.closest('[data-recipe-toggle]');
        if(!button)return;
        const current=button.closest('.recipe-library-card').querySelector('.recipe-library-details');
        const willOpen=current.hidden;
        field('recipe-list').querySelectorAll('.recipe-library-details').forEach(el=>{el.hidden=true;el.closest('.recipe-library-card').querySelector('[data-recipe-toggle]').setAttribute('aria-expanded','false');});
        current.hidden=!willOpen;button.setAttribute('aria-expanded',String(willOpen));
    });
    field('recipe-add-group').addEventListener('click',()=>{setGroupReordering(false);appendIngredientGroup();});
    field('recipe-reorder-toggle').addEventListener('click',()=>setGroupReordering(!reorderingGroups));
    field('add-cooking-method').addEventListener('click',()=>appendCookingMethod());
    setupItemRecipeWorkflow();
    setupRecipeImport();
    setupEquipmentEditor(field('recipe-equipment'),field('recipe-equipment-add'),field('recipe-equipment-detect'),()=>field('recipe-instructions').value);
    setupRecipeSharing();
    field('recipe-analyze-steps').addEventListener('click',()=>renderInstructionReview(field('recipe-step-review'),field('recipe-instructions').value));
    field('recipe-instructions').addEventListener('input',()=>{
        const panel=field('recipe-step-review');
        if(panel._stepSource!==null&&panel._stepSource!==field('recipe-instructions').value){panel.replaceChildren();panel._stepSource=null;const p=document.createElement('p');p.className='muted';p.textContent='Instructions changed. Review again before saving suggested timers.';panel.append(p);}
    });
    field('recipe-editor-form').addEventListener('submit',async event=>{
        event.preventDefault(); const button=event.target.querySelector('button[type=submit]'); if(button.disabled)return; button.disabled=true;
        try {await saveRecipeEditor(event);} catch(error){console.error(error);alert('Unable to save recipe.');} finally{button.disabled=false;}
    });
}

// Reveal collapsed invalid controls before native form validation focuses them.
document.addEventListener('invalid', e => {for(let node=e.target.parentElement;node;node=node.parentElement) if(node.tagName==='DETAILS') node.open=true;}, true);

// Item-to-recipe workflow uses the existing editor; no recipe is saved until confirmed there.
let recipeLinkItem = null, recipeLinkReturn = 'items';
function openItemRecipePicker(itemId, returnScreen) {
    const item = itemFor(itemId); if (!item) return;
    recipeLinkItem = itemId; recipeLinkReturn = returnScreen;
    field('item-recipe-name').textContent = item.name;
    const choice = field('item-recipe-choice');
    choice.replaceChildren(new Option('Choose recipe…',''), new Option('+ Create New Recipe','__new__'));
    [...appRecipes].sort((a,b)=>a.name.localeCompare(b.name)).forEach(r=>choice.add(new Option(r.name,r.id)));
    choice.value = ''; updateItemRecipePlacement(); showScreen('item-recipe');
}
function updateItemRecipePlacement() {
    const recipe = appRecipes.find(r=>r.id===field('item-recipe-choice').value);
    const group = field('item-recipe-group'); group.replaceChildren(new Option('New ingredient','new'));
    field('item-recipe-placement').hidden = !recipe;
    if (!recipe) return;
    recipeEditorSections(recipe.ingredients).forEach((section,i)=>{
        const records=section.mode==='all'?section.members:[section.ingredient];
        const ids=records.flatMap(ingredientIds);
        if(ids.length&&!ids.includes(recipeLinkItem)){
            const name=section.groupName||section.ingredient?.groupName||ids.map(id=>itemFor(id)?.name||'Missing item').join(' / ');
            group.add(new Option((section.mode==='all'?'Include in ':'Alternative to ')+name,String(i)));
        }
    });
}
function setupItemRecipeWorkflow() {
    field('quick-add-cooking-method').addEventListener('click',()=>appendCookingMethod({},'quick-cooking-methods'));
    field('item-recipe-choice').addEventListener('change',updateItemRecipePlacement);
    field('item-recipe-cancel').addEventListener('click',()=>showScreen(recipeLinkReturn));
    field('item-recipe-form').addEventListener('submit',event=>{
        event.preventDefault();
        const id=field('item-recipe-choice').value, item=itemFor(recipeLinkItem);
        if (!item || !id) return;
        const recipe=appRecipes.find(r=>r.id===id);
        if (id!=='__new__' && !recipe) return;
        if (recipe?.ingredients?.some(g=>ingredientIds(g).includes(item.id))) {alert('This item is already in that recipe. Open the recipe to change its placement.');return;}
        const placement=field('item-recipe-group').value;
        openRecipeEditor(recipe?.id);
        if (recipe && placement!=='new') {
            const group=recipeGroupNodes()[Number(placement)]?.querySelector('.ingredient-group');
            if (!group) return;
            appendAlternative(group,item.id); group.open=true; updateIngredientSummary(group); renderIngredientPicker(group);
        } else appendIngredientGroup({itemId:item.id,name:item.name});
        field('recipe-delete').hidden=true;
    });
    // An explicit cross-browser clear button; dispatch the normal input event to preserve filters.
    document.querySelectorAll('input[type="search"]').forEach(input=>{
        const wrap=document.createElement('div');wrap.className='search-clear-wrap';
        input.before(wrap);wrap.append(input);
        const button=document.createElement('button');button.type='button';button.className='search-clear';button.textContent='×';button.setAttribute('aria-label','Clear '+(input.placeholder || 'search'));
        wrap.append(button);
        const sync=()=>{button.hidden=!input.value;};
        input.addEventListener('input',sync);sync();
        button.addEventListener('click',()=>{input.value='';input.dispatchEvent(new Event('input',{bubbles:true}));input.focus();});
        // Programmatic resets (e.g. inventory Clear Filters) do not dispatch input.
        document.addEventListener('click',()=>queueMicrotask(sync));
    });
}

// Offline-only, deterministic paste importer. Never infer recipe instructions or timers.
const importNameKey=value=>String(value??'').normalize('NFKC').trim().replace(/\s+/g,' ').toLowerCase();
// Split only outside parentheses; preserve the full original text separately.
function splitImportTopLevel(text,pattern){
    let depth=0,start=0,parts=[];
    for(let i=0;i<text.length;i++){
        if(text[i]==='('||text[i]==='[')depth++;
        else if(text[i]===')'||text[i]===']')depth=Math.max(0,depth-1);
        if(depth===0){const match=text.slice(i).match(pattern);if(match){parts.push(text.slice(start,i).trim());i+=match[0].length-1;start=i+1;}}
    }
    parts.push(text.slice(start).trim());return parts;
}
// Recipe sites and our own shared checklist use decorative checkboxes.
// Remove list markers only at the beginning; do not interpret checked boxes
// as a household inventory status or discard any of the original raw text.
function stripImportedListMarker(value){
    let text=String(value??'').replace(/^[\s\u200B\uFEFF]+/,'');
    let previous;
    do{
        previous=text;
        text=text.replace(/^(?:\[(?: |x|X|✓|✔)\]|[☐☑☒□▢▣■▫▪◻◼◽◾•‣⁃◦∙●○✓✔])(?:[\uFE0E\uFE0F])?[\s\u200B\uFEFF]*/u,'')
                 .replace(/^[-–—*]\s+/,'');
    }while(text!==previous);
    return text.trim();
}
// Decode common clipboard markup as text only. No HTML is rendered and
// no linked content is fetched; labels remain as the author wrote them.
function normalizeImportedMarkup(value){
    const entities={nbsp:'\u00a0',amp:'&',quot:'"',apos:"'",lt:'<',gt:'>',frac14:'¼',frac12:'½',frac34:'¾',ndash:'–',mdash:'—',frasl:'⁄'};
    return String(value??'').replace(/&(#x[\da-f]+|#\d+|[a-z]+);/gi,(whole,entity)=>{
        if(entity[0]!=='#')return Object.prototype.hasOwnProperty.call(entities,entity.toLowerCase())?entities[entity.toLowerCase()]:whole;
        const n=/^#x/i.test(entity)?parseInt(entity.slice(2),16):Number(entity.slice(1));
        return Number.isInteger(n)&&n>=32&&n<=0x10ffff&&!(n>=0xd800&&n<=0xdfff)?String.fromCodePoint(n):whole;
    })
    .replace(/\[([^\]\r\n]+)\]\(https?:\/\/[^\s)]+\)/gi,'$1')
    .replace(/\*\*([^\r\n]*?)\*\*|__([^\r\n]*?)__/g,(_,a,b)=>a??b)
    .replace(/\\([*#_\[\]])/g,'$1')
    .replace(/^\s*#{1,6}\s+/,'');
}
function importedWebsiteChrome(text){
    const line=String(text??'').trim(),compact=line.replace(/[\s|/·]+/g,'').toLowerCase();
    if(/^(?:advertisement|advertisements)\s*:?$/i.test(line))return true;
    if(['uscustomary','metric','uscustomarymetric','metricuscustomary'].includes(compact))return true;
    // Require at least two scaling buttons before treating the line as UI.
    return /^(?:\d+(?:[.,]\d+)?\s*[x×]\s*){2,}\??$/i.test(line);
}
function cleanImportedInstructions(value){
    const source=String(value??'').replace(/\r\n?/g,'\n');
    return source.split('\n').flatMap(line=>{
        const normalized=normalizeImportedMarkup(line);
        const withoutMarker=stripImportedListMarker(normalized);
        if(importedWebsiteChrome(withoutMarker))return [];
        // Keep meaningful blank lines, numbering and prose. Remove only decoration.
        return [withoutMarker];
    }).join('\n');
}
function importedSectionHeading(candidate,marked){
    // Explicit short colon headings; accepted even with a footnote asterisk.
    // A marked/numbered ingredient line is never a new section.
    const heading=candidate.match(/^(.{1,100}?)\s*\*{0,3}\s*:\s*\*{0,3}$/u);
    if(!heading)return '';
    const label=heading[1].replace(/\*+$/,'').trim();
    if(!label)return '';
    if(/^(?:for\s+[^:]{1,100}|to\s+serve|optional toppings|garnish)$/i.test(label))return label;
    if(marked||/^[\d¼½¾⅐⅑⅒⅓⅔⅕⅖⅗⅘⅙⅚⅛⅜⅝⅞]/u.test(label))return '';
    // Common structural labels, without pretending that arbitrary food names
    // ending in a colon are headings.
    if(/^(?:(?:pizza|bread|pastry|cookie|pie|cake|pasta|homemade|optional|main|wet|dry|cheese|tomato|cream|meat|vegetable|salad|spice|herb|chocolate|vanilla|butter|garlic|lemon)\s+)*(?:dough|toppings?|crust|sauce|filling|glaze|icing|frosting|dressing|marinade|seasonings?|garnish(?:es)?|ingredients|batter|base|stock|broth|assembly)$/i.test(label))return label;
    return '';
}
function parseImportedIngredients(text){
    const raw=String(text).split(/\r?\n/).map(line=>line.trim()).filter(Boolean);
    if(raw.length>160)throw Error('Please import up to 160 nonblank lines at a time.');
    const rows=[];let section='';
    const glyph='[¼½¾⅐⅑⅒⅓⅔⅕⅖⅗⅘⅙⅚⅛⅜⅝⅞]';
    const rational='\\d+[/⁄]\\d+';
    const fraction='(?:\\d+\\s+'+rational+'|\\d+\\s*'+glyph+'|'+rational+'|\\d+(?:[.,]\\d+)?|'+glyph+')';
    const amount=new RegExp('^'+fraction+'(?:\\s*(?:[-–—−]|to)\\s*'+fraction+')?\\s+','i');
    for(const original of raw){
        const normalized=normalizeImportedMarkup(original).trim();
        let candidate=stripImportedListMarker(normalized);
        if(!candidate||importedWebsiteChrome(candidate)||/^ingredients\s*:?$/i.test(candidate))continue;
        const heading=importedSectionHeading(candidate,candidate!==normalized);
        if(heading){section=heading;continue;}
        let quantity='',preparation='';
        const number=candidate.match(amount);
        if(number){
            quantity=number[0].trim();candidate=candidate.slice(number[0].length);
            const unit=candidate.match(/^(?:(?:small|medium|large|extra-large)\s+)?(?:cups?|tablespoons?|teaspoons?|tbsp\.?|tsp\.?|ounces?|oz\.?|pounds?|lbs?\.?|grams?|kilograms?|kg|g|ml|milliliters?|liters?|boxes|box|jars?|cans?|packages?|bags?|bottles?|cloves?|pinches?|slices?|leaves|leaf|ribs?|stalks?)\s+(?:of\s+)?/i);
            if(unit){quantity+=' '+unit[0].trim().replace(/\s+of$/i,'');candidate=candidate.slice(unit[0].length);}
            
        }
        const parts=splitImportTopLevel(candidate,/^\s*,\s*/);
        candidate=parts.shift()||candidate;
        // A comma before an explicit OR is still an alternative, not a prep note.
        while(parts.length&&/^or\s+/i.test(parts[0]))candidate+=' '+parts.shift();
        preparation=parts.join(', ');
        const choices=splitImportTopLevel(candidate,/^\s+or\s+/i).filter(Boolean);
        // Put clear preparation prefixes in notes; retain other descriptors and parentheticals.
        const prepPrefix=candidate.match(/^(?:freshly ground|finely chopped|roughly chopped|finely diced|thinly sliced|lightly beaten)\s+/i);
        if(prepPrefix&&choices.length===1){preparation=[prepPrefix[0].trim(),preparation].filter(Boolean).join(', ');candidate=candidate.slice(prepPrefix[0].length);}
        const alternatives=choices.length>1?choices.map(value=>value.replace(/\s*\([^()]*\)\s*/g,' ').replace(/\s+/g,' ').replace(/^(?:chopped|finely chopped|roughly chopped)\s+/i,'').replace(/\s+for serving$/i,'').trim()).filter(Boolean):[];
        if(alternatives.length>12)throw Error('An ingredient has more than 12 alternatives. Review that line manually before importing.');
        // For ordinary parentheticals, preserve their meaning in the display rather than guessing.
        rows.push({original,candidate:candidate.trim()||original,quantity,preparation,section,alternatives});
    }
    if(!rows.length)throw Error('Paste at least one ingredient.');
    if(rows.length>120)throw Error('Please import up to 120 ingredient lines at a time.');
    return rows;
}
function exactImportMatch(line,items){
    if(line.alternatives?.length>1)return null;
    for(const name of [stripImportedListMarker(normalizeImportedMarkup(line.original)),line.candidate]){
        const matches=items.filter(item=>importNameKey(item.name)===importNameKey(name));
        if(matches.length===1)return matches[0].id;
        if(matches.length>1)return null;
    }
    return null;
}
function suggestedImportItems(line,items){
    const names=[line.candidate,...(line.alternatives||[])].map(name=>importNameKey(name.replace(/\s*\([^()]*\)\s*/g,' ')));
    // Singular/plural and removed parentheses are suggestions only, never automatic matches.
    const variants=new Set(names.flatMap(name=>{const base=name.replace(/^(?:extra-large|large|medium|small|freshly ground|freshly grated|finely grated|grated|shredded|fresh|chopped)\s+/i,'');return [name,base,base.endsWith('s')?base.slice(0,-1):base+'s'];}));
    // Salt varieties and size variants are possible matches, never automatic selections.
    if(names.includes('salt'))for(const item of items){const name=importNameKey(item.name);if(/^(?:kosher|sea|table|iodized|fine|coarse) salt$/.test(name))variants.add(name);}
    return items.filter(item=>variants.has(importNameKey(item.name)));
}
// A paste shortcut, not a recipe generator. Section boundaries must be explicit.
// The user sees editable fields and all unassigned text before anything is saved.
function splitWholeRecipe(text){
    const source=String(text??'').replace(/\r\n?/g,'\n').trim();
    if(!source)throw Error('Paste a recipe first.');
    if(source.length>75000)throw Error('Paste up to 75,000 characters, or use the separate ingredient and instruction fields.');
    const rows=source.split('\n'),ingredients=[],instructions=[],other=[],equipment=[];
    let state='other',seenIngredients=false,seenInstructions=false;
    const heading=line=>normalizeImportedMarkup(line).replace(/:\s*$/,'').trim();
    for(const line of rows){
        const h=heading(line);
        if(/^(?:ingredients|ingredient list|what you(?:'|’)ll need)$/i.test(h)){
            if(seenIngredients||seenInstructions)throw Error('More than one ingredient section was found. Paste one recipe or use the separate fields.');
            seenIngredients=true;state='ingredients';continue;
        }
        if(/^(?:instructions|directions|method|preparation|cooking instructions|steps)$/i.test(h)){
            if(!seenIngredients||seenInstructions)throw Error('Recipe sections are ambiguous. Use the separate ingredient and instruction fields.');
            seenInstructions=true;state='instructions';continue;
        }
        if(/^(?:required equipment|equipment|tools|tools and equipment)$/i.test(h)){state='equipment';other.push(line);continue;}
        // Exact standalone headings only. Never remove inline notes or directions.
        if(/^(?:notes|recipe notes|nutrition(?: facts| information)?|equipment|servings|yield|tips|comments|source|storage|variations)$/i.test(h)){
            state='other';other.push(line);continue;
        }
        if(state==='ingredients')ingredients.push(line);
        else if(state==='instructions')instructions.push(line);
        else if(state==='equipment'){equipment.push(line);other.push(line);}
        else other.push(line);
    }
    const ingredientText=ingredients.join('\n').trim(),instructionText=instructions.join('\n').trim();
    if(!seenIngredients||!seenInstructions||!ingredientText||!instructionText)throw Error('Could not find both Ingredients and Instructions (or Directions) headings with text underneath. Use the separate fields.');
    if(ingredientText.length>20000||instructionText.length>50000)throw Error('The separated sections exceed the field limits. Use a shorter recipe.');
    // Validate the ingredient limit before touching any field.
    parseImportedIngredients(ingredientText);
    return {ingredients:ingredientText,instructions:instructionText,other:other.join('\n').trim(),equipment:equipment.join('\n').trim()};
}
function applyWholeRecipePaste(){
    const message=field('import-whole-message');
    try{
        const extracted=splitWholeRecipe(field('import-whole-text').value);
        const ingredients=field('import-ingredients'),instructions=field('import-instructions');
        if((ingredients.value.trim()&&ingredients.value!==extracted.ingredients)||(instructions.value.trim()&&instructions.value!==extracted.instructions)||(extracted.equipment&&field('import-equipment').value.trim()&&field('import-equipment').value!==extracted.equipment)){
            if(!confirm('Replace the text already in the Ingredients and Instructions fields?'))return;
        }
        ingredients.value=extracted.ingredients;instructions.value=extracted.instructions;
        if(extracted.equipment){field('import-equipment').value=extracted.equipment;field('import-equipment').closest?.('details')?.setAttribute('open','');}
        field('import-whole-other').value=extracted.other;
        field('import-whole-other-panel').hidden=!extracted.other;
        field('import-whole-other-panel').open=!!extracted.other;
        message.textContent='Sections separated. Review the editable fields below before continuing.'+(extracted.equipment?' Equipment section copied too.':'')+(extracted.other?' Other text is shown separately and will not be saved unless you add it to the fields.':'');
    }catch(error){message.textContent=error.message;}
}

function importChoiceSuggestions(line,items,index){
    const candidate=line.alternatives?.[index];
    return suggestedImportItems(candidate?{candidate,alternatives:[]}:line,items);
}
function importSource(value){
    const text=value.trim();if(!text)return '';
    let url;try{url=new URL(text);}catch{throw Error('Enter a valid recipe link or leave it blank.');}
    if(!['http:','https:'].includes(url.protocol))throw Error('Use an HTTP or HTTPS recipe link.');
    return text;
}
function buildImportedRecipe(draft,choices,currentItems,makeId=createId,now=new Date().toISOString()){
    if(choices.length!==draft.rows.length)throw Error('Review every ingredient before saving.');
    const byId=new Map(currentItems.map(item=>[item.id,item])),created=[],byName=new Map();
    function resolveChoice(choice){
        if(choice.type==='existing'){
            const item=byId.get(choice.id);
            if(!item)throw Error('An inventory item changed. Return to the ingredient review and try again.');
            return item;
        }
        if(choice.type==='new'){
            const name=choice.name.trim(),key=importNameKey(name);
            if(!name||name.length>200)throw Error('Enter a name (up to 200 characters) for every new item.');
            if(currentItems.some(item=>importNameKey(item.name)===key))throw Error('“'+name+'” already exists. Choose that inventory item instead.');
            let item=byName.get(key);
            if(!item){item={id:makeId(),name,category:'Uncategorized',storage:'',notes:'',trackInventory:true,restock:true,storeLocations:{},updatedAt:now};if(typeof allowedQuantitySuggestion==='function'){const unit=allowedQuantitySuggestion(item);if(unit)item.quantityTracking={count:null,kind:'total',unit};}byName.set(key,item);created.push(item);}
            return item;
        }
        if(choice.type==='unlinked')return null;
        throw Error('Choose how to handle every ingredient.');
    }
    const ingredients=draft.rows.flatMap((line,i)=>{
        const choice=choices[i];
        if(choice.type==='skip')return [];
        const item=resolveChoice(choice);
        const alternativeChoice=choice.alternativeChoice||(choice.alternativeId?{type:'existing',id:choice.alternativeId}:null);
        const alternatives=[alternativeChoice,...(Array.isArray(choice.additionalAlternativeChoices)?choice.additionalAlternativeChoices:[])].filter(Boolean).map(resolveChoice);
        const allIds=[item?.id,...alternatives.map(alt=>alt?.id)];
        if(alternatives.length&&(!item||allIds.some(id=>!id)||new Set(allIds).size!==allIds.length))throw Error('Choose a different inventory item for each alternative.');
        const cleanedName=(choice.displayName??line.candidate).trim();
        if(!cleanedName)throw Error('Enter an ingredient name or skip that line.');
        return [{itemId:item?.id||null,alternativeItemIds:alternatives.map(alt=>alt.id),name:item?.name||cleanedName,importLabel:cleanedName,quantity:choice.quantity??line.quantity??'',importedLine:line.original,importSection:line.section||'',importPreparation:choice.preparation??line.preparation??'',optional:false,untimed:true,cookMinutes:null,prepMinutes:null,restMinutes:null}];
    });
    if(!ingredients.length)throw Error('Keep at least one ingredient.');
    for(const group of draft.equipmentRequirements||[])for(const option of group.options){
        if(!option.itemId)continue;
        const item=byId.get(option.itemId),kind=itemEquipmentKind(item);
        if(!item||kind&&kind!==option.kind)throw Error('An equipment item changed. Review the equipment links before saving.');
    }
    return {recipe:{id:makeId(),importedIngredientText:draft.rawIngredients??draft.rows.map(row=>row.original).join('\n'),name:draft.name,instructionPlan:draft.instructionPlan||null,description:'',servings:readRecipeServings(draft.servings),sourceUrl:draft.source,ingredients,instructions:draft.instructions.split(/\r?\n/),...(draft.rawInstructions!==undefined&&draft.rawInstructions!==draft.instructions?{importedInstructionText:draft.rawInstructions}:{}),equipment:(draft.equipmentRequirements||[]).map(equipmentGroupLabel),...(Array.isArray(draft.equipmentRequirements)?{equipmentRequirements:draft.equipmentRequirements}:{}),notes:'',draft:false,createdAt:now,updatedAt:now},items:created,inventory:created.map(item=>({id:item.id,itemId:item.id,status:'unknown',updatedAt:now}))};
}
function saveImportedRecipe(draft,choices){
    // One IndexedDB transaction: abort rolls back recipe AND every new item.
    return new Promise((resolve,reject)=>{
        const tx=db.transaction(['items','inventory','recipes'],'readwrite');
        let result,error;
        tx.oncomplete=()=>{window.cloudLocalChanged?.();resolve(result);};
        tx.onabort=()=>reject(error||tx.error||Error('Import cancelled.'));
        tx.onerror=()=>{};
        const request=tx.objectStore('items').getAll();
        request.onsuccess=()=>{
            try{
                result=buildImportedRecipe(draft,choices,request.result);
                for(const item of result.items)tx.objectStore('items').add(item);
                for(const entry of result.inventory)tx.objectStore('inventory').add(entry);
                tx.objectStore('recipes').add(result.recipe);
            }catch(e){error=e;tx.abort();}
        };
    });
}
let importDraft=null,importSaving=false;
function importShowPaste(){field('recipe-import-paste').hidden=false;field('recipe-import-review').hidden=true;window.scrollTo(0,0);}
function resetRecipeImport(){
    importDraft=null;field('import-equipment-review').replaceChildren();field('import-equipment-panel').open=false;field('import-step-review').replaceChildren();field('import-step-review')._stepSource=null;field('recipe-import-paste').reset();field('import-whole-message').textContent='';field('import-whole-other').value='';field('import-whole-other-panel').hidden=true;field('import-whole-other-panel').open=false;field('import-whole-panel').open=false;field('import-review-summary').textContent='';field('import-review-rows').replaceChildren();field('import-message').textContent='';importShowPaste();
}
function setupRecipeImport(){
    const paste=field('recipe-import-paste'),review=field('recipe-import-review'),container=field('import-review-rows');
    field('import-whole-split').addEventListener('click',applyWholeRecipePaste);
    setupEquipmentEditor(field('import-equipment-review'),field('import-equipment-add'),null,()=>field('import-instructions').value);
    field('recipe-import-open').addEventListener('click',()=>{
        if(importSaving)return;
        if(!importDraft&&!field('import-title').value&&!field('import-servings').value&&!field('import-ingredients').value&&!field('import-instructions').value&&!field('import-source').value&&!field('import-whole-text').value)resetRecipeImport();
        showScreen('import-recipe');
    });
    const cancel=()=>{if(importSaving)return;if(confirm('Discard this unsaved recipe import?')){resetRecipeImport();showScreen('recipes');}};
    field('recipe-import-cancel').addEventListener('click',cancel);field('import-review-cancel').addEventListener('click',cancel);
    field('import-back').addEventListener('click',()=>{if(!importSaving)importShowPaste();});
    paste.addEventListener('submit',event=>{
        event.preventDefault();
        try{
            const name=field('import-title').value.trim();
            if(!name)throw Error('Enter a recipe name.');
            const rawInstructions=field('import-instructions').value;
            importDraft={name,servings:readRecipeServings(field('import-servings').value),source:importSource(field('import-source').value),rawIngredients:field('import-ingredients').value,rows:parseImportedIngredients(field('import-ingredients').value),rawInstructions,instructions:cleanImportedInstructions(rawInstructions)};
            container.replaceChildren();
            const items=sortItems(appItems);
            const listedSupplies=importDraft.rows.flatMap(row=>equipmentFromText(row.original,{explicit:true,items}).filter(g=>g.options.every(o=>o.kind==='consumable'&&equipmentClass(o.name))));
            const equipmentGroups=mergeEquipmentSuggestions(mergeEquipmentSuggestions(equipmentFromText(field('import-equipment').value,{explicit:true,items}),equipmentFromText(importDraft.instructions,{items})),listedSupplies);
            renderEquipmentEditor(field('import-equipment-review'),equipmentGroups);
            field('import-equipment-panel').open=false;
            const eqSummary=field('import-equipment-panel').querySelector('summary');if(eqSummary)eqSummary.textContent='Review required equipment · '+equipmentGroups.length+' suggested';

            let lastSection='';const repeated=new Map();
            const reviewStatuses=[];
            const updateReviewSummary=()=>{const counts=reviewStatuses.reduce((acc,read)=>{const key=read();acc[key]=(acc[key]||0)+1;return acc;},{});field('import-review-summary').textContent=[counts.matched?counts.matched+' linked':'',counts.review?counts.review+' to review':'',counts.new?counts.new+' new':'',counts.skip?counts.skip+' skipped':''].filter(Boolean).join(' · ');};
            for(const [index,line] of importDraft.rows.entries()){
                if(line.section&&line.section!==lastSection){const heading=document.createElement('h3');heading.className='import-section-heading';heading.textContent=line.section;container.append(heading);}
                lastSection=line.section;
                const row=document.createElement('details');row.className='import-ingredient-row import-collapsible';
                const rowSummary=document.createElement('summary');rowSummary.className='import-row-heading';
                const headingText=document.createElement('span');headingText.className='import-row-name';
                const badge=document.createElement('span');badge.className='import-row-status';
                const rowText=document.createElement('span');rowText.className='import-row-text';rowText.append(headingText);
                rowSummary.append(rowText,badge);row.append(rowSummary);
                const title=value=>value?value[0].toUpperCase()+value.slice(1):value;
                headingText.textContent=title(line.alternatives.length>1?line.alternatives.join(' OR '):line.candidate);
                const label=document.createElement('label');label.htmlFor='import-choice-'+index;label.textContent=line.alternatives.length>1?'Link '+line.alternatives[0]:'Inventory match';
                const summary=document.createElement('span');summary.className='muted import-summary';summary.textContent=[line.quantity,line.preparation].filter(Boolean).join(' · ');rowText.append(summary);
                const select=document.createElement('select');select.id=label.htmlFor;select.className='import-choice';
                const addInventoryOptions=(target,choiceIndex=0)=>{
                    const suggested=importChoiceSuggestions(line,items,choiceIndex),suggestedIds=new Set(suggested.map(item=>item.id));
                    for(const [label,records] of [['Suggested matches — review',suggested],['Other inventory',items.filter(item=>!suggestedIds.has(item.id))]]){
                        if(!records.length)continue;
                        const optgroup=document.createElement('optgroup');optgroup.label=label;
                        for(const item of records)optgroup.append(new Option(item.name+' — '+statusLabel(inventoryFor(item.id)?.status||'unknown'),'item:'+item.id));
                        target.append(optgroup);
                    }
                };
                select.add(new Option('Keep unlinked (review later)','unlinked'));
                select.add(new Option('+ Create inventory item','new'));
                select.add(new Option('Skip this line','skip'));
                addInventoryOptions(select);
                const match=exactImportMatch(line,items);
                select.value=match?'item:'+match:'unlinked';
                const newLabel=document.createElement('label');newLabel.textContent='New item name';newLabel.hidden=true;
                const input=document.createElement('input');input.className='import-new-name';input.maxLength=200;input.value=line.alternatives[0]||line.candidate;input.disabled=true;newLabel.append(input);
                const alternativeLabel=document.createElement('label');alternativeLabel.textContent='Optional alternative (choose one of the two)';
                const alternative=document.createElement('select');alternative.className='import-alternative';alternative.add(new Option('No alternative',''));alternative.add(new Option('+ Create alternative item','new'));addInventoryOptions(alternative,1);alternativeLabel.append(alternative);
                const alternativeNewLabel=document.createElement('label');alternativeNewLabel.textContent='New alternative name';alternativeNewLabel.hidden=true;
                const alternativeNew=document.createElement('input');alternativeNew.className='import-alternative-new';alternativeNew.maxLength=200;alternativeNew.value=line.alternatives[1]||'';alternativeNew.disabled=true;alternativeNewLabel.append(alternativeNew);alternativeLabel.hidden=true;alternative.disabled=true;
                const extras=line.alternatives.slice(2).map((name,i)=>{
                    const wrap=document.createElement('div');wrap.className='import-extra-alternative';
                    const label=document.createElement('label');label.textContent='Link '+name+' (optional)';
                    const select=document.createElement('select');select.className='import-extra-choice';
                    select.add(new Option('No alternative',''));select.add(new Option('+ Create alternative item','new'));addInventoryOptions(select,i+2);label.append(select);
                    const newLabel=document.createElement('label');newLabel.textContent='New alternative name';
                    const input=document.createElement('input');input.className='import-extra-new';input.maxLength=200;input.value=name;newLabel.append(input);
                    wrap.append(label,newLabel);return {wrap,select,newLabel,input};
                });
                const details=document.createElement('details');details.className='compact-section import-original';
                const detailSummary=document.createElement('summary');detailSummary.textContent='Original wording / edit';details.append(detailSummary);
                const original=document.createElement('p');original.className='recipe-text';original.textContent=line.original;details.append(original);
                function editField(title,cls,value){const label=document.createElement('label');label.textContent=title;const input=document.createElement('input');input.className=cls;input.value=value;label.append(input);details.append(label);return input;}
                const displayName=editField('Recipe ingredient description','import-display-name',line.alternatives.length>1?line.alternatives.join(' OR '):line.candidate);
                const quantity=editField('Quantity','import-quantity',line.quantity);
                const preparation=editField('Preparation / notes','import-preparation',line.preparation);
                const key=importNameKey(line.candidate);
                const same= repeated.get(key)||[];
                const updateSummary=()=>{
                    summary.textContent=[quantity.value,preparation.value].filter(Boolean).join(' · ');
                    headingText.textContent=title(displayName.value);
                    const val=select.value;
                    const total=1+Number(!!alternative.value)+extras.filter(x=>x.select.value).length;
                    const partial=line.alternatives.length>1&&total<line.alternatives.length;
                    badge.className='import-row-status '+(val.startsWith('item:')&&!partial?'success-text':val==='skip'?'muted':'warning-text');
                    badge.textContent=val==='skip'?'Skipped':val==='new'?'New item':val.startsWith('item:')?(line.alternatives.length>1?total+'/'+line.alternatives.length+' linked':'Matched'):(line.alternatives.length>1?'Review choices':'Review');
                    updateReviewSummary();
                };
                reviewStatuses.push(()=>select.value==='skip'?'skip':select.value==='new'||alternative.value==='new'||extras.some(x=>x.select.value==='new')?'new':select.value.startsWith('item:')&&(line.alternatives.length<=1||1+Number(!!alternative.value)+extras.filter(x=>x.select.value).length===line.alternatives.length)?'matched':'review');
                [displayName,quantity,preparation].forEach(el=>el.addEventListener('input',updateSummary));
                const applySelection=()=>{
                    const create=select.value==='new',canAlt=select.value.startsWith('item:')||create;
                    newLabel.hidden=!create;input.disabled=!create;input.required=create;
                    alternativeLabel.hidden=!canAlt&&line.alternatives.length<2;alternative.disabled=!canAlt;if(!canAlt)alternative.value='';
                    const createAlt=canAlt&&alternative.value==='new';alternativeNewLabel.hidden=!createAlt;alternativeNew.disabled=!createAlt;alternativeNew.required=createAlt;
                    for(const extra of extras){extra.select.disabled=!canAlt;if(!canAlt)extra.select.value='';const createExtra=canAlt&&extra.select.value==='new';extra.newLabel.hidden=!createExtra;extra.input.disabled=!createExtra;extra.input.required=createExtra;}
                    row.classList.toggle('import-skipped',select.value==='skip');updateSummary();
                };
                select.addEventListener('change',()=>{
                    applySelection();
                    // Same exact recipe wording uses the same inventory mapping; quantities stay separate.
                    if(!line.alternatives.length&&select.value!=='skip')for(const other of same){
                        if(other.select===select||other.select.value==='skip')continue;
                        other.select.value=select.value;
                        if(select.value==='new')other.input.value=input.value;
                        other.applySelection();
                    }
                });
                input.addEventListener('input',()=>{if(!line.alternatives.length&&select.value==='new')for(const other of same){if(other.select!==select&&other.select.value==='new')other.input.value=input.value;}});
                alternative.addEventListener('change',applySelection);extras.forEach(extra=>extra.select.addEventListener('change',applySelection));
                same.push({select,input,applySelection});repeated.set(key,same);
                if(line.alternatives.length>1){alternativeLabel.textContent='Link '+line.alternatives[1]+' (optional)';alternativeLabel.append(alternative);row.append(label,select,newLabel,alternativeLabel,alternativeNewLabel,...extras.map(x=>x.wrap),details);}
                else{details.append(alternativeLabel,alternativeNewLabel);row.append(label,select,newLabel,details);}
                container.append(row);applySelection();
            }
            field('import-review-title').textContent=name+' · '+importDraft.rows.length+' ingredient lines';
            field('import-instructions-preview').textContent=importDraft.instructions||'No instructions pasted.';
            field('import-raw-instructions-preview').textContent=importDraft.rawInstructions||'';
            field('import-raw-instructions-panel').hidden=importDraft.rawInstructions===importDraft.instructions;field('import-raw-instructions-panel').open=false;
            renderInstructionReview(field('import-step-review'),importDraft.instructions);
            const timerPanel=field('import-step-review').querySelector('.instruction-review');
            if(timerPanel){timerPanel.open=false;const suggestions=parseInstructionSteps(importDraft.instructions).filter(row=>row.suggestion).length;timerPanel.querySelector('summary').textContent='Review cooking steps'+(suggestions?' · '+suggestions+' suggested timer'+(suggestions===1?'':'s'):'');}
            field('import-message').textContent='';paste.hidden=true;review.hidden=false;window.scrollTo(0,0);
        }catch(e){alert(e.message);}
    });
    review.addEventListener('submit',async event=>{
        event.preventDefault();if(importSaving||!importDraft)return;
        const choices=[...container.querySelectorAll('.import-ingredient-row')].map(row=>{
            const val=row.querySelector('.import-choice').value;
            const second=row.querySelector('.import-alternative').value;
            const fields={quantity:row.querySelector('.import-quantity').value.trim(),preparation:row.querySelector('.import-preparation').value.trim(),displayName:row.querySelector('.import-display-name').value.trim(),alternativeChoice:second==='new'?{type:'new',name:row.querySelector('.import-alternative-new').value}:second.startsWith('item:')?{type:'existing',id:second.slice(5)}:null};
            fields.additionalAlternativeChoices=[...row.querySelectorAll('.import-extra-alternative')].flatMap(extra=>{const choice=extra.querySelector('.import-extra-choice').value;return choice==='new'?[{type:'new',name:extra.querySelector('.import-extra-new').value}]:choice.startsWith('item:')?[{type:'existing',id:choice.slice(5)}]:[];});
            return {...fields,...(val==='new'?{type:'new',name:row.querySelector('.import-new-name').value}:val.startsWith('item:')?{type:'existing',id:val.slice(5)}:{type:val==='skip'?'skip':'unlinked'})};
        });
        try{importDraft.equipmentRequirements=readEquipmentEditor(field('import-equipment-review'));importDraft.instructionPlan=readInstructionReview(field('import-step-review'),importDraft.instructions);}catch(e){field('import-message').textContent=e.message;return;}
        const count=choices.filter(x=>x.type==='new'||x.alternativeChoice?.type==='new'||x.additionalAlternativeChoices?.some(choice=>choice.type==='new')).length;
        const partialAlternatives=importDraft.rows.some((line,i)=>{
            const choice=choices[i];
            if(line.alternatives.length<2||choice.type==='skip')return false;
            const linked=(choice.type==='new'||choice.type==='existing'?1:0)+Number(!!choice.alternativeChoice)+(choice.additionalAlternativeChoices?.length||0);
            return linked<line.alternatives.length;
        });
        if(!confirm('Save this recipe'+(count?' and create the selected inventory items as Not checked':'')+'? Review the equipment suggestions before saving. No shopping entries or stock amounts will change.'+(partialAlternatives?' Some alternatives are still unlinked. Their original wording stays in the recipe; Cooking Mode can select linked items only.':'')))return;
        importSaving=true;const controls=[...review.elements].filter(el=>!el.disabled);controls.forEach(el=>el.disabled=true);
        field('import-message').textContent='Saving…';
        let result;
        try{result=await saveImportedRecipe(importDraft,choices);}
        catch(e){field('import-message').textContent=e.message||'Could not save the import. No items or recipe were added.';return;}
        finally{importSaving=false;controls.forEach(el=>el.disabled=false);}
        resetRecipeImport();
        try{await refreshApp();showScreen('recipes');alert('Recipe saved'+(result.items.length?' with '+result.items.length+' new inventory item(s) marked Not checked':'')+'. Review timing separately in Edit Recipe.');}
        catch(e){console.error(e);alert('Recipe saved, but the display could not refresh. Reload the app to see it.');}
    });
}

// Instruction conversion is deliberately conservative and fully local.
// Reviewed step text is a verbatim excerpt; only explicit durations can be approved.
function instructionSourceKey(source){return String(source??'').replace(/\r\n/g,'\n').trim();}
function parseInstructionSteps(source){
    const text=instructionSourceKey(source);
    if(!text)return [];
    const rows=[];let section='';
    const unsafeExample=/\b(?:batter(?:y|ies)|all[- ]purpose cleaner|bleach|laundry detergent)\b/i.test(text);
    for(const line of text.split('\n')){
        const trimmed=line.trim();if(!trimmed)continue;
        const methodHeading=trimmed.match(/^(?:(?:conventional|pizza|wood-fired|outdoor)\s+)?(?:oven|grill|air fryer|air-fryer|stovetop|microwave|pan sear|slow cooker|pressure cooker)\s+method\*?\s*:/i);
        if(methodHeading){
            section=methodHeading[0].replace(/\*?\s*:\s*$/,'');
            if(trimmed===methodHeading[0])continue;
        }
        if(/^(?:to make|make the|cook |for |to serve|instructions|directions|preparation)\b[^.!?]{0,100}:$/i.test(trimmed)){section=trimmed;continue;}
        // Do not split decimal quantities, temperatures or abbreviations; sentence and explicit then boundaries only.
        const pieces=trimmed.split(/(?<=[.!?;])\s+(?=[A-Z0-9])|(?<=,)\s+(?=then\s+(?:bake|broil|simmer|boil|roast|cook|chill|rest|microwave|grill|fry|steam)\b)/i);
        for(const piece of pieces){
            const sourceText=piece.trim();if(!sourceText)continue;
            const durations=[...sourceText.matchAll(/\b(?:(at least|up to|about|approximately|around)\s+)?(\d+(?:\.\d+)?)(?:\s*(?:[-–—]|to)\s*(\d+(?:\.\d+)?))?\s*(seconds?|secs?|minutes?|mins?|hours?|hrs?)\b/gi)];
            const temp=[...sourceText.matchAll(/\b\d+(?:\.\d+)?\s*(?:°\s*[FC]|degrees?\s*(?:Fahrenheit|Celsius|[FC])?\b)/gi)].map(m=>m[0].trim()).join(' / ');
            let suggestion=null,warning='';
            const actionRe=/\b(preheat|pan[- ]sear|air[- ]fry|bake|broil|roast|microwave|saut[eé]|simmer|boil|steam|grill|fry|cook|chill|refrigerate|freeze|rest|let stand|let sit|soak|knead|mix|whisk|stir|blend|beat|wait|cool|marinate|proof|rise)\b/gi;
            if(durations.length===1&&!unsafeExample){
                const d=durations[0],before=sourceText.slice(0,d.index);
                const actions=[...before.matchAll(actionRe)],action=actions.at(-1);
                const factor=/^s/i.test(d[4])?1/60:/^h/i.test(d[4])?60:1;
                const min=Number(d[2])*factor,max=Number(d[3]||d[2])*factor;
                if(action&&min>0&&max>=min&&max<=1440&&!/\b(?:do not|don't|never|not)\b/i.test(before.slice(Math.max(0,action.index-14),action.index))&&!/\b(?:ago|before serving|total time)\b/i.test(sourceText)&&!/\bup to\b/i.test(d[1]||'')){
                    const name=action[0][0].toUpperCase()+action[0].slice(1).toLowerCase();
                    suggestion={label:name,minutes:min,maxMinutes:max,sourceDuration:d[0],temperature:temp};
                }else warning='Time mentioned; review manually.';
            }else if(durations.length>1)warning='Multiple time references; review manually.';
            if(unsafeExample&&durations.length)warning='Timer suggestions unavailable for this text.';
            rows.push({text:sourceText,section,temperature:temp,suggestion,warning});
        }
    }
    return rows.length<=200?rows:[];
}
function validInstructionPlan(recipe){
    const p=recipe?.instructionPlan;
    if(!p||p.version!==1||p.source!==instructionSourceKey(asLines(recipe.instructions))||!Array.isArray(p.steps)||!p.steps.length||p.steps.length>200)return null;
    if(p.steps.some(s=>!s||typeof s.text!=='string'||!s.text.trim()||!p.source.includes(s.text)||s.timer&&(!Number.isFinite(s.timer.minutes)||s.timer.minutes<=0||s.timer.minutes>1440||typeof s.timer.label!=='string'||!s.timer.label)))return null;
    return p;
}
function renderInstructionReview(container,source,prior=null){
    container.replaceChildren();container._stepSource=instructionSourceKey(source);
    const rows=parseInstructionSteps(source);
    if(!rows.length){container._stepSource=null;if(source.trim()){const p=document.createElement('p');p.className='muted';p.textContent='Unable to extract a manageable step list. Original instructions will be kept.';container.append(p);}return;}
    const panel=document.createElement('details');panel.className='compact-section instruction-review';panel.open=true;
    const heading=document.createElement('summary');heading.textContent='Cooking steps and suggested timers';panel.append(heading);
    const info=document.createElement('p');info.className='muted';info.textContent='Review the original wording. Select only the timers you want. Nothing starts automatically; times do not determine food doneness.';panel.append(info);
    const methods=new Set(rows.map(row=>row.section).filter(text=>/\bmethod$/i.test(text)));
    if(methods.size>1){const warning=document.createElement('p');warning.className='warning-text';warning.textContent='Multiple named cooking methods detected. Review the original directions and approve timers only for the method you intend to use. These are not consecutive cooking steps.';panel.append(warning);}
    const useLabel=document.createElement('label');useLabel.className='recipe-editor-check';
    const use=document.createElement('input');use.type='checkbox';use.className='instruction-use';use.checked=!!prior;useLabel.append(use,document.createTextNode('Use these shorter steps in Cooking Mode'));panel.append(useLabel);
    let section='';
    rows.forEach((s,i)=>{
        if(s.section&&s.section!==section){const h=document.createElement('h4');h.textContent=s.section;panel.append(h);}section=s.section;
        const row=document.createElement('div');row.className='instruction-review-row';row._step=s;
        const p=document.createElement('p');p.className='recipe-text';p.textContent=(i+1)+'. '+s.text;row.append(p);
        if(s.temperature){const temp=document.createElement('p');temp.className='muted';temp.textContent='Temperature as written: '+s.temperature;row.append(temp);}
        if(s.suggestion){
            const label=document.createElement('label');label.className='recipe-editor-check';
            const check=document.createElement('input');check.type='checkbox';check.className='instruction-approve';check.checked=!!prior?.steps?.[i]?.timer&&prior.steps[i].text===s.text;
            label.append(check,document.createTextNode(' '+s.suggestion.label+' timer · '+s.suggestion.sourceDuration));row.append(label);
            const durationLabel=document.createElement('label');durationLabel.textContent='Timer minutes';
            const duration=document.createElement('input');duration.type='number';duration.min='0.0001';duration.max='1440';duration.step='any';duration.className='instruction-duration';duration.value=check.checked?prior.steps[i].timer.minutes:s.suggestion.minutes;duration.disabled=!check.checked;durationLabel.hidden=!check.checked;durationLabel.append(duration);row.append(durationLabel);
            check.addEventListener('change',()=>{duration.disabled=!check.checked;durationLabel.hidden=!check.checked;if(check.checked)use.checked=true;});
        }else if(s.warning){const p=document.createElement('p');p.className='warning-text';p.textContent=s.warning;row.append(p);}
        panel.append(row);
    });
    use.addEventListener('change',()=>{if(!use.checked)for(const check of panel.querySelectorAll('.instruction-approve')){check.checked=false;check.dispatchEvent(new Event('change'));}});
    container.append(panel);
}
function readInstructionReview(container,source){
    const key=instructionSourceKey(source);
    if(container._stepSource!==key||!container.querySelector('.instruction-use')?.checked)return null;
    const steps=[...container.querySelectorAll('.instruction-review-row')].map(row=>{
        const s=row._step,check=row.querySelector('.instruction-approve');
        let timer=null;
        if(check?.checked&&s.suggestion){
            const minutes=Number(row.querySelector('.instruction-duration').value);
            if(!Number.isFinite(minutes)||minutes<=0||minutes>1440)throw Error('Review timer durations before saving.');
            timer={...s.suggestion,minutes};
        }
        return {text:s.text,section:s.section,timer};
    });
    return steps.length?{version:1,source:key,steps}:null;
}
