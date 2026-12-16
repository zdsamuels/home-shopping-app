
// ========================================
// HOME SHOPPING APP
// Offline Database Manager
// Version 0.1
// ========================================

const DB_NAME = "HomeShoppingApp";
const DB_VERSION = 1;

let db = null;


// ========================================
// OPEN DATABASE
// ========================================

function openDatabase() {

    return new Promise((resolve, reject) => {

        const request = indexedDB.open(
            DB_NAME,
            DB_VERSION
        );

        request.onupgradeneeded = (event) => {

            const database = event.target.result;

            const stores = [
                "items",
                "stores",
                "inventory",
                "shoppingList",
                "recipes",
                "leftovers",
                "settings",
                "storageLocations",
                "purchaseHistory",
                "inventoryHistory",
                "equipment",
                "householdTasks",
                "calendarEvents",
                "pendingSyncChanges"
            ];

            stores.forEach(storeName => {

                if (!database.objectStoreNames.contains(storeName)) {

                    database.createObjectStore(
                        storeName,
                        { keyPath: "id" }
                    );

                }

            });

        };

        request.onsuccess = () => {

            db = request.result;

            db.onversionchange = () => {
                db.close();
                db = null;
            };

            resolve(db);

        };

        request.onerror = () => {
            reject(request.error);
        };

        request.onblocked = () => {
            console.warn(
                "Database update blocked by another open app window."
            );
        };

    });

}


// ========================================
// GENERATE UNIQUE ID
// ========================================

function createId() {

    if (globalThis.crypto?.randomUUID) {
        return crypto.randomUUID();
    }

    return Date.now().toString(36) +
        "-" +
        Math.random().toString(36).slice(2);

}


// ========================================
// GET ALL RECORDS
// ========================================

function getAllRecords(storeName) {

    return new Promise((resolve, reject) => {

        const transaction = db.transaction(
            storeName,
            "readonly"
        );

        const store = transaction.objectStore(storeName);
        const request = store.getAll();

        request.onsuccess = () => {
            resolve(request.result);
        };

        request.onerror = () => {
            reject(request.error);
        };

    });

}


// ========================================
// GET ONE RECORD
// ========================================

function getRecord(storeName, id) {

    return new Promise((resolve, reject) => {

        const transaction = db.transaction(
            storeName,
            "readonly"
        );

        const store = transaction.objectStore(storeName);
        const request = store.get(id);

        request.onsuccess = () => {
            resolve(request.result);
        };

        request.onerror = () => {
            reject(request.error);
        };

    });

}


// ========================================
// SAVE OR UPDATE RECORD
// ========================================

// A zero total count is definitive; blank counts and spare counts are not.
function hasZeroTotal(item) {
    return !!item && item.trackInventory !== false &&
        item.quantityTracking?.kind !== "spare" &&
        item.quantityTracking?.count === 0;
}
function zeroStockPatch(item, existing, stamp) {
    if (!hasZeroTotal(item) || existing?.status === "out") return null;
    return {...existing, id:existing?.id || item.id, itemId:item.id,
        status:"out", lastChecked:stamp, updatedAt:stamp};
}
function saveRecord(storeName, record, options={}) {
    return new Promise((resolve, reject) => {
        const stamp = new Date().toISOString();
        const updatedRecord = {...record, id:record.id || createId(), updatedAt:stamp};
        const zeroItem=storeName==="items" && hasZeroTotal(updatedRecord);
        const inventoryWrite=storeName==="inventory";
        const remembered=storeName==="items"&&typeof options.rememberCategory==="string"?options.rememberCategory.trim().replace(/\s+/g," "):"";
        const scope=zeroItem||inventoryWrite?["items","inventory"]:[storeName];
        if(remembered)scope.push("settings");
        const transaction=db.transaction(remembered||scope.length>1?scope:storeName,"readwrite");
        const store=transaction.objectStore(storeName);
        let failure;
        // Save the custom directory entry in the same transaction as the item.
        // It remains available even if that item is later removed or reclassified.
        if(remembered){
            const settings=transaction.objectStore("settings");
            const req=settings.get("itemCategories");
            req.onsuccess=()=>{
                const previous=req.result;
                const names=Array.isArray(previous?.value)?previous.value.filter(v=>typeof v==="string"):[];
                const key=v=>v.trim().replace(/\s+/g," ").normalize("NFKC").toLocaleLowerCase();
                if(!names.some(name=>key(name)===key(remembered))){
                    settings.put({...previous,id:"itemCategories",value:[...names,remembered],updatedAt:stamp});
                }
            };
        }
        // Save a zero total and its Out status in the same transaction.
        // A later status edit must also respect the current quantity.
        function putItem(){
            if(zeroItem){
            const inventory=transaction.objectStore("inventory");
            const req=inventory.getAll();
            req.onsuccess=()=>{
                const previous=req.result.find(i=>i.itemId===updatedRecord.id);
                const patch=zeroStockPatch(updatedRecord,previous,stamp);
                if(patch)inventory.put(patch);
                store.put(updatedRecord);
            };
            }else store.put(updatedRecord);
        }
        if(storeName==="items"&&Array.isArray(updatedRecord.barcodes)&&updatedRecord.barcodes.length){
            // The same read-write lock covers duplicate detection and the item write.
            const req=store.getAll();
            req.onsuccess=()=>{
                try{assertBarcodeOwnership(updatedRecord,req.result);putItem();}
                catch(e){failure=e;transaction.abort();}
            };
        }else if(zeroItem)putItem();
        else if(inventoryWrite){
            const req=transaction.objectStore("items").get(updatedRecord.itemId);
            req.onsuccess=()=>{
                if(hasZeroTotal(req.result))updatedRecord.status="out";
                store.put(updatedRecord);
            };
        }else store.put(updatedRecord);
        transaction.oncomplete=()=>{
            window.cloudLocalChanged?.();
            resolve(updatedRecord);
        };
        transaction.onerror=()=>reject(transaction.error);
        transaction.onabort=()=>reject(failure||transaction.error);
    });
}

// Serialize list membership checks and writes across taps and open tabs.
// Recipe-driven additions must not alter an existing quantity or checked status.
function addShoppingEntry(itemId, addedDate, preserveExisting=false) {
    return new Promise((resolve,reject)=>{
        const tx=db.transaction("shoppingList","readwrite");
        const store=tx.objectStore("shoppingList"),req=store.getAll();
        let changed=false;
        req.onsuccess=()=>{
            const existing=req.result.find(entry=>entry.itemId===itemId);
            if(existing){
                if(!preserveExisting && existing.checked){
                    store.put({...existing,checked:false,updatedAt:new Date().toISOString()});
                    changed=true;
                }
                return;
            }
            store.put({id:createId(),itemId,quantity:1,checked:false,addedDate,updatedAt:new Date().toISOString()});
            changed=true;
        };
        tx.oncomplete=()=>{if(changed)window.cloudLocalChanged?.();resolve(changed);};
        tx.onerror=()=>reject(tx.error);
        tx.onabort=()=>reject(tx.error||new Error("Shopping list update cancelled."));
    });
}

// Changes to the directory and affected items share one atomic read-write lock.
function mutateItemCategories(operation){
    return new Promise((resolve,reject)=>{
        const tx=db.transaction(["items","settings"],"readwrite");
        const items=tx.objectStore("items"),settings=tx.objectStore("settings");
        const itemsReq=items.getAll(),recordReq=settings.get("itemCategories");
        let loaded=0,result,failure;
        const apply=()=>{
            if(++loaded!==2)return;
            try{
                const record=recordReq.result;
                result=categoryManagementPlan(itemsReq.result,record,operation);
                const stamp=new Date().toISOString();
                for(const item of result.items)items.put({...item,updatedAt:stamp});
                settings.put({...record,id:"itemCategories",value:result.names,managed:true,updatedAt:stamp});
            }catch(e){failure=e;tx.abort();}
        };
        itemsReq.onsuccess=apply;recordReq.onsuccess=apply;
        tx.oncomplete=()=>{window.cloudLocalChanged?.();resolve(result);};
        tx.onerror=()=>reject(failure||tx.error);
        tx.onabort=()=>reject(failure||tx.error);
    });
}

// Confirm a barcode against the latest committed item, without overwriting stock,
// shopping information, or other fields edited while the lookup was in flight.
function linkProductBarcode(id,raw){
    const code=normalizeProductBarcode(raw);
    if(!code)return Promise.reject(Error("Invalid barcode. Scan again."));
    return new Promise((resolve,reject)=>{
        const tx=db.transaction("items","readwrite"),store=tx.objectStore("items");
        let result=null,changed=false,failure;
        const req=store.getAll();
        req.onsuccess=()=>{
            try{
                const item=req.result.find(i=>i.id===id);
                if(!item)throw Error("This item no longer exists. Scan again.");
                const barcodes=mergeProductBarcodes(itemProductBarcodes(item),[code]);
                const updated={...item,barcodes};
                assertBarcodeOwnership(updated,req.result);
                if(itemProductBarcodes(item).some(x=>barcodeKey(x)===barcodeKey(code))){result=item;return;}
                result={...updated,updatedAt:new Date().toISOString()};
                store.put(result);changed=true;
            }catch(e){failure=e;tx.abort();}
        };
        tx.oncomplete=()=>{if(changed)window.cloudLocalChanged?.();resolve(result);};
        tx.onerror=()=>reject(tx.error);
        tx.onabort=()=>reject(failure||tx.error);
    });
}

// Atomic quantity buttons: concurrent taps read the latest committed count.
function changeTrackedQuantity(id,delta,exactCount=null){
    const exact=delta===0&&typeof exactCount==="number"&&Number.isFinite(exactCount)&&exactCount>=0;
    if(!exact&&![1,-1].includes(delta))return Promise.resolve(null);
    return new Promise((resolve,reject)=>{
        const tx=db.transaction(["items","inventory"],"readwrite");
        const items=tx.objectStore("items"),inventory=tx.objectStore("inventory");
        let result=null;
        const request=items.get(id);
        request.onsuccess=()=>{
            const item=request.result,q=item?.quantityTracking;
            if(!item||item.trackInventory===false)return;
            const known=!!q&&typeof q.count==="number"&&Number.isFinite(q.count)&&q.count>=0;
            if(!known&&!exact&&delta<0)return;
            const changedCount=known?q.count+delta:1;
            const count=exact?exactCount:Math.max(0,Math.round(changedCount*1e8)/1e8);
            if(!Number.isFinite(count)||known&&count===q.count)return;
            const stamp=new Date().toISOString();
            result={...item,quantityTracking:{...q,kind:q?.kind==="spare"?"spare":"total",count},updatedAt:stamp};
            items.put(result);
            if(hasZeroTotal(result)){
                const stock=inventory.getAll();
                stock.onsuccess=()=>{
                    const patch=zeroStockPatch(result,stock.result.find(row=>row.itemId===id),stamp);
                    if(patch)inventory.put(patch);
                };
            }
        };
        tx.oncomplete=()=>{if(result)window.cloudLocalChanged?.();resolve(result);};
        tx.onerror=()=>reject(tx.error);
        tx.onabort=()=>reject(tx.error);
    });
}


// ========================================
// DELETE RECORD
// ========================================

function deleteRecord(storeName, id) {

    return new Promise((resolve, reject) => {

        const transaction = db.transaction(
            storeName,
            "readwrite"
        );

        const store = transaction.objectStore(storeName);

        store.delete(id);

        transaction.oncomplete = () => {
            window.cloudLocalChanged?.();
            resolve(true);
        };

        transaction.onerror = () => {
            reject(transaction.error);
        };

        transaction.onabort = () => {
            reject(transaction.error);
        };

    });

}


// ========================================
// NORMALIZE ITEM NAME
// ========================================

function normalizeItemName(name) {

    return name.trim().toLowerCase();

}


// ========================================
// FIND ITEM BY NAME
// ========================================

async function findItemByName(name) {

    const items = await getAllRecords("items");
    const normalizedName = normalizeItemName(name);

    return items.find(item =>
        normalizeItemName(item.name) === normalizedName
    );

}


// ========================================
// FIND INVENTORY FOR ITEM
// ========================================

async function getItemInventory(itemId) {

    const inventory = await getAllRecords("inventory");

    return inventory.find(record =>
        record.itemId === itemId
    );

}


// ========================================
// UPDATE INVENTORY STATUS
// ========================================

async function setInventoryStatus(itemId, status) {

    const validStatuses = [
        "good",
        "low",
        "out",
        "unknown"
    ];

    if (!validStatuses.includes(status)) {
        throw new Error("Invalid inventory status.");
    }

    const existing = await getItemInventory(itemId);

    return saveRecord("inventory", {

        ...existing,

        id: existing?.id || itemId,

        itemId: itemId,

        status: status,

        lastChecked: new Date().toISOString()

    });

}


// ========================================
// IMPORT STARTING DATA
// ========================================

function seedDatabase() {

    return new Promise((resolve, reject) => {

        const storeNames = [
            "items",
            "stores",
            "inventory",
            "shoppingList",
            "recipes",
            "leftovers",
            "settings",
            "storageLocations",
            "householdTasks"
        ];

        const transaction = db.transaction(
            storeNames,
            "readwrite"
        );

        const settingsStore =
            transaction.objectStore("settings");

        const checkRequest =
            settingsStore.get("seed-complete");

        checkRequest.onsuccess = () => {

            // Never overwrite existing personal data.

            if (checkRequest.result?.value === true) {
                return;
            }

            try {

                const now = new Date().toISOString();

                const itemStore =
                    transaction.objectStore("items");

                const inventoryStore =
                    transaction.objectStore("inventory");

                const recipeStore =
                    transaction.objectStore("recipes");

                const locationStore =
                    transaction.objectStore("storageLocations");

                const storeStore =
                    transaction.objectStore("stores");

                const leftoverStore =
                    transaction.objectStore("leftovers");

                const taskStore =
                    transaction.objectStore("householdTasks");


                // IMPORT STORES

                SEED_DATA.stores.forEach(store => {

                    storeStore.put({
                        ...store,
                        createdAt: now
                    });

                });


                // IMPORT STORAGE LOCATIONS

                const locations = new Set(
                    SEED_DATA.storageLocations
                );

                locations.forEach(name => {

                    locationStore.put({
                        id: createId(),
                        name: name,
                        createdAt: now
                    });

                });


                // IMPORT ITEMS

                const itemIds = new Map();

                SEED_DATA.items.forEach(entry => {

                    const [
                        name,
                        category,
                        aisle,
                        defaultStorage
                    ] = entry;

                    const itemId = createId();

                    const storage =
                        defaultStorage || "Other";

                    const isConfirmed =
                        SEED_DATA.confirmedInventory.includes(name);

                    const aisleLocations = aisle
                        ? aisle.split(",").map(value => value.trim())
                        : [];

                    itemStore.put({

                        id: itemId,

                        name: name,

                        category: category,

                        storage: storage,

                        storeLocations: {
                            [SEED_DATA.settings.defaultStoreId]:
                                aisleLocations
                        },

                        notes: SEED_DATA.itemNotes[name] || "",

                        trackInventory:
                            category !== "Equipment",

                        restock:
                            category !== "Equipment" &&
                            category !== "Homegrown",

                        createdAt: now,

                        updatedAt: now

                    });

                    inventoryStore.put({

                        id: itemId,

                        itemId: itemId,

                        status: isConfirmed
                            ? "good"
                            : "unknown",

                        purchaseDate: "",

                        receivedDate: "",

                        openedDate: "",

                        expirationDate: "",

                        source: isConfirmed
                            ? "Existing inventory"
                            : "",

                        lastChecked: isConfirmed
                            ? now
                            : "",

                        updatedAt: now

                    });

                    itemIds.set(
                        normalizeItemName(name),
                        itemId
                    );

                });


                // IMPORT RECIPES

                SEED_DATA.recipes.forEach(recipe => {

                    const ingredients =
                        recipe.ingredients.map(ingredient => ({

                            ...ingredient,

                            itemId: itemIds.get(
                                normalizeItemName(ingredient.name)
                            ) || null

                        }));

                    recipeStore.put({

                        ...recipe,

                        ingredients: ingredients,

                        createdAt: now,

                        updatedAt: now

                    });

                });


                // IMPORT LEFTOVERS

                SEED_DATA.leftovers.forEach(leftover => {

                    leftoverStore.put({
                        ...leftover,
                        createdAt: now,
                        updatedAt: now
                    });

                });


                // IMPORT HOUSEHOLD TASKS

                SEED_DATA.householdTasks.forEach(task => {

                    taskStore.put({
                        ...task,
                        createdAt: now
                    });

                });


                // IMPORT SETTINGS

                Object.entries(SEED_DATA.settings)
                    .forEach(([key, value]) => {

                        settingsStore.put({
                            id: key,
                            value: value
                        });

                    });


                // MARK INITIAL SETUP COMPLETE

                settingsStore.put({

                    id: "seed-complete",

                    value: true,

                    completedAt: now,

                    seedVersion: SEED_DATA.version

                });

            } catch (error) {

                console.error(error);

                transaction.abort();

            }

        };

        transaction.oncomplete = () => {
            resolve(true);
        };

        transaction.onerror = () => {
            reject(transaction.error);
        };

        transaction.onabort = () => {
            reject(
                transaction.error ||
                new Error("Initial database setup failed.")
            );
        };

    });

}


// ========================================
// DATABASE INITIALIZATION
// ========================================

async function initializeDatabase() {

    await openDatabase();

    await seedDatabase();

    console.log("Home Shopping database is ready.");

    return true;

}


// ========================================
// SETTINGS
// ========================================

async function getSetting(key) {

    const record = await getRecord("settings", key);

    return record?.value;

}


async function updateSetting(key, value) {

    return saveRecord("settings", {
        id: key,
        value: value
    });

}


// ========================================
// DATABASE BACKUP
// ========================================

async function exportDatabase() {
    const storeNames = Array.from(db.objectStoreNames);
    return new Promise((resolve, reject) => {
        const backup = { app: "Home Shopping App", databaseVersion: DB_VERSION,
            exportedAt: new Date().toISOString(), data: {} };
        const transaction = db.transaction(storeNames, "readonly");
        transaction.oncomplete = () => resolve(backup);
        transaction.onabort = () => reject(transaction.error || new Error("Backup failed."));
        transaction.onerror = () => reject(transaction.error || new Error("Backup failed."));
        for (const name of storeNames) {
            const request = transaction.objectStore(name).getAll();
            request.onsuccess = () => { backup.data[name] = request.result; };
        }
    });
}


async function downloadDatabaseBackup() {

    const backup = await exportDatabase();

    const file = new Blob(

        [JSON.stringify(backup, null, 2)],

        { type: "application/json" }

    );

    const url = URL.createObjectURL(file);

    const link = document.createElement("a");

    const date = new Date().toISOString().slice(0, 10);

    link.href = url;

    link.download = `home-shopping-backup-${date}.json`;

    document.body.appendChild(link);

    link.click();

    link.remove();

    setTimeout(() => {
        URL.revokeObjectURL(url);
    }, 1000);

}


// ========================================
// RESTORE DATABASE FROM BACKUP
// ========================================

async function restoreDatabaseBackup(backup, expectedLocal = null) {

    // Validate the backup before changing anything.

    if (
        !backup ||
        backup.app !== "Home Shopping App" ||
        backup.databaseVersion !== DB_VERSION ||
        !backup.data ||
        typeof backup.data !== "object"
    ) {
        throw new Error(
            "Invalid or incompatible backup file."
        );
    }

    const storeNames = Array.from(db.objectStoreNames);

    for (const storeName of storeNames) {

        const records = backup.data[storeName];

        if (!Array.isArray(records)) {
            throw new Error(
                `Missing backup collection: ${storeName}`
            );
        }

        const ids = new Set();

        for (const record of records) {

            if (
                !record ||
                typeof record.id !== "string" ||
                !record.id.trim()
            ) {
                throw new Error(
                    `Invalid record in ${storeName}`
                );
            }

            if (ids.has(record.id)) {
                throw new Error(
                    `Duplicate record in ${storeName}`
                );
            }

            ids.add(record.id);

        }

    }

    const seedComplete = backup.data.settings.some(
        record =>
            record.id === "seed-complete" &&
            record.value === true
    );

    if (!seedComplete) {
        throw new Error(
            "Backup initialization data is missing."
        );
    }

    const defaultStore = backup.data.settings.find(
        record => record.id === "defaultStoreId"
    );

    if (
        !defaultStore ||
        !backup.data.stores.some(
            store => store.id === defaultStore.value
        )
    ) {
        throw new Error(
            "Backup store configuration is invalid."
        );
    }

    // Restore everything in one transaction.
    // If anything fails, the transaction rolls back.

    return new Promise((resolve, reject) => {
        const transaction = db.transaction(storeNames, "readwrite");
        let reason = null;
        transaction.oncomplete = () => resolve(true);
        transaction.onerror = () => reject(reason || transaction.error || new Error("Restore failed."));
        transaction.onabort = () => reject(reason || transaction.error || new Error("Restore cancelled."));
        function fail(error) { reason = error; transaction.abort(); }
        function replace() {
            try {
                for (const name of storeNames) {
                    const store = transaction.objectStore(name);
                    store.clear();
                    for (const record of backup.data[name]) store.put(record);
                }
            } catch (error) { fail(error); }
        }
        if (!expectedLocal) { replace(); return; }
        // Check the local snapshot inside the same write transaction as the restore.
        // Another tab cannot change records between the check and replacement.
        let remaining = storeNames.length;
        for (const name of storeNames) {
            const request = transaction.objectStore(name).getAll();
            request.onsuccess = () => {
                if (reason) return;
                if (JSON.stringify(request.result) !== JSON.stringify(expectedLocal.data[name])) {
                    fail(new Error("Local data changed during transfer. Nothing was replaced. Check cloud and try again."));
                    return;
                }
                if (--remaining === 0) replace();
            };
        }
    });

}
