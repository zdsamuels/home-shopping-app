
// Generic initial database.
// Personal data is imported from a private backup.

const SEED_DATA = {

    version: 1,

    settings: {
        userName: "",
        defaultStoreId: "default-store",
        appearance: "system",
        freshnessWarningDays: 2,
        shoppingBagBuffer: 25,
        offlineFirst: true
    },

    stores: [{
        id: "default-store",
        name: "My Store",
        location: "",
        city: "",
        state: "",
        zip: "",
        aisleOrder: []
    }],

    storageLocations: [
        "Pantry",
        "Refrigerator",
        "Freezer",
        "Kitchen",
        "Bathroom",
        "Other"
    ],

    items: [],
    confirmedInventory: [],
    itemNotes: {},
    leftovers: [],
    recipes: [],
    householdTasks: [],
    shoppingList: [],
    purchaseHistory: [],
    inventoryHistory: [],
    equipment: [],
    calendarEvents: [],
    pendingSyncChanges: []

};
