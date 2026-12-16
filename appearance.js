// Device-local appearance. No database migrations, cloud writes, or network requests.
(() => {
    "use strict";
    const key = "home-shopping-appearance-v1";
    const modes = ["system","light","dark"];
    const themes = ["sage","ocean","clay","plum"];
    const backgrounds = {
        sage: {light:"#f5f7f2",dark:"#151e1a"},
        ocean:{light:"#eef4f8",dark:"#151f26"},
        clay: {light:"#faf4ef",dark:"#211b18"},
        plum: {light:"#f6f1f8",dark:"#201b25"}
    };
    const media = typeof window.matchMedia === "function" ? window.matchMedia("(prefers-color-scheme: dark)") : null;
    function read() {
        try {
            const saved = JSON.parse(localStorage.getItem(key) || "{}");
            return {
                mode:modes.includes(saved?.mode) ? saved.mode : "system",
                theme:themes.includes(saved?.theme) ? saved.theme : "sage"
            };
        } catch {
            return {mode:"system",theme:"sage"};
        }
    }
    let preference = read();
    function apply() {
        const effective = preference.mode === "system" ? (media?.matches ? "dark" : "light") : preference.mode;
        const root = document.documentElement;
        root.dataset.appearance = effective;
        root.dataset.theme = preference.theme;
        const meta = document.querySelector('meta[name="theme-color"]');
        if (meta) meta.setAttribute("content", backgrounds[preference.theme][effective]);
        document.querySelectorAll('input[name="appearance-mode"],input[name="appearance-theme"]').forEach(input => {
            input.checked = input.value === preference[input.name === "appearance-mode" ? "mode" : "theme"];
        });
    }
    // Run in the head before the stylesheet loads to minimize an appearance flash.
    apply();
    function change(event) {
        const input = event.target;
        if (!input.checked) return;
        if (input.name === "appearance-mode" && modes.includes(input.value)) preference.mode = input.value;
        else if (input.name === "appearance-theme" && themes.includes(input.value)) preference.theme = input.value;
        else return;
        try {
            localStorage.setItem(key, JSON.stringify(preference));
        } catch {
            const status = document.getElementById("appearance-status");
            if (status) status.textContent = "Appearance applied, but this browser could not save it for next time.";
        }
        apply();
    }
    document.addEventListener("DOMContentLoaded", () => {
        apply();
        document.getElementById("appearance-settings")?.addEventListener("change", change);
    });
    if (media?.addEventListener) media.addEventListener("change", () => { if (preference.mode === "system") apply(); });
    else if (media?.addListener) media.addListener(() => { if (preference.mode === "system") apply(); });
    window.addEventListener("storage", event => {
        if (event.key === key || event.key === null) { preference = read(); apply(); }
    });
})();
