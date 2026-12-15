/* Foreground offline-first sync. Revision CAS + content baseline; never auto-merge. */
(() => {
'use strict';
const URL_BASE='https://wyakcseuecfwcvpnsyxv.supabase.co';
const PUBLIC_KEY='sb_publishable__ryvEuiV0YGff8WO9AIN2Q_IJbWizZi';
const PREFIX='home-shopping-cloud-link-v1:'+URL_BASE+':';
const META='home-shopping-cloud-baseline-v2:'+URL_BASE+':';
const SESSION='home-shopping-cloud-session-v2:'+URL_BASE;
const PREF='home-shopping-cloud-auto-v2:'+URL_BASE+':';
const LOCK='home-shopping-cloud-operation-v2';
const $=id=>document.getElementById(id);
let auth=null, remote=undefined, busy=false, ready=false, restoring=false, lastActivity=0, badge='Local storage', nextTry=0;
const get=k=>{try{return localStorage.getItem(k);}catch{return null;}};
const read=k=>{try{return JSON.parse(get(k));}catch{return null;}};
const remove=k=>{try{localStorage.removeItem(k);}catch{}};
const put=(k,v)=>{try{localStorage.setItem(k,v);return localStorage.getItem(k)===v;}catch{return false;}};
const revisionValid=n=>Number.isSafeInteger(n)&&n>0;
const accountKey=p=>p+auth.user.id;
const enabled=()=>!!auth&&get(accountKey(PREF))==='true';
const cookingActive=()=>!!get('home-shopping-kitchen-v1');
const supported=()=>!!(navigator.locks&&globalThis.crypto?.subtle);
function status(message,error=false,label){
    if($('sync-status').textContent!==message)$('sync-status').textContent=message;
    $('sync-status').className=error?'danger-text':'muted';
    if(label)badge=label;
    if(ready)updateConnectionStatus();
}
window.cloudConnectionLabel=()=>navigator.onLine?'Online • '+badge:'Offline • '+(auth?'Saved locally':'Local storage');
function canonical(v){if(Array.isArray(v))return v.map(canonical);if(v&&typeof v==='object')return Object.fromEntries(Object.keys(v).sort().map(k=>[k,canonical(v[k])]));return v;}
function dataText(b){return JSON.stringify(canonical({app:b?.app,databaseVersion:b?.databaseVersion,data:b?.data}));}
function sameData(a,b){return dataText(a)===dataText(b);}
async function digest(b){const buffer=await crypto.subtle.digest('SHA-256',new TextEncoder().encode(dataText(b)));return Array.from(new Uint8Array(buffer),n=>n.toString(16).padStart(2,'0')).join('');}
function meta(){const m=auth&&read(accountKey(META));return m&&revisionValid(m.revision)&&/^[a-f0-9]{64}$/.test(m.hash)?m:null;}
function linked(){if(!auth)return null;const m=meta();if(m)return m.revision;const n=Number(get(accountKey(PREFIX)));return revisionValid(n)?n:null;}
async function checkpoint(revision,snapshot){
    if(!auth)return false;
    let ok=false;
    if(globalThis.crypto?.subtle){const hash=await digest(snapshot);ok=put(accountKey(META),JSON.stringify({revision,hash}));}
    if(ok||!supported())put(accountKey(PREFIX),String(revision));
    return ok||!supported()&&linked()===revision;
}
let releaseRestore=null;
window.beginCloudBackupRestore=async()=>{
    if(busy||restoring)return false;
    restoring=true;
    if(!navigator.locks)return true;
    return new Promise(resolve=>{
        navigator.locks.request(LOCK,{ifAvailable:true},lock=>{
            if(!lock){restoring=false;resolve(false);return;}
            return new Promise(release=>{releaseRestore=release;resolve(true);});
        }).catch(()=>{restoring=false;resolve(false);});
    });
};
window.endCloudBackupRestore=()=>{restoring=false;releaseRestore?.();releaseRestore=null;};
window.forgetCloudLink=()=>{
    for(const k of Object.keys(localStorage))if(k.startsWith(PREFIX)||k.startsWith(META)||k.startsWith(PREF))remove(k);
    remote=undefined;badge='Local storage';render();
};
function counts(b){return `${b.data.items.length} items · ${b.data.recipes.length} recipes · ${b.data.shoppingList.length} shopping entries`;}
function validSnapshot(b){
    return b?.app==='Home Shopping App'&&b.databaseVersion===DB_VERSION&&b.data&&Array.from(db.objectStoreNames).every(n=>Array.isArray(b.data[n]));
}
function assertReady(){if(!ready||!db||restoring)throw Error('Local database is not ready.');if(cookingActive())throw Error('Finish cooking before transferring data. Timers stay on this device.');}
function safeScreen(){return ['home','inventory','shopping','items','recipes','settings'].includes(activeScreen)&&!document.querySelector('dialog[open]')&&!document.activeElement?.matches('input,textarea,select,[contenteditable=true]');}
function idle(){return !document.hidden&&Date.now()-lastActivity>2200&&safeScreen()&&!cookingActive()&&!restoring;}
function sessionValid(s){return !!(s&&typeof s.access_token==='string'&&typeof s.refresh_token==='string'&&typeof s.user?.id==='string'&&Number.isFinite(s.expires_at));}
function normalizeSession(r,remember){
    const s={access_token:r?.access_token,refresh_token:r?.refresh_token,user:{id:r?.user?.id},expires_at:Date.now()+Number(r?.expires_in||3600)*1000,remember};
    if(!sessionValid(s))throw Error('Invalid sign-in response.');
    return s;
}
function clearSession(){auth=null;remote=undefined;remove(SESSION);badge='Sign in to sync';}
function persist(){if(auth?.remember&&!put(SESSION,JSON.stringify(auth))){auth.remember=false;remove(SESSION);status('Signed in for this session only: browser storage unavailable.',true);}}
async function request(path,{method='GET',body,token=auth?.access_token}={}){
    const headers={apikey:PUBLIC_KEY,Accept:'application/json'};
    if(token)headers.Authorization='Bearer '+token;
    if(body!==undefined)headers['Content-Type']='application/json';
    const controller=new AbortController(), timeout=setTimeout(()=>controller.abort(),20000);
    try{
        const response=await fetch(URL_BASE+path,{method,headers,body:body===undefined?undefined:JSON.stringify(body),cache:'no-store',credentials:'omit',redirect:'error',referrerPolicy:'no-referrer',signal:controller.signal});
        const raw=await response.text();let data=null;try{data=raw?JSON.parse(raw):null;}catch{throw Error('Unexpected server response.');}
        if(!response.ok){const e=Error(data?.message==='SYNC_CONFLICT'?'SYNC_CONFLICT':String(data?.msg||data?.message||data?.error_description||data?.error||'Cloud request failed').slice(0,220));e.http=response.status;throw e;}
        return data;
    }catch(e){if(e.name==='AbortError'||e instanceof TypeError)throw Error('Connection unavailable. Local data is safe; retry when connected.');throw e;}
    finally{clearTimeout(timeout);}
}
async function ensureAuth(){
    if(auth?.remember){
        const current=read(SESSION);
        if(!sessionValid(current)||current.user.id!==auth.user.id){auth=null;remote=undefined;throw Error('Sign in again to sync.');}
        auth=current;
    }
    if(!auth)throw Error('Sign in first.');
    if(auth.expires_at>Date.now()+60000)return;
    try{
        const r=await request('/auth/v1/token?grant_type=refresh_token',{method:'POST',body:{refresh_token:auth.refresh_token},token:null});
        const next=normalizeSession(r,auth.remember);
        if(next.user.id!==auth.user.id)throw Error('Account mismatch. Sign in again.');
        auth=next;persist();
    }catch(e){if([400,401,403].includes(e.http)){clearSession();throw Error('Session expired. Sign in again; local data is unchanged.');}throw e;}
}
async function fetchRemote(){
    await ensureAuth();
    const rows=await request('/rest/v1/home_shopping_sync?select=user_id,app_data,revision,updated_at&user_id=eq.'+encodeURIComponent(auth.user.id));
    if(!Array.isArray(rows)||rows.length>1)throw Error('Unexpected cloud response. No data changed.');
    if(!rows.length)return null;
    const row=rows[0];
    if(row.user_id!==auth.user.id||!revisionValid(row.revision)||!validSnapshot(row.app_data))throw Error('Cloud data is invalid or incompatible. No data changed.');
    return row;
}
function render(){
    if(!$('sync-login-form'))return;
    $('sync-login-form').hidden=!!auth;$('sync-controls').hidden=!auth;
    $('sync-account').textContent=auth?(auth.remember?'Signed in on this device':'Signed in for this session'):'Not signed in';
    const base=linked();
    let summary='Check cloud to see the latest saved version.';
    if(remote===null)summary='No cloud inventory yet. Upload the device with your most current inventory.';
    else if(remote)summary=`Cloud revision ${remote.revision} · ${counts(remote.app_data)}\nLast saved: ${new Date(remote.updated_at).toLocaleString()}\n${base===remote.revision?'This device is linked to this revision.':'This device is not linked to the latest revision. Preserve both copies before replacing data.'}`;
    $('sync-summary').textContent=summary;
    $('sync-auto').checked=enabled();$('sync-auto').disabled=busy||!auth||!supported();
    $('sync-remember').disabled=busy||!supported();
    const canUpload=remote===null&&base===null||!!remote&&base===remote.revision;
    $('sync-upload').disabled=busy||!auth||!canUpload;
    $('sync-download').disabled=busy||!auth||!remote;
    $('sync-export').disabled=busy||!auth||!remote;
    $('sync-check').disabled=busy||!auth;$('sync-logout').disabled=busy||!auth;
    for(const el of $('sync-login-form').elements)el.disabled=busy||(el.id==='sync-remember'&&!supported());
}
function lockUI(){
    const elements=[...document.querySelectorAll('.screen, .bottom-nav, #kitchen-banner')].filter(e=>e.id!=='settings-screen');
    elements.push(...document.querySelectorAll('#settings-screen > :not(#cloud-sync-card)'));
    const states=elements.map(el=>[el,el.inert]);states.forEach(([el])=>el.inert=true);
    return ()=>states.forEach(([el,was])=>el.inert=was);
}
async function run(fn,manual=false,blockUI=manual){
    if(busy||restoring||!ready)return;
    busy=true;render();
    const unlock=blockUI?lockUI():()=>{};
    try{
        const task=async()=>{if(!manual&&!enabled())return;await fn();};
        if(navigator.locks)await navigator.locks.request(LOCK,manual?{}:{ifAvailable:true},async lock=>{if(lock)await task();});
        else if(manual)await task();
    }catch(e){
        if(e.http===401&&auth){auth.expires_at=0;persist();}
        remote=undefined;
        status(e.message==='SYNC_CONFLICT'?'Cloud changed during the save. Both copies were preserved; sync will check again.':e.message,true,'Sync paused');
        nextTry=Date.now()+10000;
    }finally{unlock();busy=false;render();}
}
async function check(){
    remote=await fetchRemote();const local=await exportDatabase();
    if(remote&&sameData(local,remote.app_data)){
        const ok=await checkpoint(remote.revision,local);
        status(ok?'Local and cloud data match.':'Data matches, but the revision could not be saved.',!ok,ok?'Synced':'Sync paused');
    }else status(remote?'Cloud checked. No local data changed.':'Cloud is empty. No data uploaded.',false,'Manual sync');
}
async function signIn(){
    const email=$('sync-email').value.trim(),password=$('sync-password').value,remember=$('sync-remember').checked&&supported();
    $('sync-password').value='';
    const r=await request('/auth/v1/token?grant_type=password',{method:'POST',body:{email,password},token:null});
    auth=normalizeSession(r,remember);remote=undefined;
    if(remember)persist();else remove(SESSION);
    $('sync-email').value='';render();await check();
}
async function save(local,expected){
    await ensureAuth();
    const result=await request('/rest/v1/rpc/save_home_shopping',{method:'POST',body:{p_app_data:local,p_expected_revision:expected}});
    if(result!==expected+1||!revisionValid(result))throw Error('Unexpected save response. Check cloud before trying again.');
    remote={user_id:auth.user.id,app_data:local,revision:result,updated_at:new Date().toISOString()};
    if(!await checkpoint(result,local))throw Error('Cloud saved, but revision tracking failed. Check cloud before another transfer.');
    const current=await exportDatabase();
    status(sameData(current,local)?'Cloud snapshot saved.':'Cloud snapshot saved. Newer local changes are waiting for the next sync.',false,sameData(current,local)?'Synced':'Changes pending');
}
async function upload(){
    assertReady();const expected=remote===null?0:remote?.revision;
    if(expected===undefined||(expected===0?linked()!==null:linked()!==expected))throw Error('Check cloud and link to the latest revision first.');
    const local=await exportDatabase();
    if(!confirm(`Upload this device's snapshot?\n\n${counts(local)}\n${expected===0?'Creates the first cloud copy.':'Replaces cloud revision '+expected+'.'}\nNo local data changes.`))return;
    assertReady();await save(local,expected);
}
async function applyRemote(latest,local){
    assertReady();
    await restoreDatabaseBackup(latest.app_data,local);
    const saved=await checkpoint(latest.revision,latest.app_data);
    remote=latest;
    try{await refreshApp();}catch{status('Cloud data restored. Reopen the app to refresh the display.',true,'Reopen app');return;}
    status(saved?'Cloud data downloaded.':'Cloud data downloaded, but revision tracking failed.',!saved,saved?'Synced':'Sync paused');
}
async function download(){
    assertReady();if(!remote)throw Error('Check cloud first.');
    const local=await exportDatabase(),latest=await fetchRemote();
    if(!latest||latest.revision!==remote.revision){remote=latest;throw Error('Cloud changed. Check cloud again before downloading.');}
    if(sameData(local,latest.app_data)){await checkpoint(latest.revision,local);status('Data already matches.',false,'Synced');return;}
    if(!confirm(`Replace this device's data?\n\nLocal: ${counts(local)}\nCloud: ${counts(latest.app_data)}\n\nThis does NOT merge changes. Confirm only if you have a current private backup of this device.`))return;
    await applyRemote(latest,local);
}
async function autoSync(){
    if(!auth||!enabled()||!navigator.onLine||!idle())return;
    if(badge!=='Synced'&&!badge.startsWith('Conflict'))status('Checking cloud…',false,'Syncing');
    remote=await fetchRemote();
    if(!idle()){status('Sync will resume when you finish editing.',false,'Sync pending');return;}
    const local=await exportDatabase();
    if(remote&&sameData(local,remote.app_data)){
        if(!await checkpoint(remote.revision,local))throw Error('Could not record sync baseline.');
        status('Local and cloud data match.',false,'Synced');return;
    }
    const base=meta();
    if(!base||!remote||remote.revision<base.revision){
        status('First-time setup or missing sync baseline. Use a manual transfer after backing up both copies. Nothing changed.',true,'Setup needed');return;
    }
    const changed=(await digest(local))!==base.hash;
    if(!idle()){status('Sync will resume when you finish editing.',false,'Sync pending');return;}
    if(remote.revision===base.revision){
        if(!changed){status('Cloud data differs unexpectedly from the saved baseline. No changes made.',true,'Sync paused');return;}
        await save(local,base.revision);return;
    }
    if(changed){
        status('Both devices changed. Your local and cloud copies are preserved. Save a backup of each before choosing which copy to keep. Automatic sync will not overwrite either.',true,'Conflict • review');return;
    }
    // Local content is unchanged since the last confirmed common baseline.
    const unlock=lockUI();
    try{await applyRemote(remote,local);}finally{unlock();}
}
async function exportCloud(){
    if(!remote)throw Error('Check cloud first.');
    const url=URL.createObjectURL(new Blob([JSON.stringify(remote.app_data,null,2)],{type:'application/json'})),a=document.createElement('a');
    a.href=url;a.download='home-shopping-cloud-revision-'+remote.revision+'.json';document.body.append(a);a.click();a.remove();setTimeout(()=>URL.revokeObjectURL(url),1000);
    status('Cloud backup download requested. Keep it private.');
}
async function logout(){
    const token=auth?.access_token;clearSession();render();
    if(token&&navigator.onLine){try{await request('/auth/v1/logout?scope=local',{method:'POST',token});}catch{status('Signed out locally. Server session could not be revoked; local inventory is unchanged.',true,'Sign in to sync');return;}}
    status('Signed out on this device. Local inventory is unchanged.',false,'Sign in to sync');
}
function schedule(){
    if(!ready||!auth||!enabled()||busy||restoring||Date.now()<nextTry||!navigator.onLine||!idle())return;
    run(autoSync);
}
function setup(){
    const manual=fn=>e=>{e.preventDefault();run(fn,true);};
    $('sync-login-form').addEventListener('submit',manual(signIn));
    $('sync-check').addEventListener('click',manual(check));
    $('sync-upload').addEventListener('click',manual(upload));$('sync-download').addEventListener('click',manual(download));$('sync-export').addEventListener('click',manual(exportCloud));$('sync-logout').addEventListener('click',manual(logout));
    $('sync-auto').addEventListener('change',()=>{
        if(!auth||!supported())return;
        const on=$('sync-auto').checked;
        if(!put(accountKey(PREF),String(on))){status('Could not save sync preference.',true);render();return;}
        badge=on?'Sync pending':'Manual sync';
        status(on?'Automatic sync enabled. It will check when you finish editing.':'Automatic sync paused on this device.',false,badge);render();if(on)setTimeout(schedule,3000);
    });
    for(const type of ['pointerdown','keydown','input','change'])document.addEventListener(type,()=>{lastActivity=Date.now();},true);
    let changeTimer;
    window.cloudLocalChanged=()=>{
        if(!ready||!auth||!enabled())return;
        if(!badge.startsWith('Conflict'))badge='Changes pending';
        updateConnectionStatus();
        clearTimeout(changeTimer);changeTimer=setTimeout(schedule,3000);
    };
    window.addEventListener('online',()=>{nextTry=0;schedule();});
    window.addEventListener('focus',schedule);
    document.addEventListener('visibilitychange',schedule);
    window.addEventListener('storage',e=>{if(e.key===SESSION&&auth?.remember&&!sessionValid(read(SESSION))&&!busy){auth=null;remote=undefined;badge='Sign in to sync';render();updateConnectionStatus();}});
    setInterval(schedule,15000);
    render();
}
document.addEventListener('DOMContentLoaded',setup);
window.addEventListener('home-shopping-ready',()=>{
    ready=true;const saved=read(SESSION);
    if(supported()&&sessionValid(saved)&&saved.remember){auth=saved;badge=enabled()?'Sync pending':'Manual sync';render();if(navigator.onLine)run(check,true,false);}
    else badge='Local storage';
    updateConnectionStatus();
});
})();
