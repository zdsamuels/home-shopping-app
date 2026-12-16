
// ========================================
// HOME SHOPPING APP
// Offline Service Worker
// Version 0.1
// ========================================

const CACHE_PREFIX = "home-shopping-";
const CACHE_NAME = CACHE_PREFIX + "v51";
const APP_FILES = [
    "./index.html",
    "./styles.css",
    "./appearance.js",
    "./seed-data.js",
    "./database.js",
    "./app.js",
    "./recipes.js",
    "./cooking.js",
    "./sync.js",
    "./barcode.js",
    "./manifest.json"
];

const APP_URLS = APP_FILES.map(
    file => new URL(
        file,
        self.registration.scope
    ).href
);


// ========================================
// INSTALL AND CACHE APPLICATION
// ========================================

self.addEventListener("install", event => {

    event.waitUntil(

        (async () => {

            const cache =
                await caches.open(CACHE_NAME);

            await cache.addAll(

                APP_URLS.map(url =>
                    new Request(url, {
                        cache: "reload"
                    })
                )

            );

            await self.skipWaiting();

            console.log(
                "Home Shopping offline files cached."
            );

        })()

    );

});


// ========================================
// ACTIVATE AND CLEAN OLD CACHES
// ========================================

self.addEventListener("activate", event => {

    event.waitUntil(

        (async () => {

            const cacheNames =
                await caches.keys();

            await Promise.all(

                cacheNames
                    .filter(name =>
                        name.startsWith(CACHE_PREFIX) &&
                        name !== CACHE_NAME
                    )
                    .map(name =>
                        caches.delete(name)
                    )

            );

            await self.clients.claim();

            console.log(
                "Home Shopping offline mode ready."
            );

        })()

    );

});


// ========================================
// HANDLE APPLICATION REQUESTS
// ========================================

self.addEventListener("fetch", event => {

    const request = event.request;

    const url = new URL(request.url);

    if (request.method !== "GET") {
        return;
    }

    if (url.origin !== self.location.origin) {
        return;
    }

    if (!url.href.startsWith(
        self.registration.scope
    )) {
        return;
    }


    // Handle opening or refreshing the app.

    if (request.mode === "navigate") {

        event.respondWith(

            (async () => {

                const cache =
                    await caches.open(CACHE_NAME);

                const cached = await cache.match(
                    new URL(
                        "./index.html",
                        self.registration.scope
                    ).href
                );

                return cached || fetch(request);

            })()

        );

        return;

    }


    // Load application files from local cache.

    if (APP_URLS.includes(url.href)) {

        event.respondWith(

            (async () => {

                const cache =
                    await caches.open(CACHE_NAME);

                const cached =
                    await cache.match(request);

                if (cached) {
                    return cached;
                }

                const response =
                    await fetch(request);

                if (response.ok) {

                    await cache.put(
                        request,
                        response.clone()
                    );

                }

                return response;

            })()

        );

    }

});
