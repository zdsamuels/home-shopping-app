/* Local grocery barcode recognition. Only an unlinked code is sent to the product lookup service.
   Retail UPC-A, UPC-E, EAN-8 and EAN-13; GTIN-14 is accepted manually. */
function gtinChecksumValid(code){
    if(typeof code!=="string"||!/^\d+$/.test(code)||![8,12,13,14].includes(code.length)||/^0+$/.test(code))return false;
    let sum=0,weight=3;
    for(let i=code.length-2;i>=0;i--){sum+=Number(code[i])*weight;weight=4-weight;}
    return (10-sum%10)%10===Number(code.at(-1));
}
function expandUPCE(code){
    if(!/^[01]\d{7}$/.test(code))return null;
    const [ns,a,b,c,d,e,f,check]=code;
    const middle=f<="2"?a+b+f+"0000"+c+d+e:f==="3"?a+b+c+"00000"+d+e:f==="4"?a+b+c+d+"00000"+e:a+b+c+d+e+"0000"+f;
    const expanded=ns+middle+check;
    return gtinChecksumValid(expanded)?expanded:null;
}
function normalizeProductBarcode(raw,format="auto"){
    if(typeof raw!=="string")return null;
    const code=raw.trim().replace(/[\s-]/g,"");
    if(!/^\d{8,14}$/.test(code))return null;
    if(format==="upc_e")return expandUPCE(code);
    if(format==="ean_8"&&code.length!==8||format==="upc_a"&&code.length!==12||
        format==="ean_13"&&code.length!==13||format==="gtin_14"&&code.length!==14)return null;
    if(!gtinChecksumValid(code))return null;
    // UPC-A may be represented as an EAN-13 beginning with zero.
    return code.length===13&&code[0]==="0"?code.slice(1):code;
}
function barcodeKey(raw){const code=normalizeProductBarcode(raw);return code?code.padStart(14,"0"):null;}
function itemProductBarcodes(item){
    if(!Array.isArray(item?.barcodes))return [];
    return item.barcodes.map(x=>normalizeProductBarcode(x)).filter(Boolean);
}
function matchingBarcodeItems(raw,items){
    const key=barcodeKey(raw);
    return key?items.filter(item=>itemProductBarcodes(item).some(code=>barcodeKey(code)===key)):[];
}
function readBarcodeList(value){
    const codes=[],seen=new Set();
    for(const raw of String(value??"").split(/[\n,;]+/).map(s=>s.trim()).filter(Boolean)){
        const code=normalizeProductBarcode(raw),key=barcodeKey(code);
        if(!key)throw Error("Invalid barcode: "+raw.slice(0,40)+". Enter a complete UPC/EAN code (including its check digit). For UPC-E use the scanner's UPC-E option.");
        if(!seen.has(key)){codes.push(code);seen.add(key);}
    }
    if(codes.length>100)throw Error("An item can have up to 100 linked barcodes.");
    return codes;
}
function mergeProductBarcodes(oldCodes,newCodes){
    return readBarcodeList([...oldCodes,...newCodes].join("\n"));
}
// This is used inside the items read-write transaction, not only on the UI snapshot.
function assertBarcodeOwnership(updated,records){
    const codes=readBarcodeList((updated.barcodes||[]).join("\n"));
    if(codes.length!==(updated.barcodes||[]).length)throw Error("Remove duplicate barcode entries.");
    for(const code of codes){
        const other=matchingBarcodeItems(code,records).find(item=>item.id!==updated.id);
        if(other)throw Error("Barcode "+code+" is already linked to "+other.name+". Remove it there before linking it to a different item.");
    }
}
function barcodeEditorValue(item){return itemProductBarcodes(item).join("\n");}
function readBarcodeEditor(prefix){
    const input=document.getElementById(prefix+"-barcodes");
    if(!input)return [];
    try{return readBarcodeList(input.value);}
    catch(e){const panel=document.getElementById(prefix+"-barcode-panel");if(panel)panel.open=true;throw e;}
}

// Each symbol is four alternating runs totalling seven modules. A G symbol
// reverses the L widths; right symbols use the L widths with inverted colors.
const RETAIL_L=[[3,2,1,1],[2,2,2,1],[2,1,2,2],[1,4,1,1],[1,1,3,2],[1,2,3,1],[1,1,1,4],[1,3,1,2],[1,2,1,3],[3,1,1,2]];
const EAN_PARITY=["LLLLLL","LLGLGG","LLGGLG","LLGGGL","LGLLGG","LGGLLG","LGGGLL","LGLGLG","LGLGGL","LGGLGL"];
const UPCE_PARITY=["GGGLLL","GGLGLL","GGLLGL","GGLLLG","GLGGLL","GLLGGL","GLLLGG","GLGLGL","GLGLLG","GLLGLG"];
function barcodeRuns(samples,threshold){
    if(!samples.length)return [];
    let color=samples[0]<threshold?1:0,length=0;const runs=[];
    for(const value of samples){const next=value<threshold?1:0;
        if(next!==color){runs.push({color,length});color=next;length=0;}length++;}
    runs.push({color,length});return runs;
}
function widthScore(widths,pattern){
    const scale=widths.reduce((a,b)=>a+b,0)/pattern.reduce((a,b)=>a+b,0);
    if(scale<1.35)return Infinity;
    const errors=widths.map((w,i)=>Math.abs(w/scale-pattern[i]));
    if(Math.max(...errors)>.76)return Infinity;
    return errors.reduce((a,b)=>a+b,0);
}
function decodeRetailDigit(runs,offset,both,reference){
    const widths=runs.slice(offset,offset+4).map(r=>r.length);
    if(widths.length!==4)return null;
    const module=widths.reduce((a,b)=>a+b,0)/7;
    if(module<reference*.58||module>reference*1.65)return null;
    const candidates=[];
    RETAIL_L.forEach((pattern,digit)=>{
        candidates.push({digit,parity:"L",score:widthScore(widths,pattern)});
        if(both)candidates.push({digit,parity:"G",score:widthScore(widths,[...pattern].reverse())});
    });
    candidates.sort((a,b)=>a.score-b.score);
    return candidates[0].score<=1.65&&candidates[1].score-candidates[0].score>.22?candidates[0]:null;
}
function guardWidth(runs,index,count,black,reference){
    const section=runs.slice(index,index+count);
    if(section.length!==count||section[0].color!==black)return null;
    const widths=section.map(r=>r.length),module=widths.reduce((a,b)=>a+b,0)/count;
    if(reference&&(module<reference*.58||module>reference*1.65))return null;
    return widthScore(widths,Array(count).fill(1))<=count*.44?module:null;
}
function decodeRetailRuns(runs){
    const found=new Set();
    for(let i=1;i<runs.length-3;i++){
        const start=guardWidth(runs,i,3,1);
        if(!start||runs[i-1].color!==0||runs[i-1].length<4*start)continue;
        // Require both guard patterns and quiet spaces, then parity and checksum.
        for(const n of [6,4]){
            const mid=i+3+4*n,end=mid+5+4*n;
            const middle=guardWidth(runs,mid,5,0,start),finish=guardWidth(runs,end,3,1,start);
            if(!middle||!finish||!runs[end+3]||runs[end+3].color!==0||runs[end+3].length<4*finish)continue;
            const left=[],right=[];
            for(let j=0;j<n;j++){left.push(decodeRetailDigit(runs,i+3+4*j,n===6,start));right.push(decodeRetailDigit(runs,mid+5+4*j,false,finish));}
            if([...left,...right].some(x=>!x))continue;
            const parity=left.map(x=>x.parity).join(""),first=n===6?EAN_PARITY.indexOf(parity):parity==="LLLL"?null:-1;
            if(first===-1)continue;
            const code=normalizeProductBarcode((first===null?"":String(first))+left.map(x=>x.digit).join("")+right.map(x=>x.digit).join(""));
            if(code)found.add(code);
        }
        // UPC-E uses a six-run alternating end guard and no middle guard.
        const end=i+27,finish=guardWidth(runs,end,6,0,start);
        if(!finish||!runs[end+6]||runs[end+6].color!==0||runs[end+6].length<4*finish)continue;
        const digits=Array.from({length:6},(_,j)=>decodeRetailDigit(runs,i+3+4*j,true,start));
        if(digits.some(x=>!x))continue;
        const parity=digits.map(x=>x.parity).join("");
        let ns=0,check=UPCE_PARITY.indexOf(parity);
        if(check<0){ns=1;check=UPCE_PARITY.indexOf(parity.replace(/[LG]/g,c=>c==="L"?"G":"L"));}
        if(check<0)continue;
        const code=expandUPCE(String(ns)+digits.map(x=>x.digit).join("")+check);
        if(code)found.add(code);
    }
    return [...found];
}
function decodeBarcodeLine(samples){
    if(samples.length<100)return [];
    const hist=new Uint32Array(256);
    for(const v of samples)hist[Math.max(0,Math.min(255,Math.round(v)))]++;
    const quantile=p=>{let count=0;for(let i=0;i<256;i++){count+=hist[i];if(count>=samples.length*p)return i;}return 255;};
    const low=quantile(.07),high=quantile(.93);
    const found=new Set();
    const test=runs=>{
        if(runs.length<33||runs.length>420)return;
        for(const code of [...decodeRetailRuns(runs),...decodeRetailRuns([...runs].reverse())])found.add(code);
    };
    if(high-low>=35)for(const fraction of [.5,.38,.62])test(barcodeRuns(samples,low+(high-low)*fraction));
    if(found.size)return [...found];
    // Local lighting changes and curved packages can make a single global
    // threshold ineffective. Use interpolated local contrast only as a fallback.
    // Very dark or flat areas remain white, preventing spurious runs.
    if(high-low<25)return [];
    const n=samples.length,block=Math.max(24,Math.round(n/28)),thresholds=[],contrasts=[];
    for(let center=0;center<n+block;center+=block){
        let min=255,max=0;
        for(let i=Math.max(0,center-block);i<Math.min(n,center+block+1);i++){min=Math.min(min,samples[i]);max=Math.max(max,samples[i]);}
        thresholds.push((min+max)/2);contrasts.push(max-min);
    }
    const adjusted=samples.map((v,i)=>{
        const idx=Math.floor(i/block),frac=i/block-idx;
        const cutoff=thresholds[idx]*(1-frac)+thresholds[idx+1]*frac;
        const contrast=contrasts[idx]*(1-frac)+contrasts[idx+1]*frac;
        return contrast<28?255:128+v-cutoff;
    });
    test(barcodeRuns(adjusted,128));
    return [...found];
}
// CSS object-fit:cover (plus optional digital magnification) defines the
// same centered camera region used by the decoder. Never upscale pixels.
function barcodeVisibleCrop(vw,vh,pw,ph,zoom=1){
    if(!vw||!vh)return {x:0,y:0,w:0,h:0};
    if(!(pw>0&&ph>0)){pw=vw;ph=vh;}
    const scale=Math.max(pw/vw,ph/vh)*Math.max(1,zoom);
    const w=Math.min(vw,pw/scale),h=Math.min(vh,ph/scale);
    return {x:(vw-w)/2,y:(vh-h)/2,w,h};
}
function decodeBarcodeFrame(image){
    const {width:w,height:h,data}=image;
    if(!w||!h||!data)return [];
    const votes=new Map();
    function scan(vertical,location,slope){
        const n=vertical?h:w,other=vertical?w:h,center=Math.floor(other*location),values=[];
        for(let i=0;i<n;i++){
            const pos=Math.round(center+(i-(n-1)/2)*slope);
            if(pos<0||pos>=other)continue;
            const x=vertical?pos:i,y=vertical?i:pos,offset=4*(y*w+x);
            values.push(data[offset]*.299+data[offset+1]*.587+data[offset+2]*.114);
        }
        let codes=decodeBarcodeLine(values);
        if(!codes.length&&location>=.30&&location<=.70&&slope===0){
            const margin=Math.floor(values.length*.07);
            codes=decodeBarcodeLine(values.slice(margin,values.length-margin));
        }
        for(const code of codes)votes.set(code,(votes.get(code)||0)+1);
    }
    // Horizontal lines cross upright label bars. Also read rotated labels,
    // and widen the search only when the central band has no stable result.
    for(const vertical of [false,true]){
        for(const y of [.3,.4,.45,.5,.55,.6,.7])scan(vertical,y,0);
        for(const y of [.43,.57])for(const slope of [-.16,.16])scan(vertical,y,slope);
    }
    if(![...votes.values()].some(n=>n>=2)){
        for(const vertical of [false,true]){
            for(const y of [.18,.24,.76,.82])scan(vertical,y,0);
            for(const y of [.37,.5,.63])for(const slope of [-.48,-.30,.30,.48])scan(vertical,y,slope);
        }
    }
    return [...votes].filter(([,n])=>n>=2).map(([code])=>code);
}

// Product lookup uses the public, read-only Open Food Facts v3 endpoint, including its sister catalogs.
// Keep catalog results in temporary memory; inventory remains independent.
function catalogText(value,max=180){
    return typeof value==="string"?value.replace(/[\u0000-\u001f\u007f]/g," ").replace(/\s+/g," ").trim().slice(0,max):"";
}
const CATALOG_SOURCES={
    food:{name:"Open Food Facts",host:"world.openfoodfacts.org"},
    beauty:{name:"Open Beauty Facts",host:"world.openbeautyfacts.org"},
    petfood:{name:"Open Pet Food Facts",host:"world.openpetfoodfacts.org"},
    product:{name:"Open Products Facts",host:"world.openproductsfacts.org"}
};
function catalogProduct(payload,code,responseUrl=""){
    if(!payload||payload.status==="failure"||payload.status===0||!payload.product)return null;
    const p=payload.product,returned=String(p.code||payload.code||"");
    if(!barcodeKey(returned)||barcodeKey(returned)!==barcodeKey(code))return null;
    const name=catalogText(p.product_name_en)||catalogText(p.product_name);
    if(!name)return null;
    let sourceType=Object.keys(CATALOG_SOURCES).find(k=>k===p.product_type)||"food";
    try{
        const host=new URL(responseUrl).hostname;
        const redirected=Object.keys(CATALOG_SOURCES).find(k=>CATALOG_SOURCES[k].host===host);
        if(redirected)sourceType=redirected;
    }catch{}
    return {name,brand:catalogText(p.brands,100),size:catalogText(p.quantity,60),generic:catalogText(p.generic_name_en)||catalogText(p.generic_name),code,sourceType};
}
function catalogWords(value){
    return String(value||"").normalize("NFKD").replace(/[\u0300-\u036f]/g,"").toLowerCase().replace(/[^a-z0-9]+/g," ").trim();
}
function catalogSuggestions(product,items){
    if(!product)return [];
    let name=catalogWords(product.name),generic=catalogWords(product.generic);
    // Strip a leading or trailing listed brand, never arbitrary adjectives.
    for(const b of product.brand.split(",")){
        const brand=catalogWords(b);if(!brand)continue;
        if(name.startsWith(brand+" "))name=name.slice(brand.length+1);
        if(name.endsWith(" "+brand))name=name.slice(0,-brand.length-1);
    }
    // Only remove a trailing package size if it is explicit in the returned data.
    const size=catalogWords(product.size);
    if(size&&name.endsWith(" "+size))name=name.slice(0,-size.length-1);
    const ranked=items.map(item=>{
        const key=catalogWords(item.name);
        if(!key)return {item,score:0};
        const exact=key===name||key===catalogWords(product.name);
        const phrase=key.length>=4&&(" "+name+" ").includes(" "+key+" ");
        // A generic category alone must not outrank a specific name.
        const score=exact?100:phrase?50+Math.min(25,key.split(" ").length*5):generic===key&&key.length>=4?35:0;
        return {item,score};
    }).filter(x=>x.score>0).sort((a,b)=>b.score-a.score||a.item.name.localeCompare(b.item.name));
    const best=ranked[0]?.score||0;
    return ranked.filter(x=>best===100?x.score===100:best>=50?x.score>=50:true).slice(0,3);
}
const catalogCache=new Map();
let catalogLastRequest=0;
async function fetchCatalogProduct(code,signal){
    if(!barcodeKey(code))return {state:"missing"};
    if(navigator.onLine===false||typeof fetch!=="function")return {state:"offline"};
    const key=barcodeKey(code),cached=catalogCache.get(key);
    if(cached&&Date.now()-cached.time<600000)return cached.result;
    // At most one new lookup per second; local and cached matches never use the network.
    if(catalogLastRequest&&Date.now()-catalogLastRequest<1000)return {state:"wait"};
    catalogLastRequest=Date.now();
    const url="https://world.openfoodfacts.org/api/v3/product/"+encodeURIComponent(code)+".json?fields=code,product_name,product_name_en,generic_name,generic_name_en,brands,quantity,product_type&product_type=all&lc=en&app_name=HomeShopping&app_version=0.6.11";
    const options={method:"GET",credentials:"omit",referrerPolicy:"no-referrer",signal,headers:{"Accept":"application/json","User-Agent":"HomeShopping/0.6.11 ("+(typeof location!=="undefined"?location.origin:"Home Shopping web app")+")"}};
    let response;
    try{
        response=await fetch(url,options);
    }catch(e){
        // Some browsers disallow a custom User-Agent or its CORS preflight.
        // The query still identifies the app; do not retry on abort or HTTP errors.
        if(signal?.aborted||!(e instanceof TypeError))throw e;
        response=await fetch(url,{...options,headers:{"Accept":"application/json"}});
    }
    if(response.status===429)return {state:"limited"};
    if(response.status!==404&&!response.ok)return {state:"error"};
    const product=response.status===404?null:catalogProduct(await response.json(),code,response.url);
    const result=product?{state:"found",product}:{state:"missing"};
    if(catalogCache.size>=50)catalogCache.delete(catalogCache.keys().next().value);
    catalogCache.set(key,{result,time:Date.now()});return result;
}

// Scanner UI: camera is opened only on request and closed on navigation,
// backgrounding, cancellation, a successful read or a permission race.
(() => {
"use strict";
const $=id=>document.getElementById(id);
const nativeFormats=["ean_13","ean_8","upc_a","upc_e"];
let returnScreen="inventory",selected=null,stream=null,generation=0,timer=null,detector=null,canvas=null,lastCode=null,streak=0,startedAt=0,working=false;
let lookupController=null,lookupToken=0,lookupResult=null;
let cameraTrack=null,cameraCaps={},cameraConstraints={},cameraAdjustments={},digitalZoom=1,zoomBusy=false;
function updateZoom(value,displayValue=value){
    digitalZoom=Math.min(3,Math.max(1,Number(value)||1));
    const video=$("barcode-video");if(video.style)video.style.transform="scale("+digitalZoom+")";
    const displayed=Math.max(1,Number(displayValue)||1);
    $("barcode-zoom").value=String(Math.min(3,displayed));
    $("barcode-zoom-value").textContent=displayed.toFixed(1).replace(/\.0$/,"")+"×";
    lastCode=null;streak=0;
}
async function requestFocus(track=cameraTrack){
    if(!track||!track.applyConstraints||zoomBusy)return;
    const modes=cameraCaps.focusMode||[];
    const mode=modes.includes("continuous")?"continuous":modes.includes("single-shot")?"single-shot":null;
    if(!mode)return;
    const token=generation;
    zoomBusy=true;
    try{
        await track.applyConstraints({...cameraConstraints,advanced:[{...cameraAdjustments,focusMode:mode}]});
        if(token===generation){cameraAdjustments.focusMode=mode;lastCode=null;streak=0;}
    }catch{}finally{if(token===generation)zoomBusy=false;}
}
async function configureCamera(track,token){
    cameraTrack=track;
    try{cameraCaps=track?.getCapabilities?.()||{};}catch{cameraCaps={};}
    const supportedFocus=(cameraCaps.focusMode||[]).some(m=>m==="continuous"||m==="single-shot");
    $("barcode-focus").hidden=!supportedFocus;
    $("barcode-camera-hint").textContent="Keep the whole barcode in view. Hold back until sharp, then zoom if needed.";
    if(supportedFocus)await requestFocus(track);
    if(token!==generation)return;
    // Device selection is local and optional. Default to the browser's rear camera.
    try{
        const all=(await navigator.mediaDevices.enumerateDevices?.()||[]).filter(d=>d.kind==="videoinput"&&d.deviceId);
        if(token!==generation)return;
        const rear=all.filter(d=>/back|rear|environment/i.test(d.label));
        const available=rear.length?rear:all;
        const current=track?.getSettings?.().deviceId;
        if(current&&!available.some(d=>d.deviceId===current)){
            const active=all.find(d=>d.deviceId===current);if(active)available.unshift(active);
        }
        const picker=$("barcode-camera-switch");
        picker.replaceChildren(...available.map((d,i)=>new Option(d.label||"Camera "+(i+1),d.deviceId)));
        if(current)picker.value=current;
        $("barcode-camera-switch-row").hidden=available.length<2;
    }catch{}
}
async function setCameraZoom(value){
    const track=cameraTrack,token=generation;
    if(!track||zoomBusy)return;
    const requested=Math.min(3,Math.max(1,Number(value)||1)),range=cameraCaps.zoom;
    // Prefer real camera zoom when exposed. Otherwise magnify the preview
    // and scan the exact visible sensor crop, without interpolating resolution.
    if(range&&Number.isFinite(range.min)&&Number.isFinite(range.max)&&range.max>range.min&&track.applyConstraints){
        zoomBusy=true;$("barcode-zoom").disabled=true;
        const target=Math.max(range.min,Math.min(range.max,requested));
        try{
            await track.applyConstraints({...cameraConstraints,advanced:[{...cameraAdjustments,zoom:target}]});
            if(token!==generation)return;
            const real=track.getSettings?.().zoom;
            if(typeof real==="number"&&Math.abs(real-target)<.16){
                cameraAdjustments.zoom=real;
                updateZoom(Math.max(1,requested/Math.max(real,.1)),Math.max(real,requested));
                return;
            }
        }catch{}finally{if(token===generation){zoomBusy=false;$("barcode-zoom").disabled=false;}}
    }
    if(token===generation){const real=track.getSettings?.().zoom||1;updateZoom(Math.max(1,requested/Math.max(real,.1)),Math.max(real,requested));}
}
function cancelLookup(){lookupToken++;if(lookupController){lookupController.abort();lookupController=null;}}
function setManual(open){$("barcode-manual-panel").open=open;}
function captureMessage(value){message(value);$("barcode-message").className="muted barcode-captured";}
function message(value){$("barcode-message").className="muted";$("barcode-message").textContent=value;$("barcode-live-message").textContent=value;}
function clearResult(){cancelLookup();lookupResult=null;selected=null;$("barcode-result").hidden=true;$("barcode-result").replaceChildren();}
function stopScanner(){
    generation++;clearTimeout(timer);timer=null;
    if(stream){for(const track of stream.getTracks())track.stop();stream=null;}
    const video=$("barcode-video");
    if(video){video.pause();video.srcObject=null;}
    $("barcode-camera-area").hidden=true;$("barcode-camera-start").disabled=false;$("barcode-camera-start").textContent=selected?"Scan another barcode":"Start camera";
    detector=null;canvas=null;lastCode=null;streak=0;cameraTrack=null;cameraCaps={};cameraConstraints={};cameraAdjustments={};zoomBusy=false;updateZoom(1);$("barcode-zoom").disabled=false;
    $("barcode-camera-switch-row").hidden=true;$("barcode-focus").hidden=true;document.body?.classList?.remove("barcode-live");
}
window.barcodeScreenChanged=name=>{if(name!=="barcode"){cancelLookup();if(stream||$("barcode-camera-start")?.disabled)stopScanner();}};
function openScanner(){
    returnScreen=activeScreen;stopScanner();clearResult();
    $("barcode-number").value="";$("barcode-format").value="auto";
    message("");setManual(false);showScreen("barcode");
    return startScanner();
}
function renderResult(){
    if(!selected)return;
    const code=selected,matches=matchingBarcodeItems(code,appItems),panel=$("barcode-result");
    panel.hidden=false;panel.replaceChildren();
    const heading=document.createElement("h3");heading.textContent=matches.length===1?matches[0].name:matches.length>1?"Conflicting saved matches":"New barcode";panel.append(heading);
    const info=document.createElement("p");info.className="muted";info.textContent="Barcode: "+code;panel.append(info);
    const button=(label,handler,primary=false,parent=panel)=>{
        const b=document.createElement("button");b.type="button";b.className=primary?"primary-button":"secondary-button";b.textContent=label;
        b.addEventListener("click",async()=>{if(working)return;working=true;b.disabled=true;try{await handler();}catch(e){console.error(e);message(e.message||"Unable to complete barcode action.");}finally{working=false;b.disabled=false;}});parent.append(b);return b;
    };
    if(matches.length){
        if(matches.length>1){
            const warning=document.createElement("p");warning.className="warning-text";warning.textContent="This barcode is linked to more than one item. Edit those items to resolve the conflict before using this barcode.";panel.append(warning);
            for(const item of matches)button("Edit "+item.name,()=>editMatched(item.id));
        }else{
            const item=matches[0],stock=inventoryFor(item.id),q=quantityInfo(item);
            const detail=document.createElement("p");detail.textContent=[statusLabel(stock?.status),q?quantityLabel(q.count,q.unit||"unit")+(q.kind==="spare"?" spare":""):"Quantity not tracked",item.storage||""].filter(Boolean).join(" · ");panel.append(detail);
            button("Open item",()=>editMatched(item.id),true);
            if(item.restock!==false)button(appShoppingList.some(x=>x.itemId===item.id)?"Already on shopping list":"Add to shopping list",async()=>{
                if(!appShoppingList.some(x=>x.itemId===item.id)){await addToShoppingList(item.id);await refreshApp();}
                if(activeScreen==="barcode"&&selected===code){renderResult();message(item.name+" is on your shopping list.");}
            }).disabled=appShoppingList.some(x=>x.itemId===item.id);
        }
    }else{
        const productArea=document.createElement("div");productArea.id="barcode-product-area";productArea.className="barcode-product";panel.append(productArea);
        const description=document.createElement("p");description.textContent="Link this package to an item you already track, or create a new item.";panel.append(description);
        const search=document.createElement("input");search.type="search";search.placeholder="Search existing items";search.setAttribute("aria-label","Search existing items");panel.append(search);
        const choice=document.createElement("select");choice.setAttribute("aria-label","Existing item");panel.append(choice);
        const link=button("Link to selected item",async()=>{
            const id=choice.value;if(!id)return;
            await editMatched(id,code);
        },true);
        const populate=()=>{
            choice.replaceChildren(new Option("Choose an item",""));
            const term=search.value.trim().toLocaleLowerCase();
            for(const item of sortItems(appItems).filter(x=>x.name.toLocaleLowerCase().includes(term)))choice.append(new Option(item.name,item.id));
            link.disabled=true;
        };
        search.addEventListener("input",populate);choice.addEventListener("change",()=>{link.disabled=!choice.value;});populate();
        button("Create new item",()=>openBarcodeAdd(code,lookupResult?.product?.name));
        const lookup=document.createElement("a");lookup.href="https://world.openfoodfacts.org/product/"+encodeURIComponent(code);lookup.target="_blank";lookup.rel="noopener noreferrer";lookup.textContent="View product on Open Food Facts";lookup.className="barcode-lookup";panel.append(lookup);
        renderCatalogArea(productArea,button,code);
        if(!lookupResult)lookupProduct(code,productArea,button);
    }
}
function renderCatalogArea(area,button,code){
    area.replaceChildren();
    const addText=(tag,value,cls="")=>{const el=document.createElement(tag);el.textContent=value;el.className=cls;area.append(el);return el;};
    const state=lookupResult?.state||"loading";
    if(state==="found"){
        const p=lookupResult.product,sourceInfo=CATALOG_SOURCES[p.sourceType]||CATALOG_SOURCES.food;
        const sourceUrl="https://"+sourceInfo.host+"/product/"+encodeURIComponent(code);
        const external=area.parentElement?.querySelector(".barcode-lookup");
        if(external){external.href=sourceUrl;external.textContent="View product on "+sourceInfo.name;}
        addText("h3",p.name);
        const metadata=[p.brand,p.size].filter(Boolean).join(" · ");if(metadata)addText("p",metadata,"muted");
        const suggestions=catalogSuggestions(p,appItems);
        if(suggestions.length){
            addText("p","Suggested inventory match"+(suggestions.length>1?"es":""),"muted");
            for(const {item} of suggestions){
                const row=document.createElement("div");row.className="barcode-match-row";area.append(row);
                const q=quantityInfo(item),detail=document.createElement("p");
                detail.className="muted";detail.textContent=[statusLabel(inventoryFor(item.id)?.status),q?quantityLabel(q.count,q.unit||"unit")+(q.kind==="spare"?" spare":""):"Quantity not tracked",item.storage||""].filter(Boolean).join(" · ");row.append(detail);
                button("Confirm "+item.name,async()=>{
                    await linkProductBarcode(item.id,code);
                    await refreshApp();
                    if(activeScreen==="barcode"&&selected===code){renderResult();captureMessage("Linked to "+item.name+". Ready to scan another.");}
                },true,row);
            }
        }else addText("p","No clear inventory match. Choose an existing item or create a new one.","muted");
        const credit=addText("p","Product data: ","barcode-attribution");
        const source=document.createElement("a");source.href=sourceUrl;source.textContent=sourceInfo.name;source.target="_blank";source.rel="noopener noreferrer";credit.append(source);
        const license=document.createElement("a");license.href="https://opendatacommons.org/licenses/odbl/1-0/";license.textContent=" (ODbL)";license.target="_blank";license.rel="noopener noreferrer";credit.append(license);
        addText("p","Confirm against the package.","muted");
    }else{
        const messages={loading:"Looking up product…",offline:"Offline — link it manually, or try again when online.",missing:"Barcode read successfully, but no product name was found in the connected catalogs. Link it once to recognize it next time.",limited:"Product lookup is busy. Try again later or link manually.",wait:"Please wait a moment before another online lookup.",error:"Could not reach the product database. Link it manually or retry."};
        addText("p",messages[state]||messages.error,"muted");
        if(["offline","error","limited","wait"].includes(state))button("Retry product lookup",()=>lookupProduct(code,area,button),false,area);
    }
}
async function lookupProduct(code,area,button){
    cancelLookup();const token=lookupToken;
    lookupResult={state:"loading"};renderCatalogArea(area,button,code);
    const controller=new AbortController();lookupController=controller;
    // A stalled response must not block manual linking. Abort when the scan changes.
    const deadline=setTimeout(()=>controller.abort(),8000);
    let result;
    try{result=await fetchCatalogProduct(code,controller.signal);}
    catch{result={state:"error"};}
    finally{clearTimeout(deadline);}
    if(token!==lookupToken||activeScreen!=="barcode"||selected!==code)return;
    lookupController=null;lookupResult=result;
    // Local data can have changed during the lookup (including a cloud pull).
    if(matchingBarcodeItems(code,appItems).length)renderResult();
    else renderCatalogArea(area,button,code);
}
async function editMatched(id,code=null){
    if(!appItems.some(item=>item.id===id))throw Error("This item no longer exists. Scan again.");
    await editItem(id);
    if(activeScreen!=="edit-item")throw Error("Unable to open this item. Scan again.");
    editReturnScreen=["inventory","items","shopping","add"].includes(returnScreen)?returnScreen:"inventory";
    if(code){
        const input=$("edit-barcodes");input.value=mergeProductBarcodes(readBarcodeList(input.value),[code]).join("\n");
        $("edit-barcode-panel").open=true;
    }
}
async function openBarcodeAdd(code,suggestedName=""){
    const previous=readBarcodeList($("add-barcodes").value);
    const draftName=$("item-name").value.trim();
    const hasOtherCode=previous.length&&!previous.some(x=>barcodeKey(x)===barcodeKey(code));
    if((hasOtherCode||(draftName&&returnScreen!=="add"))&&!confirm("Quick Add has an unsaved draft. Add this barcode to that draft?"))return;
    if(!draftName&&!previous.length&&returnScreen!=="add"){
        $("add-destination").value=returnScreen==="inventory"?"inventory":returnScreen==="items"?"database":"shopping";
        syncFreshnessAddDestination();
    }
    const storageSelect=$("add-item-storage"),previousLocation=storageSelect.value,locations=await getStorageLocationNames();
    if(activeScreen!=="barcode"||selected!==code)return;
    storageSelect.replaceChildren(new Option("Unassigned",""),...locations.map(name=>new Option(name,name)));
    storageSelect.value=locations.includes(previousLocation)?previousLocation:"";
    $("add-barcodes").value=mergeProductBarcodes(previous,[code]).join("\n");$("add-barcode-panel").open=true;
    if(!draftName&&suggestedName){$("item-name").value=suggestedName;suggestAddUnit(lookupResult?.product||null);}
    showScreen("add");$("item-name").focus();
}
function accept(raw,format="auto",camera=false){
    const code=normalizeProductBarcode(raw,format);
    if(!code){clearResult();setManual(true);message("That barcode is incomplete or has an invalid check digit. Check the digits and format.");return false;}
    stopScanner();clearResult();selected=code;$("barcode-number").value=code;$("barcode-format").value="auto";
    $("barcode-camera-start").textContent="Scan another barcode";
    if(camera){setManual(false);try{navigator.vibrate?.(60);}catch{}}
    renderResult();captureMessage((camera?"✓ Barcode captured automatically. ":"✓ Barcode accepted. ")+(matchingBarcodeItems(code,appItems).length?"Saved match found.":"Review the item below."));
    return true;
}
async function detectionLoop(token){
    if(token!==generation||!stream)return;
    if(Date.now()-startedAt>60000){stopScanner();setManual(true);message("Camera stopped after a minute. Restart it or enter the number.");return;}
    if(zoomBusy){timer=setTimeout(()=>detectionLoop(token),240);return;}
    const video=$("barcode-video");let codes=[];
    try{
        if(video.readyState>=2&&video.videoWidth>0){
            const view=$("barcode-viewfinder");
            const crop=barcodeVisibleCrop(video.videoWidth,video.videoHeight,view.clientWidth,view.clientHeight,digitalZoom);
            if(detector){
                try{const results=await detector.detect(video);codes=results.filter(r=>{
                    const b=r.boundingBox;if(!b)return true;
                    return b.x>=crop.x-3&&b.y>=crop.y-3&&b.x+b.width<=crop.x+crop.w+3&&b.y+b.height<=crop.y+crop.h+3;
                }).map(r=>normalizeProductBarcode(r.rawValue,r.format)).filter(Boolean);}
                catch{detector=null;}
            }
            if(token!==generation)return;
            if(!codes.length){
                const scale=Math.min(1,1800/Math.max(crop.w,crop.h)),w=Math.max(1,Math.round(crop.w*scale)),h=Math.max(1,Math.round(crop.h*scale));
                canvas ||= document.createElement("canvas");if(canvas.width!==w)canvas.width=w;if(canvas.height!==h)canvas.height=h;
                const ctx=canvas.getContext("2d",{willReadFrequently:true});ctx.drawImage(video,crop.x,crop.y,crop.w,crop.h,0,0,w,h);
                codes=decodeBarcodeFrame(ctx.getImageData(0,0,w,h));
            }
            const unique=[...new Map(codes.map(c=>[barcodeKey(c),c])).values()];
            if(unique.length===1){
                const code=unique[0],key=barcodeKey(code);
                streak=lastCode===key?streak+1:1;lastCode=key;
                if(streak>=2){accept(code,"auto",true);return;}
                message("Barcode detected — hold steady…");
            }else{lastCode=null;streak=0;message(unique.length?"Aim at one barcode at a time.":"Hold the whole barcode inside the frame. If blurry, move back and zoom.");}
        }
    }catch(e){console.warn("Barcode frame not readable",e);}
    if(token===generation)timer=setTimeout(()=>detectionLoop(token),240);
}
async function startScanner(deviceId=null){
    if(working)return;
    stopScanner();clearResult();setManual(false);
    $("barcode-camera-start").textContent="Start camera";
    if(!navigator.mediaDevices?.getUserMedia||window.isSecureContext===false){setManual(true);message("Camera access needs a supported browser on HTTPS or localhost. Enter the barcode below instead.");return;}
    const token=generation;$("barcode-camera-start").disabled=true;message("Waiting for camera permission…");
    try{
        cameraConstraints={...(deviceId?{deviceId:{exact:deviceId}}:{facingMode:{ideal:"environment"}}),width:{ideal:1920},height:{ideal:1080}};
        const next=await navigator.mediaDevices.getUserMedia({audio:false,video:cameraConstraints});
        if(token!==generation||activeScreen!=="barcode"||document.hidden){next.getTracks().forEach(t=>t.stop());return;}
        stream=next;
        $("barcode-camera-start").textContent="Camera active — automatic scan";
        for(const track of next.getVideoTracks())track.addEventListener("ended",()=>{if(token===generation){stopScanner();setManual(true);message("Camera disconnected. Restart it or enter the number.");}},{once:true});
        const video=$("barcode-video");video.srcObject=stream;$("barcode-camera-area").hidden=false;
        document.body?.classList?.add("barcode-live");
        configureCamera(next.getVideoTracks()[0],token);
        await video.play();if(token!==generation)return;
        if(typeof window.BarcodeDetector==="function"){
            try{
                const supported=await window.BarcodeDetector.getSupportedFormats();
                if(token!==generation)return;
                const formats=nativeFormats.filter(f=>supported.includes(f));
                if(formats.length)detector=new window.BarcodeDetector({formats});
            }catch{detector=null;}
        }
        if(token!==generation)return;
        startedAt=Date.now();message("Line up one barcode. It will capture automatically.");detectionLoop(token);
    }catch(e){
        if(token!==generation)return;
        stopScanner();setManual(true);message(e?.name==="NotAllowedError"?"Camera permission was denied. Enable camera access or enter the barcode below.":"Couldn't open the camera. Enter the barcode below.");
    }
}
document.addEventListener("DOMContentLoaded",()=>{
    document.querySelectorAll("[data-open-barcode]").forEach(b=>b.addEventListener("click",openScanner));
    $("barcode-camera-start").addEventListener("click",()=>startScanner());
    $("barcode-camera-switch").addEventListener("change",()=>{if(stream&&$("barcode-camera-switch").value)startScanner($("barcode-camera-switch").value);});
    $("barcode-zoom").addEventListener("input",()=>{
        const requested=Number($("barcode-zoom").value)||1,real=cameraTrack?.getSettings?.().zoom||1;
        updateZoom(Math.max(1,requested/Math.max(real,.1)),requested);
    });
    $("barcode-zoom").addEventListener("change",()=>setCameraZoom($("barcode-zoom").value));
    $("barcode-focus").addEventListener("click",()=>requestFocus(cameraTrack));
    $("barcode-camera-manual").addEventListener("click",()=>{stopScanner();setManual(true);message("Enter the digits printed beneath the barcode.");$("barcode-number").focus();});
    $("barcode-camera-stop").addEventListener("click",()=>{stopScanner();setManual(true);message("Camera stopped. Enter a barcode or restart.");});
    $("barcode-lookup-form").addEventListener("submit",e=>{e.preventDefault();accept($("barcode-number").value,$("barcode-format").value);});
    $("barcode-number").addEventListener("input",()=>{clearResult();stopScanner();message("");});
    $("barcode-format").addEventListener("change",()=>{clearResult();stopScanner();message("");});
    $("barcode-back").addEventListener("click",()=>{stopScanner();showScreen(returnScreen);});
    document.addEventListener("visibilitychange",()=>{if(document.hidden&&activeScreen==="barcode"){
        if(stream||$("barcode-camera-start").disabled){stopScanner();setManual(true);message("Camera stopped while the app was in the background. Restart when ready.");}
    }});
    window.addEventListener("pagehide",()=>{stopScanner();cancelLookup();});
});
})();
