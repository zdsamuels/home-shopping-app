
// ========================================
// HOME SHOPPING APP
// Application Controller
// Version 0.1
// ========================================

let appItems = [];
let appInventory = [];
let appShoppingList = [];
let appRecipes = [];
let appLeftovers = [];
let appStore = null;
let appBagCapacity = 8;
let appBagBuffer = 25;

let activeScreen = "home";


// ========================================
// UTILITIES
// ========================================

function escapeHTML(value) {
    return String(value ?? "")
        .replace(/&/g, "&amp;")
        .replace(/</g, "&lt;")
        .replace(/>/g, "&gt;")
        .replace(/"/g, "&quot;")
        .replace(/'/g, "&#39;");
}


function localDate() {

    const date = new Date();

    return [
        date.getFullYear(),
        String(date.getMonth() + 1).padStart(2, "0"),
        String(date.getDate()).padStart(2, "0")
    ].join("-");

}


function formatDate(value) {

    if (!value) return "Unknown";

    const date = new Date(value + "T12:00:00");

    return date.toLocaleDateString("en-US", {
        month: "short",
        day: "numeric"
    });

}


function statusLabel(status) {

    return {
        good: "Good",
        low: "Low",
        out: "Out",
        unknown: "Not checked"
    }[status] || "Not checked";

}


function inventoryFor(itemId) {

    const record=appInventory.find(record=>record.itemId===itemId);
    // Also show legacy or synced zero counts as Out without a bulk migration.
    return hasZeroTotal(itemFor(itemId)) && record?.status!=="out"
        ? {...record,id:record?.id||itemId,itemId,status:"out"}
        : record;

}


function itemFor(itemId) {

    return appItems.find(
        item => item.id === itemId
    );

}


function aisleFor(item) {

    if (!item || !appStore) return "Unassigned";

    return item.storeLocations?.[appStore.id]
        ?.join(", ") || "Unassigned";

}


function sortItems(items) {

    return [...items].sort(
        (a, b) => a.name.localeCompare(b.name)
    );

}


// One shared category vocabulary. Existing names are discovered, not migrated.
const DEFAULT_ITEM_CATEGORIES = [
    "Baby Supplies", "Baking", "Beans & Lentils", "Beverages", "Bread",
    "Breakfast Foods", "Canned Goods", "Cereal", "Cheese", "Cleaning Supplies",
    "Coffee & Tea", "Condiments", "Cooking Oils & Vinegars", "Dairy", "Deli",
    "Dental Care", "Eggs", "Equipment", "Fish", "Frozen Foods", "Fruit",
    "Grains & Rice", "Hair Care", "Health & First Aid", "Homegrown",
    "Household Supplies", "Kitchen Supplies", "Laundry Supplies", "Meat",
    "Nuts & Seeds", "Office Supplies", "Paper Products", "Pasta", "Personal Care",
    "Pet Supplies", "Prepared Meals", "Seafood", "Seasonings & Spices",
    "Snacks", "Soups & Broths", "Spreads", "Sweets & Desserts", "Tools",
    "Vegetables", "Other"
];
const UNCATEGORIZED = "Uncategorized";
let savedItemCategories = [];
let managedItemCategories = false;
function cleanCategoryName(value){
    return typeof value==="string"?value.trim().replace(/\s+/g," "):"";
}
function categoryKey(value){
    return (cleanCategoryName(value)||UNCATEGORIZED).normalize("NFKC").toLocaleLowerCase();
}
function categoryLabel(item){
    const name=cleanCategoryName(item?.category)||UNCATEGORIZED;
    return (!managedItemCategories&&DEFAULT_ITEM_CATEGORIES.find(d=>categoryKey(d)===categoryKey(name)))||savedItemCategories.find(d=>categoryKey(d)===categoryKey(name))||name;
}
function categoryChoiceValue(name){return "category:"+categoryKey(name);}
function categoryNamesFromRecord(items,record,includeDirectory=true){
    const names=new Map(), managed=record?.managed===true&&Array.isArray(record.value);
    const insert=name=>{
        const label=cleanCategoryName(name)||UNCATEGORIZED,k=categoryKey(label);
        if(!names.has(k))names.set(k,label);
    };
    if(includeDirectory&&!managed)DEFAULT_ITEM_CATEGORIES.forEach(insert);
    if(includeDirectory&&Array.isArray(record?.value))record.value.filter(v=>typeof v==="string"&&v.trim()).forEach(insert);
    const preferred=new Map(names);
    if(!includeDirectory){
        if(!managed)DEFAULT_ITEM_CATEGORIES.forEach(n=>preferred.set(categoryKey(n),n));
        if(Array.isArray(record?.value))record.value.forEach(n=>{if(typeof n==="string"&&n.trim()&&!preferred.has(categoryKey(n)))preferred.set(categoryKey(n),cleanCategoryName(n));});
    }
    items.forEach(item=>insert(preferred.get(categoryKey(item?.category))||item?.category));
    return [...names.values()].sort((a,b)=>a.localeCompare(b,undefined,{sensitivity:"base"})||a.localeCompare(b));
}
function categoryDirectory(items=appItems,saved=savedItemCategories,includeDefaults=true){
    return categoryNamesFromRecord(items,{value:saved,managed:managedItemCategories},includeDefaults);
}
function checkedCategoryName(raw){
    const name=cleanCategoryName(raw);
    if(!name||name.length>80)throw Error("Enter a category name (1–80 characters).");
    if(categoryKey(name)===categoryKey(UNCATEGORIZED))throw Error("Uncategorized is reserved for unassigned items.");
    return name;
}
// Pure plan from the latest records, also used inside the write transaction.
function categoryManagementPlan(items,record,operation){
    const names=categoryNamesFromRecord(items,record).filter(n=>categoryKey(n)!==categoryKey(UNCATEGORIZED));
    const source=names.find(n=>categoryKey(n)===operation.source);
    const kind=operation.kind;
    if(!["add","rename","merge","delete"].includes(kind))throw Error("Unknown category action.");
    if(kind!=="add"&&!source)throw Error("This category no longer exists. Choose another category.");
    const affected=kind==="add"?[]:items.filter(item=>categoryKey(item.category)===categoryKey(source));
    if(operation.expectedCount!==undefined&&affected.length!==operation.expectedCount)throw Error("The number of items changed. Review the category and try again.");
    let destination;
    if(kind==="add"||kind==="rename"){
        destination=checkedCategoryName(operation.name);
        if(names.some(n=>categoryKey(n)===categoryKey(destination)&&(kind==="add"||categoryKey(n)!==categoryKey(source))))throw Error("That category already exists. Use Merge to combine categories.");
    }else if(kind==="merge"){
        destination=names.find(n=>categoryKey(n)===operation.target);
        if(!destination||categoryKey(destination)===categoryKey(source))throw Error("Choose a different existing category to merge into.");
    }else destination=UNCATEGORIZED;
    let next=kind==="add"?[...names,destination]:names.filter(n=>categoryKey(n)!==categoryKey(source));
    if(kind==="rename")next.push(destination);
    next.sort((a,b)=>a.localeCompare(b,undefined,{sensitivity:"base"})||a.localeCompare(b));
    // No item deletion or other field updates. Keep the synthetic Uncategorized out of the directory.
    return {names:next,items:affected.filter(item=>item.category!==destination).map(item=>({...item,category:destination})),affected:affected.length,source,destination};
}
function categoryManagerRows(){
    const counts=new Map();
    for(const item of appItems){const key=categoryKey(item.category);counts.set(key,(counts.get(key)||0)+1);}
    return categoryDirectory().filter(n=>categoryKey(n)!==categoryKey(UNCATEGORIZED)).map(name=>({name,key:categoryKey(name),count:counts.get(categoryKey(name))||0}));
}
function categoryManagerCount(count){return count+" item"+(count===1?"":"s");}
function renderCategoryManager(selected=""){
    const rows=categoryManagerRows(),select=document.getElementById("category-manager-existing");
    select.replaceChildren(new Option("Choose a category…",""));
    for(const row of rows)select.add(new Option(row.name+" ("+categoryManagerCount(row.count)+")","category:"+row.key));
    select.value=rows.some(row=>"category:"+row.key===selected)?selected:"";
    document.getElementById("category-manager-summary").textContent=rows.length+" categories · "+categoryManagerCount(appItems.filter(i=>categoryKey(i.category)===categoryKey(UNCATEGORIZED)).length)+" uncategorized";
    selectCategoryForManager();
}
function selectCategoryForManager(){
    const selected=document.getElementById("category-manager-existing").value;
    const rows=categoryManagerRows(),row=rows.find(r=>"category:"+r.key===selected);
    const panel=document.getElementById("category-manager-edit"),target=document.getElementById("category-manager-target");
    panel.hidden=!row;
    document.getElementById("category-manager-name").value=row?.name||"";
    document.getElementById("category-manager-count").textContent=row?categoryManagerCount(row.count)+" assigned":"";
    target.replaceChildren(new Option("Choose destination…",""));
    if(row)for(const other of rows.filter(r=>r.key!==row.key))target.add(new Option(other.name,"category:"+other.key));
    document.getElementById("category-manager-merge").disabled=true;
}
function setupCategoryManager(){
    const $=id=>document.getElementById(id),status=$("category-manager-status"),existing=$("category-manager-existing"),target=$("category-manager-target");
    const add=$("category-manager-add-form"),rename=$("category-manager-rename-form"),merge=$("category-manager-merge"),remove=$("category-manager-delete");
    let busy=false;
    existing.addEventListener("change",()=>{selectCategoryForManager();status.textContent="";});
    target.addEventListener("change",()=>{merge.disabled=busy||!target.value;});
    async function apply(kind){
        if(busy)return;
        status.textContent="";status.className="muted";
        const rows=categoryManagerRows(),row=rows.find(r=>"category:"+r.key===existing.value),dest=rows.find(r=>"category:"+r.key===target.value);
        if(kind!=="add"&&!row)return;
        const operation={kind,source:row?.key,expectedCount:kind==="add"?undefined:row.count,name:kind==="add"?$("category-manager-new").value:$("category-manager-name").value,target:dest?.key};
        try{categoryManagementPlan(appItems,{value:savedItemCategories,managed:managedItemCategories},operation);}
        catch(e){status.textContent=e.message;status.className="danger-text";return;}
        if(kind==="merge"&&!confirm('Merge "'+row.name+'" into "'+dest.name+'"? '+categoryManagerCount(row.count)+' will move to the destination. No items will be deleted.'))return;
        if(kind==="delete"&&!confirm('Delete "'+row.name+'"? '+categoryManagerCount(row.count)+' will become Uncategorized. No items will be deleted.'))return;
        busy=true;
        const controls=[...$("categories-screen").querySelectorAll("input,select,button")];
        const disabled=controls.map(el=>el.disabled);controls.forEach(el=>el.disabled=true);
        let result;
        try{
            result=await mutateItemCategories(operation);
            await refreshApp();
            // Update saved select state as well as the visible category directory.
            if(kind==="add")$("category-manager-new").value="";
            status.textContent=kind==="delete"?'Category deleted. '+categoryManagerCount(result.affected)+' moved to Uncategorized.':kind==="merge"?'Categories merged. '+categoryManagerCount(result.affected)+' moved.':kind==="rename"?'Category renamed. '+categoryManagerCount(result.affected)+' updated.':'Category added.';
        }catch(e){
            console.error(e);
            status.textContent=result?"Category saved. Reopen the app to refresh the display.":e.message||"Unable to save category. Try again.";
            status.className="danger-text";
            if(!result){try{await refreshApp();}catch(err){console.error(err);}}
        }finally{
            busy=false;controls.forEach((el,i)=>el.disabled=disabled[i]);
            renderCategoryManager(result&&kind!=="delete"?categoryChoiceValue(result.destination):result?"":existing.value);
        }
    }
    add.addEventListener("submit",e=>{e.preventDefault();apply("add");});
    rename.addEventListener("submit",e=>{e.preventDefault();apply("rename");});
    merge.addEventListener("click",()=>apply("merge"));
    remove.addEventListener("click",()=>apply("delete"));
}
// Measurement manager: all item and shopping displays reference the same
// directory. Shopping entries store their own numeric purchase quantity.
function unitManagerRows(){
    const rows=activeQuantityUnits;
    return rows.map(row=>({...row,key:unitKey(row.singular),count:appItems.filter(item=>findQuantityUnit(rows,item.quantityTracking?.unit)===row).length}));
}
function renderUnitManager(selected=""){
    const get=id=>document.getElementById(id),rows=unitManagerRows(),select=get("unit-manager-existing");
    select.replaceChildren(new Option("Choose a measurement…",""));
    for(const row of rows)select.add(new Option(unitTitle(row.singular)+" / "+unitTitle(row.plural)+" ("+row.count+")","unit:"+row.key));
    select.value=rows.some(row=>"unit:"+row.key===selected)?selected:"";
    get("unit-manager-summary").textContent=rows.length+" measurements";
    get("unit-manager-restore").disabled=!defaultQuantityUnits().some(r=>!findQuantityUnit(rows,r.singular)&&!findQuantityUnit(rows,r.plural));
    selectUnitForManager();
}
function selectUnitForManager(){
    const get=id=>document.getElementById(id),rows=unitManagerRows(),row=rows.find(r=>"unit:"+r.key===get("unit-manager-existing").value);
    get("unit-manager-edit").hidden=!row;
    get("unit-manager-singular").value=row?.singular?unitTitle(row.singular):"";
    get("unit-manager-plural").value=row?.plural?unitTitle(row.plural):"";
    get("unit-manager-count").textContent=row?categoryManagerCount(row.count)+" assigned":"";
    const target=get("unit-manager-target");
    target.replaceChildren(new Option("No replacement / clear unit",""));
    if(row)for(const other of rows.filter(r=>r.key!==row.key))target.add(new Option(unitTitle(other.singular),"unit:"+other.key));
    get("unit-manager-merge").disabled=true;
}
function setupUnitManager(){
    const get=id=>document.getElementById(id),existing=get("unit-manager-existing"),target=get("unit-manager-target"),status=get("unit-manager-status");
    let busy=false;
    existing.addEventListener("change",()=>{selectUnitForManager();status.textContent="";});
    target.addEventListener("change",()=>{get("unit-manager-merge").disabled=busy||!target.value;});
    async function apply(kind){
        if(busy)return;
        const rows=unitManagerRows(),row=rows.find(r=>"unit:"+r.key===existing.value),dest=rows.find(r=>"unit:"+r.key===target.value);
        const operation={kind,source:["add","restore"].includes(kind)?undefined:row?.key,expectedCount:["add","restore"].includes(kind)?undefined:row?.count,target:dest?.key,
            singular:get(kind==="add"?"unit-manager-new-singular":"unit-manager-singular").value,plural:get(kind==="add"?"unit-manager-new-plural":"unit-manager-plural").value};
        status.textContent="";status.className="muted";
        try{unitManagementPlan(appItems,{value:activeQuantityUnits},operation);}
        catch(e){status.textContent=e.message;status.className="danger-text";return;}
        if(kind==="merge"&&!confirm("Merge "+unitTitle(row.singular)+" into "+unitTitle(dest.singular)+"? "+categoryManagerCount(row.count)+" will use the destination; counts stay unchanged."))return;
        if(kind==="delete"&&!confirm("Delete "+unitTitle(row.singular)+"? "+categoryManagerCount(row.count)+(dest?" will use "+unitTitle(dest.singular):" will have no measurement unit")+". Counts and items stay unchanged."))return;
        busy=true;
        const controls=[...get("units-screen").querySelectorAll("input,select,button")],disabled=controls.map(el=>el.disabled);
        controls.forEach(el=>el.disabled=true);
        let result;
        try{
            result=await mutateQuantityUnits(operation);
            await refreshApp();
            if(kind==="add"){get("unit-manager-new-singular").value="";get("unit-manager-new-plural").value="";}
            status.textContent=kind==="restore"?"Missing default units restored.":kind==="delete"?"Unit deleted; counts preserved.":kind==="merge"?"Units merged; counts preserved.":kind==="rename"?"Measurement updated.":"Measurement added.";
        }catch(e){console.error(e);status.textContent=result?"Saved. Reopen the app to refresh.":e.message||"Unable to save measurement.";status.className="danger-text";if(!result)try{await refreshApp();}catch(err){console.error(err);}}
        finally{
            busy=false; controls.forEach((el,i)=>el.disabled=disabled[i]);
            renderUnitManager(result?(result.destination?"unit:"+unitKey(result.destination.singular):""):existing.value);
        }
    }
    get("unit-manager-add-form").addEventListener("submit",e=>{e.preventDefault();apply("add");});
    get("unit-manager-rename-form").addEventListener("submit",e=>{e.preventDefault();apply("rename");});
    get("unit-manager-merge").addEventListener("click",()=>apply("merge"));
    get("unit-manager-delete").addEventListener("click",()=>apply("delete"));
    get("unit-manager-restore").addEventListener("click",()=>apply("restore"));
}
function sortItemsByCategory(items){
    return [...items].sort((a,b)=>categoryKey(a.category).localeCompare(categoryKey(b.category))||a.name.localeCompare(b.name));
}
function renderCategoryFilter(id){
    const select=document.getElementById(id);
    if(!select)return "all";
    const previous=select.value;
    const labels=categoryDirectory(appItems,savedItemCategories,false);
    select.innerHTML='<option value="all">All categories</option>'+labels.map(name=>'<option value="'+escapeHTML(categoryChoiceValue(name))+'">'+escapeHTML(name)+'</option>').join("");
    select.value=labels.some(name=>categoryChoiceValue(name)===previous)?previous:"all";
    return select.value;
}
function matchesCategory(item,filter){
    return !filter||filter==="all"||filter===categoryChoiceValue(item?.category);
}
function categoryGroupHeading(item,index,items,enabled){
    if(!enabled||index>0&&categoryKey(items[index-1].category)===categoryKey(item.category))return "";
    return '<h3 class="category-group-heading">'+escapeHTML(categoryLabel(item))+'</h3>';
}
function populateCategoryPicker(prefix,reset=false){
    const picker=document.getElementById(prefix+"-category-picker");
    const input=document.getElementById(prefix+"-item-category");
    const custom=document.getElementById(prefix+"-category-custom");
    if(!picker||!input||!custom)return;
    const pending=!reset&&picker.value==="__new__";
    const labels=categoryDirectory();
    let current=cleanCategoryName(input.value);
    const recognized=labels.some(n=>categoryKey(n)===categoryKey(current));
    if(current&&!recognized&&!pending){
        if(managedItemCategories){input.value="";current="";}
        else labels.push(current);
    }
    labels.sort((a,b)=>a.localeCompare(b,undefined,{sensitivity:"base"}));
    picker.innerHTML='<option value="">'+(prefix==="add"?"Uncategorized / keep existing":"Uncategorized")+'</option>'+labels.filter(n=>categoryKey(n)!==categoryKey(UNCATEGORIZED)).map(name=>'<option value="'+escapeHTML(categoryChoiceValue(name))+'">'+escapeHTML(name)+'</option>').join("")+'<option value="__new__">+ Create a category</option>';
    picker.value=pending?"__new__":current&&categoryKey(current)!==categoryKey(UNCATEGORIZED)?categoryChoiceValue(current):"";
    custom.hidden=!pending;input.required=pending;
}
function chooseItemCategory(prefix){
    const picker=document.getElementById(prefix+"-category-picker"),input=document.getElementById(prefix+"-item-category"),custom=document.getElementById(prefix+"-category-custom");
    const creating=picker.value==="__new__";
    custom.hidden=!creating;input.required=creating;
    input.value=creating?"":categoryDirectory().find(name=>categoryChoiceValue(name)===picker.value)||"";
    if(creating)input.focus();
}
function categoryFormValue(prefix){
    const input=document.getElementById(prefix+"-item-category"),picker=document.getElementById(prefix+"-category-picker");
    const value=cleanCategoryName(input.value);
    if(picker?.value==="__new__"){
        checkedCategoryName(value);
        return categoryDirectory().find(name=>categoryKey(name)===categoryKey(value))||value;
    }
    // Retain the exact saved spelling if an existing category wasn't changed.
    return input.value.trim();
}
function customCategoryToRemember(value){
    const name=cleanCategoryName(value);
    if(!name||categoryKey(name)===categoryKey(UNCATEGORIZED)||(!managedItemCategories&&DEFAULT_ITEM_CATEGORIES.some(d=>categoryKey(d)===categoryKey(name))))return "";
    return name;
}
function setupCategoryControls(){
    for(const prefix of ["add","edit"])document.getElementById(prefix+"-category-picker")?.addEventListener("change",()=>chooseItemCategory(prefix));
    document.getElementById("inventory-category-filter")?.addEventListener("change",renderInventory);
    document.getElementById("items-category-filter")?.addEventListener("change",renderItems);
    document.getElementById("items-sort")?.addEventListener("change",renderItems);
    document.getElementById("shopping-sort")?.addEventListener("change",renderShoppingList);
}

// ========================================
// LOAD APPLICATION DATA
// ========================================

async function refreshData() {

    [
        appItems,
        appInventory,
        appShoppingList,
        appRecipes,
        appLeftovers
    ] = await Promise.all([

        getAllRecords("items"),
        getAllRecords("inventory"),
        getAllRecords("shoppingList"),
        getAllRecords("recipes"),
        getAllRecords("leftovers")

    ]);

    const storeId = await getSetting("defaultStoreId");

    appStore = await getRecord("stores", storeId);
    appBagCapacity = bagCapacity(await getSetting("shoppingBagCapacity"));
    appBagBuffer = bagBuffer(await getSetting("shoppingBagBuffer"));
    const categoryRecord=await getRecord("settings","itemCategories");
    const categories=categoryRecord?.value;
    savedItemCategories=Array.isArray(categories)?categories.filter(value=>typeof value==="string"):[];
    managedItemCategories=categoryRecord?.managed===true&&Array.isArray(categories);
    setActiveQuantityUnits(appItems,await getRecord("settings",QUANTITY_UNIT_DIRECTORY));

}




async function refreshApp() {

    await migrateQuantityUnits();
    await migrateQuantityUnitDirectory();
    await refreshData();

    await getStorageLocationNames();

    // Load personalized settings.


    const userName = await getSetting("userName");

    const welcomeMessage =
        document.getElementById("welcome-message");

    if (welcomeMessage) {

        welcomeMessage.textContent = userName
            ? `Welcome, ${userName}!`
            : "Welcome!";

    }

    // Load the selected grocery store.

    const storeName = appStore
        ? [appStore.name, appStore.location]
            .filter(Boolean)
            .join(" — ")
        : "My Store";

    const storeLocation = appStore
        ? [
            appStore.city,
            [appStore.state, appStore.zip]
                .filter(Boolean)
                .join(" ")
        ].filter(Boolean).join(", ")
        : "";

    const homeStoreName =
        document.getElementById("home-store-name");

    const homeStoreLocation =
        document.getElementById("home-store-location");

    const shoppingStoreName =
        document.getElementById("shopping-store-name");

    if (homeStoreName) {
        homeStoreName.textContent = storeName;
    }

    if (homeStoreLocation) {
        homeStoreLocation.textContent = storeLocation;
    }

    if (shoppingStoreName) {
        shoppingStoreName.textContent = storeName;
    }

    // Refresh all application screens.

    renderHome();
    renderInventory();
    renderShoppingList();
    if(activeScreen==="shopping-share")renderShoppingShare();
    renderItems();
    renderRecipes();
    renderAisleChoices();
    populateCategoryPicker("add");
    populateCategoryPicker("edit");

}



// ========================================
// NAVIGATION
// ========================================

function showScreen(name) {

    const destination =
        document.getElementById(`${name}-screen`);

    if (!destination) return;

    window.barcodeScreenChanged?.(name);
    activeScreen = name;
    document.body.classList.toggle("recipe-share-view",name==="recipe-share");
    if (name === "aisles") renderAisleManager();
    if (name === "categories") {renderCategoryManager();document.getElementById("category-manager-status").textContent="";}
    if (name === "units") {renderUnitManager();document.getElementById("unit-manager-status").textContent="";}
    if (name === "add") refreshQuickUnitPicker();
    if (name === "home") renderHome();
    else if (name === "inventory") renderInventory();
    else if (name === "recipes") renderRecipes();

    document.querySelectorAll(".screen")
        .forEach(screen => {
            screen.hidden = true;
        });

    destination.hidden = false;

    document.querySelectorAll(".bottom-nav button")
        .forEach(button => {

            if (button.dataset.screen === (name==="shopping-share"?"shopping":name)) {

                button.setAttribute(
                    "aria-current",
                    "page"
                );

            } else {

                button.removeAttribute("aria-current");

            }

        });

    window.scrollTo(0, 0);

}





function setupNavigation() {

    document.addEventListener("click", async event => {

        const button =
            event.target.closest("[data-screen]");

        if (!button) return;

        try {

            const destination = button.dataset.screen;

            if (destination === "add") {

                const locations =
                    await getStorageLocationNames();

                const storageSelect =
                    document.getElementById("add-item-storage");

                const previousLocation = storageSelect.value;

                storageSelect.innerHTML = `
                    <option value="">Unassigned</option>

                    ${locations.map(location => `
                        <option value="${escapeHTML(location)}">
                            ${escapeHTML(location)}
                        </option>
                    `).join("")}
                `;

                storageSelect.value =
                    locations.includes(previousLocation)
                        ? previousLocation
                        : "";

            }

            if (destination === "bulk-storage") {

                await openBulkStorage();

                return;

            }

            if (destination === "storage-locations") {

                await renderStorageLocations();

            }

            showScreen(destination);

        } catch (error) {

            console.error(error);

            alert("Unable to open this screen.");

        }

    });

}





// ========================================
// CONNECTION STATUS
// ========================================

function updateConnectionStatus() {

    const element =
        document.getElementById("connection-status");

    if (navigator.onLine) {

        const label = window.cloudConnectionLabel?.() || "Online • Local storage";
        if (element.textContent !== label) element.textContent = label;
        element.className = "online";

    } else {

        const label = window.cloudConnectionLabel?.() || "Offline • Local storage";
        if (element.textContent !== label) element.textContent = label;
        element.className = "offline";

    }

}


// ========================================
// HOME SCREEN
// ========================================

// FRESHNESS — optional review dates on the existing item/inventory records.
// The cold storage chart is conditional on safe handling and refrigeration.
// Lower ends of published windows are review reminders, not expiration predictions.
const FRESHNESS_GUIDE_URL = "https://www.foodsafety.gov/food-safety-charts/cold-food-storage-charts";
const FRESHNESS_PROFILES = Object.freeze({
    eggs: {label:"Raw shell eggs", days:21, range:"3–5 weeks from purchase", anchor:"received"},
    poultry: {label:"Fresh raw poultry", days:1, range:"1–2 days from purchase", anchor:"received"},
    ground: {label:"Fresh raw ground meat / poultry", days:1, range:"1–2 days from purchase", anchor:"received"},
    steak: {label:"Fresh beef / pork / lamb steaks, chops or roasts", days:3, range:"3–5 days from purchase", anchor:"received"},
    fish: {label:"Fresh raw finfish", days:1, range:"1–3 days from purchase", anchor:"received"},
    deli: {label:"Opened or deli-sliced luncheon meat", days:3, range:"3–5 days from opening or slicing", anchor:"opened"},
    hotdog: {label:"Opened hot dogs", days:7, range:"1 week from opening", anchor:"opened"},
    milk: {label:"Milk — carton directions", days:null, range:"Follow the carton date and after-opening directions", anchor:"label"}
});
const DAY_MS = 86400000;
function freshnessDay(value) {
    if(typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return null;
    const ms=Date.parse(value+"T00:00:00Z");
    return Number.isFinite(ms)&&new Date(ms).toISOString().slice(0,10)===value ? ms/DAY_MS : null;
}
function freshnessAddDays(value,days) {
    const origin=freshnessDay(value);
    if(origin===null||!Number.isSafeInteger(days)||days<0||days>3650)return "";
    const result=new Date((origin+days)*DAY_MS).toISOString().slice(0,10);
    return freshnessDay(result)===null?"":result;
}
function freshnessProfile(item) {
    return Object.hasOwn(FRESHNESS_PROFILES,item?.freshnessProfile)?FRESHNESS_PROFILES[item.freshnessProfile]:null;
}
function fridgeLocation(storage) {
    return /\b(fridge|refrigerator)\b/i.test(String(storage||""))&&!/\bfreezer\b/i.test(String(storage||""));
}
function freshnessOpeningDays(item) {
    const n=item?.freshnessAfterOpeningDays;
    return typeof n==="number"&&Number.isSafeInteger(n)&&n>=1&&n<=3650?n:null;
}
function freshnessReceivingDays(item) {
    const n=item?.freshnessAfterReceivingDays;
    return typeof n==="number"&&Number.isSafeInteger(n)&&n>=1&&n<=3650?n:null;
}
function freshnessTracked(item,inventory) {
    return !!(freshnessProfile(item)||freshnessOpeningDays(item)||freshnessReceivingDays(item)||inventory?.expirationDate||inventory?.openedDate||inventory?.freshnessTracking||inventory?.freshnessNeedsReview);
}
function freshnessState(item,inventory,today=localDate()) {
    if(!item||!inventory||inventory.status==="out"||(!["good","low"].includes(inventory.status)&&!inventory.receivedDate&&!inventory.purchaseDate&&!inventory.openedDate&&!inventory.expirationDate&&!inventory.freshnessNeedsReview))return {state:"none",date:"",label:"",issue:""};
    const profile=freshnessProfile(item),days=freshnessOpeningDays(item),receiveDays=freshnessReceivingDays(item),dates=[],issues=[];
    const add=(date,basis)=>{if(freshnessDay(date)!==null)dates.push({date,basis});};
    if(inventory?.expirationDate){
        if(freshnessDay(inventory.expirationDate)===null)issues.push("Check recorded date");
        else add(inventory.expirationDate,"Recorded date");
    }
    if(inventory?.freshnessNeedsReview)issues.push("New stock added; check oldest dates");
    const received=inventory?.receivedDate??inventory?.purchaseDate??"";
    const opened=inventory?.openedDate||"";
    if((received&&(!Number.isFinite(freshnessDay(received))||received>today))||(opened&&(!Number.isFinite(freshnessDay(opened))||opened>today)))issues.push("Check received / opened date");
    if(profile) {
        if(!fridgeLocation(item.storage))issues.push("Confirm refrigerated storage");
        else if(profile.anchor==="label"){
            if(!inventory?.expirationDate&&!(days&&opened))issues.push("Enter carton date or opening limit");
        } else {
            const origin=profile.anchor==="opened"?opened:received;
            const source=String(inventory?.source||"").trim().toLowerCase();
            if(profile.anchor==="received"&&source&&!["purchased","purchase","existing inventory"].includes(source))issues.push("Original purchase date not confirmed; use the label or supplied date");
            else if(!origin||freshnessDay(origin)===null||origin>today)issues.push(profile.anchor==="opened"?"Enter opening / slicing date":"Enter purchase / received date");
            else add(freshnessAddDays(origin,profile.days),"Refrigerated storage guidance");
        }
    }
    if(receiveDays){
        if(received&&freshnessDay(received)!==null&&received<=today)add(freshnessAddDays(received,receiveDays),"Personal receiving reminder");
        else issues.push("Enter purchase / received date");
    }
    if(days&&opened&&freshnessDay(opened)!==null&&opened<=today)add(freshnessAddDays(opened,days),"Package opening limit");
    if(days&&!opened&&!inventory?.expirationDate&&!profile&&!receiveDays)issues.push("Enter opened date when opened");
    if(inventory?.freshnessTracking&&!profile&&!days&&!receiveDays&&!inventory?.expirationDate)issues.push("Enter review date or personal reminder");
    dates.sort((a,b)=>a.date.localeCompare(b.date));
    const earliest=dates[0],date=earliest?.date||"",todayDay=freshnessDay(today);
    const remaining=date&&todayDay!==null?freshnessDay(date)-todayDay:null;
    const issue=[...new Set(issues)].join(" · ");
    let state="none",label="";
    if(remaining!==null&&remaining<0){state="past";label="Past review date · "+formatDate(date);}
    else if(remaining===0){state="today";label="Review today";}
    else if(issue){state="check";label="Check dates";}
    else if(remaining!==null&&remaining<=3){state="soon";label="Use soon · Review by "+formatDate(date);}
    else if(remaining!==null){state="later";label="Review by "+formatDate(date);}
    return {state,date,label,issue,remaining,basis:earliest?.basis||""};
}
function freshnessNeedsCheck(f){return !!f&&(["past","today","check"].includes(f.state)||!!f.issue);}
function freshnessWarning(item,inventory=inventoryFor(item?.id),today=localDate()){
    const f=freshnessState(item,inventory,today);
    return ["none","later"].includes(f.state)?"":[f.label,f.issue].filter(Boolean).join(" · ");
}
function freshnessBadge(item,inventory=inventoryFor(item?.id)){
    const f=freshnessState(item,inventory);
    if(!["past","today","check","soon"].includes(f.state))return "";
    return '<p class="freshness-badge warning-text">'+escapeHTML([f.label,f.issue].filter(Boolean).join(" · "))+'</p>';
}
function freshnessPriority(f){
    return {past:0,today:1,check:2,soon:3,later:4,none:5}[f.state]??5;
}
function freshnessRecipeSuggestions(recipes,items,inventory,today=localDate()){
    const byId=new Map(items.map(x=>[x.id,x])),byInventory=new Map(inventory.map(x=>[x.itemId,x]));
    const usable=id=>{
        const item=byId.get(id),inv=byInventory.get(id);
        // Do not promote a recipe if required ingredients are missing, unverified, or flagged for review.
        return !!item&&["good","low"].includes(inv?.status)&&!(item.quantityTracking?.kind!=="spare"&&item.quantityTracking?.count===0)&&!freshnessNeedsCheck(freshnessState(item,inv,today));
    };
    const results=[];
    for(const recipe of recipes){
        const required=(recipe.ingredients||[]).filter(g=>!g.optional);
        if(!required.length)continue;
        const groups=required.map(g=>[...new Set([g.itemId,...(Array.isArray(g.alternativeItemIds)?g.alternativeItemIds:[])].filter(Boolean))].filter(usable));
        if(groups.some(ids=>!ids.length))continue;
        const near=[...new Set(groups.flat().filter(id=>freshnessState(byId.get(id),byInventory.get(id),today).state==="soon"))];
        if(!near.length)continue;
        results.push({recipe,items:near.map(id=>byId.get(id)),date:near.map(id=>freshnessState(byId.get(id),byInventory.get(id),today).date).sort()[0]});
    }
    return results.sort((a,b)=>a.date.localeCompare(b.date)||b.items.length-a.items.length||a.recipe.name.localeCompare(b.recipe.name));
}
function inventoryFreshnessAfterPurchase(item,previous,today){
    // A purchase does not prove that older stock is gone. Keep its review data until explicitly checked.
    const mixed=previous?.status!=="out"&&!!previous&&freshnessTracked(item,previous);
    return {purchaseDate:today,
        receivedDate:mixed?(previous.receivedDate??previous.purchaseDate??""):today,
        openedDate:mixed?(previous.openedDate||""):"",
        expirationDate:mixed?(previous.expirationDate||""):"",
        source:mixed?(previous.source||""):"Purchased",
        freshnessNeedsReview:mixed};
}
function freshnessFormValues(prefix){
    const get=name=>document.getElementById(prefix+"-fresh-"+name);
    return {profile:get("profile").value,days:get("days").value,receiveDays:get("receive-days").value,received:get("received").value,opened:get("opened").value,date:get("date").value,source:get("source").value.trim(),reviewed:!!get("reviewed")?.checked};
}
function freshnessFormPatch(values,{item={},inventory={},quick=false,includeDates=true,today=localDate(),original=null}={}){
    const itemPatch={},inventoryPatch={};
    const profile=values.profile||"";
    if(profile&&!Object.hasOwn(FRESHNESS_PROFILES,profile))throw Error("Select a listed storage guidance option.");
    const days=values.days===""?null:Number(values.days);
    if(days!==null&&(!Number.isSafeInteger(days)||days<1||days>3650))throw Error("Enter whole days after opening, from 1 to 3650, or leave blank.");
    const receiveDays=values.receiveDays==null||values.receiveDays===""?null:Number(values.receiveDays);
    if(receiveDays!==null&&(!Number.isSafeInteger(receiveDays)||receiveDays<1||receiveDays>3650))throw Error("Enter whole days after receiving, from 1 to 3650, or leave blank.");
    if(quick){
        if(profile)itemPatch.freshnessProfile=profile;
        if(days!==null)itemPatch.freshnessAfterOpeningDays=days;
        if(receiveDays!==null)itemPatch.freshnessAfterReceivingDays=receiveDays;
    }else{
        if(profile!==(original?.profile??item.freshnessProfile??""))itemPatch.freshnessProfile=profile;
        if(String(values.days)!==String(original?.days??(item.freshnessAfterOpeningDays??"")))itemPatch.freshnessAfterOpeningDays=days;
        if(String(values.receiveDays??"")!==String(original?.receiveDays??(item.freshnessAfterReceivingDays??"")))itemPatch.freshnessAfterReceivingDays=receiveDays;
    }
    if(includeDates){
        for(const [field,key] of [["received","receivedDate"],["opened","openedDate"],["date","expirationDate"],["source","source"]]){
            const v=String(values[field]??"").trim();
            if(field!=="source"&&v&&(freshnessDay(v)===null||(["received","opened"].includes(field)&&v>today)))throw Error("Enter valid dates. Received and opened dates cannot be in the future.");
            if((quick&&v)||(!quick&&v!==String(original?.[field]??inventory[key]??"")))inventoryPatch[key]=v;
        }
        if(["receivedDate","openedDate","expirationDate"].some(k=>Object.hasOwn(inventoryPatch,k))){
            if(quick)inventoryPatch.freshnessTracking=true;
            else inventoryPatch.freshnessTracking=!!(values.received||values.opened||values.date);
        }
        if(!quick&&values.reviewed&&inventory.freshnessNeedsReview)inventoryPatch.freshnessNeedsReview=false;
    }
    return {itemPatch,inventoryPatch};
}
let originalEditFreshness=null,originalEditFreshnessInventory=null,originalEditFreshnessItem=null;
function populateFreshnessEditor(item,inventory){
    const get=name=>document.getElementById("edit-fresh-"+name);
    get("profile").value=freshnessProfile(item)?item.freshnessProfile:"";
    get("days").value=freshnessOpeningDays(item)??"";
    get("receive-days").value=freshnessReceivingDays(item)??"";
    get("received").value=inventory?.receivedDate??inventory?.purchaseDate??"";
    get("opened").value=inventory?.openedDate||"";
    get("date").value=inventory?.expirationDate||"";
    get("source").value=inventory?.source||"";
    get("received").max=localDate();get("opened").max=localDate();
    get("reviewed").checked=false;
    document.getElementById("edit-fresh-review-wrap").hidden=!inventory?.freshnessNeedsReview;
    const f=freshnessState(item,inventory);
    document.getElementById("edit-fresh-current").textContent=[f.label,f.basis,f.issue].filter(Boolean).join(" · ");
    document.getElementById("edit-freshness").open=false;
    originalEditFreshness=freshnessFormValues("edit");
    originalEditFreshnessInventory={...inventory};
    originalEditFreshnessItem={...item};
    updateFreshnessGuide("edit");
}
function updateFreshnessGuide(prefix){
    const key=document.getElementById(prefix+"-fresh-profile").value;
    const profile=Object.hasOwn(FRESHNESS_PROFILES,key)?FRESHNESS_PROFILES[key]:null;
    document.getElementById(prefix+"-fresh-guide").textContent=profile?
        (profile.days!==null?profile.range+". Earlier review reminder: "+profile.days+" days. ":profile.range+". ")+"Assumes correct handling and continuous refrigeration at 40°F (4°C) or colder. For received food, do not treat the gift date as the purchase date.":"Select a specific food type only if it matches your item.";
}
function staleFreshnessEdit(item,inventory,itemPatch,inventoryPatch,oldItem,oldInventory){
    const inventoryKeys=["receivedDate","purchaseDate","openedDate","expirationDate","source","freshnessNeedsReview","freshnessTracking"];
    return Object.keys(itemPatch).some(k=>item[k]!==oldItem?.[k])||
        (Object.keys(inventoryPatch).length>0&&inventoryKeys.some(k=>inventory?.[k]!==oldInventory?.[k]));
}
function oldestStockPatch(patch,prior){
    const result={...patch};
    for(const key of ["receivedDate","openedDate","expirationDate"]){
        const priorDate=key==="receivedDate"?(prior?.receivedDate??prior?.purchaseDate):prior?.[key];
        if(freshnessDay(priorDate)!==null&&(freshnessDay(result[key])===null||priorDate<result[key]))result[key]=priorDate;
    }
    if(prior?.source)result.source=prior.source;
    return result;
}
function syncFreshnessAddDestination(){
    const wrap=document.getElementById("add-fresh-dates"),on=document.getElementById("add-destination").value==="inventory";
    wrap.hidden=!on;wrap.disabled=!on;
    document.getElementById("add-fresh-received").max=localDate();document.getElementById("add-fresh-opened").max=localDate();
}
function setupFreshness(){
    for(const prefix of ["add","edit"]){
        const select=document.getElementById(prefix+"-fresh-profile");
        select.innerHTML='<option value="">No automatic storage guidance</option>'+Object.entries(FRESHNESS_PROFILES).map(([key,p])=>'<option value="'+key+'">'+escapeHTML(p.label)+'</option>').join("");
        select.addEventListener("change",()=>updateFreshnessGuide(prefix));updateFreshnessGuide(prefix);
    }
    document.getElementById("add-destination").addEventListener("change",syncFreshnessAddDestination);syncFreshnessAddDestination();
}

function renderHome() {

    document.getElementById("current-date")
        .textContent =
        new Date().toLocaleDateString("en-US", {
            weekday: "long",
            month: "long",
            day: "numeric"
        });

    const container =
        document.getElementById("freshness-suggestions");

    const today = localDate();
    const entries=[];
    for(const leftover of appLeftovers.filter(x=>x.status!=="out")){
        const date=freshnessDay(leftover.useByDate)!==null?leftover.useByDate:"";
        const n=date?freshnessDay(date)-freshnessDay(today):null;
        const f={state:n===null?"check":n<0?"past":n===0?"today":n<=3?"soon":"later",date};
        const status=n===null?"Use-by date not set":n<0?"Past use-by date. Do not assume safe.":n===0?"Review today · recorded use-by date":"Use by: "+formatDate(date);
        entries.push({f,name:leftover.name,html:`<div class="freshness-card ${n!==null&&n<=0?"danger":"warning"}"><strong>${escapeHTML(leftover.name)}</strong>
          <p>${escapeHTML(leftover.quantity)} ${escapeHTML(leftover.unit==="container"&&Number(leftover.quantity)!==1?"containers":leftover.unit)} · ${escapeHTML(leftover.storage)}</p>
          <p>Prepared / received: ${formatDate(leftover.receivedDate)}</p><p>${escapeHTML(status)}</p>
          <button type="button" class="secondary-button" data-action="edit-leftover" data-id="${escapeHTML(leftover.id)}">Edit</button>
          <button type="button" class="secondary-button" data-action="finish-leftover" data-id="${escapeHTML(leftover.id)}">Finished / Discarded</button></div>`});
    }
    for(const item of appItems){
        const f=freshnessState(item,inventoryFor(item.id),today);
        if(!["past","today","check","soon"].includes(f.state))continue;
        entries.push({f,name:item.name,html:`<div class="freshness-card ${freshnessNeedsCheck(f)?"danger":"warning"}"><strong>${escapeHTML(item.name)}</strong>
          <p>${escapeHTML([f.label,f.basis,f.issue].filter(Boolean).join(" · "))}</p>
          <button type="button" class="secondary-button" data-action="edit-freshness" data-id="${escapeHTML(item.id)}">Review dates</button></div>`});
    }
    entries.sort((a,b)=>freshnessPriority(a.f)-freshnessPriority(b.f)||(a.f.date||"9999").localeCompare(b.f.date||"9999")||a.name.localeCompare(b.name));
    const suggestions=freshnessRecipeSuggestions(appRecipes,appItems,appInventory,today);
    const recipeHTML=suggestions.length?`<section class="freshness-recipe-suggestions"><h4>Ideas to use soon</h4><p class="muted">Check dates, handling and amounts before cooking. Saved status is not proof of safety.</p>${suggestions.slice(0,3).map(({recipe,items})=>`<div class="freshness-recipe-row"><div><strong>${escapeHTML(recipe.name)}</strong><p class="muted">Can use ${escapeHTML(items.map(x=>x.name).join(", "))}</p></div><button type="button" class="primary-button" data-kitchen-recipe="${escapeHTML(recipe.id)}">Cook</button></div>`).join("")}</section>`:"";
    const flagged=entries.filter(e=>freshnessNeedsCheck(e.f)),use=entries.filter(e=>!freshnessNeedsCheck(e.f));
    const group=(list,label)=>list.length?`<h4>${label}</h4>${list.slice(0,3).map(e=>e.html).join("")}${list.length>3?`<details class="compact-section"><summary>Show ${list.length-3} more</summary>${list.slice(3).map(e=>e.html).join("")}</details>`:""}`:"";
    container.innerHTML=entries.length?'<p class="muted">Recorded dates are reminders, not proof of food safety.</p>'+group(flagged,"Check first")+group(use,"Use soon / leftovers")+recipeHTML:'<p class="muted">No active leftovers or freshness reminders.</p><p class="muted">Add dates from an item’s Freshness settings.</p>';

}


// LEFTOVERS EDITOR — uses the existing offline store and backup/sync path.
let leftoverDraft = null;
let leftoverSaving = false;

function openLeftoverEditor({id, name = "", returnScreen = activeScreen} = {}) {
    if (leftoverSaving) return;
    const previous = id ? appLeftovers.find(item => item.id === id && item.status !== "out") : null;
    if (id && !previous) return;
    leftoverDraft = {id: previous?.id || createId(), previous, returnScreen};
    const field = key => document.getElementById("leftover-" + key);
    field("editor-title").textContent = previous ? "Edit Leftovers" : "Add Leftovers";
    field("name").value = previous?.name ?? name;
    field("quantity").value = previous?.quantity ?? 1;
    field("unit").value = previous?.unit || "container";
    field("storage").value = previous?.storage || "Refrigerator";
    field("received").max = localDate();
    field("received").value = previous?.receivedDate || localDate();
    field("use-by").value = previous?.useByDate || "";
    field("message").textContent = "";
    field("save").textContent = previous ? "Save Changes" : "Save Leftovers";
    showScreen("leftover");
}

function buildLeftoverRecord(draft, values, today = localDate()) {
    const {name, quantity, unit, storage, receivedDate, useByDate} = values;
    const count = Number(quantity);
    if (!String(name).trim() || !String(unit).trim() || !String(storage).trim())
        throw Error("Enter the food name, amount unit and storage location.");
    if (!Number.isFinite(count) || count <= 0) throw Error("Enter an amount greater than zero.");
    if (!receivedDate || receivedDate > today) throw Error("Enter a prepared or received date no later than today.");
    if (useByDate && useByDate < receivedDate) throw Error("Use-by date must not be before the prepared or received date.");
    return {
        ...draft.previous,
        id: draft.id,
        name: String(name).trim(),
        quantity: count,
        unit: String(unit).trim(),
        storage: String(storage).trim(),
        receivedDate,
        useByDate: useByDate || "",
        status: draft.previous?.status || "good"
    };
}

function setupLeftovers() {
    const field = key => document.getElementById("leftover-" + key);
    field("cancel").addEventListener("click", () => {
        if (leftoverSaving || !leftoverDraft) return;
        showScreen(leftoverDraft.returnScreen);
        leftoverDraft = null;
    });
    field("guide").addEventListener("click", () => {
        const date=field("received").value;
        if(!fridgeLocation(field("storage").value)||freshnessDay(date)===null||date>localDate()){field("message").textContent="Choose refrigerator storage and enter the actual preparation date.";return;}
        if(!confirm("Was this meal prepared on the entered date, promptly chilled, and continuously kept in the refrigerator? Only use this reminder if all three are true."))return;
        const suggested=freshnessAddDays(date,3),old=field("use-by").value;
        if(old&&old<suggested){field("message").textContent="Kept your earlier recorded date.";return;}
        field("use-by").value=suggested;field("message").textContent="Three-day review reminder set. Follow the storage guidance and discard if handling was unsafe.";
    });
    field("form").addEventListener("submit", async event => {
        event.preventDefault();
        if (!leftoverDraft || leftoverSaving) return;
        leftoverSaving = true;
        field("save").disabled = true;
        field("cancel").disabled = true;
        let saved = false;
        const draft = leftoverDraft;
        try {
            const record = buildLeftoverRecord(draft, {
                name: field("name").value,
                quantity: field("quantity").value,
                unit: field("unit").value,
                storage: field("storage").value,
                receivedDate: field("received").value,
                useByDate: field("use-by").value
            });
            if (draft.previous) {
                const latest = await getRecord("leftovers", draft.id);
                if (!latest || latest.status === "out" || JSON.stringify(latest) !== JSON.stringify(draft.previous))
                    throw Error("This leftover changed since you opened it. Cancel and reopen it before editing.");
            }
            await saveRecord("leftovers", record);
            saved = true;
            leftoverDraft = null;
            await refreshApp();
            if (activeScreen === "leftover") {
                if (draft.returnScreen === "kitchen") {
                    showScreen("kitchen");
                    document.getElementById("kitchen-message").textContent = "Leftovers saved to Use It Up on Home.";
                } else {
                    showScreen("home");
                }
            }
        } catch (error) {
            console.error(error);
            field("message").textContent = saved
                ? "Leftovers saved. Return Home and refresh to see them."
                : error.message || "Unable to save leftovers. Try again.";
            if (saved && activeScreen === "leftover") {
                showScreen("home");
                alert("Leftovers were saved. Refresh the app to update the display.");
            }
        } finally {
            leftoverSaving = false;
            field("save").disabled = false;
            field("cancel").disabled = false;
        }
    });
}


// ========================================
// INVENTORY
// ========================================


function getFilteredInventoryItems() {

    const locationFilter =
        document.getElementById("inventory-location-filter");

    const statusFilter =
        document.getElementById("inventory-status-filter").value;

    const sortMethod =
        document.getElementById("inventory-sort").value;

    const search =
        document.getElementById("inventory-search")
            .value.trim().toLowerCase();

    const previousLocation = locationFilter.value;

    
const locations = [...new Set([
    ...appItems.map(item =>
        (item.storage || "").trim()
    ),
    ...cachedStorageLocations
].filter(Boolean))].sort(
    (a, b) => a.localeCompare(b)
);


    locationFilter.innerHTML = `
        <option value="all">All locations</option>
        ${locations.map(location => `
            <option value="${escapeHTML(location)}">
                ${escapeHTML(location)}
            </option>
        `).join("")}
        <option value="unassigned">Unassigned</option>
    `;

    locationFilter.value =
        locations.includes(previousLocation)
        || previousLocation === "unassigned"
            ? previousLocation
            : "all";

    const selectedLocation = locationFilter.value;
    const selectedCategory = renderCategoryFilter("inventory-category-filter");

    const items = sortItems(appItems).filter(item => {

        const storage = (item.storage || "").trim();

        const status =
            inventoryFor(item.id)?.status || "unknown";

        const searchable = [
            item.name,
            item.category,
            storage,
            aisleFor(item)
        ].join(" ").toLowerCase();

        const matchesSearch =
            searchable.includes(search);

        const matchesLocation =
            selectedLocation === "all"
            || (selectedLocation === "unassigned" && !storage)
            || storage === selectedLocation;

        const matchesStatus =
            statusFilter === "all"
            || status === statusFilter;

        return matchesSearch
            && matchesLocation
            && matchesStatus
            && matchesCategory(item,selectedCategory);

    });

    if (sortMethod === "category") items.splice(0,items.length,...sortItemsByCategory(items));
    if (sortMethod === "location") {

        items.sort((a, b) =>
            (a.storage || "").localeCompare(b.storage || "")
            || a.name.localeCompare(b.name)
        );

    }

    if (sortMethod === "freshness") {
        items.sort((a,b)=>{
            const fa=freshnessState(a,inventoryFor(a.id)),fb=freshnessState(b,inventoryFor(b.id));
            return freshnessPriority(fa)-freshnessPriority(fb)||(fa.date||"9999").localeCompare(fb.date||"9999")||a.name.localeCompare(b.name);
        });
    }
    if (sortMethod === "status") {

        const priority = {
            out: 0,
            low: 1,
            unknown: 2,
            good: 3
        };

        items.sort((a, b) => {

            const aStatus =
                inventoryFor(a.id)?.status || "unknown";

            const bStatus =
                inventoryFor(b.id)?.status || "unknown";

            return priority[aStatus] - priority[bStatus]
                || a.name.localeCompare(b.name);

        });

    }

    document.getElementById("inventory-result-count")
        .textContent = `Showing ${items.length} of ${appItems.length} items`;

    return items;

}

function renderInventory() {

    const container =
        document.getElementById("inventory-list");

const items = getFilteredInventoryItems();

    if (!items.length) {

        container.innerHTML = `
            <p class="empty-state">
                No matching inventory items.
            </p>
        `;

        return;

    }

    const categorySort=document.getElementById("inventory-sort").value==="category";
    container.innerHTML = items.map((item,index) => {

        const inventory = inventoryFor(item.id);

        const status =
            inventory?.status || "unknown";

        const onShoppingList = appShoppingList.some(
            entry => entry.itemId === item.id
        );

        return `
            ${categoryGroupHeading(item,index,items,categorySort)}
            <div class="item-row">

                <div class="item-details">

                    <button type="button" class="item-name item-detail-link" data-action="edit-item" data-id="${escapeHTML(item.id)}">${escapeHTML(item.name)}</button>
                    ${renderQuantity(item)}
                    ${freshnessBadge(item,inventory)}

                    <div class="item-meta">
                        ${[!categorySort?categoryLabel(item):"",item.storage,aisleFor(item)].filter(Boolean).map(escapeHTML).join(" · ")}
                    </div>

                </div>

                <button
                    class="shopping-toggle
                        ${onShoppingList ? "active" : ""}"
                    data-action="toggle-shopping"
                    data-id="${escapeHTML(item.id)}"
                    aria-pressed="${onShoppingList}"
                    aria-label="${onShoppingList
                        ? "Remove from shopping list"
                        : "Add to shopping list"}:
                        ${escapeHTML(item.name)}"
                    title="${onShoppingList
                        ? "Remove from shopping list"
                        : "Add to shopping list"}">

                    <svg width="24" height="24"
                        viewBox="0 0 24 24"
                        fill="none"
                        stroke="currentColor"
                        stroke-width="1.8"
                        stroke-linecap="round"
                        stroke-linejoin="round"
                        aria-hidden="true">

                        <rect x="3" y="3"
                            width="5" height="5" rx="1"/>
                        <rect x="3" y="9.5"
                            width="5" height="5" rx="1"/>
                        <rect x="3" y="16"
                            width="5" height="5" rx="1"/>

                        <path d="M11 5.5H21"/>
                        <path d="M11 12H21"/>
                        <path d="M11 18.5H21"/>

                        ${onShoppingList
                            ? '<path d="M4 5L5.5 6.5L9 2"/>'
                            : ""}

                    </svg>

                </button>

                <div class="status-controls">

                    ${["good", "low", "out", "unknown"]
                        .map(value => `

                        <button
                            class="status-button ${value}
                                ${status === value
                                    ? "active"
                                    : ""}"
                            data-action="inventory-status"
                            data-id="${escapeHTML(item.id)}"
                            data-status="${value}"
                            ${hasZeroTotal(item)&&value!=="out"?'disabled title="Increase total quantity before changing status"':""}
                            aria-pressed="${status === value}"
                            aria-label="${escapeHTML(item.name)}:
                                ${statusLabel(value)}">

                            ${value === "unknown"
                                ? "?"
                                : statusLabel(value)}

                        </button>

                    `).join("")}

                </div>

            </div>
        `;

    }).join("");

}



// ========================================
// SHOPPING LIST
// ========================================

function shoppingListHasItem(itemId) {
    return appShoppingList.some(entry=>entry.itemId===itemId);
}

async function addToShoppingList(itemId, {preserveExisting=false}={}) {
    return addShoppingEntry(itemId,localDate(),preserveExisting);
}


// Store-specific aisle directory; stored alongside the existing store record.
function aisleKey(value) { return typeof value === "string" ? value.trim().toLowerCase() : ""; }

function knownAisles(store = appStore, items = appItems) {
    if (!store) return [];
    const rows = new Map();
    const add = value => {
        const key = aisleKey(value);
        if (!key) return null;
        if (!rows.has(key)) rows.set(key, {aisle:value.trim(), description:"", items:[], saved:false});
        return rows.get(key);
    };
    for (const aisle of Array.isArray(store.aisleOrder) ? store.aisleOrder : []) add(aisle);
    for (const entry of Array.isArray(store.aisleDescriptions) ? store.aisleDescriptions : []) {
        const row = add(entry?.aisle);
        if (row) { row.description = typeof entry.description === "string" ? entry.description : ""; row.saved = true; }
    }
    for (const item of items) {
        const aisles = item.storeLocations?.[store.id];
        if (!Array.isArray(aisles)) continue;
        for (const aisle of aisles) {
            const row = add(aisle);
            if (row && item.name && !row.items.includes(item.name)) row.items.push(item.name);
        }
    }
    return [...rows.values()].sort((a,b) => a.aisle.localeCompare(b.aisle,undefined,{numeric:true,sensitivity:"base"}));
}
function aisleDisplay(row) {
    const heading = /^\d+$/.test(row.aisle) ? "Aisle "+row.aisle : row.aisle;
    const examples = row.items.slice().sort((a,b)=>a.localeCompare(b)).slice(0,3).join(", ");
    return heading + (row.description || examples ? " — "+(row.description || examples) : "");
}
function fillAisleSelect(id, rows, placeholder) {
    const select = document.getElementById(id);
    if (!select) return;
    select.replaceChildren(new Option(placeholder,""));
    for (const row of rows) select.add(new Option(aisleDisplay(row),row.aisle));
}
// Keep the existing text value as the save source, but only show it when
// a custom or multiple-aisle assignment is actually needed.
const ITEM_AISLE_CUSTOM = "custom";
const ITEM_AISLE_FIELDS = [
    ["add-aisle-picker","item-aisle","add-aisle-custom"],
    ["edit-aisle-picker","edit-item-aisle","edit-aisle-custom"]
];
function renderItemAislePicker(fields, rows, resetCustom=false) {
    const [selectId,inputId,customId] = fields;
    const select = document.getElementById(selectId);
    const input = document.getElementById(inputId);
    const custom = document.getElementById(customId);
    if (!select || !input || !custom) return;
    const wasCustom = !resetCustom && select.value === ITEM_AISLE_CUSTOM;
    const stored = input.value.trim();
    const match = rows.find(row => aisleKey(row.aisle) === aisleKey(stored));
    select.replaceChildren(new Option("No aisle assigned",""));
    for (const row of rows) select.add(new Option(aisleDisplay(row),"aisle:"+row.aisle));
    select.add(new Option("Enter a new aisle or multiple aisles…",ITEM_AISLE_CUSTOM));
    select.value = wasCustom ? ITEM_AISLE_CUSTOM :
        match ? "aisle:"+match.aisle : stored ? ITEM_AISLE_CUSTOM : "";
    custom.hidden = select.value !== ITEM_AISLE_CUSTOM;
}
function renderAisleChoices(resetEdit=false) {
    const rows = knownAisles();
    for (const fields of ITEM_AISLE_FIELDS) {
        renderItemAislePicker(fields,rows,resetEdit && fields[0]==="edit-aisle-picker");
    }
}
function selectAisleForManager(value) {
    const row = knownAisles().find(r=>aisleKey(r.aisle)===aisleKey(value));
    document.getElementById("aisle-name").value=row?.aisle||"";
    document.getElementById("aisle-description").value=row?.description||"";
    const examples=document.getElementById("aisle-examples");
    examples.textContent=row?.items.length ? "Items here: "+row.items.slice().sort((a,b)=>a.localeCompare(b)).slice(0,8).join(", ")+(row.items.length>8?"…":""):"";
    examples.hidden=!examples.textContent;
    document.getElementById("aisle-remove").hidden=!row?.saved;
}
function renderAisleManager(selected="") {
    document.getElementById("aisle-store-name").textContent=appStore?.name||"No store selected";
    fillAisleSelect("aisle-existing",knownAisles(),"New aisle…");
    const row=knownAisles().find(r=>aisleKey(r.aisle)===aisleKey(selected));
    document.getElementById("aisle-existing").value=row?.aisle||"";
    selectAisleForManager(row?.aisle||"");
    document.getElementById("aisle-save-status").textContent="";
}
function aisleEntriesAfterEdit(store, aisle, description, remove=false) {
    const key=aisleKey(aisle);
    const existing=(Array.isArray(store.aisleDescriptions)?store.aisleDescriptions:[]).filter(r=>aisleKey(r?.aisle)!==key);
    if (!remove) existing.push({aisle,description});
    return existing;
}
function setupAisleDirectory() {
    for (const [selectId,inputId,customId] of ITEM_AISLE_FIELDS) {
        const select=document.getElementById(selectId);
        const input=document.getElementById(inputId);
        const custom=document.getElementById(customId);
        select.addEventListener("change",()=>{
            const isCustom=select.value===ITEM_AISLE_CUSTOM;
            custom.hidden=!isCustom;
            if (isCustom) {
                input.focus();
                return;
            }
            input.value=select.value.startsWith("aisle:") ? select.value.slice(6) : "";
        });
    }
    const form=document.getElementById("aisle-directory-form"),select=document.getElementById("aisle-existing");
    const name=document.getElementById("aisle-name"),description=document.getElementById("aisle-description");
    const status=document.getElementById("aisle-save-status"),remove=document.getElementById("aisle-remove");
    select.addEventListener("change",()=>{selectAisleForManager(select.value);status.textContent="";});
    name.addEventListener("input",()=>{remove.hidden=aisleKey(name.value)!==aisleKey(select.value)||!knownAisles().some(r=>r.saved&&aisleKey(r.aisle)===aisleKey(select.value));});
    let saving=false;
    async function save(removeEntry=false) {
        if(saving)return;
        const aisle=name.value.trim(),desc=description.value.trim();
        if(!appStore||!aisle||aisle.includes(",")){status.textContent="Enter one aisle number or section (no commas).";return;}
        if(removeEntry&&aisleKey(aisle)!==aisleKey(select.value))return;
        if(removeEntry&&!confirm("Remove this saved aisle description? Existing item assignments will stay unchanged."))return;
        saving=true;const buttons=[...form.querySelectorAll("button")];buttons.forEach(b=>b.disabled=true);
        try {
            const store=await getRecord("stores",appStore.id);
            if(!store)throw Error("Store unavailable.");
            await saveRecord("stores",{...store,aisleDescriptions:aisleEntriesAfterEdit(store,aisle,desc,removeEntry)});
            await refreshApp();renderAisleManager(aisle);
            status.textContent=removeEntry?"Description removed. Item assignments unchanged.":"Aisle saved.";
        } catch(e){status.textContent="Unable to save aisle. Please try again.";console.error(e);}
        finally{saving=false;buttons.forEach(b=>b.disabled=false);}
    }
    form.addEventListener("submit",e=>{e.preventDefault();save();});
    remove.addEventListener("click",()=>save(true));
}

// Packing estimates are deliberately approximate; item sizes and bag capacity
// are editable, and explicit carry-separately items contribute no bag volume.
const BAG_SIZES = ["auto","small","regular","large","carry"];
function bagCapacity(value){return [5,8,12].includes(value)?value:8;}
function bagBuffer(value){return typeof value==="number"&&Number.isFinite(value)&&value>=0&&value<=100?value:25;}
function bagSizeSetting(item){return BAG_SIZES.includes(item?.shoppingBagSize)?item.shoppingBagSize:"auto";}
function effectiveBagSize(item){
    const size=bagSizeSetting(item);
    return size!=="auto"?size:/\bpaper towels?\b/i.test(item?.name||"")?"carry":"regular";
}
function shoppingQuantity(entry){
    const n=Number(entry?.quantity);
    return Number.isFinite(n)&&n>0?n:1;
}
function shoppingQuantityLabel(entry,item){
    return quantityLabel(shoppingQuantity(entry),item?.quantityTracking?.unit);
}
function shoppingNoteText(value){
    // Invisible-only input is empty; preserve meaningful interior spaces and line breaks.
    const text=typeof value==="string"?value.trim():"";
    return text.replace(/[\s\u200B\u200C\u200D\u2060\uFEFF]/g,"")?text:"";
}
function validShoppingQuantity(value){
    const n=Number(value);
    return String(value).trim()!==""&&Number.isFinite(n)&&n>0&&n<=10000?n:null;
}
function estimateShoppingBags(entries,items,capacity=8,buffer=25){
    const byId=new Map(items.map(item=>[item.id,item]));
    let volume=0,carry=0,unknown=0;
    for(const entry of entries){
        const item=byId.get(entry.itemId);
        if(!item){unknown++;continue;}
        const qty=shoppingQuantity(entry),size=effectiveBagSize(item);
        if(size==="carry")carry+=qty;
        else volume+=qty*({small:0.5,regular:1,large:3}[size]||1);
    }
    return {bags:Math.ceil(volume*(1+bagBuffer(buffer)/100)/bagCapacity(capacity)),carry,unknown,volume};
}
function renderBagEstimate(){
    const panel=document.getElementById("shopping-bag-summary");
    if(!panel)return;
    panel.hidden=!appShoppingList.length;
    const result=estimateShoppingBags(appShoppingList,appItems,appBagCapacity,appBagBuffer);
    const carry=result.carry? " · "+result.carry+" "+(result.carry===1?"unit":"units")+" to carry separately":"";
    document.getElementById("shopping-bag-estimate").textContent=(result.bags?"Bring about "+result.bags+" reusable "+(result.bags===1?"bag":"bags"):"No bags estimated")+carry;
    document.getElementById("shopping-bag-capacity").value=String(appBagCapacity);
    document.getElementById("shopping-bag-explanation").textContent="Whole list, including checked items. Includes "+appBagBuffer+"% extra room. Approximate; actual sizes, weight and spontaneous purchases can vary."+(result.unknown?" "+result.unknown+" unavailable entries not counted.":"");
}
function shoppingAisleHeading(aisle,store=appStore){
    const entry=(Array.isArray(store?.aisleDescriptions)?store.aisleDescriptions:[]).find(row=>aisleKey(row?.aisle)===aisleKey(aisle));
    const heading=/^\d+$/.test(aisle)?"Aisle "+aisle:aisle;
    return heading+(typeof entry?.description==="string"&&entry.description.trim()?" — "+entry.description.trim():"");
}
function steppedShoppingQuantity(value,delta){
    if(delta!==1&&delta!==-1)return value;
    const current=shoppingQuantity({quantity:value});
    if(delta<0&&current<=1||delta>0&&current>=10000)return current;
    return Math.min(10000,Math.max(1,Math.round((current+delta)*1e8)/1e8));
}
// Read and write the current entry within one transaction. Quantity taps and
// checkbox changes must not overwrite each other's fields.
function mutateShoppingEntry(id,update){
    return new Promise((resolve,reject)=>{
        const tx=db.transaction("shoppingList","readwrite"),store=tx.objectStore("shoppingList");
        let result=null,changed=false,failure;
        tx.oncomplete=()=>{if(changed)window.cloudLocalChanged?.();resolve(result);};
        tx.onerror=()=>reject(failure||tx.error);
        tx.onabort=()=>reject(failure||tx.error||Error("Shopping list update canceled."));
        const request=store.get(id);
        request.onsuccess=()=>{
            const current=request.result;
            if(!current)return;
            try{
                const patch=update(current);
                if(!patch){result=current;return;}
                result={...current,...patch,updatedAt:new Date().toISOString()};
                store.put(result);changed=true;
            }catch(error){failure=error;tx.abort();}
        };
    });
}
async function changeShoppingQuantity(id,delta=0){
    if(delta===1||delta===-1){
        return mutateShoppingEntry(id,current=>{
            const quantity=steppedShoppingQuantity(current.quantity,delta);
            return quantity===shoppingQuantity(current)?null:{quantity};
        });
    }
    // An intentional tap on the displayed count retains precise entry for
    // larger or fractional quantities, but the arrows require no dialog.
    const entry=await getRecord("shoppingList",id);
    if(!entry)return null;
    const requested=prompt("How many are you planning to buy?",String(shoppingQuantity(entry)));
    if(requested===null)return null;
    const quantity=validShoppingQuantity(requested);
    if(quantity===null){alert("Enter a positive quantity (up to 10,000).");return null;}
    return mutateShoppingEntry(id,current=>{
        if(current.quantity!==entry.quantity)throw Error("The shopping quantity changed. Please try again.");
        return quantity===shoppingQuantity(current)?null:{quantity};
    });
}
function shoppingQuantityControl(entry,item){
    const quantity=shoppingQuantity(entry),id=escapeHTML(entry.id),name=escapeHTML(item.name),label=shoppingQuantityLabel(entry,item);
    return '<div class="shop-quantity-stepper" data-shop-quantity-id="'+id+'" role="group" aria-label="Purchase quantity for '+name+'">'+
        '<button type="button" class="secondary-button shop-quantity-arrow" data-action="shopping-quantity" data-id="'+id+'" data-delta="-1" aria-label="Decrease purchase quantity for '+name+'" '+(quantity<=1?'disabled':'')+'>▾</button>'+
        '<button type="button" class="secondary-button shop-quantity-value" data-action="shopping-quantity" data-id="'+id+'" data-delta="0" aria-label="Purchase quantity for '+name+': '+escapeHTML(label)+'. Enter an exact amount." title="Enter an exact quantity">'+escapeHTML(label)+'</button>'+
        '<button type="button" class="secondary-button shop-quantity-arrow" data-action="shopping-quantity" data-id="'+id+'" data-delta="1" aria-label="Increase purchase quantity for '+name+'" '+(quantity>=10000?'disabled':'')+'>▴</button></div>';
}
function updateShoppingQuantityDisplay(entry){
    if(!entry)return;
    const i=appShoppingList.findIndex(row=>row.id===entry.id);
    if(i===-1)return;
    appShoppingList[i]=entry;
    const quantity=shoppingQuantity(entry),item=itemFor(entry.itemId);
    const stepper=[...document.querySelectorAll("[data-shop-quantity-id]")].find(node=>node.dataset.shopQuantityId===entry.id);
    if(stepper){
        const value=stepper.querySelector(".shop-quantity-value");
        value.textContent=shoppingQuantityLabel(entry,item);
        value.setAttribute("aria-label","Purchase quantity for "+(item?.name||"item")+": "+shoppingQuantityLabel(entry,item)+". Enter an exact amount.");
        stepper.querySelector('[data-delta="-1"]').disabled=quantity<=1;
        stepper.querySelector('[data-delta="1"]').disabled=quantity>=10000;
    }
    renderBagEstimate();
}

function shoppingNoteButton(entry,item){
    const hasNote=!!shoppingNoteText(entry.note);
    const label=(hasNote?"Edit shopping note for ":"Add shopping note for ")+item.name;
    return '<button type="button" class="secondary-button shopping-note-button'+(hasNote?' has-note':'')+'" data-action="shopping-note" data-id="'+escapeHTML(entry.id)+'" aria-label="'+escapeHTML(label)+'" aria-haspopup="dialog" title="'+escapeHTML(label)+'"><svg class="app-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 20H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h11a2 2 0 0 1 2 2v3M7 8h5M7 12h3M7 16h2M15 21l-4 1 1-4 7-7a2.1 2.1 0 0 1 3 3zM17.5 12.5l3 3"/></svg></button>';
}
function changeShoppingNote(id,value,expected){
    const note=shoppingNoteText(value);
    if(note.length>240)return Promise.reject(Error("Keep shopping notes to 240 characters."));
    return mutateShoppingEntry(id,current=>{
        if(expected!==undefined&&shoppingNoteText(current.note)!==expected)throw Error("This note changed. Cancel and reopen it before editing.");
        // An imported whitespace-only note also gets cleared on explicit save.
        return (current.note||"")===note?null:{note};
    });
}
let shoppingNoteDraft=null,shoppingNoteSaving=false;
async function openShoppingNote(id){
    if(shoppingNoteSaving)return;
    const entry=await getRecord("shoppingList",id);
    if(!entry)return;
    const item=itemFor(entry.itemId),get=id=>document.getElementById(id),dialog=get("shopping-note-dialog");
    if(dialog.open)return;
    const note=shoppingNoteText(entry.note);
    shoppingNoteDraft={id,original:note};
    get("shopping-note-title").textContent=item?.name||"Shopping note";
    get("shopping-note-text").value=note;
    get("shopping-note-status").textContent="";
    get("shopping-note-remove").disabled=!note;
    dialog.showModal();
}
function setupShoppingNotes(){
    const get=id=>document.getElementById(id),dialog=get("shopping-note-dialog"),input=get("shopping-note-text"),status=get("shopping-note-status"),save=get("shopping-note-save"),remove=get("shopping-note-remove"),cancel=get("shopping-note-cancel");
    input.addEventListener("input",()=>{remove.disabled=!shoppingNoteText(input.value)&&!shoppingNoteDraft?.original;});
    cancel.addEventListener("click",()=>{if(!shoppingNoteSaving)dialog.close();});
    dialog.addEventListener("cancel",e=>{if(shoppingNoteSaving)e.preventDefault();});
    dialog.addEventListener("close",()=>{if(dialog.open)return;shoppingNoteDraft=null;input.value="";status.textContent="";});
    async function commit(value){
        if(shoppingNoteSaving||!shoppingNoteDraft)return;
        shoppingNoteSaving=true;save.disabled=remove.disabled=cancel.disabled=input.disabled=true;
        status.textContent="";
        try{
            const result=await changeShoppingNote(shoppingNoteDraft.id,value,shoppingNoteDraft.original);
            if(!result)throw Error("That item is no longer on the shopping list.");
            const index=appShoppingList.findIndex(e=>e.id===result.id);
            if(index>=0)appShoppingList[index]=result;
            dialog.close();renderShoppingList();
        }catch(e){status.textContent=e.message||"Unable to save note.";console.error(e);}
        finally{shoppingNoteSaving=false;save.disabled=cancel.disabled=input.disabled=false;remove.disabled=!shoppingNoteText(input.value)&&!shoppingNoteDraft?.original;}
    }
    get("shopping-note-form").addEventListener("submit",e=>{e.preventDefault();commit(input.value);});
    remove.addEventListener("click",()=>commit(""));
}
function aisleSortValue(aisle) {

    const order = appStore?.aisleOrder || [];

    const index = order.indexOf(aisle);

    return index === -1 ? 999 : index;

}


function renderShoppingList() {

    renderBagEstimate();
    const shareButton=document.getElementById("shopping-share-open");
    if(shareButton)shareButton.disabled=!appShoppingList.some(entry=>itemFor(entry.itemId));

    const container =
        document.getElementById("shopping-list");

    if (!appShoppingList.length) {

        container.innerHTML = `
            <p class="empty-state">
                Your shopping list is empty.
            </p>
        `;

        return;

    }

    const groups = Object.create(null);
    const grouping=document.getElementById("shopping-sort")?.value==="category";
    const groupLabels=new Map();

    appShoppingList.forEach(entry => {

        const item = itemFor(entry.itemId);

        if (!item) return;

        const aisle = grouping?categoryKey(item.category):
            item.storeLocations?.[appStore?.id]?.[0]
            || "Unassigned";
        if(grouping&&!groupLabels.has(aisle))groupLabels.set(aisle,categoryLabel(item));

        if (!groups[aisle]) {
            groups[aisle] = [];
        }

        groups[aisle].push({ entry, item });

    });

    const aisles = Object.keys(groups).sort(
        (a, b) =>
            (grouping?0:aisleSortValue(a) - aisleSortValue(b)) ||
            a.localeCompare(b, undefined, {
                numeric: true
            })
    );

    const checkedCount = appShoppingList.filter(
        entry => entry.checked
    ).length;

    let html = `
        <p class="muted">
            ${checkedCount} of
            ${appShoppingList.length} items checked
        </p>
    `;

    aisles.forEach(aisle => {

        html += `
            <section class="aisle-group">

                <h3 class="aisle-heading">
                    ${escapeHTML(grouping?groupLabels.get(aisle):shoppingAisleHeading(aisle))}
                </h3>
        `;

        const entries = groups[aisle].sort(
            (a, b) =>
                a.item.name.localeCompare(b.item.name)
        );

        entries.forEach(({ entry, item }) => {

            html += `
                <div class="shopping-item
                    ${entry.checked ? "checked" : ""}">

                    <input
                        type="checkbox"
                        id="shop-${escapeHTML(entry.id)}"
                        data-action="check-shopping"
                        data-id="${escapeHTML(entry.id)}"
                        ${entry.checked ? "checked" : ""}>

                    <label
                        for="shop-${escapeHTML(entry.id)}">

                        ${escapeHTML(item.name)}

                        ${effectiveBagSize(item)==="carry"?'<span class="shop-carry">Carry separately</span>':""}

                    </label>

                    ${shoppingNoteButton(entry,item)}
                    <div class="shopping-row-actions">
                    ${shoppingQuantityControl(entry,item)}
                    <button
                        class="secondary-button"
                        data-action="remove-shopping"
                        data-id="${escapeHTML(entry.id)}"
                        aria-label="Remove
                            ${escapeHTML(item.name)}">
                        Remove
                    </button>
                    </div>

                </div>
            `;

        });

        html += "</section>";

    });

    html += `
        <button
            class="primary-button"
            data-action="finish-shopping"
            ${checkedCount === 0 ? "disabled" : ""}>
            Review checkout
        </button>
    `;

    container.innerHTML = html;

}


// ========================================
// FINISH SHOPPING
// ========================================

let checkoutDraft=null;
let checkoutSaving=false;

function checkoutSnapshot(entries,items,storeId){
    const byId=new Map(items.map(item=>[item.id,item]));
    const rows=entries.filter(entry=>entry.checked).map(entry=>{
        const item=byId.get(entry.itemId);
        if(!item)throw Error("A checked item is unavailable. Review your list first.");
        const q=quantityInfo(item);
        return {entryId:entry.id,itemId:item.id,name:item.name,planned:shoppingQuantity(entry),
            originalQuantity:entry.quantity,trackInventory:item.trackInventory!==false,
            count:q?{count:q.count,unit:q.unit||"",kind:q.kind||"total"}:null};
    });
    if(new Set(rows.map(r=>r.itemId)).size!==rows.length)throw Error("The list contains duplicate checked items. Review it first.");
    return {storeId,rows};
}
function openCheckoutReview(){
    if(checkoutSaving)return;
    checkoutDraft=checkoutSnapshot(appShoppingList,appItems,appStore?.id);
    if(!checkoutDraft.rows.length)return;
    const unchecked=appShoppingList.filter(entry=>!entry.checked).length;
    document.getElementById("checkout-summary").textContent=checkoutDraft.rows.length+" checked "+(checkoutDraft.rows.length===1?"item":"items")+(unchecked?" · "+unchecked+" unchecked will stay on your list":"");
    document.getElementById("checkout-message").textContent="";
    document.getElementById("checkout-items").innerHTML=checkoutDraft.rows.map((row,i)=>{
        const inv=inventoryFor(row.itemId);
        const count=row.count;
        const countLabel=count?((count.kind==="spare"?"Spare / unopened":"Total on hand")+" after shopping ("+unitTitle(quantityUnitDefinition(count.unit||"unit")?.plural||"units")+")"):"";
        const current=count?quantityLabel(count.count,count.unit||"unit")+(count.kind==="spare"?" spare":"")+" currently recorded":"";
        return '<div class="checkout-row"><strong>'+escapeHTML(row.name)+'</strong>'+
            '<label class="checkout-quantity-label" for="purchase-qty-'+i+'">Purchased quantity<input id="purchase-qty-'+i+'" type="number" min="0.000001" max="10000" step="any" inputmode="decimal" required value="'+escapeHTML(row.planned)+'"></label>'+
            (row.trackInventory?'<details class="compact-section checkout-extra"><summary>Inventory / dates (optional)</summary>'+
            (count?'<p class="muted">'+escapeHTML(current)+ (count.kind!=="spare"&&count.count===0?' · Enter the new count to mark stock available.':'')+'</p><label for="purchase-count-'+i+'">'+escapeHTML(countLabel)+'</label><input id="purchase-count-'+i+'" type="number" min="0" step="any" inputmode="decimal" placeholder="Leave unchanged">':'')+
            '<label for="purchase-date-'+i+'">Package date or personal use-by date</label><input id="purchase-date-'+i+'" type="date">'+
            (inv&&inv.status!=="out"?'<p class="muted">If older stock may remain, the earliest recorded date is kept and flagged for review.</p>':'')+
            '</details>':'<p class="muted">Inventory is not tracked for this item.</p>')+'</div>';
    }).join("");
    showScreen("checkout");
}
function readCheckoutReview(draft){
    if(!draft?.rows.length)throw Error("No checked purchases.");
    const get=id=>document.getElementById(id);
    return {...draft,rows:draft.rows.map((row,i)=>{
        const quantity=validShoppingQuantity(get("purchase-qty-"+i).value);
        if(quantity===null)throw Error("Enter a positive purchased quantity for "+row.name+".");
        const rawCount=get("purchase-count-"+i)?.value??"";
        const newCount=rawCount===""?null:Number(rawCount);
        if(newCount!==null&&(!row.count||!Number.isFinite(newCount)||newCount<0))throw Error("Enter a valid inventory count or leave it blank.");
        const date=get("purchase-date-"+i)?.value||"";
        if(date&&freshnessDay(date)===null)throw Error("Enter a valid package date for "+row.name+".");
        return {...row,quantity,newCount,date};
    })};
}
function checkoutFreshnessPatch(item,previous,today,date){
    let patch=inventoryFreshnessAfterPurchase(item,previous,today);
    if(!date)return patch;
    // A new label date must never erase the earlier date of potentially old stock.
    const mixed=!!previous&&previous.status!=="out";
    if(mixed)patch=oldestStockPatch({...patch,receivedDate:previous.receivedDate??previous.purchaseDate??"",openedDate:previous.openedDate||"",source:previous.source||"",expirationDate:date},previous);
    else patch.expirationDate=date;
    return {...patch,freshnessTracking:true,freshnessNeedsReview:mixed||patch.freshnessNeedsReview};
}
function checkoutWrites(review,shopping,items,inventory,today,stamp){
    const checked=shopping.filter(entry=>entry.checked);
    const byEntry=new Map(checked.map(e=>[e.id,e]));
    const byItem=new Map(items.map(i=>[i.id,i]));
    const byInventory=new Map(inventory.map(i=>[i.itemId,i]));
    if(!review.storeId||!review.rows.length||checked.length!==review.rows.length||
       new Set(review.rows.map(r=>r.entryId)).size!==review.rows.length||
       new Set(review.rows.map(r=>r.itemId)).size!==review.rows.length)
        throw Error("Checked purchases changed. Return to shopping and review again.");
    const writes={items:[],inventory:[],purchaseHistory:[],remove:[]};
    for(const row of review.rows){
        const entry=byEntry.get(row.entryId),item=byItem.get(row.itemId);
        if(!entry||!item||entry.itemId!==row.itemId||entry.quantity!==row.originalQuantity||
           (item.trackInventory!==false)!==row.trackInventory)
            throw Error("Shopping or inventory changed. Return to shopping and review again.");
        const quantity=validShoppingQuantity(row.quantity);
        if(quantity===null||(row.date&&freshnessDay(row.date)===null)||
           (!row.trackInventory&&(row.date||row.newCount!==null)))
            throw Error("Invalid purchase details. Review again.");
        if(row.newCount!==null){
            const q=quantityInfo(item);
            if(!row.count||!q||q.count!==row.count.count||(q.unit||"")!==row.count.unit||(q.kind||"total")!==row.count.kind||
               !Number.isFinite(row.newCount)||row.newCount<0)
                throw Error("Inventory count changed. Return to shopping and review again.");
            writes.items.push({...item,quantityTracking:{...q,count:row.newCount},updatedAt:stamp});
        }
        if(row.trackInventory){
            const previous=byInventory.get(item.id);
            const nextItem=row.newCount===null?item:{...item,quantityTracking:{...item.quantityTracking,count:row.newCount}};
            writes.inventory.push({...previous,id:previous?.id||item.id,itemId:item.id,status:hasZeroTotal(nextItem)?"out":"good",
                ...checkoutFreshnessPatch(item,previous,today,row.date),lastChecked:stamp,updatedAt:stamp});
        }
        writes.purchaseHistory.push({id:createId(),itemId:item.id,name:item.name,storeId:review.storeId,
            quantity,purchaseDate:today,...(row.date?{packageDate:row.date}:{}),updatedAt:stamp});
        writes.remove.push(entry.id);
    }
    return writes;
}
async function finishShopping(review=null){
    if(!review){await refreshData();openCheckoutReview();return;}
    if(review.storeId!==appStore?.id)throw Error("The selected store changed. Review purchases again.");
    const today=localDate(),stamp=new Date().toISOString();
    // Read the latest records and validate all reviewed changes in the same
    // write transaction; either the entire trip is saved or none of it is.
    await new Promise((resolve,reject)=>{
        const transaction=db.transaction(["items","inventory","purchaseHistory","shoppingList"],"readwrite");
        let failure,remaining=3;
        const records={};
        transaction.oncomplete=()=>{window.cloudLocalChanged?.();resolve();};
        transaction.onerror=()=>reject(failure||transaction.error);
        transaction.onabort=()=>reject(failure||transaction.error||Error("Purchase could not be saved."));
        const completed=()=>{
            if(--remaining)return;
            try{
                const writes=checkoutWrites(review,records.shoppingList,records.items,records.inventory,today,stamp);
                for(const name of ["items","inventory","purchaseHistory"]){
                    const store=transaction.objectStore(name);
                    for(const row of writes[name])store.put(row);
                }
                for(const id of writes.remove)transaction.objectStore("shoppingList").delete(id);
            }catch(e){failure=e;transaction.abort();}
        };
        for(const name of ["shoppingList","items","inventory"]){
            const request=transaction.objectStore(name).getAll();
            request.onsuccess=()=>{records[name]=request.result;completed();};
        }
    });
    checkoutDraft=null;
    try{await refreshApp();showScreen("shopping");alert("Shopping trip saved!");}
    catch(e){console.error(e);showScreen("shopping");alert("Shopping trip saved. Reopen the app to refresh the display.");}
}
function setupShoppingTrip(){
    document.getElementById("shopping-bag-capacity").addEventListener("change",async event=>{
        const select=event.currentTarget,previous=appBagCapacity;
        select.disabled=true;
        try{const capacity=bagCapacity(Number(select.value));await updateSetting("shoppingBagCapacity",capacity);appBagCapacity=capacity;renderBagEstimate();}
        catch(e){console.error(e);select.value=String(previous);alert("Unable to change bag size.");}
        finally{select.disabled=false;}
    });
    document.getElementById("checkout-cancel").addEventListener("click",()=>{
        if(checkoutSaving)return;
        checkoutDraft=null;showScreen("shopping");
    });
    document.getElementById("checkout-form").addEventListener("submit",async event=>{
        event.preventDefault();
        if(checkoutSaving)return;
        const save=document.getElementById("checkout-save"),cancel=document.getElementById("checkout-cancel"),message=document.getElementById("checkout-message");
        checkoutSaving=true;save.disabled=true;cancel.disabled=true;message.textContent="";
        try{await finishShopping(readCheckoutReview(checkoutDraft));}
        catch(e){message.textContent=e.message||"Unable to save purchases. No changes were saved.";console.error(e);}
        finally{checkoutSaving=false;save.disabled=false;cancel.disabled=false;}
    });
}


// Sharing is a read-only view of selected shopping entries, never checkout.
let shoppingShareSelection=new Set(),shoppingShareStoreKey="";
function shareStoreLabel(store){
    return [store?.name,store?.location,[store?.city,store?.state,store?.zip].filter(Boolean).join(" ")].filter(Boolean).join(" — ");
}
function shareStoreKey(store){return store?.id?JSON.stringify([store.id,shareStoreLabel(store)]):"";}
function shoppingShareRows(entries,items){
    const byId=new Map(items.map(item=>[item.id,item]));
    return entries.map(entry=>({entry,item:byId.get(entry.itemId)})).filter(row=>row.item).sort((a,b)=>a.item.name.localeCompare(b.item.name,undefined,{sensitivity:"base",numeric:true}));
}
function shoppingShareText(rows,selected,store=null){
    const chosen=rows.filter(({entry})=>selected.has(entry.id));
    if(!chosen.length)return "";
    const storeLabel=shareStoreLabel(store);
    const header=storeLabel?"Shopping list — "+storeLabel:"Shopping list";
    return [header,...chosen.map(({entry,item})=>{
        const aisles=store?.id&&Array.isArray(item.storeLocations?.[store.id])?item.storeLocations[store.id]:[];
        const locations=[...new Set(aisles.filter(a=>typeof a==="string"&&a.trim()&&aisleKey(a)!=="unassigned").map(a=>a.trim()))];
        const aisleText=locations.map(a=>/^\d+[a-z]?$/i.test(a)?"Aisle "+a:a).join(", ");
        const note=shoppingNoteText(entry.note);
        const amount=cleanUnit(item.quantityTracking?.unit)?shoppingQuantityLabel(entry,item)+" — ":shoppingQuantity(entry)+" × ";
        return "• "+amount+item.name+(aisleText?" — "+aisleText:"")+(note?"\n  Note: "+note.replace(/\r?\n/g,"\n  "):"");
    })].join("\n");
}
function updateShoppingSharePreview(){
    const get=id=>document.getElementById(id);
    const rows=shoppingShareRows(appShoppingList,appItems);
    // If the active store changes, require a fresh, explicit opt-in.
    const key=shareStoreKey(appStore),aisles=get("shopping-share-aisles");
    if(key!==shoppingShareStoreKey){aisles.checked=false;shoppingShareStoreKey=key;}
    aisles.disabled=!key;
    get("shopping-share-store").textContent=key?"Include aisles for "+shareStoreLabel(appStore):"No store selected";
    const message=shoppingShareText(rows,shoppingShareSelection,aisles.checked&&!aisles.disabled?appStore:null);
    const selectedCount=rows.filter(({entry})=>shoppingShareSelection.has(entry.id)).length;
    get("shopping-share-count").textContent=selectedCount+" selected";
    get("shopping-share-preview").value=message;
    get("shopping-share-send").disabled=!message;
    get("shopping-share-copy").disabled=!message;
    get("shopping-share-message").textContent="";
    return message;
}
function renderShoppingShare(){
    const rows=shoppingShareRows(appShoppingList,appItems);
    const live=new Set(rows.map(({entry})=>entry.id));
    shoppingShareSelection=new Set([...shoppingShareSelection].filter(id=>live.has(id)));
    const list=document.getElementById("shopping-share-items");
    list.innerHTML=rows.length?rows.map(({entry,item})=>`<label class="shopping-share-row"><input type="checkbox" data-share-entry="${escapeHTML(entry.id)}" ${shoppingShareSelection.has(entry.id)?"checked":""}><span>${escapeHTML(item.name)} <span class="muted">· ${escapeHTML(shoppingQuantityLabel(entry,item))}${entry.checked?" · Collected":""}${shoppingNoteText(entry.note)?" · Note":""}</span></span></label>`).join(""):`<p class="empty-state">No shopping items to share.</p>`;
    document.getElementById("shopping-share-send").hidden=typeof navigator.share!=="function";
    updateShoppingSharePreview();
}
function openShoppingShare(){
    shoppingShareSelection=new Set();
    shoppingShareStoreKey=shareStoreKey(appStore);
    document.getElementById("shopping-share-aisles").checked=false;
    renderShoppingShare();
    showScreen("shopping-share");
}
function setupShoppingShare(){
    const get=id=>document.getElementById(id);
    get("shopping-share-open").addEventListener("click",openShoppingShare);
    get("shopping-share-items").addEventListener("change",event=>{
        const input=event.target;
        if(!input.matches("input[data-share-entry]"))return;
        if(input.checked)shoppingShareSelection.add(input.dataset.shareEntry);
        else shoppingShareSelection.delete(input.dataset.shareEntry);
        updateShoppingSharePreview();
    });
    get("shopping-share-aisles").addEventListener("change",updateShoppingSharePreview);
    get("shopping-share-send").addEventListener("click",async()=>{
        const message=updateShoppingSharePreview();
        if(!message||typeof navigator.share!=="function")return;
        try{await navigator.share({title:"Shopping list",text:message});}
        catch(e){if(e.name!=="AbortError")get("shopping-share-message").textContent="Sharing unavailable. Use Copy text instead.";}
    });
    get("shopping-share-copy").addEventListener("click",async()=>{
        const message=updateShoppingSharePreview();
        if(!message)return;
        try{if(!navigator.clipboard?.writeText)throw Error("Clipboard unavailable");await navigator.clipboard.writeText(message);get("shopping-share-message").textContent="Copied shopping items.";}
        catch(e){const preview=get("shopping-share-preview");preview.focus();preview.select();get("shopping-share-message").textContent="Select and copy the message using your device's copy command.";}
    });
}

// ========================================
// MASTER ITEM DIRECTORY
// ========================================


function renderItems() {

    const container =
        document.getElementById("item-list");

    const search =
        document.getElementById("item-search")
            .value.trim().toLowerCase();

    const selectedCategory=renderCategoryFilter("items-category-filter");
    const categorySort=document.getElementById("items-sort")?.value==="category";
    let items = sortItems(appItems).filter(item =>
        matchesCategory(item,selectedCategory) &&

        [
            item.name,
            item.category,
            item.storage,
            aisleFor(item)
        ].join(" ").toLowerCase().includes(search)

    );

    if(categorySort)items=sortItemsByCategory(items);
    container.innerHTML = items.map((item,index) => `
        ${categoryGroupHeading(item,index,items,categorySort)}

        <div class="item-row">

            <div class="item-details">

                <button type="button" class="item-name item-detail-link" data-action="edit-item" data-id="${escapeHTML(item.id)}">${escapeHTML(item.name)}</button>

                <div class="item-meta">
                    ${!categorySort?escapeHTML(categoryLabel(item))+" · ":""}Store: ${escapeHTML(aisleFor(item))}
                </div>

                <div class="item-meta">
                    Home: ${escapeHTML(item.storage)}
                </div>

            </div>

            <button
                class="secondary-button"
                data-action="edit-item"
                data-id="${escapeHTML(item.id)}">
                Edit
            </button>

            <button
                class="secondary-button"
                data-action="add-shopping"
                data-id="${escapeHTML(item.id)}">
                + Shop
            </button>

            <button
                class="danger-button"
                data-action="delete-item"
                data-id="${escapeHTML(item.id)}">
                Delete
            </button>

        </div>

    `).join("") || `
        <p class="empty-state">
            No matching items.
        </p>
    `;

}


// ========================================
// EDIT EXISTING ITEM
// ========================================



// ========================================
// EDIT EXISTING ITEM
// ========================================


/* STORAGE LOCATION MANAGER */

/* BULK STORAGE REASSIGNMENT */

const bulkSelectedItems = new Set();

let cachedStorageLocations = [];

async function handleBulkStorageMove(event) {

    event.preventDefault();

    const destination =
        document.getElementById("bulk-storage-destination")
            .value;

    const selectedItems = appItems.filter(item =>
        bulkSelectedItems.has(item.id)
    );

    if (!selectedItems.length) return;

    const destinationName =
        destination || "Unassigned";

    const confirmed = confirm(
        `Move ${selectedItems.length} item(s) ` +
        `to "${destinationName}"?`
    );

    if (!confirmed) return;

    await new Promise((resolve, reject) => {

        const transaction = db.transaction(
            ["items"],
            "readwrite"
        );

        const itemStore =
            transaction.objectStore("items");

        const updatedAt = new Date().toISOString();

        selectedItems.forEach(item => {

            itemStore.put({
                ...item,
                storage: destination,
                updatedAt
            });

        });

        transaction.oncomplete = () => { window.cloudLocalChanged?.(); resolve(); };

        transaction.onerror = () =>
            reject(transaction.error);

        transaction.onabort = () =>
            reject(transaction.error ||
                new Error("Unable to move items."));

    });

    bulkSelectedItems.clear();

    await refreshApp();

    await renderStorageLocations();

    showScreen("storage-locations");

}

async function openBulkStorage() {

    bulkSelectedItems.clear();

    const locations = await getStorageLocationNames();

    document.getElementById("bulk-storage-source")
        .innerHTML = `
            <option value="all">All locations</option>
            <option value="unassigned">Unassigned</option>

            ${locations.map(location => `
                <option value="location:${escapeHTML(location)}">
                    ${escapeHTML(location)}
                </option>
            `).join("")}
        `;

    document.getElementById("bulk-storage-destination")
        .innerHTML = `
            <option value="">Unassigned</option>

            ${locations.map(location => `
                <option value="${escapeHTML(location)}">
                    ${escapeHTML(location)}
                </option>
            `).join("")}
        `;

    document.getElementById("bulk-storage-search")
        .value = "";

    renderBulkStorageItems();

    showScreen("bulk-storage");

}


function getBulkVisibleItems() {

    const source =
        document.getElementById("bulk-storage-source")
            .value;

    const search =
        document.getElementById("bulk-storage-search")
            .value.trim().toLowerCase();

    return sortItems(appItems).filter(item => {

        const storage = (item.storage || "").trim();

        const matchesLocation =
            source === "all" ||
            (source === "unassigned" && !storage) ||
            source === "location:" + storage;

        const matchesSearch = [
            item.name,
            item.category,
            storage
        ].join(" ").toLowerCase().includes(search);

        return matchesLocation && matchesSearch;

    });

}


function updateBulkSelectionCount() {

    const count = bulkSelectedItems.size;

    document.getElementById("bulk-selected-count")
        .textContent =
            `${count} ${count === 1 ? "item" : "items"} selected`;

    document.getElementById("bulk-move-button")
        .disabled = count === 0;

}


function renderBulkStorageItems() {

    const container =
        document.getElementById("bulk-storage-items");

    const items = getBulkVisibleItems();

    container.innerHTML = items.length
        ? items.map(item => `

            <label class="bulk-item-row">

                <input type="checkbox"
                    class="bulk-item-checkbox"
                    value="${escapeHTML(item.id)}"
                    ${bulkSelectedItems.has(item.id)
                        ? "checked" : ""}>

                <span class="item-details">

                    <span class="item-name">
                        ${escapeHTML(item.name)}
                    </span>

                    <span class="item-meta">
                        ${escapeHTML(
                            item.storage || "Unassigned"
                        )}
                    </span>

                </span>

            </label>

        `).join("")
        : `<p class="empty-state">
               No matching items.
           </p>`;

    updateBulkSelectionCount();

}




async function getStorageLocationNames() {

    const savedLocations =
        await getAllRecords("storageLocations");

    const names = new Set([
        ...savedLocations.map(location => location.name),
        ...appItems.map(item => item.storage)
    ].map(name => (name || "").trim()).filter(Boolean));

    cachedStorageLocations = [...names].sort(
        (a, b) => a.localeCompare(b)
    );

    return cachedStorageLocations;

}



async function handleAddStorageLocation(event) {

    event.preventDefault();

    const input =
        document.getElementById("new-storage-location-name");

    const name = input.value.trim();

    if (!name) return;

    const locations = await getStorageLocationNames();

    const duplicate = locations.some(location =>
        location.toLowerCase() === name.toLowerCase()
    );

    if (duplicate) {

        alert("That storage location already exists.");

        return;

    }

    await saveRecord("storageLocations", {

        name: name

    });

    input.value = "";

    await renderStorageLocations();

}

async function renameStorageLocation(oldName) {

    const response = prompt(
        "Enter the new storage location name:",
        oldName
    );

    if (response === null) return;

    const newName = response.trim();

    if (!newName || newName === oldName) return;

    const locations = await getStorageLocationNames();

    const duplicate = locations.some(location =>
        location !== oldName &&
        location.toLowerCase() === newName.toLowerCase()
    );

    if (duplicate) {

        alert("That storage location already exists.");

        return;

    }

    const savedLocations =
        await getAllRecords("storageLocations");

    const existingLocations = savedLocations.filter(
        location => location.name.trim() === oldName
    );

    const affectedItems = appItems.filter(
        item => (item.storage || "").trim() === oldName
    );

    await new Promise((resolve, reject) => {

        const transaction = db.transaction(
            ["items", "storageLocations"],
            "readwrite"
        );

        const itemStore =
            transaction.objectStore("items");

        const locationStore =
            transaction.objectStore("storageLocations");

        const updatedAt = new Date().toISOString();

        affectedItems.forEach(item => {

            itemStore.put({
                ...item,
                storage: newName,
                updatedAt
            });

        });

        locationStore.put({
            ...existingLocations[0],
            id: existingLocations[0]?.id || createId(),
            name: newName,
            updatedAt
        });

        existingLocations.slice(1).forEach(location => {

            locationStore.delete(location.id);

        });

        transaction.oncomplete = () => { window.cloudLocalChanged?.(); resolve(); };

        transaction.onerror = () =>
            reject(transaction.error);

        transaction.onabort = () =>
            reject(transaction.error ||
                new Error("Rename failed."));

    });

    await refreshApp();

    await renderStorageLocations();

}

async function removeStorageLocation(name) {

    const affectedItems = appItems.filter(
        item => (item.storage || "").trim() === name
    );

    const confirmed = confirm(
        `Remove "${name}"?\n\n` +
        `${affectedItems.length} assigned item(s) ` +
        `will be moved to Unassigned.\n\n` +
        `No items will be deleted.`
    );

    if (!confirmed) return;

    const savedLocations =
        await getAllRecords("storageLocations");

    const matchingLocations = savedLocations.filter(
        location => location.name.trim() === name
    );

    await new Promise((resolve, reject) => {

        const transaction = db.transaction(
            ["items", "storageLocations"],
            "readwrite"
        );

        const itemStore =
            transaction.objectStore("items");

        const locationStore =
            transaction.objectStore("storageLocations");

        const updatedAt = new Date().toISOString();

        affectedItems.forEach(item => {

            itemStore.put({
                ...item,
                storage: "",
                updatedAt
            });

        });

        matchingLocations.forEach(location => {

            locationStore.delete(location.id);

        });

        transaction.oncomplete = () => { window.cloudLocalChanged?.(); resolve(); };

        transaction.onerror = () =>
            reject(transaction.error);

        transaction.onabort = () =>
            reject(transaction.error ||
                new Error("Location removal failed."));

    });

    await refreshApp();

    await renderStorageLocations();

}

async function renderStorageLocations() {

    const container =
        document.getElementById("storage-location-list");

    const locations = await getStorageLocationNames();

    if (!locations.length) {

        container.innerHTML = `
            <p class="empty-state">
                No storage locations yet.
            </p>
        `;

        return;

    }

    container.innerHTML = locations.map(location => {

        const count = appItems.filter(item =>
            (item.storage || "").trim() === location
        ).length;

        return `
            <div class="storage-location-card">

                <div class="item-name">
                    ${escapeHTML(location)}
                </div>

                <p class="item-meta">
                    ${count} ${count === 1 ? "item" : "items"}
                </p>

                <div class="storage-location-actions">

                    <button type="button"
                        class="secondary-button"
                        data-action="view-storage"
                        data-location="${escapeHTML(location)}">
                        View Items
                    </button>

                    <button type="button"
                        class="secondary-button"
                        data-action="rename-storage"
                        data-location="${escapeHTML(location)}">
                        Rename
                    </button>

                    <button type="button"
                        class="danger-button"
                        data-action="remove-storage"
                        data-location="${escapeHTML(location)}">
                        Remove
                    </button>

                </div>

            </div>
        `;

    }).join("");

}



let editReturnScreen = "items";

async function editItem(itemId, freshnessOnly=false) {
    editReturnScreen = freshnessOnly ? activeScreen : activeScreen === "inventory" ? "inventory" : "items";

    const item = itemFor(itemId);

    if (!item) return;

    const savedLocations =
        await getAllRecords("storageLocations");

    const locations = [...new Set([
        ...savedLocations.map(location => location.name),
        ...appItems.map(item => item.storage)
    ].filter(Boolean))].sort(
        (a, b) => a.localeCompare(b)
    );

    const storageSelect =
        document.getElementById("edit-item-storage");

    storageSelect.innerHTML = `
        <option value="">Unassigned</option>

        ${locations.map(location => `
            <option value="${escapeHTML(location)}">
                ${escapeHTML(location)}
            </option>
        `).join("")}
    `;

    document.getElementById("edit-item-id")
        .value = item.id;

    document.getElementById("edit-item-name")
        .value = item.name;

    document.getElementById("edit-item-category")
        .value = item.category || "";
    populateCategoryPicker("edit",true);
    if(typeof barcodeEditorValue==="function"){
        document.getElementById("edit-barcodes").value=barcodeEditorValue(item);
        document.getElementById("edit-barcode-panel").open=false;
    }

    storageSelect.value = item.storage || "";

    document.getElementById("edit-new-storage")
        .value = "";

    document.getElementById("edit-item-aisle")
        .value = item.storeLocations?.[appStore?.id]
            ?.join(", ") || "";

    document.getElementById("edit-item-status")
        .value = inventoryFor(item.id)?.status
            || "unknown";

    document.getElementById("edit-item-shopping")
        .checked = appShoppingList.some(
            entry => entry.itemId === item.id
        );

    document.getElementById("edit-bag-size").value=bagSizeSetting(item);
    document.getElementById("edit-shopping-options").open=false;
    populateItemExtras(item);
    document.getElementById("edit-usage-type").value=item.usageType||"";
    document.getElementById("edit-equipment-specification").value=item.equipmentSpecification||"";
    document.getElementById("edit-equipment-options").open=false;
    document.getElementById("edit-delete-item").dataset.id=item.id;
    const statusControl=document.getElementById("edit-item-status");
    statusControl.disabled=false;
    delete statusControl.dataset.beforeZero;
    delete document.getElementById("edit-count").dataset.lastCount;
    updateQuantityForm("edit");
    populateFreshnessEditor(item,inventoryFor(item.id));
    if(freshnessOnly)document.getElementById("edit-freshness").open=true;
    renderAisleChoices(true);
    showScreen("edit-item");

}



// ========================================
// QUICK ADD
// ========================================

function syncEditQuantityStatus(wasUncounted=false){
    const count=document.getElementById("edit-count").value;
    const kind=document.getElementById("edit-count-kind").value;
    const status=document.getElementById("edit-item-status");
    const zero=count!==""&&Number(count)===0&&kind!=="spare";
    if(zero){
        if(!status.disabled)status.dataset.beforeZero=status.value;
        status.value="out";status.disabled=true;
    }else if(status.disabled){
        status.disabled=false;
        // A positive total after an Out/zero draft needs review, not a guessed Good/Low.
        status.value=count!==""&&Number(count)>0&&kind!=="spare"?"unknown":status.dataset.beforeZero||"out";
        delete status.dataset.beforeZero;
    }else if(wasUncounted&&count!==""&&Number(count)>0&&kind!=="spare"&&status.value==="out"){
        status.value="unknown";
    }
}
async function handleEditItem(event) {

    event.preventDefault();

    const itemId =
        document.getElementById("edit-item-id").value;

    const item = itemFor(itemId);

    if (!item) return;

    const name =
        document.getElementById("edit-item-name")
            .value.trim();

    let category;
    try{category=categoryFormValue("edit")||UNCATEGORIZED;}
    catch(e){alert(e.message);return;}

    const newStorage =
        document.getElementById("edit-new-storage")
            .value.trim();

    let storage = newStorage ||
        document.getElementById("edit-item-storage")
            .value;

    const aisle =
        document.getElementById("edit-item-aisle")
            .value.trim();

    const status =
        document.getElementById("edit-item-status")
            .value;

    const onShoppingList =
        document.getElementById("edit-item-shopping")
            .checked;

    if (!name) return;

    const duplicate = await findItemByName(name);

    if (duplicate && duplicate.id !== itemId) {

        alert("An item with that name already exists.");
        return;

    }

    const extras = readItemExtras();
    if (!extras) return;
    let barcodePatch={};
    if(typeof readBarcodeEditor==="function"){
        try{
            const barcodes=readBarcodeEditor("edit");
            const oldCodes=itemProductBarcodes(item);
            if(barcodes.length||oldCodes.length)barcodePatch={barcodes};
            if(barcodes.length)assertBarcodeOwnership({id:itemId,barcodes},await getAllRecords("items"));
        }catch(e){document.getElementById("edit-barcode-panel").open=true;alert(e.message);return;}
    }
    let fresh;
    const previousInventory=await getItemInventory(itemId);
    try{
        fresh=freshnessFormPatch(freshnessFormValues("edit"),{item,inventory:previousInventory||{},original:originalEditFreshness});
        if(staleFreshnessEdit(item,previousInventory,fresh.itemPatch,fresh.inventoryPatch,originalEditFreshnessItem,originalEditFreshnessInventory))throw Error("Dates changed since this item was opened. Cancel and reopen it before editing.");
    }
    catch(e){document.getElementById("edit-freshness").open=true;alert(e.message);return;}

    // SAVE STORAGE LOCATION

    if (storage) {

        const locations =
            await getAllRecords("storageLocations");

        const existingLocation = locations.find(
            location =>
                location.name.toLowerCase() ===
                storage.toLowerCase()
        );

        if (existingLocation) {

            storage = existingLocation.name;

        } else {

            await saveRecord("storageLocations", {
                name: storage
            });

        }

    }

    // SAVE ITEM DETAILS

    const storeLocations = {
        ...item.storeLocations
    };

    if (appStore?.id) {

        storeLocations[appStore.id] = aisle
            .split(",")
            .map(value => value.trim())
            .filter(Boolean);

    }

    await saveRecord("items", {

        ...item,
        name: name,
        category: category,
        storage: storage,
        ...extras,
        usageType:document.getElementById("edit-usage-type").value,
        equipmentSpecification:document.getElementById("edit-equipment-specification").value.trim(),
        ...barcodePatch,
        ...fresh.itemPatch,
        shoppingBagSize: BAG_SIZES.includes(document.getElementById("edit-bag-size").value)?document.getElementById("edit-bag-size").value:"auto",
        storeLocations: storeLocations

    },{rememberCategory:customCategoryToRemember(category),rememberUnit:customUnitToRemember(extras.quantityTracking.unit)});

    // SAVE INVENTORY STATUS

    const previousStatus =
        previousInventory?.status || "unknown";

    if (status !== previousStatus || Object.keys(fresh.inventoryPatch).length) {
        const current=await getItemInventory(itemId);
        await saveRecord("inventory",{...current,id:current?.id||itemId,itemId,status,
            ...(status!==previousStatus?{lastChecked:new Date().toISOString()}:{}),...fresh.inventoryPatch});
    }

    // UPDATE SHOPPING LIST

    const existingShopping = appShoppingList.find(
        entry => entry.itemId === itemId
    );

    if (onShoppingList && !existingShopping) {

        await addToShoppingList(itemId);

    } else if (!onShoppingList && existingShopping) {

        await deleteRecord(
            "shoppingList",
            existingShopping.id
        );

    }

    await refreshApp();

    if (event.submitter?.value === 'recipe') openItemRecipePicker(itemId, editReturnScreen);
    else showScreen(editReturnScreen);

}


function quickAddStockStatus(destination,choice,prior) {
    if(["good","low","out","unknown"].includes(choice))return choice;
    return destination==="inventory"?"good":prior?.status||"unknown";
}

async function handleQuickAdd(event) {

    event.preventDefault();

    const name =
        document.getElementById("item-name")
            .value.trim();

    let category;
    try{category=categoryFormValue("add");}
    catch(e){alert(e.message);return;}

    const newStorage =
        document.getElementById("add-new-storage")
            .value.trim();

    let storage = newStorage ||
        document.getElementById("add-item-storage")
            .value;

    const aisle =
        document.getElementById("item-aisle")
            .value.trim();

    const destination =
        document.getElementById("add-destination")
            .value;

    if (!name) return;
    const extras = readItemExtras('add');
    if (!extras) return;
    const existing = await findItemByName(name);
    let newBarcodes=[];
    if(typeof readBarcodeEditor==="function"){
        try{
            newBarcodes=readBarcodeEditor("add");
            if(newBarcodes.length)assertBarcodeOwnership({id:existing?.id,barcodes:newBarcodes},await getAllRecords("items"));
        }catch(e){document.getElementById("add-barcode-panel").open=true;alert(e.message);return;}
    }
    const priorInventory=existing?await getItemInventory(existing.id):null;
    const stockChoice=document.getElementById("add-stock-status")?.value||"default";
    const stockExplicit=["good","low","out","unknown"].includes(stockChoice);
    let stockStatus=quickAddStockStatus(destination,stockChoice,priorInventory);
    let fresh;
    try{fresh=freshnessFormPatch(freshnessFormValues("add"),{item:existing||{},inventory:priorInventory||{},quick:true,includeDates:destination==="inventory"});}
    catch(e){document.getElementById("add-freshness").open=true;alert(e.message);return;}
    if(existing&&destination==="inventory"&&Object.keys(fresh.inventoryPatch).length&&priorInventory?.status!=="out"&&priorInventory&&!confirm("Add these dates to the current stock? The earlier known dates will be retained until you review the item."))return;
    // Blank optional fields must not erase an existing item's saved details.
    const extraPatch = {...fresh.itemPatch};
    const use=document.getElementById("add-usage-type")?.value;
    const spec=document.getElementById("add-equipment-specification")?.value?.trim();
    if(["ingredient","reusable","consumable"].includes(use))extraPatch.usageType=use;
    if(spec)extraPatch.equipmentSpecification=spec;
    if(newBarcodes.length){
        const oldCodes=itemProductBarcodes(existing);
        if(newBarcodes.some(code=>!oldCodes.some(old=>barcodeKey(old)===barcodeKey(code))))extraPatch.barcodes=mergeProductBarcodes(oldCodes,newBarcodes);
    }
    const bagSize=document.getElementById("add-bag-size").value;
    if(BAG_SIZES.includes(bagSize)&&bagSize!=="auto")extraPatch.shoppingBagSize=bagSize;
    const unitTouched=document.getElementById("add-unit")?.dataset?.userEdited==="true";
    const kindTouched=document.getElementById("add-count-kind")?.dataset?.userEdited==="true";
    if(!existing&&!extras.quantityTracking.unit&&!unitTouched)extras.quantityTracking.unit=allowedQuantitySuggestion({name,category});
    const qtyPatch=quickQuantityPatch(extras,existing,unitTouched,kindTouched);
    if(qtyPatch)extraPatch.quantityTracking=qtyPatch;
    const restocked=existing&&qtyPatch?.kind!=="spare"&&qtyPatch?.count>0&&extras.quantityTracking.count!==null&&(hasZeroTotal(existing)||existing.quantityTracking?.count==null&&priorInventory?.status==="out");
    if(restocked&&!stockExplicit)stockStatus="unknown";
    if (extras.cookingMethods.length) extraPatch.cookingMethods = extras.cookingMethods;
    if (existing && Object.keys(extraPatch).length && !confirm('This item already exists. Update its entered quantity, freshness guidance, shopping options, barcode links or cooking information?')) return;

    if (storage) {

        const locations = await getStorageLocationNames();

        const existingLocation = locations.find(
            location =>
                location.toLowerCase() ===
                storage.toLowerCase()
        );

        if (existingLocation) {

            storage = existingLocation;

        } else {

            await saveRecord("storageLocations", {
                name: storage
            });

        }

    }

    let item = existing;

    if (!item) {

        item = await saveRecord("items", {

            name: name,
            category: category || "Uncategorized",
            storage: storage,
            notes: "",
            ...extraPatch,
            trackInventory: true,
            restock: true,

            storeLocations: {
                [appStore.id]: aisle
                    ? aisle.split(",")
                        .map(value => value.trim())
                        .filter(Boolean)
                    : []
            }

        },{rememberCategory:customCategoryToRemember(category),rememberUnit:customUnitToRemember(extraPatch.quantityTracking?.unit)});

        await saveRecord("inventory", {

            id: item.id,
            itemId: item.id,
            status: "unknown"

        });

    } else if (aisle || category || storage || Object.keys(extraPatch).length) {

        const storeLocations = {
            ...item.storeLocations
        };

        if (aisle) {

            storeLocations[appStore.id] = aisle
                .split(",")
                .map(value => value.trim())
                .filter(Boolean);

        }

        item = await saveRecord("items", {

            ...item,
            ...extraPatch,

            category: category || item.category,
            storage: storage || item.storage,
            storeLocations: storeLocations

        },{rememberCategory:customCategoryToRemember(category||item.category),rememberUnit:customUnitToRemember(extraPatch.quantityTracking?.unit)});

    }

    if (destination === "shopping") {

        await addToShoppingList(item.id);

    }

    if (destination === "inventory") {

        const current=await getItemInventory(item.id);
        // Adding stock to an Out item starts a new date record; otherwise retain the oldest known dates.
        const addingStock=stockStatus==="good"||stockStatus==="low";
        const reset=addingStock&&priorInventory?.status==="out"?{receivedDate:"",purchaseDate:"",openedDate:"",expirationDate:"",source:"",freshnessNeedsReview:false}:{};
        const mixed=addingStock&&priorInventory?.status!=="out"&&!!priorInventory&&(freshnessTracked(item,priorInventory)||Object.keys(fresh.inventoryPatch).length>0);
        const dates=mixed?oldestStockPatch(fresh.inventoryPatch,priorInventory):fresh.inventoryPatch;
        await saveRecord("inventory",{...current,id:current?.id||item.id,itemId:item.id,status:stockStatus,lastChecked:new Date().toISOString(),...reset,...dates,...(mixed?{freshnessNeedsReview:true}:{})});

    } else if(stockExplicit||restocked) {
        const current=await getItemInventory(item.id);
        await saveRecord("inventory",{...current,id:current?.id||item.id,itemId:item.id,status:stockStatus,lastChecked:new Date().toISOString()});
    }

    event.target.reset();
    resetQuickQuantityControls();
    populateCategoryPicker("add",true);
    syncFreshnessAddDestination();updateFreshnessGuide("add");
    document.getElementById("quick-cooking-methods").replaceChildren();
    event.target.querySelectorAll("details").forEach(d=>d.open=false);

    await refreshApp();

    const next = destination === "database" ? "items" : destination;
    if (event.submitter?.value === "recipe") openItemRecipePicker(item.id, next);
    else showScreen(next);

}



// ========================================
// RECIPES
// ========================================

// ========================================
// ACTION HANDLER
// ========================================

function recipesUsingItem(recipes,id){
    return recipes.filter(recipe=>(recipe.ingredients||[]).some(ingredient=>ingredientIds(ingredient).includes(id))||(recipe.equipmentRequirements||[]).some(group=>group?.options?.some(option=>option?.itemId===id)));
}
function deleteRecipeWarning(recipes){
    return "This item is used in the following recipes:\n\n"+recipes.map(recipe=>recipe.name).join("\n")+"\n\nDeletion is blocked to protect your recipes.";
}
// Recheck references and remove the latest related records under one lock.
function deleteItemSafely(id,removeHistory){
    return new Promise((resolve,reject)=>{
        const tx=db.transaction(["items","recipes","inventory","shoppingList","purchaseHistory"],"readwrite");
        const itemStore=tx.objectStore("items");
        const recipes=tx.objectStore("recipes").getAll(),item=itemStore.get(id);
        let pending=2,removed=false,blocked=[],failure;
        const apply=()=>{
            if(--pending)return;
            try{
                blocked=recipesUsingItem(recipes.result,id);
                if(blocked.length||!item.result)return;
                for(const name of ["inventory","shoppingList",...(removeHistory?["purchaseHistory"]:[])]){
                    const store=tx.objectStore(name),req=store.getAll();
                    req.onsuccess=()=>{for(const row of req.result)if(row.itemId===id)store.delete(row.id);};
                }
                itemStore.delete(id);removed=true;
            }catch(e){failure=e;tx.abort();}
        };
        recipes.onsuccess=apply;item.onsuccess=apply;
        tx.oncomplete=()=>{if(removed)window.cloudLocalChanged?.();resolve({removed,blocked});};
        tx.onerror=()=>reject(failure||tx.error);
        tx.onabort=()=>reject(failure||tx.error||Error("Deletion failed."));
    });
}

function setupActions() {

    document.addEventListener(
        "click",
        async event => {

            const button =
                event.target.closest("button[data-action]");

            if (!button || button.disabled) return;

            const action = button.dataset.action;
            const id = button.dataset.id;
            if(action==="shopping-note"){
                try{await openShoppingNote(id);}catch(error){console.error(error);alert("Unable to open the shopping note.");}
                return;
            }
            if(action==="shopping-quantity"){
                const delta=Number(button.dataset.delta);
                try{updateShoppingQuantityDisplay(await changeShoppingQuantity(id,delta));}
                catch(error){console.error(error);alert(error.message||"Unable to save purchase quantity.");await refreshApp();}
                return;
            }

            button.disabled = true;

            try {

                switch (action) {

case "remove-storage":

    await removeStorageLocation(
        button.dataset.location
    );

    break;


case "rename-storage":

    await renameStorageLocation(
        button.dataset.location
    );

    break;


case "view-storage": {

    const location = button.dataset.location;

    document.getElementById("inventory-search")
        .value = "";

    document.getElementById("inventory-status-filter")
        .value = "all";
    document.getElementById("inventory-category-filter").value = "all";

    document.getElementById("inventory-sort")
        .value = "name";

    renderInventory();

    document.getElementById("inventory-location-filter")
        .value = location;

    renderInventory();

    showScreen("inventory");

    break;

}


                    case "inventory-status":

                        await setInventoryStatus(
                            id,
                            button.dataset.status
                        );

                        break;



case "toggle-shopping": {

    const existing = appShoppingList.find(
        entry => entry.itemId === id
    );

    if (existing) {

        await deleteRecord(
            "shoppingList",
            existing.id
        );

    } else {

        await addToShoppingList(id);

    }

    break;

}


case "add-recipe-shopping":

    // Stale or rapidly tapped recipe buttons are safe even before the UI refreshes.
    await addToShoppingList(id,{preserveExisting:true});
    break;

case "add-shopping":

    await addToShoppingList(id);

    alert("Added to shopping list.");

    break;



                    case "remove-shopping":

                        await deleteRecord(
                            "shoppingList",
                            id
                        );

                        break;

case "delete-item": {
    const item=itemFor(id);
    if(!item)break;
    const usedInRecipes=recipesUsingItem(await getAllRecords("recipes"),id);
    if(usedInRecipes.length){alert(deleteRecipeWarning(usedInRecipes));break;}
    const confirmed=confirm(
        `Permanently delete "${item.name}"?\n\n`+
        "This will remove it from your item database, inventory and shopping list."
    );
    if(!confirmed)break;
    const purchases=await getAllRecords("purchaseHistory");
    const removeHistory=purchases.some(entry=>entry.itemId===id)&&confirm(
        "Would you also like to delete the purchase history for this item? Choose OK for accidental or test purchases."
    );
    const result=await deleteItemSafely(id,removeHistory);
    if(result.blocked.length){alert(deleteRecipeWarning(result.blocked));break;}
    if(activeScreen==="edit-item"&&document.getElementById("edit-item-id").value===id){
        await refreshApp();showScreen(editReturnScreen);return;
    }
    break;
}
                    case "edit-freshness":
                        await editItem(id,true);
                        break;

                    case "edit-item":

                        await editItem(id);

                        break;


                    case "finish-shopping":

                        await finishShopping();

                        return;


                    case "add-leftover":
                        openLeftoverEditor();
                        return;
                    case "edit-leftover":
                        openLeftoverEditor({id});
                        return;

                    case "finish-leftover": {

                        const leftover =
                            appLeftovers.find(
                                item => item.id === id
                            );

                        if (leftover && confirm(
                            "Remove this leftover from active inventory?"
                        )) {

                            await saveRecord("leftovers", {
                                ...leftover,
                                status: "out"
                            });

                        }

                        break;

                    }


                    case "shop-recipe":
                        await shopRecipe(id);
                        break;
                    case "new-recipe":
                        openRecipeEditor();
                        break;
                    case "edit-recipe":
                        openRecipeEditor(id);
                        break;
                    case "delete-recipe":
                        await removeRecipe(id);
                        break;
                    case "quantity-adjust":
                        await adjustItemQuantity(id, Number(button.dataset.delta));
                        break;
                    case "quantity-set":
                        await setItemQuantity(id);
                        break;
                    case "cancel-item-edit":
                        showScreen(editReturnScreen);
                        break;

                }

                await refreshApp();

            } catch (error) {

                console.error(error);

                alert(
                    "Something went wrong. " +
                    "Your previous saved data should still be available."
                );

            } finally {

                button.disabled = false;

            }

        }
    );


    document.addEventListener(
        "change",
        async event => {

            const checkbox = event.target;

            if (
                checkbox.dataset.action !==
                "check-shopping"
            ) return;

            const entry = appShoppingList.find(
                item => item.id === checkbox.dataset.id
            );

            if (!entry) return;

            try {

                const checked=checkbox.checked;
                await mutateShoppingEntry(entry.id,current=>current.checked===checked?null:{checked});
                await refreshApp();

            } catch (error) {

                console.error(error);

                checkbox.checked = entry.checked;

                alert("Unable to save this change.");

            }

        }
    );

}


// ========================================
// START APPLICATION
// ========================================

async function initializeApp() {

    try {

        await initializeDatabase();

        await refreshApp();

        setupNavigation();

        setupActions();
        setupAisleDirectory();
        setupShoppingTrip();
        setupShoppingShare();
        setupCategoryControls();
        setupQuantityControls();
        setupCategoryManager();
        setupUnitManager();
        setupShoppingNotes();

        updateConnectionStatus();

        window.addEventListener(
            "online",
            updateConnectionStatus
        );

        window.addEventListener(
            "offline",
            updateConnectionStatus
        );


document.getElementById("inventory-search")
    .addEventListener("input", renderInventory);

document.getElementById("item-search").addEventListener("input", renderItems);
setupRecipeEditor();

/* INVENTORY FILTER EVENTS */

[
    "inventory-location-filter",
    "inventory-status-filter",
    "inventory-sort"
].forEach(id => {

    document.getElementById(id)
        .addEventListener("change", renderInventory);

});

document.getElementById("clear-inventory-filters")
    .addEventListener("click", () => {

        document.getElementById("inventory-search")
            .value = "";

        document.getElementById("inventory-location-filter")
            .value = "all";

        document.getElementById("inventory-status-filter")
            .value = "all";
        document.getElementById("inventory-category-filter").value = "all";

        document.getElementById("inventory-sort")
            .value = "name";

        renderInventory();

    });


document.getElementById("add-item-form")
    .addEventListener("submit", async event => {

        event.preventDefault();
        const buttons = [...event.currentTarget.querySelectorAll('button[type="submit"]')];
        if (buttons.some(b=>b.disabled)) return;
        buttons.forEach(b=>b.disabled=true);
        try {

            await handleQuickAdd(event);

        } catch (error) {

            console.error(error);

            alert(error?.message || "Unable to save the item.");

        } finally { buttons.forEach(b=>b.disabled=false); }

    });

document.getElementById("edit-item-form")
    .addEventListener("submit", async event => {

        event.preventDefault();
        const buttons = [...event.currentTarget.querySelectorAll('button[type="submit"], #edit-delete-item')];
        if (buttons.some(b=>b.disabled)) return;
        buttons.forEach(b=>b.disabled=true);
        try {

            await handleEditItem(event);

        } catch (error) {

            console.error(error);

            alert(error?.message || "Unable to save changes.");

        } finally { buttons.forEach(b=>b.disabled=false); }

    });



document.getElementById("add-storage-location-form")
    .addEventListener("submit", async event => {

        try {

            await handleAddStorageLocation(event);

        } catch (error) {

            console.error(error);

            alert("Unable to save the storage location.");

        }

    });


/* BULK STORAGE EVENTS */

document.getElementById("bulk-storage-source")
    .addEventListener("change", renderBulkStorageItems);

document.getElementById("bulk-storage-search")
    .addEventListener("input", renderBulkStorageItems);

document.getElementById("bulk-storage-items")
    .addEventListener("change", event => {

        if (!event.target.matches(".bulk-item-checkbox")) {
            return;
        }

        const itemId = event.target.value;

        if (event.target.checked) {

            bulkSelectedItems.add(itemId);

        } else {

            bulkSelectedItems.delete(itemId);

        }

        updateBulkSelectionCount();

    });

document.getElementById("bulk-select-all")
    .addEventListener("click", () => {

        getBulkVisibleItems().forEach(item => {

            bulkSelectedItems.add(item.id);

        });

        renderBulkStorageItems();

    });

document.getElementById("bulk-deselect-all")
    .addEventListener("click", () => {

        bulkSelectedItems.clear();

        renderBulkStorageItems();

    });

document.getElementById("bulk-storage-form")
    .addEventListener("submit", async event => {

        try {

            await handleBulkStorageMove(event);

        } catch (error) {

            console.error(error);

            alert("Unable to move selected items.");

        }

    });

setupLeftovers();
setupFreshness();
showScreen("home");

console.log("Home Shopping App is ready.");
window.dispatchEvent(new Event("home-shopping-ready"));



    } catch (error) {

        console.error(error);

        document.getElementById("connection-status")
            .textContent = "Database unavailable";

        alert(
            "The app could not start. " +
            "Check that all project files are saved correctly."
        );

    }

}


document.addEventListener(
    "DOMContentLoaded",
    initializeApp
);


// ========================================
// REGISTER OFFLINE SERVICE WORKER
// ========================================

if ("serviceWorker" in navigator) {

    window.addEventListener("load", async () => {

        try {

            const registration =
                await navigator.serviceWorker.register(
                    "./service-worker.js",
                    {
                        updateViaCache: "none"
                    }
                );

            await navigator.serviceWorker.ready;

            console.log(
                "Offline support registered.",
                registration.scope
            );

        } catch (error) {

            console.error(
                "Offline support could not start:",
                error
            );

        }

    });

}


// ========================================
// BACKUP AND RESTORE INTERFACE
// ========================================

document.addEventListener("DOMContentLoaded", () => {
    const exportButton =
        document.getElementById("export-backup");

    const restoreButton =
        document.getElementById("restore-backup");

    const fileInput =
        document.getElementById("import-backup-file");

    const status =
        document.getElementById("backup-status");


    // DOWNLOAD BACKUP

    exportButton.addEventListener("click", async () => {

        exportButton.disabled = true;

        status.className = "muted";
        status.textContent = "Preparing your backup...";

        try {

            await downloadDatabaseBackup();

            status.className = "success-text";

            status.textContent =
                "Backup download started. " +
                "Keep the file somewhere safe.";

        } catch (error) {

            console.error(error);

            status.className = "danger-text";

            status.textContent =
                "Unable to create backup: " +
                error.message;

        } finally {

            exportButton.disabled = false;

        }

    });


    // ENABLE RESTORE WHEN FILE IS SELECTED

    fileInput.addEventListener("change", () => {

        restoreButton.disabled =
            fileInput.files.length === 0;

        status.textContent = "";

    });


    // RESTORE BACKUP

    restoreButton.addEventListener("click", async () => {

        const file = fileInput.files[0];

        if (!file) return;

        const confirmed = confirm(

            "Restore this backup?\n\n" +

            "This will replace your current inventory, " +
            "shopping lists, recipes and other app data.\n\n" +

            "Make sure you have backed up your current " +
            "data first."

        );

        if (!confirmed) return;
        if (window.beginCloudBackupRestore && !await window.beginCloudBackupRestore()) { alert("Cloud sync is busy. Please try again shortly."); return; }

        restoreButton.disabled = true;
        exportButton.disabled = true;
        fileInput.disabled = true;

        status.className = "muted";

        status.textContent = "Restoring your data...";

        try {

            const contents = await file.text();

            const backup = JSON.parse(contents);

            // A file restore may contain an older snapshot. Never treat it as a linked cloud revision.
            if (typeof forgetCloudLink === "function") forgetCloudLink();
            await restoreDatabaseBackup(backup);

            await refreshApp();

            fileInput.value = "";

            status.className = "success-text";

            status.textContent =
                "Backup restored successfully!";

        } catch (error) {

            console.error(error);

            status.className = "danger-text";

            status.textContent =
                "Unable to complete restore: " +
                error.message;

        } finally {

            window.endCloudBackupRestore?.();
            exportButton.disabled = false;

            fileInput.disabled = false;

            restoreButton.disabled =
                fileInput.files.length === 0;

        }

    });

});

