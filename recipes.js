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
function appendCookingMethod(method = {}, container = "item-cooking-methods") {
    const row = document.createElement('fieldset');
    row.className = 'cooking-method';
    row.innerHTML = `<legend>Cooking method</legend><label>Method<input class="method-name" placeholder="e.g. Boil" value="${escapeHTML(method.method || '')}"></label><label>Preparation minutes<input class="method-prep" type="number" min="0" step="any" value="${escapeHTML(method.prepMinutes ?? '')}"></label><label>Minimum cooking minutes<input class="method-min" type="number" min="0" step="any" value="${escapeHTML(method.minMinutes ?? '')}"></label><label>Maximum cooking minutes (optional)<input class="method-max" type="number" min="0" step="any" value="${escapeHTML(method.maxMinutes ?? '')}"></label><label>Temperature (optional, include unit)<input class="method-temp" value="${escapeHTML(method.temperature || '')}"></label><label>Package instructions / notes<textarea class="method-notes">${escapeHTML(method.notes || '')}</textarea></label><details class="compact-section"><summary>Cooking stages (optional)</summary><p class="muted">Add stages for flipping, stirring or other actions. Stage durations replace the minimum and maximum for this method unless a recipe has a specific cooking time. Start each next stage yourself.</p><div class="method-stage-list"></div><button type="button" class="secondary-button method-add-stage">+ Add stage</button></details><button type="button" class="danger-button">Remove Method</button>`;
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
function appendAlternative(group, id = '', fallbackName = '') {
    const row = document.createElement('div'); row.className = 'recipe-alternative';
    const select = document.createElement('select'); select.setAttribute('aria-label','Ingredient option');
    select.add(new Option('Choose item…',''));
    sortItems(appItems).forEach(item => select.add(new Option(item.name,item.id)));
    if (id && !itemFor(id)) select.add(new Option(`${fallbackName || id} (missing item)`,id));
    if (!id && fallbackName) select.add(new Option(`${fallbackName} (unlinked ingredient)`,'__unlinked__'));
    select.value = id || (fallbackName ? '__unlinked__' : '');
    const remove = document.createElement('button'); remove.type = 'button'; remove.className='secondary-button'; remove.textContent='Remove'; remove.setAttribute('aria-label','Remove ingredient option');
    remove.addEventListener('click',()=>{row.remove(); updateIngredientSummary(group);}); row.append(select,remove);
    group.querySelector('.recipe-options').append(row);
}
function appendIngredientGroup(ingredient = {}, expand = true) {
    const group = document.createElement('details'); group.className='ingredient-group compact-section'; group.open = expand;
    recipeGroupMetadata.set(group,ingredient);
    group.innerHTML = `<summary>Ingredient</summary><label>Group label (optional)<input class="group-name" value="${escapeHTML(ingredient.groupName || '')}" placeholder="e.g. Pasta"></label><div class="recipe-options"></div><button type="button" class="secondary-button add-alternative">+ Alternative</button><label>Quantity<input class="group-quantity" value="${escapeHTML(ingredient.quantity ?? '')}" placeholder="e.g. 200 g"></label><label>Cooking minutes (blank = package time)<input type="number" min="0" step="any" class="group-cook" value="${escapeHTML(ingredient.cookMinutes ?? '')}"></label><label>Prep / preheat minutes (blank = package time)<input type="number" min="0" max="1440" step="any" class="group-prep" value="${escapeHTML(ingredient.prepMinutes ?? '')}"></label><label>Rest / finish minutes<input type="number" min="0" max="1440" step="any" class="group-rest" value="${escapeHTML(ingredient.restMinutes ?? '')}"></label><label class="recipe-editor-check"><input type="checkbox" class="group-untimed" ${ingredient.untimed?'checked':''}>No timer needed</label><label class="recipe-editor-check"><input type="checkbox" class="group-optional" ${ingredient.optional?'checked':''}>Optional ingredient</label><button type="button" class="danger-button remove-group">Remove Ingredient Group</button>`;
    group.querySelector('.add-alternative').addEventListener('click',()=>{appendAlternative(group); updateIngredientSummary(group);});
    group.querySelector('.remove-group').addEventListener('click',()=>group.remove());
    const ids = ingredientIds(ingredient);
    if (ids.length) ids.forEach(id=>appendAlternative(group,id,ingredient.name)); else appendAlternative(group,'',ingredient.name || '');
    group.addEventListener('input',()=>updateIngredientSummary(group));
    group.addEventListener('change',()=>updateIngredientSummary(group));
    updateIngredientSummary(group);
    field('recipe-editor-ingredients').append(group);
}
function updateIngredientSummary(group) {
    const names = [...group.querySelectorAll('.recipe-options select')].filter(x=>x.value).map(x=>x.selectedOptions[0]?.textContent || '');
    const label = group.querySelector('.group-name').value.trim();
    const qty = group.querySelector('.group-quantity').value.trim();
    group.querySelector('summary').textContent = [label || names.join(' / ') || 'Choose ingredient', label && names.length ? names.join(' / ') : '', qty, group.querySelector('.group-optional').checked ? 'Optional' : ''].filter(Boolean).join(' · ');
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
    field('recipe-editor-ingredients').replaceChildren(); recipeGroupMetadata = new WeakMap();
    field('recipe-editor-form').querySelectorAll('details').forEach(d=>d.open=false);
    (recipe.ingredients || []).forEach(g=>appendIngredientGroup(g,false));
    showScreen('edit-recipe');
}
async function saveRecipeEditor(event) {
    event.preventDefault();
    const name = field('recipe-name').value.trim(); if (!name) return;
    const ingredients = [];
    for (const group of field('recipe-editor-ingredients').querySelectorAll('.ingredient-group')) {
        const original = recipeGroupMetadata.get(group) || {};
        const values = [...group.querySelectorAll('.recipe-options select')].map(s=>s.value);
        const ids = [...new Set(values.filter(v=>v && v!=='__unlinked__'))];
        if (!ids.length && !values.includes('__unlinked__')) {group.open=true;alert('Choose an item in every ingredient group, or remove the empty group.');return;}
        if (values.includes('__unlinked__') && ids.length) {group.open=true;alert('Replace the unlinked ingredient or remove it before adding alternatives.');return;}
        const cook = group.querySelector('.group-cook').value;
        ingredients.push({...original,itemId:ids[0] || null,alternativeItemIds:ids.slice(1),name:itemFor(ids[0])?.name || original.name || 'Unknown ingredient',groupName:group.querySelector('.group-name').value.trim(),quantity:group.querySelector('.group-quantity').value.trim(),optional:group.querySelector('.group-optional').checked,prepMinutes:group.querySelector('.group-prep').value === '' ? null : Number(group.querySelector('.group-prep').value),restMinutes:group.querySelector('.group-rest').value === '' ? null : Number(group.querySelector('.group-rest').value),untimed:group.querySelector('.group-untimed').checked,cookMinutes:cook === '' ? null : Number(cook)});
    }
    const previous = editingRecipe || {};
    const unchangedLines = (key,id) => field(id).value === asLines(previous[key]) ? previous[key] ?? [] : lines(field(id).value);
    await saveRecord('recipes',{...previous,name,description:field('recipe-description').value.trim(),servings:field('recipe-servings').value ? Number(field('recipe-servings').value) : null,sourceUrl:field('recipe-source').value.trim(),ingredients,instructions:unchangedLines('instructions','recipe-instructions'),equipment:unchangedLines('equipment','recipe-equipment'),notes:field('recipe-notes').value.trim(),draft:false,createdAt:previous.createdAt || new Date().toISOString()});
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
function renderRecipes() {
    const container = field('recipe-list');
    const openId = container.querySelector('.recipe-card[open]')?.dataset.recipeId;
    container.innerHTML = appRecipes.map(recipe=> {
        const groups = recipe.ingredients || [];
        const required = groups.filter(g=>!g.optional);
        const ready = required.filter(g=>recipeGroupState(g)==='good').length;
        const summary = required.length ? `${ready} of ${required.length} required groups marked Good` : 'No required ingredients listed';
        return `<details class="recipe-card recipe-library-card" data-recipe-id="${escapeHTML(recipe.id)}" data-recipe-name="${escapeHTML(recipe.name)}" ${openId===recipe.id?'open':''}><summary><span class="recipe-library-title">${escapeHTML(recipe.name)}</span><span class="muted recipe-library-meta">${escapeHTML(summary)} · ${recipe.draft?'Template':'Saved recipe'}${recipe.servings?` · ${escapeHTML(recipe.servings)} serving(s)`:''}</span></summary><div class="recipe-library-body">${recipe.description?`<p class="recipe-text">${escapeHTML(recipe.description)}</p>`:''}
        ${groups.map(g=>{const state=recipeGroupState(g), ids=ingredientIds(g);return `<div class="recipe-ingredient"><div class="item-details"><div class="item-name">${escapeHTML(g.groupName || ids.map(id=>itemFor(id)?.name || g.name || 'Missing item').join(' OR ') || g.name || 'Unlinked ingredient')}</div><div class="item-meta">${escapeHTML(g.quantity || '')}${g.optional?' · Optional':''}${g.cookMinutes!=null?` · Recipe time ${escapeHTML(g.cookMinutes)} min`:''}</div>${ids.map(id=>{const item=itemFor(id);const s=inventoryFor(id)?.status || 'unknown';const info=cookingSummary(item);return `<div class="item-meta">${escapeHTML(item?.name || g.name || 'Missing item')} · ${escapeHTML(statusLabel(s))}${info?`<div class="recipe-text">${escapeHTML(info)}</div>`:''}</div>${item && item.restock!==false && s!=='good'?`<button type="button" class="secondary-button" data-action="add-shopping" data-id="${escapeHTML(id)}">+ Shop ${escapeHTML(item.name)}</button>`:''}`;}).join('')}</div><strong class="${{good:'success-text',low:'warning-text',out:'danger-text'}[state]||'muted'}">${escapeHTML(statusLabel(state))}</strong></div>`;}).join('')}
        ${recipe.instructions?.length?`<h4>Instructions</h4><p class="recipe-text">${escapeHTML(asLines(recipe.instructions))}</p>`:''}${recipe.equipment?.length?`<h4>Equipment</h4><p class="recipe-text">${escapeHTML(asLines(recipe.equipment))}</p>`:''}${recipe.notes?`<p class="recipe-text">${escapeHTML(recipe.notes)}</p>`:''}${recipe.sourceUrl?`<p class="recipe-text">Source: ${escapeHTML(recipe.sourceUrl)}</p>`:''}
        <div class="recipe-actions"><button type="button" class="primary-button" data-kitchen-recipe="${escapeHTML(recipe.id)}">Cook</button><button class="secondary-button" data-action="edit-recipe" data-id="${escapeHTML(recipe.id)}">Edit Recipe</button></div><button class="primary-button" data-action="shop-recipe" data-id="${escapeHTML(recipe.id)}">Add Missing Ingredients</button><p class="muted">Availability is based on status, not measured ingredient amounts. Review Low and Not checked items individually.</p></div></details>`;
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
        const summary=event.target.closest('.recipe-library-card > summary');
        if (!summary || summary.parentElement.open) return;
        field('recipe-list').querySelectorAll('.recipe-library-card[open]').forEach(card=>{card.open=false;});
    });
    field('recipe-add-group').addEventListener('click',()=>appendIngredientGroup());
    field('add-cooking-method').addEventListener('click',()=>appendCookingMethod());
    setupItemRecipeWorkflow();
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
    (recipe.ingredients || []).forEach((g,i)=>{
        const ids = ingredientIds(g);
        if (ids.length && !ids.includes(recipeLinkItem)) group.add(new Option('Alternative to '+(g.groupName || ids.map(id=>itemFor(id)?.name || g.name || 'Missing item').join(' / ')),String(i)));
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
            const group=field('recipe-editor-ingredients').children[Number(placement)];
            if (!group) return;
            appendAlternative(group,item.id); group.open=true; updateIngredientSummary(group);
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
