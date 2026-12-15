/* Explicit, revision-checked cloud transfers. No automatic uploads. */
(() => {
'use strict';
const URL_BASE = 'https://wyakcseuecfwcvpnsyxv.supabase.co';
const PUBLIC_KEY = 'sb_publishable__ryvEuiV0YGff8WO9AIN2Q_IJbWizZi';
const LINK_PREFIX = 'home-shopping-cloud-link-v1:' + URL_BASE + ':';
const $ = id => document.getElementById(id);
let auth = null, remote = undefined, busy = false;
function status(message, error=false) { $('sync-status').textContent=message; $('sync-status').className=error?'danger-text':'muted'; }
function linkKey(){return LINK_PREFIX+auth.user.id;}
function linked(){try {const raw=localStorage.getItem(linkKey());if(raw===null)return null;const n=Number(raw);return Number.isSafeInteger(n)&&n>0?n:null;}catch{return null;}}
function link(revision){try{localStorage.setItem(linkKey(),String(revision));return true;}catch{return false;}}
window.forgetCloudLink = () => {
    // Invalidate before any ordinary backup restore, even if the restore later fails.
    for (const key of Object.keys(localStorage)) if(key.startsWith(LINK_PREFIX)) localStorage.removeItem(key);
    remote=undefined;
    if ($('sync-controls')) render();
};
function cookingActive(){return !!localStorage.getItem('home-shopping-kitchen-v1');}
function assertReady(){if(!db)throw Error('Local database is not ready. Reopen the app and try again.');if(cookingActive())throw Error('Finish or discard your cooking session before transferring data. Your timers are not synchronized.');}
function revisionValid(n){return Number.isSafeInteger(n)&&n>0;}
function canonical(v){if(Array.isArray(v))return v.map(canonical);if(v&&typeof v==='object')return Object.fromEntries(Object.keys(v).sort().map(k=>[k,canonical(v[k])]));return v;}
function sameData(a,b){return a?.app===b?.app&&a?.databaseVersion===b?.databaseVersion&&JSON.stringify(canonical(a?.data))===JSON.stringify(canonical(b?.data));}
function counts(b){return `${b.data.items.length} items · ${b.data.recipes.length} recipes · ${b.data.shoppingList.length} shopping entries`;}
function validSnapshot(b){return b?.app==='Home Shopping App'&&b.databaseVersion===DB_VERSION&&b.data&&Array.from(db.objectStoreNames).every(n=>Array.isArray(b.data[n]));}
async function request(path, {method='GET',body,token=auth?.access_token}={}){
    const headers={apikey:PUBLIC_KEY,Accept:'application/json'};
    if(token)headers.Authorization='Bearer '+token;
    if(body!==undefined)headers['Content-Type']='application/json';
    const controller=new AbortController();const timeout=setTimeout(()=>controller.abort(),25000);
    try {
        const response=await fetch(URL_BASE+path,{method,headers,body:body===undefined?undefined:JSON.stringify(body),cache:'no-store',credentials:'omit',redirect:'error',referrerPolicy:'no-referrer',signal:controller.signal});
        const text=await response.text();let data=null;try{data=text?JSON.parse(text):null;}catch{throw Error('Unexpected server response. Check your connection and try again.');}
        if(!response.ok){
            if(data?.message==='SYNC_CONFLICT')throw Error('SYNC_CONFLICT');
            if(response.status===401&&token){auth=null;remote=undefined;render();throw Error('Sign-in expired. Sign in again.');}
            throw Error(String(data?.msg||data?.message||data?.error_description||data?.error||`Request failed (${response.status}).`).slice(0,300));
        }
        return data;
    } catch(e){if(e.name==='AbortError'||e instanceof TypeError)throw Error('Network request failed or timed out. Check cloud before retrying a transfer.');throw e;}
    finally{clearTimeout(timeout);}
}
async function fetchRemote(){
    if(!auth)throw Error('Sign in first.');
    const rows=await request('/rest/v1/home_shopping_sync?select=user_id,app_data,revision,updated_at&user_id=eq.'+encodeURIComponent(auth.user.id));
    if(!Array.isArray(rows)||rows.length>1)throw Error('Unexpected cloud response. No data changed.');
    if(!rows.length)return null;
    const row=rows[0];if(row.user_id!==auth.user.id||!revisionValid(row.revision)||!validSnapshot(row.app_data))throw Error('Cloud data is invalid or incompatible. No data changed.');
    return row;
}
function render(){
    $('sync-login-form').hidden=!!auth;$('sync-controls').hidden=!auth;
    $('sync-account').textContent=auth?'Signed in for this session':'Not signed in';
    let summary='Check cloud to see the latest saved version.';
    const base=auth?linked():null;
    if(remote===null)summary='No cloud inventory yet. Upload the device with your most current inventory.';
    else if(remote)summary=`Cloud revision ${remote.revision} · ${counts(remote.app_data)}\nLast saved: ${new Date(remote.updated_at).toLocaleString()}\n${base===remote.revision?'This device is linked to this revision.':'This device is not linked to the latest revision. Download or save a cloud backup before resolving differences.'}`;
    $('sync-summary').textContent=summary;
    const canUpload=remote===null&&base===null||!!remote&&base===remote.revision;
    $('sync-upload').disabled=busy||!auth||!canUpload;
    $('sync-download').disabled=busy||!auth||!remote;
    $('sync-export').disabled=busy||!auth||!remote;
    $('sync-check').disabled=busy||!auth;$('sync-logout').disabled=busy||!auth;
    for(const el of $('sync-login-form').elements)el.disabled=busy;
}
function run(fn){return async e=>{
    e?.preventDefault();if(busy)return;busy=true;
    const locked=Array.from(document.querySelectorAll('#settings-screen > :not(#cloud-sync-card), .bottom-nav, #kitchen-banner')).map(el=>[el,el.inert]);
    for(const [el] of locked)el.inert=true;
    render();status('Working…');
    try{await fn();}catch(error){status(error.message==='SYNC_CONFLICT'?'Cloud changed since this device was linked. No overwrite performed. Check cloud and preserve both copies.':error.message,true);remote=undefined;}
    finally{for(const [el,was] of locked)el.inert=was;busy=false;render();}
};}
async function check(){if(!db)throw Error('Local database is not ready.');remote=await fetchRemote();const local=await exportDatabase();if(remote&&sameData(local,remote.app_data)){const ok=link(remote.revision);status(ok?'Local and cloud data match.':'Data matches, but this device could not save its revision link.');}else status(remote?'Cloud checked. No local data changed.':'Cloud is empty. No data uploaded.');}
async function signIn(){const email=$('sync-email').value.trim(),password=$('sync-password').value;$('sync-password').value='';const result=await request('/auth/v1/token?grant_type=password',{method:'POST',body:{email,password},token:null});if(!result?.access_token||!result?.user?.id)throw Error('Sign-in did not return a valid account.');auth={access_token:result.access_token,user:{id:result.user.id}};remote=undefined;$('sync-email').value='';status('Signed in. No data transferred.');render();await check();}
async function upload(){assertReady();const previous=remote;const expected=previous===null?0:previous?.revision;if(expected===undefined||(expected===0?linked()!==null:linked()!==expected))throw Error('Check cloud and link to the latest revision first.');const local=await exportDatabase();if(!confirm(`Upload this device's snapshot to your private cloud?\n\n${counts(local)}\n${expected===0?'This creates the first cloud copy.':'This replaces cloud revision '+expected+' ('+counts(previous.app_data)+').'}\nNo local data is changed.`)){status('Upload cancelled.');return;}assertReady();const result=await request('/rest/v1/rpc/save_home_shopping',{method:'POST',body:{p_app_data:local,p_expected_revision:expected}});if(result!==expected+1||!revisionValid(result))throw Error('Unexpected save response. Check cloud before trying again.');remote={user_id:auth.user.id,app_data:local,revision:result,updated_at:new Date().toISOString()};const current=await exportDatabase();if(!sameData(current,local)){status('Cloud snapshot saved, but local data changed during upload. Preserve your local backup and check cloud before another transfer.',true);return;}const saved=link(result);status(saved?'Cloud snapshot saved. Other devices can download it.':'Cloud saved, but this device could not save its revision link. Check cloud before another upload.');}
async function download(){assertReady();if(!remote)throw Error('Check cloud first.');const local=await exportDatabase();const latest=await fetchRemote();if(!latest||latest.revision!==remote.revision){remote=latest;throw Error('Cloud changed since you checked it. Check cloud again before downloading.');}if(sameData(local,latest.app_data)){link(latest.revision);status('Data already matches. No replacement needed.');return;}if(!confirm(`Replace this device's inventory, recipes and shopping data?\n\nLocal: ${counts(local)}\nCloud: ${counts(latest.app_data)}\n\nThis does NOT merge changes. Confirm only if you have a current private backup of this device.`)){status('Download cancelled.');return;}assertReady();await restoreDatabaseBackup(latest.app_data,local);const saved=link(latest.revision);remote=latest;try{await refreshApp();}catch{status('Cloud data was restored. Reopen the app to refresh the display.',true);return;}status(saved?'Cloud data downloaded and verified by the local restore transaction.':'Cloud data downloaded, but this device could not save its revision link. Check cloud before uploading.');}
async function exportCloud(){if(!remote)throw Error('Check cloud first.');const b=remote.app_data;const url=URL.createObjectURL(new Blob([JSON.stringify(b,null,2)],{type:'application/json'}));const a=document.createElement('a');a.href=url;a.download='home-shopping-cloud-revision-'+remote.revision+'.json';document.body.append(a);a.click();a.remove();setTimeout(()=>URL.revokeObjectURL(url),1000);status('Cloud backup download requested. Keep the file private.');}
function setup(){if(!$('sync-login-form'))return;$('sync-login-form').addEventListener('submit',run(signIn));$('sync-check').addEventListener('click',run(check));$('sync-upload').addEventListener('click',run(upload));$('sync-download').addEventListener('click',run(download));$('sync-export').addEventListener('click',run(exportCloud));$('sync-logout').addEventListener('click',run(async()=>{auth=null;remote=undefined;status('Signed out on this device. Local data is unchanged.');}));render();}
document.addEventListener('DOMContentLoaded',setup);
})();
