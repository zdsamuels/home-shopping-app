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
    if (!q) return '';
    return `<div class="quantity-controls"><button type="button" class="secondary-button" data-action="quantity-adjust" data-id="${escapeHTML(item.id)}" data-delta="-1" aria-label="Decrease ${escapeHTML(item.name)} quantity" ${q.count === 0 ? 'disabled' : ''}>−</button><span>${escapeHTML(q.count)} ${escapeHTML(q.unit || 'units')}${q.kind === 'spare' ? ' spare' : ''}</span><button type="button" class="secondary-button" data-action="quantity-adjust" data-id="${escapeHTML(item.id)}" data-delta="1" aria-label="Increase ${escapeHTML(item.name)} quantity">+</button></div>`;
}
async function adjustItemQuantity(id, delta) {
    if (![1,-1].includes(delta)) return;
    // Read latest saved record rather than relying on a possibly stale render.
    const item = await getRecord('items', id);
    const q = item && quantityInfo(item);
    if (!q) return;
    await saveRecord('items', {...item, quantityTracking:{...q, count:Math.max(0, Math.round((q.count+delta)*1e8)/1e8)}});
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
    return {quantityTracking:{count:count === '' ? null : Number(count),unit:field(prefix+'-unit').value.trim(),kind:field(prefix+'-count-kind').value},cookingMethods};
}
function cookingSummary(item) {
    return (Array.isArray(item?.cookingMethods) ? item.cookingMethods : []).map(m => {
        const time = Array.isArray(m.stages)&&m.stages.length ? `${m.stages.reduce((n,x)=>n+Number(x.minutes),0)} min · ${m.stages.length} stages` : m.minMinutes == null ? '' : `${m.minMinutes}${m.maxMinutes != null && m.maxMinutes !== m.minMinutes ? '–'+m.maxMinutes : ''} min`;
        return [m.method,time,m.temperature,m.prepMinutes != null ? `prep ${m.prepMinutes} min` : '',m.notes].filter(Boolean).join(' · ');
    }).join('\n');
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
        <details class="compact-section"><summary>Timing options</summary>
        <label>Cooking minutes (blank = item time)<input type="number" min="0" max="1440" step="any" class="${prefix}-cook" value="${v('cookMinutes')}"></label>
        <label>Prep minutes (blank = item time)<input type="number" min="0" max="1440" step="any" class="${prefix}-prep" value="${v('prepMinutes')}"></label>
        <label>Rest minutes<input type="number" min="0" max="1440" step="any" class="${prefix}-rest" value="${v('restMinutes')}"></label>
        <label class="recipe-editor-check"><input type="checkbox" class="${prefix}-untimed" ${g.untimed?'checked':''}>No timer needed</label></details>`;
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
    row.dataset.itemName=title;
    row.innerHTML=`<div class="recipe-picked-header"><strong>${escapeHTML(title)}${!itemFor(id)?' (not linked)':''}</strong><button type="button" class="timer-remove remove-picked" aria-label="Remove ${escapeHTML(title)}">Remove</button></div><div class="member-fields">${ingredientFields(member,'member')}</div>`;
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
            return {...original,itemId:id||null,alternativeItemIds:[],name:itemFor(id)?.name||row.dataset.itemName,groupName:name,allGroupId:meta.groupId,allGroupName:name,...readIngredientFields(row,'member')};
        });
    }
    if(rows.length>1&&rows.some(row=>!pickedId(row)))throw Error('Replace or remove the unlinked ingredient before adding alternatives.');
    const ids=rows.map(pickedId).filter(Boolean);
    const source=rows.length===1&&old.itemId==null?memberMetadata.get(rows[0])||old:old;
    const {allGroupId,allGroupName,...original}=source;
    return [{...original,itemId:ids[0]||null,alternativeItemIds:ids.slice(1),name:itemFor(ids[0])?.name||rows[0].dataset.itemName,groupName:name,...readIngredientFields(group,'group')}];
}
function openRecipeEditor(id) {
    editingRecipe = id ? appRecipes.find(r=>r.id===id) : null;
    if (id && !editingRecipe) return;
    const recipe = editingRecipe || {};
    const deleteButton = field('recipe-delete');
    deleteButton.hidden = !editingRecipe || activeScreen === 'kitchen';
    deleteButton.dataset.id = editingRecipe?.id || '';
    field('recipe-editor-title').textContent = id ? 'Edit Recipe' : 'New Recipe';
    for (const [key,value] of Object.entries({'recipe-name':recipe.name,'recipe-description':recipe.description,'recipe-servings':recipe.servings,'recipe-source':recipe.sourceUrl,'recipe-instructions':asLines(recipe.instructions),'recipe-equipment':asLines(recipe.equipment),'recipe-notes':recipe.notes})) field(key).value = value ?? '';
    const stepContainer=field('recipe-step-review');stepContainer.replaceChildren();stepContainer._stepSource=null;
    const savedSteps=validInstructionPlan(recipe);
    if(savedSteps)renderInstructionReview(stepContainer,asLines(recipe.instructions),savedSteps);
    setGroupReordering(false);field('recipe-editor-ingredients').replaceChildren(); recipeGroupMetadata = new WeakMap();refreshReorderControls();
    field('recipe-editor-form').querySelectorAll('details').forEach(d=>d.open=false);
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
    const unchangedLines = (key,id) => field(id).value === asLines(previous[key]) ? previous[key] ?? [] : lines(field(id).value);
    const instructions=field('recipe-instructions').value===asLines(previous.instructions)?previous.instructions??[]:field('recipe-instructions').value.split('\n');
    const instructionPlan=readInstructionReview(field('recipe-step-review'),asLines(instructions));
    await saveRecord('recipes',{...previous,instructionPlan,name,description:field('recipe-description').value.trim(),servings:field('recipe-servings').value ? Number(field('recipe-servings').value) : null,sourceUrl:field('recipe-source').value.trim(),ingredients,instructions,equipment:unchangedLines('equipment','recipe-equipment'),notes:field('recipe-notes').value.trim(),draft:false,createdAt:previous.createdAt || new Date().toISOString()});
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
async function shopRecipe(id) {
    const recipe = appRecipes.find(r=>r.id===id); if (!recipe) return;
    const selected = new Set();
    for (const group of recipe.ingredients || []) {
        if (group.optional || recipeGroupState(group)!=='out') continue;
        const candidates = ingredientIds(group).filter(id=>itemFor(id) && itemFor(id).restock !== false);
        if (!candidates.length) continue;
        // Do not silently pick a substitute: ask which to buy if more than one.
        if (candidates.length === 1) selected.add(candidates[0]);
        else {
            const answer = prompt('Choose one ingredient to buy (number), or Cancel to skip:\n'+candidates.map((id,i)=>`${i+1}. ${itemFor(id).name}`).join('\n'),'1');
            if (answer !== null && /^\d+$/.test(answer.trim()) && candidates[Number(answer)-1]) selected.add(candidates[Number(answer)-1]);
        }
    }
    if (!selected.size) {alert('No confirmed-out ingredients selected. Review Low and Not checked items individually.');return;}
    for (const itemId of selected) await addToShoppingList(itemId);
    showScreen('shopping');
}
function repeatedRecipeAmounts(groups){
    const totals=new Map();
    const gcd=(a,b)=>b?gcd(b,a%b):a;
    for(const g of groups){
        if(g.optional||ingredientIds(g).length!==1)continue;
        const key=g.itemId, amount=String(g.quantity??'').trim();
        if(!totals.has(key))totals.set(key,{name:itemFor(key)?.name||g.name,entries:[],labels:[]});
        totals.get(key).entries.push(amount);totals.get(key).labels.push(g.importLabel||g.name||'');
    }
    const results=[];
    for(const entry of totals.values()){
        if(entry.entries.length<2)continue;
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
function renderRecipes() {
    const container = field('recipe-list');
    const openId = container.querySelector('.recipe-library-details:not([hidden])')?.closest('.recipe-card')?.dataset.recipeId;
    container.innerHTML = appRecipes.map(recipe=> {
        const groups = recipe.ingredients || [];
        const required = groups.filter(g=>!g.optional);const repeatedAmounts=repeatedRecipeAmounts(groups);
        const ready = required.filter(g=>recipeGroupState(g)==='good').length;
        const summary = required.length ? `${ready} of ${required.length} required ingredients/groups marked Good` : 'No required ingredients listed';
        return `<article class="recipe-card recipe-library-card" data-recipe-id="${escapeHTML(recipe.id)}" data-recipe-name="${escapeHTML(recipe.name)}"><div class="recipe-top"><button type="button" class="recipe-open" aria-expanded="${openId===recipe.id}" data-recipe-toggle><span class="recipe-library-title">${escapeHTML(recipe.name)}</span><span class="muted recipe-library-meta">${escapeHTML(summary)}</span></button><button type="button" class="primary-button recipe-quick-cook" data-kitchen-recipe="${escapeHTML(recipe.id)}">Cook</button></div><div class="recipe-library-details" ${openId===recipe.id?'':'hidden'}><div class="recipe-library-body">${recipe.description?`<p class="recipe-text">${escapeHTML(recipe.description)}</p>`:''}
        ${groups.map((g,index)=>{const state=recipeGroupState(g), ids=ingredientIds(g);return `${g.importSection&&g.importSection!==groups[index-1]?.importSection?`<h4 class="import-section-heading">${escapeHTML(g.importSection)}</h4>`: ''}<div class="recipe-ingredient"><div class="item-details"><div class="item-name">${escapeHTML((g.allGroupId?itemFor(ids[0])?.name:g.groupName) || g.importLabel || ids.map(id=>itemFor(id)?.name || g.name || 'Missing item').join(' OR ') || g.name || 'Unlinked ingredient')}</div><div class="item-meta">${escapeHTML([g.allGroupId?g.allGroupName:'',g.quantity].filter(Boolean).join(' · '))}${g.optional?' · Optional':''}${g.cookMinutes!=null?` · Recipe time ${escapeHTML(g.cookMinutes)} min`:''}</div>${g.importPreparation?`<div class="item-meta">${escapeHTML(g.importPreparation)}</div>`:''}${g.importedLine?`<details class="compact-section"><summary>Original ingredient</summary><p class="recipe-text">${escapeHTML(g.importedLine)}</p></details>`:''}${ids.map(id=>{const item=itemFor(id);const s=inventoryFor(id)?.status || 'unknown';const info=cookingSummary(item);return `<div class="item-meta">${escapeHTML(item?.name || g.name || 'Missing item')} · ${escapeHTML(statusLabel(s))}${info?`<div class="recipe-text">${escapeHTML(info)}</div>`:''}</div>${item && item.restock!==false && s!=='good'?`<button type="button" class="secondary-button" data-action="add-shopping" data-id="${escapeHTML(id)}">+ Shop ${escapeHTML(item.name)}</button>`:''}`;}).join('')}</div><strong class="${{good:'success-text',low:'warning-text',out:'danger-text'}[state]||'muted'}">${escapeHTML(statusLabel(state))}</strong></div>`;}).join('')}
        ${repeatedAmounts.length?`<details class="compact-section"><summary>Combined amounts for shopping</summary>${repeatedAmounts.map(x=>`<p>${escapeHTML(x.name)}: ${escapeHTML(x.total)}</p>`).join('')}</details>`:''}${recipe.importedIngredientText?`<details class="compact-section"><summary>Original ingredient list</summary><p class="recipe-text">${escapeHTML(recipe.importedIngredientText)}</p></details>`:''}${recipe.instructions?.length?`<h4>Instructions</h4><p class="recipe-text">${escapeHTML(asLines(recipe.instructions))}</p>`:''}${recipe.equipment?.length?`<h4>Equipment</h4><p class="recipe-text">${escapeHTML(asLines(recipe.equipment))}</p>`:''}${recipe.notes?`<p class="recipe-text">${escapeHTML(recipe.notes)}</p>`:''}${recipe.sourceUrl?`<p class="recipe-text">Source: ${escapeHTML(recipe.sourceUrl)}</p>`:''}
        <div class="recipe-actions"><button type="button" class="primary-button" data-kitchen-recipe="${escapeHTML(recipe.id)}">Cook</button><button class="secondary-button" data-action="edit-recipe" data-id="${escapeHTML(recipe.id)}">Edit Recipe</button></div><button class="primary-button" data-action="shop-recipe" data-id="${escapeHTML(recipe.id)}">Add Missing Ingredients</button><p class="muted">Availability is based on status, not measured ingredient amounts. Review Low and Not checked items individually.</p></div></div></article>`;
    }).join('') || '<p class="empty-state">No saved recipes yet.</p>';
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
    field('recipe-list').addEventListener('click',event=>{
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
function parseImportedIngredients(text){
    const raw=String(text).split(/\r?\n/).map(line=>line.trim()).filter(Boolean);
    if(raw.length>160)throw Error('Please import up to 160 nonblank lines at a time.');
    const rows=[];let section='';
    const fraction='(?:\\d+(?:[.,]\\d+|/\\d+)?(?:\\s+\\d+/\\d+)?[¼½¾⅐⅑⅒⅓⅔⅕⅖⅗⅘⅙⅚⅛⅜⅝⅞]?|[¼½¾⅐⅑⅒⅓⅔⅕⅖⅗⅘⅙⅚⅛⅜⅝⅞])';
    const amount=new RegExp('^'+fraction+'(?:\\s*[-–]\\s*'+fraction+')?\\s+');
    for(const original of raw){
        let candidate=original.replace(/^[-•*]\s+/,'').trim();
        if(/^ingredients\s*:?$/i.test(candidate))continue;
        // Conservative: a short standalone "For ...:" or "To serve:" is a section, not food.
        if(/^(?:for\s+[^:]{1,100}|to\s+serve|optional toppings|garnish)\s*:\s*$/i.test(candidate)){
            section=candidate.replace(/:\s*$/,'');continue;
        }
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
        // For ordinary parentheticals, preserve their meaning in the display rather than guessing.
        rows.push({original,candidate:candidate.trim()||original,quantity,preparation,section,alternatives});
    }
    if(!rows.length)throw Error('Paste at least one ingredient.');
    if(rows.length>120)throw Error('Please import up to 120 ingredient lines at a time.');
    return rows;
}
function exactImportMatch(line,items){
    if(line.alternatives?.length>1)return null;
    for(const name of [line.original.replace(/^[-•*]\s+/,''),line.candidate]){
        const matches=items.filter(item=>importNameKey(item.name)===importNameKey(name));
        if(matches.length===1)return matches[0].id;
        if(matches.length>1)return null;
    }
    return null;
}
function suggestedImportItems(line,items){
    const names=[line.candidate,...(line.alternatives||[])].map(name=>importNameKey(name.replace(/\s*\([^()]*\)\s*/g,' ')));
    // Singular/plural and removed parentheses are suggestions only, never automatic matches.
    const variants=new Set(names.flatMap(name=>{const base=name.replace(/^(?:extra-large|large|medium|small|freshly ground|fresh|chopped)\s+/i,'');return [name,base,base.endsWith('s')?base.slice(0,-1):base+'s'];}));
    // Salt varieties and size variants are possible matches, never automatic selections.
    if(names.includes('salt'))for(const item of items){const name=importNameKey(item.name);if(/^(?:kosher|sea|table|iodized|fine|coarse) salt$/.test(name))variants.add(name);}
    return items.filter(item=>variants.has(importNameKey(item.name)));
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
            if(!item){item={id:makeId(),name,category:'Uncategorized',storage:'',notes:'',trackInventory:true,restock:true,storeLocations:{},updatedAt:now};byName.set(key,item);created.push(item);}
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
        const alternative=alternativeChoice?resolveChoice(alternativeChoice):null;
        if(alternativeChoice&&(!item||!alternative||alternative.id===item.id))throw Error('Choose a different inventory item as the alternative.');
        const cleanedName=(choice.displayName??line.candidate).trim();
        if(!cleanedName)throw Error('Enter an ingredient name or skip that line.');
        return [{itemId:item?.id||null,alternativeItemIds:alternative?[alternative.id]:[],name:item?.name||cleanedName,importLabel:cleanedName,quantity:choice.quantity??line.quantity??'',importedLine:line.original,importSection:line.section||'',importPreparation:choice.preparation??line.preparation??'',optional:false,untimed:true,cookMinutes:null,prepMinutes:null,restMinutes:null}];
    });
    if(!ingredients.length)throw Error('Keep at least one ingredient.');
    return {recipe:{id:makeId(),importedIngredientText:draft.rawIngredients??draft.rows.map(row=>row.original).join('\n'),name:draft.name,instructionPlan:draft.instructionPlan||null,description:'',servings:null,sourceUrl:draft.source,ingredients,instructions:draft.instructions.split(/\r?\n/),equipment:[],notes:'',draft:false,createdAt:now,updatedAt:now},items:created,inventory:created.map(item=>({id:item.id,itemId:item.id,status:'unknown',updatedAt:now}))};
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
    importDraft=null;field('import-step-review').replaceChildren();field('import-step-review')._stepSource=null;field('recipe-import-paste').reset();field('import-review-rows').replaceChildren();field('import-message').textContent='';importShowPaste();
}
function setupRecipeImport(){
    const paste=field('recipe-import-paste'),review=field('recipe-import-review'),container=field('import-review-rows');
    field('recipe-import-open').addEventListener('click',()=>{
        if(importSaving)return;
        if(!importDraft&&!field('import-title').value&&!field('import-ingredients').value&&!field('import-instructions').value&&!field('import-source').value)resetRecipeImport();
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
            importDraft={name,source:importSource(field('import-source').value),rawIngredients:field('import-ingredients').value,rows:parseImportedIngredients(field('import-ingredients').value),instructions:field('import-instructions').value};
            container.replaceChildren();
            const items=sortItems(appItems);
            let lastSection='';const repeated=new Map();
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
                const label=document.createElement('label');label.htmlFor='import-choice-'+index;label.textContent=line.alternatives.length>1?'Link first choice':'Inventory match';
                const summary=document.createElement('span');summary.className='muted import-summary';summary.textContent=[line.quantity,line.preparation].filter(Boolean).join(' · ');rowText.append(summary);
                const select=document.createElement('select');select.id=label.htmlFor;select.className='import-choice';
                const addInventoryOptions=target=>{
                    const suggested=suggestedImportItems(line,items),suggestedIds=new Set(suggested.map(item=>item.id));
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
                const alternative=document.createElement('select');alternative.className='import-alternative';alternative.add(new Option('No alternative',''));alternative.add(new Option('+ Create alternative item','new'));addInventoryOptions(alternative);alternativeLabel.append(alternative);
                const alternativeNewLabel=document.createElement('label');alternativeNewLabel.textContent='New alternative name';alternativeNewLabel.hidden=true;
                const alternativeNew=document.createElement('input');alternativeNew.className='import-alternative-new';alternativeNew.maxLength=200;alternativeNew.value=line.alternatives[1]||'';alternativeNew.disabled=true;alternativeNewLabel.append(alternativeNew);alternativeLabel.hidden=true;alternative.disabled=true;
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
                    badge.className='import-row-status '+(val.startsWith('item:')?'success-text':val==='skip'?'muted':'warning-text');
                    badge.textContent=val==='skip'?'Skipped':val==='new'?'New item':val.startsWith('item:')?(line.alternatives.length>1?(alternative.value?'Two choices':'One choice linked'):'Matched'):(line.alternatives.length>1?'Choose one':'Review');
                };
                [displayName,quantity,preparation].forEach(el=>el.addEventListener('input',updateSummary));
                const applySelection=()=>{
                    const create=select.value==='new',canAlt=select.value.startsWith('item:')||create;
                    newLabel.hidden=!create;input.disabled=!create;input.required=create;
                    alternativeLabel.hidden=!canAlt&&line.alternatives.length<2;alternative.disabled=!canAlt;if(!canAlt)alternative.value='';
                    const createAlt=canAlt&&alternative.value==='new';alternativeNewLabel.hidden=!createAlt;alternativeNew.disabled=!createAlt;alternativeNew.required=createAlt;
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
                alternative.addEventListener('change',applySelection);
                same.push({select,input,applySelection});repeated.set(key,same);
                if(line.alternatives.length>1){alternativeLabel.textContent='Link second choice (optional)';alternativeLabel.append(alternative);row.append(label,select,newLabel,alternativeLabel,alternativeNewLabel,details);}
                else{details.append(alternativeLabel,alternativeNewLabel);row.append(label,select,newLabel,details);}
                container.append(row);applySelection();
            }
            field('import-review-title').textContent=name+' · '+importDraft.rows.length+' ingredient lines';
            field('import-instructions-preview').textContent=importDraft.instructions||'No instructions pasted.';
            renderInstructionReview(field('import-step-review'),importDraft.instructions);field('import-message').textContent='';paste.hidden=true;review.hidden=false;window.scrollTo(0,0);
        }catch(e){alert(e.message);}
    });
    review.addEventListener('submit',async event=>{
        event.preventDefault();if(importSaving||!importDraft)return;
        const choices=[...container.querySelectorAll('.import-ingredient-row')].map(row=>{
            const val=row.querySelector('.import-choice').value;
            const second=row.querySelector('.import-alternative').value;
            const fields={quantity:row.querySelector('.import-quantity').value.trim(),preparation:row.querySelector('.import-preparation').value.trim(),displayName:row.querySelector('.import-display-name').value.trim(),alternativeChoice:second==='new'?{type:'new',name:row.querySelector('.import-alternative-new').value}:second.startsWith('item:')?{type:'existing',id:second.slice(5)}:null};
            return {...fields,...(val==='new'?{type:'new',name:row.querySelector('.import-new-name').value}:val.startsWith('item:')?{type:'existing',id:val.slice(5)}:{type:val==='skip'?'skip':'unlinked'})};
        });
        try{importDraft.instructionPlan=readInstructionReview(field('import-step-review'),importDraft.instructions);}catch(e){field('import-message').textContent=e.message;return;}
        const count=choices.filter(x=>x.type==='new'||x.alternativeChoice?.type==='new').length;
        if(!confirm('Save this recipe'+(count?' and create the selected inventory items as Not checked':'')+'? No shopping entries or stock amounts will change.'))return;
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
        if(/^(?:to make|for |to serve|instructions|directions|preparation)\b[^.!?]{0,100}:$/i.test(trimmed)){section=trimmed;continue;}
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
