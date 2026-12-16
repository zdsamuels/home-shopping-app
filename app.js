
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

    return appInventory.find(
        record => record.itemId === itemId
    );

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

}




async function refreshApp() {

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
    renderItems();
    renderRecipes();
    renderAisleChoices();

}



// ========================================
// NAVIGATION
// ========================================

function showScreen(name) {

    const destination =
        document.getElementById(`${name}-screen`);

    if (!destination) return;

    activeScreen = name;
    if (name === "aisles") renderAisleManager();

    document.querySelectorAll(".screen")
        .forEach(screen => {
            screen.hidden = true;
        });

    destination.hidden = false;

    document.querySelectorAll(".bottom-nav button")
        .forEach(button => {

            if (button.dataset.screen === name) {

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

    const leftovers = appLeftovers.filter(
        item => item.status !== "out"
    );

    const today = localDate();

    if (!leftovers.length) {

        container.innerHTML = `
            <p class="muted">
                No active leftovers.
            </p>
        `;

        return;

    }

    const sorted = [...leftovers].sort(
        (a, b) =>
            (a.useByDate || "9999")
                .localeCompare(b.useByDate || "9999")
    );

    container.innerHTML = sorted.map(item => {

        const expired =
            item.useByDate &&
            item.useByDate < today;

        return `
            <div class="freshness-card
                ${expired ? "danger" : "warning"}">

                <strong>
                    ${escapeHTML(item.name)}
                </strong>

                <p>
                    ${escapeHTML(item.quantity)}
                    ${escapeHTML(item.unit === "container" && Number(item.quantity) !== 1 ? "containers" : item.unit)}
                    · ${escapeHTML(item.storage)}
                </p>

                <p>
                    Prepared / received:
                    ${formatDate(item.receivedDate)}
                </p>

                <p>
                    ${expired
                        ? "Past use-by date. Do not assume safe."
                        : item.useByDate ? "Use by: " + formatDate(item.useByDate)
                        : "Use-by date not set."}
                </p>

                <button type="button" class="secondary-button"
                    data-action="edit-leftover"
                    data-id="${escapeHTML(item.id)}">Edit</button>
                <button
                    class="secondary-button"
                    data-action="finish-leftover"
                    data-id="${escapeHTML(item.id)}">
                    Finished / Discarded
                </button>

            </div>
        `;

    }).join("");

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
            && matchesStatus;

    });

    if (sortMethod === "location") {

        items.sort((a, b) =>
            (a.storage || "").localeCompare(b.storage || "")
            || a.name.localeCompare(b.name)
        );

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

    container.innerHTML = items.map(item => {

        const inventory = inventoryFor(item.id);

        const status =
            inventory?.status || "unknown";

        const onShoppingList = appShoppingList.some(
            entry => entry.itemId === item.id
        );

        return `
            <div class="item-row">

                <div class="item-details">

                    <button type="button" class="item-name item-detail-link" data-action="edit-item" data-id="${escapeHTML(item.id)}">${escapeHTML(item.name)}</button>
                    ${renderQuantity(item)}

                    <div class="item-meta">
                        ${escapeHTML(item.storage)}
                        · ${escapeHTML(aisleFor(item))}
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

async function addToShoppingList(itemId) {

    const existing = appShoppingList.find(
        entry => entry.itemId === itemId
    );

    if (existing) {

        if (existing.checked) {

            await saveRecord("shoppingList", {
                ...existing,
                checked: false
            });

        }

        return;

    }

    await saveRecord("shoppingList", {

        itemId: itemId,
        quantity: 1,
        checked: false,
        addedDate: localDate()

    });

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
function renderAisleChoices() {
    const rows = knownAisles();
    fillAisleSelect("add-aisle-picker",rows,"Choose aisle…");
    fillAisleSelect("edit-aisle-picker",rows,"Choose aisle…");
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
    for (const [selectId,inputId] of [["add-aisle-picker","item-aisle"],["edit-aisle-picker","edit-item-aisle"]]) {
        const select=document.getElementById(selectId);
        select.addEventListener("change",()=>{
            if (!select.value) return;
            // One tap for the usual single aisle; the text field remains editable for multiple aisles.
            document.getElementById(inputId).value=select.value;
            select.value="";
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

function aisleSortValue(aisle) {

    const order = appStore?.aisleOrder || [];

    const index = order.indexOf(aisle);

    return index === -1 ? 999 : index;

}


function renderShoppingList() {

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

    appShoppingList.forEach(entry => {

        const item = itemFor(entry.itemId);

        if (!item) return;

        const aisle =
            item.storeLocations?.[appStore?.id]?.[0]
            || "Unassigned";

        if (!groups[aisle]) {
            groups[aisle] = [];
        }

        groups[aisle].push({ entry, item });

    });

    const aisles = Object.keys(groups).sort(
        (a, b) =>
            aisleSortValue(a) - aisleSortValue(b) ||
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
                    ${/^\d+$/.test(aisle)
                        ? "Aisle " + aisle
                        : escapeHTML(aisle)}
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

                        ${entry.quantity > 1
                            ? " × " + entry.quantity
                            : ""}

                    </label>

                    <button
                        class="secondary-button"
                        data-action="remove-shopping"
                        data-id="${escapeHTML(entry.id)}"
                        aria-label="Remove
                            ${escapeHTML(item.name)}">
                        Remove
                    </button>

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
            Finish Shopping
        </button>
    `;

    container.innerHTML = html;

}


// ========================================
// FINISH SHOPPING
// ========================================

async function finishShopping() {

    const purchased = appShoppingList.filter(
        entry => entry.checked
    );

    if (!purchased.length) return;

    const confirmed = confirm(
        `Confirm purchase of ${purchased.length} items?`
    );

    if (!confirmed) return;

    const today = localDate();

    await new Promise((resolve, reject) => {

        const transaction = db.transaction(
            ["inventory", "purchaseHistory", "shoppingList"],
            "readwrite"
        );

        try {

            purchased.forEach(entry => {

                const item = itemFor(entry.itemId);

                if (!item) return;

                if (item.trackInventory !== false) {

                    const previous =
                        inventoryFor(item.id);

                    transaction.objectStore("inventory")
                        .put({
                            ...previous,
                            id: previous?.id || item.id,
                            itemId: item.id,
                            status: "good",
                            purchaseDate: today,
                            receivedDate: today,
                            openedDate: "",
                            expirationDate: "",
                            source: "Purchased",
                            lastChecked:
                                new Date().toISOString()
                        });

                }

                transaction.objectStore("purchaseHistory")
                    .put({
                        id: createId(),
                        itemId: item.id,
                        name: item.name,
                        storeId: appStore.id,
                        quantity: entry.quantity,
                        purchaseDate: today
                    });

                transaction.objectStore("shoppingList")
                    .delete(entry.id);

            });

        } catch (error) {

            transaction.abort();

        }

        transaction.oncomplete = () => { window.cloudLocalChanged?.(); resolve(); };

        transaction.onerror = () =>
            reject(transaction.error);

        transaction.onabort = () =>
            reject(transaction.error ||
                new Error("Purchase could not be saved."));

    });

    await refreshApp();

    alert("Shopping trip saved!");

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

    const items = sortItems(appItems).filter(item =>

        [
            item.name,
            item.category,
            item.storage,
            aisleFor(item)
        ].join(" ").toLowerCase().includes(search)

    );

    container.innerHTML = items.map(item => `

        <div class="item-row">

            <div class="item-details">

                <button type="button" class="item-name item-detail-link" data-action="edit-item" data-id="${escapeHTML(item.id)}">${escapeHTML(item.name)}</button>

                <div class="item-meta">
                    Store: ${escapeHTML(aisleFor(item))}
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

async function editItem(itemId) {
    editReturnScreen = activeScreen === "inventory" ? "inventory" : "items";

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

    populateItemExtras(item);
    renderAisleChoices();
    showScreen("edit-item");

}



// ========================================
// QUICK ADD
// ========================================

async function handleEditItem(event) {

    event.preventDefault();

    const itemId =
        document.getElementById("edit-item-id").value;

    const item = itemFor(itemId);

    if (!item) return;

    const name =
        document.getElementById("edit-item-name")
            .value.trim();

    const category =
        document.getElementById("edit-item-category")
            .value.trim() || "Uncategorized";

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
        storeLocations: storeLocations

    });

    // SAVE INVENTORY STATUS

    const previousStatus =
        inventoryFor(itemId)?.status || "unknown";

    if (status !== previousStatus) {

        await setInventoryStatus(itemId, status);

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


async function handleQuickAdd(event) {

    event.preventDefault();

    const name =
        document.getElementById("item-name")
            .value.trim();

    const category =
        document.getElementById("add-item-category")
            .value.trim();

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
    // Blank optional fields must not erase an existing item's saved details.
    const extraPatch = {};
    if (extras.quantityTracking.count !== null || extras.quantityTracking.unit) extraPatch.quantityTracking = extras.quantityTracking;
    if (extras.cookingMethods.length) extraPatch.cookingMethods = extras.cookingMethods;
    if (existing && Object.keys(extraPatch).length && !confirm('This item already exists. Update its entered quantity or cooking information?')) return;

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

        });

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

        });

    }

    if (destination === "shopping") {

        await addToShoppingList(item.id);

    } else if (destination === "inventory") {

        await setInventoryStatus(
            item.id,
            "good"
        );

    }

    event.target.reset();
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

function setupActions() {

    document.addEventListener(
        "click",
        async event => {

            const button =
                event.target.closest("button[data-action]");

            if (!button || button.disabled) return;

            const action = button.dataset.action;
            const id = button.dataset.id;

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

    const item = itemFor(id);

    if (!item) break;

    const usedInRecipes = appRecipes.filter(recipe =>
        (recipe.ingredients || []).some(ingredient => ingredientIds(ingredient).includes(id))
    );

    if (usedInRecipes.length > 0) {
        alert(
            "This item is used in the following recipes:\n\n" +
            usedInRecipes.map(recipe => recipe.name).join("\n") +
            "\n\nDeletion is blocked to protect your recipes."
        );
        break;
    }

    const confirmed = confirm(
        `Permanently delete "${item.name}"?\n\n` +
        "This will remove it from your item database, " +
        "inventory and shopping list."
    );

    if (!confirmed) break;

    const purchases = await getAllRecords("purchaseHistory");
    const inventory = await getAllRecords("inventory");
    const shopping = await getAllRecords("shoppingList");

    const relatedPurchases = purchases.filter(
        entry => entry.itemId === id
    );

    const removeHistory = relatedPurchases.length > 0 &&
        confirm(
            "Would you also like to delete the purchase history " +
            "for this item? Choose OK for accidental or test purchases."
        );

    await new Promise((resolve, reject) => {

        const transaction = db.transaction(
            [
                "items",
                "inventory",
                "shoppingList",
                "purchaseHistory"
            ],
            "readwrite"
        );

        inventory.filter(entry => entry.itemId === id)
            .forEach(entry => {
                transaction.objectStore("inventory")
                    .delete(entry.id);
            });

        shopping.filter(entry => entry.itemId === id)
            .forEach(entry => {
                transaction.objectStore("shoppingList")
                    .delete(entry.id);
            });

        if (removeHistory) {
            relatedPurchases.forEach(entry => {
                transaction.objectStore("purchaseHistory")
                    .delete(entry.id);
            });
        }

        transaction.objectStore("items").delete(id);

        transaction.oncomplete = () => { window.cloudLocalChanged?.(); resolve(); };

        transaction.onerror = () =>
            reject(transaction.error);

        transaction.onabort = () =>
            reject(transaction.error ||
                new Error("Deletion failed."));

    });

    break;
}
                    case "edit-item":

                        await editItem(id);

                        break;


                    case "finish-shopping":

                        await finishShopping();

                        break;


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

                await saveRecord("shoppingList", {

                    ...entry,

                    checked: checkbox.checked

                });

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

            alert("Unable to save the item.");

        } finally { buttons.forEach(b=>b.disabled=false); }

    });

document.getElementById("edit-item-form")
    .addEventListener("submit", async event => {

        event.preventDefault();
        const buttons = [...event.currentTarget.querySelectorAll('button[type="submit"]')];
        if (buttons.some(b=>b.disabled)) return;
        buttons.forEach(b=>b.disabled=true);
        try {

            await handleEditItem(event);

        } catch (error) {

            console.error(error);

            alert("Unable to save changes.");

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

