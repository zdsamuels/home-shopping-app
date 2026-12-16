/* Offline grocery barcode recognition. No frames, images or inventory data leave the device.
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
    if(high-low<45)return [];
    const found=new Set();
    for(const fraction of [.5,.38,.62]){
        const runs=barcodeRuns(samples,low+(high-low)*fraction);
        if(runs.length<33||runs.length>420)continue;
        for(const code of [...decodeRetailRuns(runs),...decodeRetailRuns([...runs].reverse())])found.add(code);
    }
    return [...found];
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
        const codes=decodeBarcodeLine(values);
        for(const code of codes)votes.set(code,(votes.get(code)||0)+1);
    }
    for(const vertical of [false,true]){
        for(const y of [.26,.38,.5,.62,.74])scan(vertical,y,0);
        // Support modestly tilted labels, in either orientation.
        for(const y of [.4,.6])for(const slope of [-.16,.16])scan(vertical,y,slope);
    }
    return [...votes].filter(([,n])=>n>=2).map(([code])=>code);
}

// Scanner UI: camera is opened only on request and closed on navigation,
// backgrounding, cancellation, a successful read or a permission race.
(() => {
"use strict";
const $=id=>document.getElementById(id);
const nativeFormats=["ean_13","ean_8","upc_a","upc_e"];
let returnScreen="inventory",selected=null,stream=null,generation=0,timer=null,detector=null,canvas=null,lastCode=null,streak=0,startedAt=0,working=false;
function message(value){$("barcode-message").textContent=value;}
function clearResult(){selected=null;$("barcode-result").hidden=true;$("barcode-result").replaceChildren();}
function stopScanner(){
    generation++;clearTimeout(timer);timer=null;
    if(stream){for(const track of stream.getTracks())track.stop();stream=null;}
    const video=$("barcode-video");
    if(video){video.pause();video.srcObject=null;}
    $("barcode-camera-area").hidden=true;$("barcode-camera-start").disabled=false;
    detector=null;canvas=null;lastCode=null;streak=0;working=false;
}
window.barcodeScreenChanged=name=>{if(name!=="barcode"&&(stream||$("barcode-camera-start")?.disabled))stopScanner();};
function openScanner(){
    returnScreen=activeScreen;stopScanner();clearResult();
    $("barcode-number").value="";$("barcode-format").value="auto";
    message("");showScreen("barcode");
}
function renderResult(){
    if(!selected)return;
    const code=selected,matches=matchingBarcodeItems(code,appItems),panel=$("barcode-result");
    panel.hidden=false;panel.replaceChildren();
    const heading=document.createElement("h3");heading.textContent=matches.length===1?matches[0].name:matches.length>1?"Conflicting saved matches":"New barcode";panel.append(heading);
    const info=document.createElement("p");info.className="muted";info.textContent="Barcode: "+code;panel.append(info);
    const button=(label,handler,primary=false)=>{
        const b=document.createElement("button");b.type="button";b.className=primary?"primary-button":"secondary-button";b.textContent=label;
        b.addEventListener("click",async()=>{if(working)return;working=true;b.disabled=true;try{await handler();}catch(e){console.error(e);message(e.message||"Unable to complete barcode action.");}finally{working=false;b.disabled=false;}});panel.append(b);return b;
    };
    if(matches.length){
        if(matches.length>1){
            const warning=document.createElement("p");warning.className="warning-text";warning.textContent="This barcode is linked to more than one item. Edit those items to resolve the conflict before using this barcode.";panel.append(warning);
            for(const item of matches)button("Edit "+item.name,()=>editMatched(item.id));
        }else{
            const item=matches[0],stock=inventoryFor(item.id),q=quantityInfo(item);
            const detail=document.createElement("p");detail.textContent=[statusLabel(stock?.status),q?String(q.count)+" "+(q.unit||"units")+(q.kind==="spare"?" spare":""):"Quantity not tracked",item.storage||""].filter(Boolean).join(" · ");panel.append(detail);
            button("Open item",()=>editMatched(item.id),true);
            if(item.restock!==false)button(appShoppingList.some(x=>x.itemId===item.id)?"Already on shopping list":"Add to shopping list",async()=>{
                if(!appShoppingList.some(x=>x.itemId===item.id)){await addToShoppingList(item.id);await refreshApp();}
                if(activeScreen==="barcode"&&selected===code){renderResult();message(item.name+" is on your shopping list.");}
            }).disabled=appShoppingList.some(x=>x.itemId===item.id);
        }
    }else{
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
        button("Create new item",()=>openBarcodeAdd(code));
        const lookup=document.createElement("a");lookup.href="https://world.openfoodfacts.org/product/"+encodeURIComponent(code);lookup.target="_blank";lookup.rel="noopener noreferrer";lookup.textContent="Look up food product online (Open Food Facts)";lookup.className="barcode-lookup";panel.append(lookup);
    }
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
async function openBarcodeAdd(code){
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
    showScreen("add");$("item-name").focus();
}
function accept(raw,format="auto"){
    const code=normalizeProductBarcode(raw,format);
    if(!code){clearResult();message("That barcode is incomplete or has an invalid check digit. Check the digits and format.");return false;}
    stopScanner();selected=code;$("barcode-number").value=code;$("barcode-format").value="auto";
    renderResult();message("Barcode ready. Confirm the matching item.");return true;
}
async function detectionLoop(token){
    if(token!==generation||!stream)return;
    if(Date.now()-startedAt>60000){stopScanner();message("Camera stopped after a minute. Restart it or enter the number.");return;}
    const video=$("barcode-video");let codes=[];
    try{
        if(video.readyState>=2&&video.videoWidth>0){
            if(detector){
                try{const results=await detector.detect(video);codes=results.map(r=>normalizeProductBarcode(r.rawValue,r.format)).filter(Boolean);}
                catch{detector=null;}
            }
            if(token!==generation)return;
            if(!codes.length){
                const scale=Math.min(1,1100/Math.max(video.videoWidth,video.videoHeight)),w=Math.round(video.videoWidth*scale),h=Math.round(video.videoHeight*scale);
                canvas ||= document.createElement("canvas");canvas.width=w;canvas.height=h;
                const ctx=canvas.getContext("2d",{willReadFrequently:true});ctx.drawImage(video,0,0,w,h);
                codes=decodeBarcodeFrame(ctx.getImageData(0,0,w,h));
            }
            const unique=[...new Map(codes.map(c=>[barcodeKey(c),c])).values()];
            if(unique.length===1){
                const code=unique[0],key=barcodeKey(code);
                streak=lastCode===key?streak+1:1;lastCode=key;
                if(streak>=2){accept(code);return;}
                message("Hold steady…");
            }else{lastCode=null;streak=0;message(unique.length?"Aim at one barcode at a time.":"Fill the guide with the whole barcode, including the blank edges.");}
        }
    }catch(e){console.warn("Barcode frame not readable",e);}
    if(token===generation)timer=setTimeout(()=>detectionLoop(token),240);
}
async function startScanner(){
    stopScanner();clearResult();
    if(!navigator.mediaDevices?.getUserMedia||window.isSecureContext===false){message("Camera access needs a supported browser on HTTPS or localhost. Enter the barcode below instead.");return;}
    const token=generation;$("barcode-camera-start").disabled=true;message("Waiting for camera permission…");
    try{
        const next=await navigator.mediaDevices.getUserMedia({audio:false,video:{facingMode:{ideal:"environment"},width:{ideal:1280},height:{ideal:720}}});
        if(token!==generation||activeScreen!=="barcode"||document.hidden){next.getTracks().forEach(t=>t.stop());return;}
        stream=next;
        for(const track of next.getVideoTracks())track.addEventListener("ended",()=>{if(token===generation){stopScanner();message("Camera disconnected. Restart it or enter the number.");}},{once:true});
        const video=$("barcode-video");video.srcObject=stream;$("barcode-camera-area").hidden=false;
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
        startedAt=Date.now();message("Point the camera at one barcode.");detectionLoop(token);
    }catch(e){
        if(token!==generation)return;
        stopScanner();message(e?.name==="NotAllowedError"?"Camera permission was denied. Enable camera access or enter the barcode below.":"Couldn't open the camera. Enter the barcode below.");
    }
}
document.addEventListener("DOMContentLoaded",()=>{
    document.querySelectorAll("[data-open-barcode]").forEach(b=>b.addEventListener("click",openScanner));
    $("barcode-camera-start").addEventListener("click",startScanner);
    $("barcode-camera-stop").addEventListener("click",()=>{stopScanner();message("Camera stopped. Enter a barcode or restart.");});
    $("barcode-lookup-form").addEventListener("submit",e=>{e.preventDefault();accept($("barcode-number").value,$("barcode-format").value);});
    $("barcode-number").addEventListener("input",()=>{clearResult();stopScanner();message("");});
    $("barcode-format").addEventListener("change",()=>{clearResult();stopScanner();message("");});
    $("barcode-back").addEventListener("click",()=>{stopScanner();showScreen(returnScreen);});
    document.addEventListener("visibilitychange",()=>{if(document.hidden&&activeScreen==="barcode"){stopScanner();message("Camera stopped while the app was in the background. Restart when ready.");}});
    window.addEventListener("pagehide",stopScanner);
});
})();
