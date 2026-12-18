/* Vidmo – analiza techniki i obciążeń w treningu siłowym z jednej kamery.
   © Wojciech Wieczorek. Statyczna aplikacja, przetwarzanie lokalne w przeglądarce (MediaPipe PoseLandmarker). */
const MP_VER='0.10.21';
const JSPDF_VER='2.5.2';
const CDN={
  lib:`https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@${MP_VER}/vision_bundle.mjs`,
  wasm:`https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@${MP_VER}/wasm`,
  model:m=>`https://storage.googleapis.com/mediapipe-models/pose_landmarker/pose_landmarker_${m}/float16/latest/pose_landmarker_${m}.task`};
const LOCAL={lib:'./assets/mediapipe/vision_bundle.mjs',wasm:'./assets/mediapipe/wasm',model:m=>`./assets/mediapipe/pose_landmarker_${m}.task`};
const $=id=>document.getElementById(id);
const qs=new URLSearchParams(location.search);
const UA=navigator.userAgent;
const IS_IOS=/iPad|iPhone|iPod/.test(UA)||(navigator.platform==='MacIntel'&&navigator.maxTouchPoints>1);
const IS_MOBILE=IS_IOS||/Android|Mobi/i.test(UA)||qs.get('mobile')==='1';
const MOBILE_MQ='(max-width:900px), (max-height:520px) and (orientation:landscape)';
const MAXSIDE=IS_MOBILE?960:1920;
const DPR_CAP=IS_MOBILE?1.5:2;
const isStandalone=()=>matchMedia('(display-mode: standalone)').matches||navigator.standalone===true;
const G=9.81, ARM=.06; // ramię prostowników grzbietu względem L5/S1 (m)

/* ---------- ćwiczenia ---------- */
const EX={
  squat:{pl:'Przysiad',prim:'knee',top:155,bot:130,variants:{
    high:{pl:'High-bar (sztanga wysoko)',short:'high-bar',barDrop:0,leanMax:50},
    low:{pl:'Low-bar (sztanga nisko)',short:'low-bar',barDrop:.06,leanMax:60}}},
  deadlift:{pl:'Martwy ciąg',prim:'hip',top:158,bot:125,variants:{
    conv:{pl:'Klasyczny',short:'klasyczny',bot:125},
    rdl:{pl:'Rumuński (RDL)',short:'rumuński',bot:138}}}};
const IDX={L:{sh:11,el:13,wr:15,hip:23,kn:25,an:27,heel:29,toe:31,ear:7},R:{sh:12,el:14,wr:16,hip:24,kn:26,an:28,heel:30,toe:32,ear:8}};
const BONES=[[11,12],[11,23],[12,24],[23,24],[11,13],[13,15],[12,14],[14,16],[23,25],[25,27],[27,29],[29,31],[27,31],[24,26],[26,28],[28,30],[30,32],[28,32]];
const SIDE_COL={L:'#2EC4B6',R:'#FEDA75'};
const sideOfIdx=i=>i===0?null:(i%2===1?'L':'R');
const COL={ok:'#2EC4B6',warn:'#FEDA75',bad:'#FE2C55',teal:'#2EC4B6',blue:'#FEDA75',text:'#F2F4F3',dim:'#7C8584'};
const MET={
  knee:{pl:'Kolano',u:'°',d:0,def:[40,180]},
  hip:{pl:'Biodro',u:'°',d:0,def:[40,180]},
  lean:{pl:'Tułów od pionu',u:'°',d:0,def:[0,90]},
  l5:{pl:'L5/S1 – ściskanie',u:' N',d:0,def:[0,7000],bands:[3400,6400]},
  vbar:{pl:'Prędkość sztangi',u:' m/s',d:2,def:[-1.2,1.2],zero:true},
  barOff:{pl:'Sztanga – śr. stopy',u:' cm',d:0,def:[-15,15],zero:true}};

/* ---------- stan ---------- */
const MODEL_KEY='vidmo.model.v1', MODEL_PL={lite:'Szybki',full:'Dokładny',heavy:'Najdokładniejszy'};
let savedModel=null; try{savedModel=localStorage.getItem(MODEL_KEY)}catch(e){} if(!MODEL_PL[savedModel]) savedModel=null;
const S={lib:null,landmarker:null,modelName:savedModel||'heavy',modelUser:!!savedModel,delegate:'GPU',running:false,source:null,stream:null,fileUrl:null,
  side:'auto',autoSide:'L',visEma:{L:.5,R:.5},mirror:true,skel:true,sel:'knee',
  series:[],ema:{},emaT:0,t0:0,lastVT:-1,lastTs:0,fpsN:0,fpsT:0,fps:0,inferMs:0,nPose:0,lastPoseT:0,
  mt:0,userPaused:false,rate:1,rec:null,last:null,raf:0,errCount:0,
  facing:IS_MOBILE?'environment':'user',camFacing:null,permitted:false,wake:null,vw:0,vh:0,interval:0,lastInfer:0,lastLm:null,lastM:null,
  segBuf:[],heelBuf:[],dir:1,conf:null,confC:null,jit:0,lastBarY:null,lastBarT:0,vbar:0,
  ex:'squat',variant:'high',live:{reps:0}};
const video=$('video'),canvas=$('view'),ctx=canvas.getContext('2d');
S.priv=(()=>{try{const v=localStorage.getItem('vidmo.privacy.v1');return v===null?true:v==='1'}catch(e){return true}})();
const PROF_KEY='vidmo.profile.v1';

/* ---------- pomocnicze ---------- */
let toastT;
function toast(msg,err=false,ms=4500){const t=$('toast');t.textContent=msg;t.className='show'+(err?' err':'');clearTimeout(toastT);toastT=setTimeout(()=>t.className='',ms)}
function pill(txt,cls){$('pill-model').className='pill '+(cls||'');$('pill-model-t').textContent=txt}
const pl=(v,d=0)=>{if(v==null||!isFinite(v))return '–';const f=10**d;v=Math.round(v*f)/f;if(v===0)v=0;return v.toLocaleString('pl-PL',{minimumFractionDigits:d,maximumFractionDigits:d})};
const mmss=s=>{s=Math.max(0,Math.floor(s));return String(Math.floor(s/60)).padStart(2,'0')+':'+String(s%60).padStart(2,'0')};
const clamp=(x,a=0,b=1)=>Math.max(a,Math.min(b,x));
const esc=s=>String(s).replace(/[&<>"]/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;'}[c]));
const exDef=()=>EX[S.ex], varDef=()=>EX[S.ex].variants[S.variant];
const thr=()=>({top:exDef().top,bot:varDef().bot??exDef().bot});
const prof=()=>({name:$('in-name').value.trim(),load:Math.max(0,+$('in-load').value||0),bm:clamp(+$('in-bm').value||80,30,250),h:clamp(+$('in-h').value||178,120,230)/100});

/* ---------- MediaPipe ---------- */
async function loadLib(){
  if(S.lib) return S.lib;
  const order=qs.get('mp')==='local'?[LOCAL,CDN]:[CDN,LOCAL]; let lastErr;
  for(const src of order){ try{ const mod=await import(new URL(src.lib,document.baseURI).href); S.libSrc=src; S.lib=mod; return mod }catch(e){lastErr=e;console.warn('lib',src.lib,e)} }
  throw lastErr;
}
async function initModel(name=S.modelName,delegate=S.delegate){
  pill('Model: ładowanie…','warn');
  try{
    const lib=await loadLib(); const order=S.libSrc===LOCAL?[LOCAL,CDN]:[CDN,LOCAL];
    const {PoseLandmarker,FilesetResolver}=lib; let lm=null,lastErr;
    for(const src of order){
      try{
        const fileset=await FilesetResolver.forVisionTasks(src.wasm);
        lm=await PoseLandmarker.createFromOptions(fileset,{baseOptions:{modelAssetPath:src.model(name),delegate},runningMode:'VIDEO',numPoses:1,outputSegmentationMasks:!!S.priv,minPoseDetectionConfidence:.5,minPosePresenceConfidence:.5,minTrackingConfidence:.5});
        break;
      }catch(e){lastErr=e;console.warn('model',src.wasm,e)}
    }
    if(!lm) throw lastErr;
    S.landmarker?.close?.(); S.landmarker=lm; S.modelName=name; S.delegate=delegate;
    pill(`Gotowy · ${MODEL_PL[name]}`,'ok'); const sel=$('sel-model'); if(sel) sel.value=name; S.slowN=0; return true;
  }catch(e){
    console.error(e);
    if(delegate==='GPU') return initModel(name,'CPU');
    pill('Model: błąd','err'); toast('Nie udało się załadować modelu pozy. Sprawdź internet i odśwież stronę.',true,9000); return false;
  }
}
let modelPromise=null;
// Najdokładniejszy model jest ciężki: jeśli telefon nie wyrabia (poniżej ok. 9 klatek/s przez 4 s), a użytkownik sam go nie wybrał, schodzimy na „Dokładny”.
function modelAutoFallback(){
  if(S.modelName!=='heavy'||S.modelUser||S.source!=='camera'||!S.running) return;
  S.slowN=S.fps<9?(S.slowN||0)+1:0;
  if(S.slowN>=4){ S.slowN=0; toast('Telefon nie nadąża z modelem „Najdokładniejszy” – przełączam na „Dokładny”. Możesz to zmienić w ustawieniach.',false,7000); modelPromise=initModel('full',S.delegate) }
}
const ensureModel=()=>modelPromise||(modelPromise=initModel());
if(qs.get('nomodel')!=='1') ensureModel(); else pill('Tryb testowy','warn');

/* ---------- kamera i film ---------- */
function secureOk(){return window.isSecureContext||location.protocol==='file:'}
function showHttpsWarn(){const w=$('https-warn');if(secureOk()){w.hidden=true;return}w.hidden=false;w.innerHTML='<b>Kamera wymaga połączenia HTTPS.</b> Otwórz Vidmo pod adresem <b>https://…</b> albo na <b>localhost</b>. Adres typu http://192.168… nie uruchomi kamery.'}
showHttpsWarn();
async function listCams(){
  try{ const sel=$('sel-cam'); if(!navigator.mediaDevices?.enumerateDevices) return;
    const devs=(await navigator.mediaDevices.enumerateDevices()).filter(d=>d.kind==='videoinput'); const cur=sel.value;
    sel.innerHTML='<option value="">Automatycznie ('+(S.facing==='environment'?'tylna':'przednia')+')</option>'+devs.map((d,i)=>`<option value="${d.deviceId}">${esc(d.label||('Kamera '+(i+1)))}</option>`).join('');
    if([...sel.options].some(o=>o.value===cur)) sel.value=cur; $('fld-cam').hidden=!(S.permitted&&devs.length>1);
  }catch(e){console.warn(e)}
}
navigator.mediaDevices?.addEventListener?.('devicechange',listCams);
function camError(e){
  const n=e&&e.name;
  if(!navigator.mediaDevices?.getUserMedia) return secureOk()?'Ta przeglądarka nie obsługuje kamery. Użyj Chrome (Android) lub Safari (iPhone).':'Kamera działa tylko przez HTTPS. Otwórz Vidmo pod adresem https://…';
  if(n==='NotAllowedError'||n==='SecurityError') return 'Brak zgody na kamerę. Zezwól na dostęp w ustawieniach przeglądarki i spróbuj ponownie.';
  if(n==='NotFoundError'||n==='OverconstrainedError') return 'Nie znaleziono pasującej kamery. Wybierz inną kamerę lub niższą rozdzielczość.';
  if(n==='NotReadableError'||n==='AbortError') return 'Kamera jest zajęta przez inną aplikację. Zamknij ją i spróbuj ponownie.';
  return 'Brak dostępu do kamery: '+(e&&e.message||n||'nieznany błąd');
}
function constraintSets(){
  const [w,h]=$('sel-res').value.split('x').map(Number); const id=$('sel-cam').value, fr={frameRate:{ideal:30,max:30}}; const sets=[];
  if(id) sets.push({deviceId:{exact:id},width:{ideal:w},height:{ideal:h},...fr}); else sets.push({facingMode:{ideal:S.facing},width:{ideal:w},height:{ideal:h},...fr});
  if(IS_MOBILE&&w>1280) sets.push({facingMode:{ideal:S.facing},width:{ideal:1280},height:{ideal:720},...fr});
  sets.push({facingMode:{ideal:S.facing},width:{ideal:640},height:{ideal:480}}); sets.push({facingMode:{ideal:S.facing}}); sets.push(true); return sets;
}
async function getStream(){
  let last;
  for(const v of constraintSets()){
    try{ return await navigator.mediaDevices.getUserMedia({video:v,audio:false}) }
    catch(e){ last=e; if(e.name==='NotAllowedError'||e.name==='SecurityError'||(e.name==='NotFoundError'&&v===true)) throw e }
  }
  throw last;
}
function syncFacingUI(){document.querySelectorAll('#seg-facing button').forEach(x=>x.setAttribute('aria-pressed',x.dataset.f===S.facing))}
const clk=()=>S.source==='file'||S.source==='demo'?S.mt:performance.now()/1000;
const effMirror=()=>$('chk-mirror').checked&&S.source==='camera'&&S.camFacing!=='environment';

async function startCamera(){
  stopAll(true); showHttpsWarn();
  if(!navigator.mediaDevices?.getUserMedia){toast(camError(),true,9000);return}
  setBusy(true);
  try{
    const stream=await getStream(); S.stream=stream; S.source='camera'; S.permitted=true;
    const tr=stream.getVideoTracks()[0], st=tr?.getSettings?.()||{};
    S.camFacing=st.facingMode||($('sel-cam').value?'user':S.facing);
    tr?.addEventListener('ended',()=>{ if(S.stream===stream&&!document.hidden){toast('Kamera została zatrzymana.',true,6000);stopAll(true)} });
    video.muted=true; video.playsInline=true; video.setAttribute('playsinline',''); video.srcObject=stream; video.loop=false;
    await video.play(); await listCams(); await beginTracking();
  }catch(e){ console.error(e); toast(camError(e),true,10000); stopAll(true) }
  setBusy(false);
}
async function setFacing(f,fromFlip){
  if(S.rec){toast('Zakończ serię przed zmianą kamery.');return}
  S.facing=f; $('sel-cam').value=''; syncFacingUI();
  if(S.running&&S.source==='camera'){ await startCamera(); if(S.running&&S.camFacing&&S.camFacing!==f&&fromFlip){S.facing=S.camFacing;syncFacingUI();toast('To urządzenie ma tylko jedną kamerę.')} } else listCams();
}
const flipCamera=()=>setFacing(S.facing==='environment'?'user':'environment',true);
const FILE_ERR='Nie można odczytać tego filmu (częsty problem: .mov/HEVC z iPhone’a). Wybierz MP4 (H.264) albo nagraj nowy. iPhone: Ustawienia → Aparat → Formaty → „Najbardziej zgodne”.';
let fileTok=0;
async function startFile(file){
  if(!file) return;
  if(file.type&&!/^video\//.test(file.type)&&!/\.(mp4|m4v|mov|webm|mkv|3gp|avi)$/i.test(file.name||'')){toast('To nie jest plik wideo.',true);return}
  stopAll(true); const tok=++fileTok;
  S.fileUrl=URL.createObjectURL(file); S.source='file'; S.fileName=file.name||'film'; S.mt=0; S.userPaused=false;
  setBusy(true); toast('Wczytuję film…',false,2500);
  video.srcObject=null; video.muted=true; video.defaultMuted=true; video.playsInline=true; video.setAttribute('playsinline','');
  video.loop=true; video.preload='auto'; video.src=S.fileUrl;
  const loaded=await new Promise(res=>{let done=false;const fin=v=>{if(done)return;done=true;clearTimeout(to);video.onloadeddata=video.onerror=null;res(v)};
    const to=setTimeout(()=>fin(video.readyState>=2),25000); video.onloadeddata=()=>fin(true); video.onerror=()=>fin(false); if(video.readyState>=2) fin(true); try{video.load()}catch(e){}});
  if(tok!==fileTok) return;
  if(!loaded||!video.videoWidth){toast(FILE_ERR,true,14000);stopAll(true);setBusy(false);return}
  video.playbackRate=S.rate;
  try{await video.play()}catch(e){ if(e&&e.name==='NotAllowedError'){S.userPaused=true;toast('Naciśnij ▶, aby odtworzyć film.')} else {toast(FILE_ERR,true,14000);stopAll(true);setBusy(false);return} }
  if(tok!==fileTok) return;
  video.onerror=()=>{ if(S.source==='file'&&S.running){toast(FILE_ERR,true,12000);stopAll(true)} };
  await beginTracking(); setBusy(false); syncVctl();
}
const fmtT=t=>{t=Math.max(0,t||0);return Math.floor(t/60)+':'+String(Math.floor(t%60)).padStart(2,'0')};
let seeking=false;
function syncVctl(){
  const on=S.running&&S.source==='file'; $('vctl').hidden=!on; if(!on) return;
  const d=video.duration||0,t=video.currentTime||0;
  $('v-play').textContent=video.paused?'▶':'⏸'; $('v-time').textContent=`${fmtT(t)} / ${fmtT(d)}`;
  if(!seeking&&isFinite(d)&&d>0) $('v-seek').value=Math.round(t/d*1000);
  $('v-name').textContent='🎬 '+(S.fileName||'film');
  document.querySelectorAll('#seg-speed button').forEach(b=>b.setAttribute('aria-pressed',+b.dataset.r===S.rate));
}
function vPlayPause(){ if(S.source!=='file'||!S.running) return; if(video.paused){S.userPaused=false;if(video.ended)video.currentTime=0;video.play().catch(()=>toast('Nie można odtworzyć filmu.',true))}else{S.userPaused=true;video.pause()} syncVctl() }
function vStep(dir){ if(S.source!=='file'||!S.running) return; S.userPaused=true; video.pause(); const d=video.duration||0; video.currentTime=clamp(video.currentTime+dir/30,0,Math.max(0,d-0.001)); syncVctl() }
function vSeekTo(f){const d=video.duration;if(isFinite(d)&&d>0)video.currentTime=clamp(f*d,0,d-0.001)}

function resetAnalysis(){
  S.series=[]; S.ema={}; S.emaT=-9; S.segBuf=[]; S.heelBuf=[]; footReset(); S.conf=null; S.confC=null; S.jit=0; S.lastBarY=null; S.vbar=0; S.lastM=null; S.lastLm=null;
}
async function beginTracking(){
  if(S.source!=='demo'){
    const ok=await ensureModel();
    if(!ok&&!S.landmarker){toast('Model pozy niedostępny.',true);stopAll(true);return}
  }
  S.running=true; S.lastVT=-1; S.lastTs=0; S.errCount=0; S.t0=clk(); resetAnalysis();
  S.mirror=effMirror(); S.lastInfer=0; S.interval=0; fitCanvas(); PRIV.valid=false;
  $('empty').hidden=true; $('hud').hidden=false; $('b-demo').hidden=S.source!=='demo';
  $('btn-cam').textContent=S.source==='camera'?'⏹ Wyłącz kamerę':S.source==='demo'?'⏹ Zakończ demo':'⏹ Zamknij film'; $('btn-snap').disabled=false; $('btn-rec').disabled=false;
  cancelAnimationFrame(S.raf); S.raf=requestAnimationFrame(loop); requestWake(); syncDock(); coachTracking();
}
function stopAll(silent){
  if(S.rec) stopRecording(); coachStopAll();
  S.running=false; cancelAnimationFrame(S.raf); fileTok++;
  S.stream?.getTracks().forEach(t=>t.stop()); S.stream=null;
  if(S.fileUrl){URL.revokeObjectURL(S.fileUrl);S.fileUrl=null}
  video.onerror=null; video.pause(); video.srcObject=null; video.removeAttribute('src'); try{video.load()}catch(e){} S.source=null; S.fileName=null; $('vctl').hidden=true;
  $('empty').hidden=false; $('hud').hidden=true; $('cuebar').style.display='none'; PRIV.valid=false;
  $('btn-cam').textContent='📷 Uruchom kamerę'; $('btn-snap').disabled=true; $('btn-rec').disabled=true;
  ctx.clearRect(0,0,canvas.width,canvas.height); releaseWake(); if(isFs()) toggleFs(); syncDock();
}
function fitCanvas(){
  const vw=S.source==='demo'?DEMO.w:(video.videoWidth||1280), vh=S.source==='demo'?DEMO.h:(video.videoHeight||720); S.vw=vw;S.vh=vh;
  const sc=Math.min(1,MAXSIDE/Math.max(vw,vh)),cw=Math.round(vw*sc),ch=Math.round(vh*sc);
  if(canvas.width!==cw||canvas.height!==ch){canvas.width=cw;canvas.height=ch}
  $('stage').style.aspectRatio=`${cw}/${ch}`;
}
async function requestWake(){try{if('wakeLock' in navigator&&!S.wake&&!document.hidden){const wl=await navigator.wakeLock.request('screen');S.wake=wl;wl.addEventListener('release',()=>{if(S.wake===wl)S.wake=null})}}catch(e){}}
function releaseWake(){try{S.wake?.release?.()}catch(e){}S.wake=null}
function setBusy(b){['btn-cam','btn-empty-start','btn-empty-film','btn-film','d-film','btn-empty-demo'].forEach(i=>$(i).disabled=b)}

/* ---------- DEMO: animowana sylwetka (dane syntetyczne) ---------- */
const DEMO={w:720,h:960,ppm:380,ox:300,gy:770,t0:0,last:0};
const ease=q=>.5-.5*Math.cos(Math.PI*clamp(q));
function demoKin(t){
  const H=1.78,Ls=.246*H,Lt=.245*H,Ltr=.288*H,Larm=S.ex==="deadlift"?.38*H:.34*H;
  const ex=S.ex; const heel={x:-.06,y:.03},toe={x:.18,y:.02},mid=(heel.x+toe.x)/2; let A={x:0,y:.085};
  const rad=d=>d*Math.PI/180, sn=d=>Math.sin(rad(d)), cs=d=>Math.cos(rad(d));
  let kf,a,lean,Hp,K,Sh,bar,wr,el,r;
  if(ex==='squat'){
    const per=[3.2,3.25,3.35,3.0,3.5,3.6]; let T=0; r=0; while(r<per.length-1&&t>T+per[r]){T+=per[r];r++} if(t>T+per[r]){T=0;r=0;t=(t%per.reduce((a,b)=>a+b,0))} // pętla
    const ph=t-T, dep=[118,120,117,80,118,116][r], dlt=[.01,0,.02,.01,.095,.02][r], asc=[1.0,1.05,1.1,.95,1.25,1.35][r];
    let q; if(ph<.6) q=0; else if(ph<1.8) q=ease((ph-.6)/1.2); else if(ph<1.9) q=1; else q=1-ease((ph-1.9)/asc);
    kf=4+(dep-4)*q; a=.3*kf; const b=kf-a;
    K={x:A.x+Ls*sn(a),y:A.y+Ls*cs(a)}; Hp={x:K.x-Lt*sn(b),y:K.y+Lt*cs(b)};
    const target=mid+dlt; lean=Math.asin(clamp((target-Hp.x)/Ltr,-.3,.95))*180/Math.PI;
    Sh={x:Hp.x+Ltr*sn(lean),y:Hp.y+Ltr*cs(lean)}; bar={x:Sh.x-.02,y:Sh.y+.03};
    el={x:Sh.x-.2,y:Sh.y-.1}; wr={x:Sh.x-.08,y:Sh.y+.04};
  }else{
    const per=[4.0,4.05,4.1,4.2,4.4]; let T=0; r=0; const tot=per.reduce((a,b)=>a+b,0); t=t%tot; while(r<per.length-1&&t>T+per[r]){T+=per[r];r++}
    const ph=t-T, dlt=[.0,.01,.095,.01,.02][r], asc=[1.1,1.15,1.2,1.15,1.45][r], shoot=r===3, rdl=S.variant==='rdl';
    let q; if(ph<.8) q=0; else if(ph<.8+asc) q=(ph-.8)/asc; else if(ph<1.4+asc) q=1; else q=1-ease((ph-1.4-asc)/1.2);
    const kf0=rdl?40:108, ka=rdl?.05:.21, up=ph<1.4+asc, sh=shoot&&up;
    const qk=sh?clamp(q*1.9):q;
    kf=kf0*(1-ease(qk))+3; a=ka*kf; const b=kf-a;
    K={x:Ls*sn(a),y:A.y+Ls*cs(a)}; Hp={x:K.x-Lt*sn(b),y:K.y+Lt*cs(b)};
    lean=Math.asin(clamp((mid+.03-Hp.x)/Ltr,-.2,.99))*180/Math.PI+(sh?14*(q<.35?q/.35:Math.max(0,1-(q-.35)/.4)):0);
    Sh={x:Hp.x+Ltr*sn(lean),y:Hp.y+Ltr*cs(lean)};
    const ax=-.03+dlt; wr={x:Sh.x+ax,y:Sh.y-Math.sqrt(Larm*Larm-ax*ax)}; bar={...wr};
    el={x:(Sh.x+wr.x)/2+.02,y:(Sh.y+wr.y)/2};
  }
  const head={x:Sh.x+.2*sn(lean*.7)+.03,y:Sh.y+.22*cs(lean*.7)};
  return {A,K,Hp,Sh,el,wr,heel,toe,head,bar,lean,r};
}
function demoLandmarks(t){
  const k=demoKin(t), W=DEMO.w, Hh=DEMO.h;
  const P=(p,dx=0,dy=0,v=.96)=>({x:(DEMO.ox+(p.x+dx)*DEMO.ppm)/W,y:(DEMO.gy-(p.y+dy)*DEMO.ppm)/Hh,z:0,visibility:v});
  const lm=new Array(33).fill(null).map(()=>({x:0,y:0,z:0,visibility:.2}));
  const far=(p)=>P(p,.015,.01,.55);
  lm[0]=P(k.head,.06,-.02); for(const i of [1,2,3,4,5,6]) lm[i]=P(k.head,.05,.02);
  lm[7]=P(k.head,-.02,0); lm[8]=far(k.head);
  lm[9]=P(k.head,.05,-.06); lm[10]=far({x:k.head.x+.05,y:k.head.y-.06});
  lm[11]=P(k.Sh); lm[12]=far(k.Sh); lm[13]=P(k.el); lm[14]=far(k.el); lm[15]=P(k.wr); lm[16]=far(k.wr);
  for(const [i,j] of [[17,18],[19,20],[21,22]]){lm[i]=P(k.wr,.02,-.03);lm[j]=far({x:k.wr.x+.02,y:k.wr.y-.03})}
  lm[23]=P(k.Hp); lm[24]=far(k.Hp); lm[25]=P(k.K); lm[26]=far(k.K); lm[27]=P(k.A); lm[28]=far(k.A);
  lm[29]=P(k.heel); lm[30]=far(k.heel); lm[31]=P(k.toe); lm[32]=far(k.toe);
  // ?occlude=1 – symulacja talerza zasłaniającego stopy poza pozycją wyprostowaną
  if(qs.get('occlude')==='1'){ DEMO.hipTop=Math.max(DEMO.hipTop||0,k.Hp.y); if(k.Hp.y<DEMO.hipTop-.08) for(const i of [27,29,31]){ lm[i].visibility=.3+Math.random()*.4; lm[i].y-=(.03+Math.random()*.06)*DEMO.ppm/Hh; lm[i].x+=(Math.random()-.5)*.08*DEMO.ppm/W } }
  // ?heellift=1 – symulacja prawdziwego oderwania pięt w dole przysiadu (test)
  if(qs.get('heellift')==='1'){ DEMO.hipTop2=Math.max(DEMO.hipTop2||0,k.Hp.y); if(k.Hp.y<DEMO.hipTop2-.25){ lm[29].y-=.03*DEMO.ppm/Hh; lm[27].y-=.02*DEMO.ppm/Hh } }
  // drobny szum jak z prawdziwego detektora
  for(const p of lm){p.x+=(Math.random()-.5)*.0008;p.y+=(Math.random()-.5)*.0008}
  return {lm,kin:k};
}
function drawDemoBg(w,h,kin){
  const g=ctx; const sx=w/DEMO.w, sy=h/DEMO.h;
  const grd=g.createLinearGradient(0,0,0,h); grd.addColorStop(0,'#2E2D2D'); grd.addColorStop(1,'#1A1919'); g.fillStyle=grd; g.fillRect(0,0,w,h);
  g.strokeStyle='rgba(255,255,255,.05)'; g.lineWidth=1; for(let x=0;x<w;x+=40*sx){g.beginPath();g.moveTo(x,0);g.lineTo(x,DEMO.gy*sy);g.stroke()}
  g.fillStyle='#161515'; g.fillRect(0,DEMO.gy*sy,w,h-DEMO.gy*sy); g.fillStyle='rgba(46,196,182,.45)'; g.fillRect(0,DEMO.gy*sy,w,2);
  if(!kin) return;
  const X=p=>(DEMO.ox+p.x*DEMO.ppm)*sx, Y=p=>(DEMO.gy-p.y*DEMO.ppm)*sy;
  // sylwetka
  g.lineCap='round';g.lineJoin='round';g.strokeStyle='#4A4848';
  const limb=(a,b,wd)=>{g.lineWidth=wd*sx;g.beginPath();g.moveTo(X(a),Y(a));g.lineTo(X(b),Y(b));g.stroke()};
  limb(kin.Sh,kin.Hp,62);limb(kin.Hp,kin.K,46);limb(kin.K,kin.A,36);limb(kin.heel,kin.toe,20);limb(kin.Sh,kin.el,24);limb(kin.el,kin.wr,20);
  g.fillStyle='#4A4848';g.beginPath();g.arc(X(kin.head),Y(kin.head),.11*DEMO.ppm*sx,0,7);g.fill();
  // talerze sztangi
  const r=.225*DEMO.ppm*sx; const bx=X(kin.bar),by=Y(kin.bar);
  g.fillStyle='#2B2A2A';g.strokeStyle='#FEDA75';g.lineWidth=6*sx;g.beginPath();g.arc(bx,by,r,0,7);g.fill();g.stroke();
  g.strokeStyle='rgba(46,196,182,.6)';g.lineWidth=3*sx;g.beginPath();g.arc(bx,by,r*.62,0,7);g.stroke();
  g.fillStyle='#D5DCDA';g.beginPath();g.arc(bx,by,9*sx,0,7);g.fill();
}

/* ---------- geometria i biomechanika ---------- */
function angleAt(a,b,c){const v1x=a.x-b.x,v1y=a.y-b.y,v2x=c.x-b.x,v2y=c.y-b.y;const d=Math.hypot(v1x,v1y)*Math.hypot(v2x,v2y);if(d<1e-6)return null;return Math.acos(clamp((v1x*v2x+v1y*v2y)/d,-1,1))*180/Math.PI}
const dist=(a,b)=>Math.hypot(a.x-b.x,a.y-b.y);
const lerpP=(a,b,f)=>({x:a.x+(b.x-a.x)*f,y:a.y+(b.y-a.y)*f});
const pct=(arr,p)=>{if(!arr.length)return null;const s=[...arr].sort((a,b)=>a-b);return s[Math.min(s.length-1,Math.floor(p*(s.length-1)))]};
/* Model quasi-statyczny 2D w płaszczyźnie strzałkowej. Masy segmentów wg Wintera/de Levy:
   tułów+głowa+ramiona (HAT) 67,8% masy ciała, część nad L5/S1 ≈ 58%, udo 10%. Środek masy HAT ≈ 62% odcinka biodro–bark.
   Ściskanie L5/S1 = moment zginający / 6 cm (ramię prostowników) + składowa osiowa ciężaru (model typu NIOSH/Chaffin). */
/* ---------- kotwica stopy ----------
   Z boku talerz sztangi często zasłania stopy, a detektor „gubi” je albo rysuje wyżej.
   Po podniesieniu sztangi (pozycja wyprostowana, stopy dobrze widoczne) zapamiętujemy
   kostkę, piętę i palce. Potem stopy nie przesuwają się, więc środek stopy i kostka
   biorą się z kotwicy. Oderwanie pięty liczymy tylko wtedy, gdy pięta jest wyraźnie
   widoczna, palce zostają na swoim miejscu, a odczyt jest wiarygodny. Stopa „nad ziemią”
   (palce wyżej niż na starcie) to błąd detekcji, a nie oderwanie – ignorujemy ją. */
function footReset(){S.foot={lock:false,buf:[],buf2:[],side:null,far:0,ok:[]}}
footReset();
function footStep(p,side){
  const F=S.foot, ft=['an','heel','toe'], cm=d=>d*(S.mpp||.004)*100;
  if(F.side&&F.side!==side) footReset();
  const top=thr().top, prim=exDef().prim==='hip'?angleAt(p.sh,p.hip,p.kn):(p.an.v>.5?angleAt(p.hip,p.kn,p.an):null);
  const standing=prim!=null&&prim>=top+3&&(!S.rec||!RM.acc), footVis=ft.every(n=>p[n].v>.6);
  if(!F.lock){
    const snap={an:{x:p.an.x,y:p.an.y},heel:{x:p.heel.x,y:p.heel.y},toe:{x:p.toe.x,y:p.toe.y}};
    // pewne klatki: wyprost + dobrze widoczne stopy; awaryjnie (po ok. 1,5 s wyprostu) także słabiej widoczne
    if(standing&&ft.every(n=>p[n].v>.5)) F.buf.push(snap);
    if(standing&&ft.every(n=>p[n].v>.2)) F.buf2.push(snap);
    const src=F.buf.length>=10?F.buf:F.buf2.length>=45?F.buf2:null;
    if(src){ const md=(n,c)=>pct(src.map(b=>b[n][c]),.5);
        for(const n of ft) F[n]={x:md(n,'x'),y:md(n,'y'),v:.9};
        F.lock=true; F.side=side; F.far=0; F.ok=[]; F.buf=[]; F.buf2=[];
        if(S.running&&S.source!=='demo') toast('Zapamiętano pozycję stóp – talerz może je teraz zasłaniać.',false,3500) }
    return {lock:false};
  }
  // stopy przestawione (np. zejście ze sztangą) – wszystkie punkty wyraźnie i długo w innym miejscu
  const dH=cm(dist(p.heel,F.heel)), dT=cm(dist(p.toe,F.toe)), dA=cm(dist(p.an,F.an));
  if(footVis&&dH>12&&dT>12&&dA>12){ if(++F.far>60){footReset();return {lock:false}} } else F.far=0;
  // kostka zawsze z kotwicy; surowa kostka tylko do sprawdzenia, czy pięta naprawdę się unosi
  const aDx=cm(Math.abs(p.an.x-F.an.x)), aRise=cm(F.an.y-p.an.y);
  const an=F.an; // stopy stoją w miejscu – kostka zawsze z kotwicy (bez skakania)
  // oderwanie pięty: tylko gdy palce stoją na swoim miejscu (stopa nie „lewituje”)
  const rise=cm(F.heel.y-p.heel.y), tRise=cm(F.toe.y-p.toe.y), hDx=cm(Math.abs(p.heel.x-F.heel.x));
  const valid=p.heel.v>.6&&p.toe.v>.5&&dT<2.5&&tRise<1.5&&hDx<3&&rise>-1.5&&rise<6&&(rise<1||aRise>=.3*rise-1);
  F.ok.push(valid?Math.max(0,rise):null); if(F.ok.length>3) F.ok.shift();
  const lift=F.ok.length===3&&F.ok.every(v=>v!=null)?Math.min(...F.ok):(F.ok.at(-1)===0?0:null);
  return {lock:true,an,heel:F.heel,toe:F.toe,lift};
}
function bio(lm,w,h){
  const P=i=>({x:lm[i].x*w,y:lm[i].y*h,v:lm[i].visibility??1});
  const visOf=s=>{const k=IDX[s];return (P(k.sh).v+P(k.hip).v+P(k.kn).v+P(k.an).v)/4};
  const vL=visOf('L'),vR=visOf('R'); S.visEma.L+=.12*(vL-S.visEma.L); S.visEma.R+=.12*(vR-S.visEma.R);
  S.autoSide=S.visEma.L>S.visEma.R+.04?'L':S.visEma.R>S.visEma.L+.04?'R':S.autoSide;
  const side=S.side==='auto'?S.autoSide:S.side, k=IDX[side], p={}; for(const n in k) p[n]=P(k[n]);
  if(p.hip.v<.3||p.kn.v<.3||p.sh.v<.3) return null;
  const FA=footStep(p,side), raw={an:p.an,heel:p.heel,toe:p.toe};
  if(FA.lock){p.an=FA.an;p.heel=FA.heel;p.toe=FA.toe}
  const key=['sh','hip','kn','an','heel','toe'], vis=key.reduce((a,n)=>a+p[n].v,0)/key.length;
  const pr=clamp(+($('in-h').value)||178,120,230)/100, pf=prof();
  // skala m/px z długości uda + podudzia (≈ 49,1% wzrostu)
  const seg=dist(p.hip,p.kn)+dist(p.kn,p.an); if(p.an.v>.4) {S.segBuf.push(seg); if(S.segBuf.length>240) S.segBuf.shift()}
  const segRef=pct(S.segBuf,.9)||seg, mpp=(pr*.491)/segRef; S.mpp=mpp;
  // kierunek przodu (palce)
  if(p.toe.v>.3&&p.heel.v>.3&&Math.abs(p.toe.x-p.heel.x)>4) S.dir=Math.sign(p.toe.x-p.heel.x);
  const dir=S.dir, fx=(a,b)=>dir*(a.x-b.x)*mpp;
  const mid=lerpP(p.heel,p.toe,.5);
  const exd=exDef(), vd=varDef();
  let bar;
  if(S.ex==='squat'){ const u=dist(p.hip,p.sh)||1; bar={x:p.sh.x+(p.hip.x-p.sh.x)/u*(vd.barDrop/mpp)-dir*.02/mpp,y:p.sh.y+(p.hip.y-p.sh.y)/u*(vd.barDrop/mpp)} }
  else { const o=IDX[side==='L'?'R':'L'], w1=p.wr, w2=P(o.wr); bar=w1.v>=.35?{x:w1.x,y:w1.y}:w2.v>=.35?{x:w2.x,y:w2.y}:{x:p.sh.x,y:p.sh.y+.33*pr/mpp} }
  const knee=p.an.v>.25?angleAt(p.hip,p.kn,p.an):null, hip=angleAt(p.sh,p.hip,p.kn);
  const lean=Math.atan2(dir*(p.sh.x-p.hip.x),(p.hip.y-p.sh.y))*180/Math.PI;
  const L5=lerpP(p.hip,p.sh,.12), com=lerpP(p.hip,p.sh,.62), thigh=lerpP(p.hip,p.kn,.433);
  const bm=pf.bm, load=pf.load, mUp=.58*bm, mHat=.678*bm, mTh=.1*bm;
  const ml5=G*(mUp*fx(com,L5)+load*fx(bar,L5));
  const l5=Math.abs(ml5)/ARM+(mUp+load)*G*Math.max(0,Math.cos(lean*Math.PI/180));
  const mh=Math.abs(G*(mHat*fx(com,p.hip)+load*fx(bar,p.hip)))/2;
  const mk=Math.abs(G*(mHat*fx(com,p.kn)+2*mTh*fx(thigh,p.kn)+load*fx(bar,p.kn)))/2;
  const barOff=p.heel.v>.25&&p.toe.v>.25?fx(bar,mid)*100:null;
  const depth=(p.hip.y-p.kn.y)*mpp*100;
  let heel;
  if(FA.lock) heel=FA.lift;
  else { if(p.heel.v>.3){S.heelBuf.push(p.heel.y); if(S.heelBuf.length>150) S.heelBuf.shift()}
    const heelBase=pct(S.heelBuf,.85); heel=heelBase!=null&&p.heel.v>.3?Math.max(0,(heelBase-p.heel.y)*mpp*100):null }
  // widok: bok / skos / przód
  const ls=P(11),rs=P(12),lh=P(23),rh=P(24), msh=lerpP(ls,rs,.5), mhp=lerpP(lh,rh,.5);
  const ratio=Math.max(Math.abs(ls.x-rs.x),Math.abs(lh.x-rh.x))/(dist(msh,mhp)||1);
  const view=ratio<.4?'side':ratio>.65?'front':'oblique';
  let valg=null; if(view==='front'){const lk=P(25),rk=P(26),la=P(27),ra=P(28); const ad=Math.abs(la.x-ra.x); if(ad>5) valg=Math.abs(lk.x-rk.x)/ad}
  const pts=[p.sh,p.hip,p.kn,p.an,p.heel,p.toe], inFrame=pts.every(q=>q.v<.3||(q.x>w*.01&&q.x<w*.99&&q.y>h*.01&&q.y<h*.995));
  const top=Math.min(p.sh.y,P(0).y), ground=Math.max(p.an.y,p.heel.y,p.toe.y), size=(ground-top)/h;
  return {side,knee,hip,lean,l5,ml5,mk,mh,barOff,depth,heel,barY:-bar.y*mpp,view,ratio,valg,vis,inFrame,size,mpp,
    footLock:FA.lock, px:{bar,mid,sh:p.sh,hip:p.hip,kn:p.kn,an:p.an,heel:p.heel,toe:p.toe,L5,rawHeel:raw.heel}};
}
const SM_KEYS=['knee','hip','lean','l5','ml5','mk','mh','barOff','depth','heel','barY'];
function smoothM(m,t){
  const gap=t-S.emaT>.6; S.emaT=t; const o={...m};
  for(const k of SM_KEYS){const v=m[k]; if(v==null){o[k]=gap?null:S.ema[k]??null;continue} const p=S.ema[k]; S.ema[k]=p==null||gap?v:p+.5*(v-p); o[k]=S.ema[k]}
  if(m.knee!=null&&o.knee!=null) S.jit+=.08*(Math.abs(m.knee-o.knee)-S.jit);
  // prędkość sztangi (pion, w górę dodatnia)
  if(S.lastBarY!=null&&t>S.lastBarT){const dt=t-S.lastBarT; if(dt<.5){const v=(o.barY-S.lastBarY)/dt; S.vbar+=.35*(v-S.vbar)} }
  S.lastBarY=o.barY; S.lastBarT=t; o.vbar=S.vbar;
  return o;
}
/* ---------- pewność pomiaru (0–100) ---------- */
function confidence(m){
  const fps=S.source==='demo'?30:S.fps||20;
  const c={vis:clamp((m.vis-.5)/.4),frame:m.inFrame?1:.35,view:m.view==='side'?1:m.view==='oblique'?.55:.2,size:clamp((m.size-.2)/.3),jit:clamp(1-(S.jit-1.5)/6),fps:clamp((fps-8)/14)};
  const sc=100*(.3*c.vis+.15*c.frame+.22*c.view+.13*c.size+.1*c.jit+.1*c.fps);
  if(!S.confC) S.confC={...c}; else for(const k in c) S.confC[k]+=.1*(c[k]-S.confC[k]);
  S.conf=S.conf==null?sc:S.conf+.1*(sc-S.conf);
  return sc;
}
function confReasons(c,view){
  const r=[]; if(!c) return r;
  if(c.view<.8) r.push(view==='front'?'Kamera z przodu – ustaw telefon z boku (obciążenia liczone są z widoku bocznego).':'Kamera pod kątem – ustaw telefon prostopadle do ćwiczącego.');
  if(c.vis<.7) r.push('Słabo widoczne stawy – więcej światła, dopasowany strój.');
  if(c.frame<.9) r.push('Część ciała poza kadrem – odsuń telefon.');
  if(c.size<.6) r.push('Sylwetka za mała – podejdź z telefonem bliżej.');
  if(c.jit<.7) r.push('Obraz drga – oprzyj telefon albo użyj statywu.');
  if(c.fps<.6) r.push('Za mało klatek na sekundę – zamknij inne aplikacje lub wybierz model „Szybki”.');
  return r;
}
const confLevel=s=>s==null?{t:'Brak danych',c:COL.dim}:s>=75?{t:'Wysoka',c:COL.ok}:s>=50?{t:'Średnia',c:COL.warn}:{t:'Niska – wynik niewiarygodny',c:COL.bad};
const errDeg=s=>3+(100-s)*.1, errLoad=s=>12+(100-s)*.4;

/* ---------- powtórzenia ---------- */
function newRM(){return {acc:null,pend:null,n:0,reps:[]}}
let RM=newRM();
function rmStep(m,t){
  const a=m[exDef().prim]; if(a==null) return; const {top,bot}=thr();
  if(RM.pend){ const pd=RM.pend; if(m.hip!=null) pd.topHip=Math.max(pd.topHip||0,m.hip); if(m.knee!=null) pd.topKnee=Math.max(pd.topKnee||0,m.knee); if(t-pd.tTop>.9||a<top-6){ finalizeRep(pd); RM.pend=null } }
  if(!RM.acc&&a<top-4) RM.acc={t0:t,bottom:false,minPrim:999,tBot:t,minBar:1e9,n:0,conf:0,s:[],minKnee:999,minHip:999,maxLean:-99,maxL5:0,maxMl5:0,maxMk:0,maxMh:0,maxOff:0,offBot:null,maxDepth:-999,maxHeel:0,minValg:null,img:null,capT:-9};
  const A=RM.acc; if(!A) return;
  A.n++; A.conf+=m.conf; A.s.push([t,m.knee,m.lean,m.barY,m.hip]);
  if(m.knee!=null) A.minKnee=Math.min(A.minKnee,m.knee); if(m.hip!=null) A.minHip=Math.min(A.minHip,m.hip);
  if(m.lean!=null) A.maxLean=Math.max(A.maxLean,m.lean); if(m.l5!=null&&m.l5>A.maxL5){A.maxL5=m.l5;A.maxMl5=Math.abs(m.ml5)}
  if(m.mk!=null) A.maxMk=Math.max(A.maxMk,m.mk); if(m.mh!=null) A.maxMh=Math.max(A.maxMh,m.mh);
  if(m.barOff!=null&&Math.abs(m.barOff)>Math.abs(A.maxOff)) A.maxOff=m.barOff;
  if(m.depth!=null) A.maxDepth=Math.max(A.maxDepth,m.depth); if(m.heel!=null&&A.bottom) A.maxHeel=Math.max(A.maxHeel,m.heel);
  if(m.valg!=null) A.minValg=A.minValg==null?m.valg:Math.min(A.minValg,m.valg);
  if(m.barY!=null&&m.barY<A.minBar){A.minBar=m.barY;A.tBot=t}
  if(a<A.minPrim){A.minPrim=a;A.offBot=m.barOff; if(S.rec&&t-A.capT>.12){A.capT=t;A.img=snapFrame(.8)}}
  if(a<bot) A.bottom=true;
  if(a>=top){
    if(A.bottom&&t-A.t0>.5){ RM.n++; A.idx=RM.n; A.tTop=t; RM.pend=A; onRepCounted(RM.n) }
    RM.acc=null;
  }
}
function finalizeRep(A){
  const conc=Math.max(.05,A.tTop-A.tBot), ecc=Math.max(0,A.tBot-A.t0);
  const sAt=tt=>{let best=A.s[0];for(const x of A.s){if(Math.abs(x[0]-tt)<Math.abs(best[0]-tt))best=x}return best};
  const b0=sAt(A.tBot), b1=sAt(A.tTop), e1=sAt(A.tBot+.4*conc);
  const vel=b0[3]!=null&&b1[3]!=null?(b1[3]-b0[3])/conc:null;
  const leanRise=e1[2]!=null&&b0[2]!=null?e1[2]-b0[2]:null, kneeEarly=e1[1]!=null&&b0[1]!=null?e1[1]-b0[1]:null;
  const conf=A.conf/A.n, rep={idx:A.idx,t0:A.t0,tBot:A.tBot,tTop:A.tTop,ecc,conc,vel,conf,minKnee:A.minKnee<999?A.minKnee:null,minHip:A.minHip<999?A.minHip:null,
    maxLean:A.maxLean>-99?A.maxLean:null,maxL5:A.maxL5,maxMl5:A.maxMl5,maxMk:A.maxMk,maxMh:A.maxMh,maxOff:A.maxOff,offBot:A.offBot,maxDepth:A.maxDepth>-999?A.maxDepth:null,
    maxHeel:A.maxHeel,minValg:A.minValg,topHip:A.topHip||null,leanRise,kneeEarly,img:A.img};
  rep.flags=repFlags(rep); rep.risk=repRisk(rep);
  RM.reps.push(rep); if(S.rec) S.rec.reps=RM.reps;
  onRepDone(rep);
}
function repFlags(r){
  const f=[], ld=prof().load, v=varDef();
  if(r.conf<50){ f.push({id:'conf',sev:'info',t:'Powtórzenie niepewne',cue:'Pewność pomiaru poniżej 50 – popraw ustawienie telefonu, aby ocenić technikę.'}); return f }
  const off=r.maxOff, offA=Math.abs(off||0);
  if(S.ex==='squat'){
    if(r.maxDepth!=null&&r.maxDepth<-10) f.push({id:'depth',sev:'warn',t:'Płytki przysiad',cue:`Zejdź niżej – biodru brakuje ok. ${pl(-r.maxDepth)} cm do linii kolana.`});
    if(r.maxLean!=null&&r.maxLean>v.leanMax){ const gain=r.maxMl5/ARM*(1-Math.sin((r.maxLean-10)*Math.PI/180)/Math.sin(r.maxLean*Math.PI/180));
      f.push({id:'lean',sev:'warn',t:'Duże pochylenie tułowia',cue:`Klatka piersiowa wyżej, kolana nieco do przodu. Pochylenie mniejsze o 10° to ok. ${pl(Math.round(gain/50)*50)} N mniej na L5/S1.`,gain}) }
    if(offA>7) f.push({id:'bar',sev:'warn',t:'Sztanga poza środkiem stopy',cue:`Utrzymuj sztangę nad środkiem stopy – odjeżdża o ${pl(offA)} cm ${off>0?'do przodu':'do tyłu'}. Ciężar rozłóż na całą stopę.`});
    if(r.maxHeel>1.5) f.push({id:'heel',sev:'warn',t:'Pięty odrywają się',cue:`Pięty unoszą się o ok. ${pl(r.maxHeel,1)} cm. Dociśnij całą stopę; pomóc mogą buty do podnoszenia.`});
    if(r.minValg!=null&&r.minValg<.85) f.push({id:'valgus',sev:'warn',t:'Kolana uciekają do środka',cue:'Wypychaj kolana na zewnątrz, w linii palców stóp.'});
  }else{
    if(offA>7){ const gain=ld*G*(offA-4)/100/ARM; f.push({id:'bar',sev:'warn',t:'Sztanga daleko od ciała',cue:`Prowadź sztangę po piszczelach i udach – jest ${pl(offA)} cm od środka stopy. Bliżej o ${pl(offA-4)} cm to ok. ${pl(Math.round(gain/50)*50)} N mniej na L5/S1.`,gain}) }
    if(r.leanRise!=null&&r.leanRise>=4&&r.kneeEarly!=null&&r.kneeEarly>15&&S.variant==='conv') f.push({id:'hips',sev:'warn',t:'Biodra uciekają w górę',cue:'Na starcie unoś barki i biodra razem. Napnij plecy i „wypchnij podłogę” nogami.'});
    if(r.topHip!=null&&r.topHip<165) f.push({id:'lock',sev:'info',t:'Niepełny wyprost bioder',cue:'Dokończ ruch na górze – wyprostuj biodra i ściśnij pośladki.'});
  }
  if(r.maxL5>6400) f.push({id:'l5hi',sev:'bad',t:'Bardzo duże obciążenie L5/S1',cue:`Szacowane ściskanie ${pl(Math.round(r.maxL5/10)*10)} N – powyżej progu NIOSH 6400 N. Popraw technikę lub zmniejsz ciężar.`});
  else if(r.maxL5>3400) f.push({id:'l5',sev:'info',t:'Podwyższone obciążenie L5/S1',cue:`Szacowane ściskanie ${pl(Math.round(r.maxL5/10)*10)} N – powyżej progu NIOSH 3400 N (próg z ergonomii pracy).`});
  return f;
}
function repRisk(r){const w=r.flags.filter(x=>x.sev==='warn').length,b=r.flags.some(x=>x.sev==='bad');return b||w>=2?'bad':w?'warn':r.conf<50?'warn':'ok'}
const RISK_PL={ok:'Dobra technika',warn:'Do poprawy',bad:'Wysokie ryzyko'};
const topFlag=r=>r.flags.find(x=>x.sev==='bad')||r.flags.find(x=>x.sev==='warn')||r.flags.find(x=>x.id==='conf')||null;
function setSummary(reps){
  if(!reps.length) return null;
  const v=reps.map(r=>r.vel).filter(x=>x!=null&&x>0); const best=v.length?Math.max(...v.slice(0,Math.min(2,v.length))):null, last=v.length?v[v.length-1]:null;
  const loss=best&&last&&v.length>=3?(best-last)/best*100:null;
  const all=reps.flatMap(r=>r.flags.filter(f=>f.sev!=='info'||f.id==='lock'));
  const cnt={}; for(const f of all) cnt[f.id]=(cnt[f.id]||{n:0,f}),cnt[f.id].n++;
  const main=Object.values(cnt).sort((a,b)=>(b.f.sev==='bad')-(a.f.sev==='bad')||b.n-a.n)[0]||null;
  const risk=reps.some(r=>r.risk==='bad')?'bad':reps.filter(r=>r.risk==='warn').length>=Math.ceil(reps.length/3)?'warn':'ok';
  const mx=k=>Math.max(...reps.map(r=>r[k]||0)), mn=k=>{const a=reps.map(r=>r[k]).filter(x=>x!=null);return a.length?Math.min(...a):null};
  return {n:reps.length,loss,best,last,main,risk,maxL5:mx('maxL5'),maxMk:mx('maxMk'),maxMh:mx('maxMh'),minKnee:mn('minKnee'),minHip:mn('minHip'),maxLean:mx('maxLean'),conf:reps.reduce((a,r)=>a+r.conf,0)/reps.length};
}
function onRepCounted(n){
  $('h-reps').textContent=n; Coach.say(String(n),{p:1,v:'normal',key:'rep'+n,ttl:2500});
}
function onRepDone(r){
  const f=topFlag(r), cb=$('cuebar');
  cb.className='cuebar '+(f?(f.sev==='bad'?'bad':f.id==='conf'?'':'') :'ok');
  cb.innerHTML=f?`<b>${r.idx}. ${esc(f.t)}</b><br>${esc(f.cue)}`:`<b>${r.idx}. Dobra technika</b> – tak trzymaj.`;
  cb.style.display='block'; clearTimeout(onRepDone.t); onRepDone.t=setTimeout(()=>cb.style.display='none',3500);
  if(f&&f.sev!=='info') Coach.say(f.t+'. '+f.cue.split('.')[0]+'.',{p:2,v:'minimal',key:'flag-'+f.id,cd:20000,ttl:6000});
  renderReps(); renderCue();
}

/* ---------- prywatność: rozmycie tła (jak w BikeRc Motion) ---------- */
const PRIV={mk:null,tmp:null,mid:null,sm:null,tiny:null,mw:0,mh:0,valid:false,vt:-1,t:0,
  filter:(()=>{try{const c=document.createElement('canvas').getContext('2d');c.filter='blur(2px)';return c.filter==='blur(2px)'}catch(e){return false}})()};
function privCanvas(w,h){const c=document.createElement('canvas');c.width=w;c.height=h;return c}
function privSize(w,h){const mw=Math.max(64,Math.round(w/4)),mh=Math.max(36,Math.round(h/4));if(PRIV.mw===mw&&PRIV.mh===mh)return;PRIV.mw=mw;PRIV.mh=mh;PRIV.valid=false;PRIV.mk=privCanvas(mw,mh);PRIV.tmp=privCanvas(mw,mh);PRIV.mid=privCanvas(mw,mh);PRIV.sm=privCanvas(Math.max(16,Math.round(w/16)),Math.max(10,Math.round(h/16)))}
function privMaskToTiny(m){
  const W=m.width,Hh=m.height,f=m.getAsFloat32Array(); const st=Math.max(1,Math.floor(W/256)),tw=Math.floor(W/st),th=Math.floor(Hh/st);
  if(!PRIV.tiny||PRIV.tiny.width!==tw||PRIV.tiny.height!==th){PRIV.tiny=privCanvas(tw,th);PRIV.tinyId=null}
  const g=PRIV.tiny.getContext('2d'); const id=PRIV.tinyId||(PRIV.tinyId=g.createImageData(tw,th)),d=id.data;
  for(let y=0,i=0;y<th;y++){const row=y*st*W;for(let x=0;x<tw;x++,i+=4){const v=f[row+x*st];d[i]=d[i+1]=d[i+2]=255;d[i+3]=v<.25?0:v>.6?255:(v-.25)/.35*255}}
  g.putImageData(id,0,0); return PRIV.tiny;
}
function privBuild(res,lm,vt){
  privSize(canvas.width,canvas.height);
  const {mk,tmp,mw,mh}=PRIV,g=mk.getContext('2d'),gt=tmp.getContext('2d');
  g.globalCompositeOperation='source-over';g.globalAlpha=1;g.filter='none';g.clearRect(0,0,mw,mh);
  const P=lm.map(p=>({x:p.x*mw,y:p.y*mh,v:p.visibility??1})); const vis=P.filter(p=>p.v>=.3);
  let H=mh*.5; if(vis.length>=3){const xs=vis.map(p=>p.x),ys=vis.map(p=>p.y);H=Math.max(Math.max(...ys)-Math.min(...ys),(Math.max(...xs)-Math.min(...xs))*.7,mh*.15)}
  const masks=res&&res.segmentationMasks; let tiny=null;
  try{if(masks&&masks[0])tiny=privMaskToTiny(masks[0])}catch(e){}
  try{masks&&masks.forEach(m=>m.close&&m.close())}catch(e){}
  if(tiny){gt.globalCompositeOperation='source-over';gt.clearRect(0,0,mw,mh);gt.drawImage(tiny,0,0,mw,mh);const r=Math.max(2,H*.045);g.drawImage(tmp,0,0);for(let k=0;k<12;k++){const a=k/12*Math.PI*2;g.drawImage(tmp,Math.cos(a)*r,Math.sin(a)*r)}}
  g.strokeStyle='#fff';g.fillStyle='#fff';g.lineCap='round';g.lineJoin='round';g.lineWidth=Math.max(4,H*.11);
  const ok=i=>P[i]&&P[i].v>=.3;
  for(const [a,b] of BONES) if(ok(a)&&ok(b)){g.beginPath();g.moveTo(P[a].x,P[a].y);g.lineTo(P[b].x,P[b].y);g.stroke()}
  if(ok(0)){g.beginPath();g.arc(P[0].x,P[0].y,H*.13,0,7);g.fill()}
  // strefa sztangi: koło talerza wokół nadgarstków (martwy ciąg) lub barków (przysiad)
  const bi=S.ex==='deadlift'?[15,16]:[11,12];
  for(const i of bi) if(ok(i)){g.beginPath();g.arc(P[i].x,P[i].y,H*.17,0,7);g.fill()}
  for(const i of [27,28,29,30,31,32]) if(ok(i)){g.beginPath();g.arc(P[i].x,P[i].y,H*.09,0,7);g.fill()}
  if(PRIV.filter){gt.clearRect(0,0,mw,mh);gt.globalCompositeOperation='copy';gt.filter='blur('+Math.max(1,H*.02).toFixed(1)+'px)';gt.drawImage(mk,0,0);gt.filter='none';gt.globalCompositeOperation='source-over';g.clearRect(0,0,mw,mh);g.drawImage(tmp,0,0)}
  PRIV.valid=true;PRIV.vt=vt;PRIV.t=performance.now();
}
function privDraw(w,h,haveMask){
  privSize(w,h); const {mid,sm,mw,mh}=PRIV,gm=mid.getContext('2d'),gs=sm.getContext('2d');
  gs.imageSmoothingEnabled=true;gs.clearRect(0,0,sm.width,sm.height);gs.drawImage(video,0,0,sm.width,sm.height);
  gm.globalCompositeOperation='source-over';gm.clearRect(0,0,mw,mh); if(PRIV.filter)gm.filter='blur(8px)'; gm.drawImage(sm,0,0,mw,mh);gm.filter='none';
  if(haveMask){gm.globalCompositeOperation='destination-out';gm.drawImage(PRIV.mk,0,0,mw,mh);gm.globalCompositeOperation='source-over'}
  ctx.drawImage(video,0,0,w,h); ctx.imageSmoothingEnabled=true; ctx.drawImage(mid,0,0,w,h);
}
function drawFrame(w,h,kin){
  if(S.source==='demo'){drawDemoBg(w,h,kin);return}
  ctx.save(); if(S.mirror){ctx.translate(w,0);ctx.scale(-1,1)}
  if(!S.priv) ctx.drawImage(video,0,0,w,h);
  else{const now=performance.now(),vt=video.currentTime;const fresh=PRIV.valid&&(S.source==='file'?Math.abs(vt-PRIV.vt)<.25:now-PRIV.t<700);privDraw(w,h,fresh)}
  ctx.restore();
}
function setPrivacy(on,quiet){
  S.priv=!!on; try{localStorage.setItem('vidmo.privacy.v1',on?'1':'0')}catch(e){} PRIV.valid=false;
  $('chk-priv').checked=S.priv; $('s-priv').setAttribute('aria-pressed',S.priv);
  try{S.landmarker?.setOptions({outputSegmentationMasks:S.priv})}catch(e){modelPromise=initModel(S.modelName,S.delegate)}
  S.lastVT=-1; if(!quiet) toast(S.priv?'🔒 Prywatność włączona – tło rozmyte w podglądzie i raporcie.':'Prywatność wyłączona – tło widoczne.');
}

/* ---------- pętla ---------- */
function loop(){
  if(!S.running) return; S.raf=requestAnimationFrame(loop);
  if(document.hidden) return;
  const now=performance.now();
  if(S.source==='demo'){
    if(now-DEMO.last<30) return; const dt=DEMO.last?Math.min(.1,(now-DEMO.last)/1000):0; DEMO.last=now; S.mt+=dt;
    const {lm,kin}=demoLandmarks(S.mt); const w=canvas.width,h=canvas.height;
    drawFrame(w,h,kin); S.fps=30; processPose(lm,w,h,now); return;
  }
  if(video.readyState<2||!video.videoWidth) return;
  const vt=video.currentTime; if(vt===S.lastVT) return;
  if(S.source==='file'){let dv=S.lastVT<0?0:vt-S.lastVT;if(dv<0||dv>1)dv=0;S.mt+=dv}
  S.lastVT=vt;
  if(S.vw!==video.videoWidth||S.vh!==video.videoHeight) fitCanvas();
  const w=canvas.width,h=canvas.height;
  if(S.interval&&now-S.lastInfer<S.interval){drawFrame(w,h);if(S.skel&&S.lastLm&&now-S.lastPoseT<400)drawPose(S.lastLm,S.lastM,w,h);return}
  S.lastInfer=now; let res=null;
  try{const ts=Math.max(now,S.lastTs+1);S.lastTs=ts;const t1=performance.now();res=S.landmarker.detectForVideo(video,ts);S.inferMs=S.inferMs*.9+(performance.now()-t1)*.1;S.errCount=0}
  catch(e){console.warn('detect',e);if(++S.errCount===5&&S.delegate==='GPU'){S.running=false;toast('Błąd GPU – przełączam na CPU…');modelPromise=initModel(S.modelName,'CPU');modelPromise.then(()=>{S.running=true;S.raf=requestAnimationFrame(loop)});return}}
  const lm=res&&res.landmarks&&res.landmarks[0];
  if(S.priv&&lm){try{privBuild(res,lm,video.currentTime)}catch(e){PRIV.valid=false}}
  drawFrame(w,h);
  S.fpsN++; if(now-S.fpsT>=1000){S.fps=S.fpsN*1000/(now-S.fpsT);S.fpsN=0;S.fpsT=now;S.interval=IS_MOBILE?(S.inferMs>60?80:40):(S.inferMs>80?60:0); modelAutoFallback()}
  if(!lm){ if(now-S.lastPoseT>700) S.lastM=null; return }
  processPose(lm,w,h,now);
}
function processPose(lm,w,h,now){
  S.lastPoseT=now; S.nPose++;
  const t=clk()-S.t0; const raw=bio(lm,w,h);
  if(!raw){S.lastM=null;return}
  const m=smoothM(raw,t); m.conf=confidence(raw);
  S.series.push({t,m:{knee:m.knee,hip:m.hip,lean:m.lean,l5:m.l5,vbar:m.vbar,barOff:m.barOff}}); while(S.series.length&&t-S.series[0].t>60) S.series.shift();
  if(S.rec){
    const rt=clk()-S.rec.t0;
    const f={t:+rt.toFixed(3),knee:m.knee,hip:m.hip,lean:m.lean,l5:m.l5,mk:m.mk,mh:m.mh,barOff:m.barOff,vbar:m.vbar,depth:m.depth,heel:m.heel,conf:m.conf,rep:RM.n};
    if(S.rec.lm) f.lm=lm.map(p=>[+p.x.toFixed(4),+p.y.toFixed(4),+(p.visibility??0).toFixed(2)]);
    S.rec.frames.push(f);
  }
  S.lastLm=lm; S.lastM=m;
  if(S.skel) drawPose(lm,m,w,h);
  if(S.rec) rmStep(m,clk()-S.rec.t0);
}

/* ---------- rysowanie ---------- */
function drawPose(lm,m,w,h){
  const sc=Math.max(.75,w/900), act=m?m.side:S.autoSide;
  if(m&&m.footLock&&S.foot.lock){ lm=lm.map(q=>({...q})); const k=IDX[act],o=IDX[act==='L'?'R':'L'],F=S.foot;
    for(const n of ['an','heel','toe']){ lm[k[n]]={x:F[n].x/w,y:F[n].y/h,visibility:1}; lm[o[n]].visibility=0 } }
  const X=p=>(S.mirror?1-p.x:p.x)*w, Y=p=>p.y*h, Xp=x=>S.mirror?w-x:x;
  ctx.lineCap='round';ctx.lineJoin='round';
  for(const [a,b] of BONES){const A=lm[a],B=lm[b];if((A.visibility??1)<.3||(B.visibility??1)<.3)continue;const s=sideOfIdx(a)===sideOfIdx(b)?sideOfIdx(a):null,on=!s||s===act;
    ctx.strokeStyle=s?SIDE_COL[s]:'#F2F4F3';ctx.globalAlpha=on?.95:.25;ctx.lineWidth=(on?6:3)*sc;ctx.beginPath();ctx.moveTo(X(A),Y(A));ctx.lineTo(X(B),Y(B));ctx.stroke()}
  ctx.globalAlpha=1;
  for(let i=11;i<33;i++){const p=lm[i];if((p.visibility??1)<.3)continue;const s=sideOfIdx(i),on=s===act;ctx.fillStyle='#1F1E1E';ctx.strokeStyle=SIDE_COL[s];ctx.globalAlpha=on?1:.3;ctx.lineWidth=3*sc;ctx.beginPath();ctx.arc(X(p),Y(p),(on?7:4)*sc,0,7);ctx.fill();ctx.stroke()}
  ctx.globalAlpha=1;
  if(!m) return;
  const P=m.px;
  if(m.footLock){ ctx.setLineDash([6*sc,6*sc]);ctx.strokeStyle='#2EC4B6';ctx.globalAlpha=.9;ctx.lineWidth=4*sc;ctx.beginPath();ctx.moveTo(Xp(P.heel.x),P.heel.y);ctx.lineTo(Xp(P.toe.x),P.toe.y);ctx.stroke();ctx.setLineDash([]);ctx.globalAlpha=1 }
  // linia balansu: pion nad środkiem stopy + punkt sztangi
  if(m.barOff!=null){
    const off=Math.abs(m.barOff), col=off>7?COL.warn:COL.ok, mx=Xp(P.mid.x);
    ctx.setLineDash([10*sc,8*sc]);ctx.strokeStyle=col;ctx.lineWidth=2.5*sc;ctx.globalAlpha=.85;ctx.beginPath();ctx.moveTo(mx,P.mid.y);ctx.lineTo(mx,Math.min(P.bar.y,P.sh.y)-40*sc);ctx.stroke();ctx.setLineDash([]);ctx.globalAlpha=1;
    ctx.strokeStyle=col;ctx.lineWidth=3*sc;ctx.beginPath();ctx.moveTo(mx,P.bar.y);ctx.lineTo(Xp(P.bar.x),P.bar.y);ctx.stroke();
  }
  ctx.fillStyle='#fff';ctx.strokeStyle='#FEDA75';ctx.lineWidth=5*sc;ctx.beginPath();ctx.arc(Xp(P.bar.x),P.bar.y,11*sc,0,7);ctx.fill();ctx.stroke();
  // etykiety kątów
  const lab=(txt,p,dx,dy,col)=>label(txt,Xp(p.x)+dx*sc*(S.mirror?-1:1)*S.dir,p.y+dy*sc,col,sc);
  if(m.knee!=null) lab(`${Math.round(m.knee)}°`,P.kn,46,0,SIDE_COL[act]);
  if(m.hip!=null) lab(`${Math.round(m.hip)}°`,P.hip,-50,0,SIDE_COL[act]);
  if(m.lean!=null) lab(`tułów ${Math.round(m.lean)}°`,lerpP(P.hip,P.sh,.5),-80,0,'#A9AFAE');
}
function label(txt,x,y,col,sc){
  ctx.font=`800 ${Math.round(19*sc)}px Archivo,Arial,sans-serif`;ctx.textAlign='center';ctx.textBaseline='middle';
  const tw=ctx.measureText(txt).width+14*sc,th=28*sc;
  ctx.fillStyle='rgba(31,30,30,.85)';ctx.beginPath();ctx.roundRect?ctx.roundRect(x-tw/2,y-th/2,tw,th,8*sc):ctx.rect(x-tw/2,y-th/2,tw,th);ctx.fill();
  ctx.strokeStyle=col;ctx.lineWidth=1.5*sc;ctx.stroke();ctx.fillStyle='#F2F4F3';ctx.fillText(txt,x,y+1);
}
function snapFrame(q){try{const c=document.createElement('canvas');const sc=Math.min(1,720/Math.max(canvas.width,canvas.height));c.width=Math.round(canvas.width*sc);c.height=Math.round(canvas.height*sc);c.getContext('2d').drawImage(canvas,0,0,c.width,c.height);return {img:c.toDataURL('image/jpeg',q),w:c.width,h:c.height,priv:S.priv&&S.source!=='demo'}}catch(e){return null}}

/* ---------- panele ---------- */
function setupCanvas(c){const dpr=Math.min(window.devicePixelRatio||1,DPR_CAP),r=c.getBoundingClientRect();const W=Math.max(10,Math.round(r.width*dpr)),H=Math.max(10,Math.round(r.height*dpr));if(c.width!==W||c.height!==H){c.width=W;c.height=H}const g=c.getContext('2d');g.setTransform(dpr,0,0,dpr,0,0);return {g,w:r.width,h:r.height}}
function drawChart(){
  const c=$('main-chart'); if(!$('c-chart').open) return; const {g,w,h}=setupCanvas(c); g.clearRect(0,0,w,h);
  const key=S.sel, M=MET[key], win=20; const now=S.series.length?S.series[S.series.length-1].t:0,t0=now-win;
  const pts=S.series.filter(p=>p.t>=t0&&p.m[key]!=null); let lo=Infinity,hi=-Infinity; for(const p of pts){lo=Math.min(lo,p.m[key]);hi=Math.max(hi,p.m[key])}
  if(!isFinite(lo)){[lo,hi]=M.def} if(M.bands){lo=0;hi=Math.max(hi*1.1,M.bands[1]*1.08)} else if(M.zero){const a=Math.max(Math.abs(lo),Math.abs(hi),Math.abs(M.def[0])*.5)*1.15;lo=-a;hi=a} else {lo=Math.max(0,lo-10);hi=Math.min(190,hi+10);if(hi-lo<40){const mm=(hi+lo)/2;lo=mm-20;hi=mm+20}}
  const L=46,R=10,T=10,B=24, X=t=>L+(t-t0)/win*(w-L-R), Y=v=>T+(1-(v-lo)/(hi-lo))*(h-T-B);
  g.font='12px Inter,sans-serif';g.fillStyle='#7C8584';g.strokeStyle='#363434';g.lineWidth=1;g.textAlign='right';g.textBaseline='middle';
  for(let i=0;i<=4;i++){const v=lo+(hi-lo)*i/4,y=Y(v);g.beginPath();g.moveTo(L,y);g.lineTo(w-R,y);g.stroke();g.fillText(pl(v,M.d&&Math.abs(hi-lo)<5?1:0),L-6,y)}
  g.textAlign='center';g.textBaseline='top';for(let s=0;s<=win;s+=5){g.fillText(s===win?'teraz':`−${win-s} s`,X(t0+s),h-B+6)}
  if(M.bands){g.fillStyle='rgba(254,218,117,.10)';g.fillRect(L,Y(M.bands[1]),w-L-R,Y(M.bands[0])-Y(M.bands[1]));g.fillStyle='rgba(254,44,85,.12)';g.fillRect(L,T,w-L-R,Y(M.bands[1])-T)}
  if(M.zero){g.strokeStyle='#5A5858';g.beginPath();g.moveTo(L,Y(0));g.lineTo(w-R,Y(0));g.stroke()}
  g.strokeStyle=COL.teal;g.lineWidth=2.6;g.lineJoin='round';g.beginPath();let pen=false,pt=0;
  for(const p of pts){const x=X(p.t),y=Y(p.m[key]);if(!pen||p.t-pt>.5){g.moveTo(x,y);pen=true}else g.lineTo(x,y);pt=p.t}g.stroke();
}
function tile(id,val,sub,col){const el=$(id);el.querySelector('.v').innerHTML=val;if(sub!=null)el.querySelector('.s').textContent=sub;el.style.setProperty('--c',col||'var(--line2)')}
function updateLive(){
  const m=S.lastM, s=S.conf, bad=s!=null&&s<50, live=S.running&&m;
  const st=k=>{const a=S.series.slice(-150).map(p=>p.m[k]).filter(x=>x!=null);return a.length?{min:Math.min(...a),max:Math.max(...a)}:null};
  const deg=v=>v==null?'–':`${Math.round(v)}°`;
  const kn=st('knee'),hp=st('hip'),ln=st('lean');
  tile('t-knee',live?deg(m.knee):'–',kn?`min ${Math.round(kn.min)}° · ±${pl(errDeg(s||50))}°`:'min –',COL.teal);
  tile('t-hip',live?deg(m.hip):'–',hp?`min ${Math.round(hp.min)}°`:'min –',COL.teal);
  const lmax=varDef().leanMax||70;
  tile('t-lean',live?deg(m.lean):'–',ln?`maks ${Math.round(ln.max)}°`:'maks –',live&&m.lean>lmax&&S.ex==='squat'?COL.warn:COL.teal);
  const off=live?m.barOff:null;
  tile('t-bar',off==null?'–':`${off>0?'+':''}${pl(off)}<small>cm</small>`,off==null?'balans':Math.abs(off)<=7?'nad stopą ✓':off>0?'za bardzo w przód':'za bardzo w tył',off==null?null:Math.abs(off)>7?COL.warn:COL.ok);
  if(live&&!bad&&m.l5!=null){
    const c=m.l5>6400?COL.bad:m.l5>3400?COL.warn:COL.ok;
    tile('t-l5',`${pl(Math.round(m.l5/10)*10)}<small>N</small>`,`± ${pl(errLoad(s))}% · progi NIOSH 3400 / 6400 N`,c);
    $('t-l5').querySelector('.meter i').style.left=clamp(m.l5/8000*100,0,100)+'%';
    tile('t-mk',`${pl(m.mk)}<small>Nm</small>`,`${pl(m.mk/prof().bm,1)} Nm/kg · na nogę`,COL.blue);
    tile('t-mh',`${pl(m.mh)}<small>Nm</small>`,`${pl(m.mh/prof().bm,1)} Nm/kg · na nogę`,COL.blue);
  }else{
    tile('t-l5','–',bad?'pewność za niska – popraw nagranie':'progi NIOSH 3400 / 6400 N',bad?COL.bad:null); $('t-l5').querySelector('.meter i').style.left='0%';
    tile('t-mk','–','na nogę'); tile('t-mh','–','na nogę');
  }
  $('live-sub').textContent=S.running?(m?`strona ${m.side==='L'?'lewa':'prawa'}${m.view!=='side'?' · '+(m.view==='front'?'widok z przodu':'widok skośny'):''}`:'szukam sylwetki…'):'kąty i obciążenia';
  // pewność
  const lv=confLevel(S.running&&m?s:null); const ring=$('ring'); ring.style.setProperty('--p',S.running&&s!=null?Math.round(s):0); ring.style.setProperty('--c',lv.c);
  $('ring-v').textContent=S.running&&s!=null?Math.round(s):'–'; $('conf-lv').textContent=lv.t; $('conf-lv').style.color=lv.c;
  const why=S.running?(m?confReasons(S.confC,m.view):['Nie widzę sylwetki – wejdź w kadr, bokiem do telefonu.']):['Uruchom kamerę lub wczytaj film.'];
  $('conf-why').innerHTML=(why.length?why:['Dobre warunki nagrania – wyniki wiarygodne.']).map(x=>`<li>${esc(x)}</li>`).join('');
  const bc=$('b-conf'); bc.querySelector('i').style.background=lv.c; bc.querySelector('span').textContent=S.running&&m&&s!=null?`Pewność ${Math.round(s)}`:'Szukam sylwetki…';
  syncDock();
}
function renderReps(){
  const reps=RM.reps, el=$('reps');
  if(!reps.length){el.innerHTML='<p class="empty-reps">Brak powtórzeń. Rozpocznij serię – każde powtórzenie pojawi się tutaj z oceną.</p>';$('reps-sub').textContent='';return}
  el.innerHTML=reps.slice().reverse().map(r=>{const f=topFlag(r),c=r.risk==='bad'?COL.bad:r.risk==='warn'?COL.warn:COL.ok;
    const d=S.ex==='squat'?`Kolano ${r.minKnee!=null?Math.round(r.minKnee)+'°':'–'} · tułów ${r.maxLean!=null?Math.round(r.maxLean)+'°':'–'}`:`Biodro ${r.minHip!=null?Math.round(r.minHip)+'°':'–'} · sztanga ${pl(Math.abs(r.maxOff||0))} cm`;
    return `<div class="rep" style="--c:${c}"><div class="n">${r.idx}</div><div><div class="t">${esc(f?f.t:RISK_PL[r.risk])}</div><div class="d">${d}${r.vel?` · ${pl(r.vel,2)} m/s`:''}</div></div><div class="l">${r.conf<50?'–':pl(r.maxL5/1000,1)+' kN'}<small>L5/S1</small></div></div>`}).join('');
  const sm=setSummary(reps); $('reps-sub').textContent=sm&&sm.loss!=null?`spadek prędkości ${pl(Math.max(0,sm.loss))}%`:'';
}
function renderCue(){
  const r=RM.reps[RM.reps.length-1]; const el=$('cue'); if(!r) return;
  const f=topFlag(r), c=f?(f.sev==='bad'?COL.bad:f.id==='conf'?COL.dim:COL.warn):COL.ok;
  el.style.setProperty('--c',c);
  el.innerHTML=f?`<span class="ic">${f.sev==='bad'?'⛔':f.id==='conf'?'📷':'⚠️'}</span><div><b>${esc(f.t)} (powt. ${r.idx})</b><p>${esc(f.cue)}</p></div>`:`<span class="ic">✅</span><div><b>Dobra technika (powt. ${r.idx})</b><p>Bez uwag w ocenianych elementach. Utrzymaj to samo ustawienie w kolejnych powtórzeniach.</p></div>`;
}
function buildTabs(){$('tabs').innerHTML=Object.entries(MET).map(([k,v])=>`<button class="tab" data-k="${k}" aria-pressed="${k===S.sel}">${v.pl}</button>`).join('');$('chart-note').textContent=MET[S.sel].bands?'Pasma: żółte powyżej 3400 N, czerwone powyżej 6400 N (progi NIOSH).':'Ostatnie 20 sekund.'}
buildTabs();
setInterval(()=>{if(!document.hidden)updateLive()},IS_MOBILE?250:150);
let lastR=0;(function anim(t){requestAnimationFrame(anim);if(document.hidden||!$('c-chart').open)return;if(IS_MOBILE&&t-lastR<80)return;lastR=t;drawChart()})(0);

/* ---------- ćwiczenie i profil ---------- */
function syncEx(){
  document.querySelectorAll('#exs .ex').forEach(b=>b.setAttribute('aria-pressed',b.dataset.ex===S.ex));
  const vs=EX[S.ex].variants; if(!vs[S.variant]) S.variant=Object.keys(vs)[0];
  $('sel-var').innerHTML=Object.entries(vs).map(([k,v])=>`<option value="${k}"${k===S.variant?' selected':''}>${v.pl}</option>`).join('');
}
function saveProf(){try{localStorage.setItem(PROF_KEY,JSON.stringify({ex:S.ex,variant:S.variant,load:$('in-load').value,bm:$('in-bm').value,h:$('in-h').value,name:$('in-name').value}))}catch(e){}}
try{const o=JSON.parse(localStorage.getItem(PROF_KEY)||'null');if(o){if(EX[o.ex])S.ex=o.ex;S.variant=o.variant||S.variant;for(const [k,id] of [['load','in-load'],['bm','in-bm'],['h','in-h'],['name','in-name']]) if(o[k]!=null&&o[k]!=='') $(id).value=o[k]}}catch(e){}
syncEx();
$('exs').onclick=e=>{const b=e.target.closest('.ex');if(!b)return;if(S.rec){toast('Zakończ serię przed zmianą ćwiczenia.');return}S.ex=b.dataset.ex;syncEx();saveProf();RM=newRM();renderReps()};
$('sel-var').onchange=e=>{S.variant=e.target.value;saveProf()};
['in-load','in-bm','in-h','in-name'].forEach(i=>$(i).addEventListener('change',saveProf));

/* ---------- seria (nagrywanie) ---------- */
let recTick;
function startRecording(){
  if(!S.running) return;
  if(S.source==='file'){video.loop=false;if(video.ended||video.currentTime>=(video.duration||0)-.05)video.currentTime=0;S.userPaused=false;video.play().catch(()=>{})}
  if(S.source==='demo'){S.mt=0;DEMO.last=0;resetAnalysis()}
  RM=newRM(); renderReps(); $('h-reps').textContent='0'; footReset();
  const p=prof(); S.rec={source:S.source,fileName:S.fileName,t0:clk(),startedAt:new Date(),frames:[],reps:RM.reps,lm:true,ex:S.ex,variant:S.variant,prof:p};
  $('btn-rec').textContent='⏹ Zakończ serię'; $('btn-rec').classList.remove('primary'); $('btn-rec').classList.add('danger');
  $('b-rec').hidden=false; disableExports(true);
  recTick=setInterval(()=>{if(!S.rec)return;const d=clk()-S.rec.t0;$('b-rec').textContent='SERIA '+mmss(d);syncDock();if(S.source==='demo'&&d>(S.ex==='squat'?19.6:20.2))stopRecording()},200);
  syncDock(); coachRecStart();
}
function stopRecording(){
  if(!S.rec) return; clearInterval(recTick);
  if(RM.pend){finalizeRep(RM.pend);RM.pend=null}
  const r=S.rec; r.dur=clk()-r.t0; r.endedAt=new Date(); r.reps=RM.reps; r.model=S.source==='demo'?'demo':`pose_landmarker_${S.modelName}`; r.confC=S.confC?{...S.confC}:null; r.view=S.lastM?.view||'side';
  if(S.source==='file') video.loop=true; S.rec=null; S.last=r;
  $('btn-rec').textContent='● Rozpocznij serię'; $('btn-rec').classList.add('primary'); $('btn-rec').classList.remove('danger'); $('b-rec').hidden=true;
  disableExports(r.frames.length===0);
  $('export-note').textContent=r.frames.length?`Seria: ${r.reps.length} powt., ${pl(r.dur,1)} s${r.prof.name?' · '+r.prof.name:''}${r.source==='demo'?' · dane przykładowe (demo)':''}.`:'Nie zarejestrowano danych – sylwetka poza kadrem.';
  const auto=IS_MOBILE&&r.frames.length>=5;
  if(r.frames.length) loadPdfLib().catch(()=>{});
  syncDock(); if(r.frames.length) toast(auto?`Koniec serii: ${r.reps.length} powtórzeń. Generuję raport PDF…`:`Koniec serii: ${r.reps.length} powtórzeń. Raport PDF gotowy do pobrania.`);
  coachRecEnd(r);
  if(auto) setTimeout(()=>{if(S.last===r&&!S.rec)makeReport({auto:true})},300);
}
function disableExports(d){['btn-pdf','btn-csv','btn-json','d-pdf'].forEach(i=>$(i).disabled=d)}

/* ---------- eksport ---------- */
const stamp=d=>{const p=n=>String(n).padStart(2,'0');return `${d.getFullYear()}${p(d.getMonth()+1)}${p(d.getDate())}-${p(d.getHours())}${p(d.getMinutes())}`};
const slug=s=>s.normalize('NFD').replace(/[̀-ͯ]/g,'').replace(/[łŁ]/g,'l').replace(/[^a-zA-Z0-9]+/g,'-').replace(/^-|-$/g,'').toLowerCase();
const baseName=r=>`vidmo-${r.ex==='squat'?'przysiad':'martwy-ciag'}${r.prof.name?'-'+slug(r.prof.name):''}-${stamp(r.startedAt)}`;
function triggerDownload(b,name){const a=document.createElement('a');a.href=URL.createObjectURL(b);a.download=name;document.body.appendChild(a);a.click();setTimeout(()=>{URL.revokeObjectURL(a.href);a.remove()},4000)}
let sheetUrl=null;
function closeSheet(){$('sheet').hidden=true;if(sheetUrl){const u=sheetUrl;sheetUrl=null;setTimeout(()=>URL.revokeObjectURL(u),60000)}}
function deliver(blob,name,mime,opt={}){
  const useSheet=opt.sheet??IS_MOBILE; if(!useSheet){triggerDownload(blob,name);return}
  const file=new File([blob],name,{type:mime}); if(sheetUrl)URL.revokeObjectURL(sheetUrl); sheetUrl=URL.createObjectURL(blob);
  if(mime!=='application/pdf') $('sheet-title').textContent='Plik gotowy';
  $('sheet-name').textContent=name; $('sh-open').href=sheetUrl; $('sh-dl').href=sheetUrl; $('sh-dl').download=name;
  let can=false; try{can=!!(navigator.canShare&&navigator.canShare({files:[file]}))}catch(e){} $('sh-share').hidden=!can;
  $('sh-share').onclick=async()=>{try{await navigator.share({files:[file],title:name})}catch(e){if(e.name!=='AbortError')toast('Udostępnianie nie powiodło się – użyj „Pobierz”.',true)}};
  $('sheet').hidden=false;
}
const num=(v,d=2)=>v==null||!isFinite(v)?'':(+v).toFixed(d);
function exportCSV(){const r=S.last;if(!r)return;
  const cols=['time_s','rep','knee_deg','hip_deg','trunk_lean_deg','l5s1_compression_N','knee_moment_Nm','hip_moment_Nm','bar_midfoot_cm','bar_velocity_ms','hip_below_knee_cm','heel_lift_cm','confidence'];
  const rows=[cols.join(';')]; for(const f of r.frames) rows.push([num(f.t,3),f.rep,num(f.knee,1),num(f.hip,1),num(f.lean,1),num(f.l5,0),num(f.mk,1),num(f.mh,1),num(f.barOff,1),num(f.vbar,3),num(f.depth,1),num(f.heel,1),num(f.conf,0)].join(';'));
  rows.push('','rep;min_knee_deg;min_hip_deg;max_trunk_lean_deg;max_l5s1_N;max_knee_moment_Nm;max_hip_moment_Nm;max_bar_offset_cm;concentric_velocity_ms;confidence;assessment;main_issue');
  for(const p of r.reps){const f=topFlag(p);rows.push([p.idx,num(p.minKnee,0),num(p.minHip,0),num(p.maxLean,0),num(p.maxL5,0),num(p.maxMk,0),num(p.maxMh,0),num(p.maxOff,1),num(p.vel,2),num(p.conf,0),RISK_PL[p.risk],f?f.t:''].join(';'))}
  const b=new Blob(['﻿'+rows.join('\n')+'\n'],{type:'text/csv;charset=utf-8'});deliver(b,baseName(r)+'.csv','text/csv',{sheet:IS_IOS?true:undefined})}
function exportJSON(){const r=S.last;if(!r)return;
  const doc={app:'Vidmo',version:1,exercise:r.ex,variant:r.variant,athlete:r.prof.name||null,bodyMassKg:r.prof.bm,barLoadKg:r.prof.load,heightM:r.prof.h,
    startedAt:r.startedAt.toISOString(),durationS:+r.dur.toFixed(2),source:r.source,model:r.model,
    reps:r.reps.map(({img,...p})=>p),summary:(({main,...x})=>({...x,mainIssue:main?main.f.t:null}))(setSummary(r.reps)||{}),
    frames:r.frames};
  const b=new Blob([JSON.stringify(doc)],{type:'application/json'});deliver(b,baseName(r)+'.json','application/json',{sheet:IS_IOS?true:undefined})}
function snapshot(){if(!S.running)return;canvas.toBlob(b=>{if(!b){toast('Nie udało się zapisać zrzutu.',true);return}deliver(b,`vidmo-zrzut-${stamp(new Date())}.png`,'image/png');toast('Zrzut PNG gotowy.')},'image/png')}

/* ---------- raport PDF ---------- */
function loadScript(src){return new Promise((res,rej)=>{const s=document.createElement('script');s.src=src;s.onload=res;s.onerror=()=>{s.remove();rej(new Error('script '+src))};document.head.appendChild(s)})}
let pdfLibPromise;
function loadPdfLib(){
  if(window.jspdf?.jsPDF&&window.VIDMO_FONTS) return Promise.resolve();
  return pdfLibPromise||(pdfLibPromise=(async()=>{
    if(!window.jspdf?.jsPDF){try{await loadScript(`https://cdn.jsdelivr.net/npm/jspdf@${JSPDF_VER}/dist/jspdf.umd.min.js`)}catch(e){await loadScript('./assets/vendor/jspdf.umd.min.js')}}
    if(!window.VIDMO_FONTS) await loadScript('./assets/vendor/report-fonts.js');
  })().catch(e=>{pdfLibPromise=null;throw e}));
}
function imgData(src){return new Promise(res=>{const i=new Image();i.onload=()=>{const c=document.createElement('canvas');c.width=i.naturalWidth;c.height=i.naturalHeight;c.getContext('2d').drawImage(i,0,0);res({d:c.toDataURL('image/png'),w:i.naturalWidth,h:i.naturalHeight})};i.onerror=()=>res(null);i.src=src})}
let reportBusy=false;
async function makeReport(opt={}){
  if(opt instanceof Event) opt={};
  const r=S.last; if(!r||r.frames.length<5){if(!opt.auto)toast('Za mało danych do raportu – wykonaj dłuższą serię.',true);return}
  if(reportBusy) return; reportBusy=true;
  const btn=$('btn-pdf'); btn.disabled=true; const old=btn.textContent; btn.textContent='Generuję PDF…';
  try{
    await loadPdfLib(); const logo=await imgData('assets/img/vidmo-logo-jasne.png');
    const {jsPDF}=window.jspdf; const doc=new jsPDF({unit:'mm',format:'a4',compress:true}); const F=window.VIDMO_FONTS;
    doc.addFileToVFS('Poppins-Regular.ttf',F.pop);doc.addFont('Poppins-Regular.ttf','Poppins','normal');
    doc.addFileToVFS('Poppins-SemiBold.ttf',F.popSemi);doc.addFont('Poppins-SemiBold.ttf','Poppins','semibold');
    doc.addFileToVFS('Poppins-Bold.ttf',F.popBold);doc.addFont('Poppins-Bold.ttf','Poppins','bold');
    const C={navy:'#232222',teal:'#2EC4B6',tealD:'#12958A',blue:'#E39A0B',grey:'#6B7170',line:'#D5DCDA',bg:'#F2F4F3',ok:'#12A89B',warn:'#E39A0B',bad:'#E0284A'};
    const PW=210,PH=297,M=15,CW=PW-2*M;
    const reps=r.reps, sm=setSummary(reps), exd=EX[r.ex], vd=exd.variants[r.variant];
    const txt=(s,x,y,o)=>doc.text(Array.isArray(s)?s:String(s),x,y,o);
    const font=(st,sz,col)=>{doc.setFont('Poppins',st);doc.setFontSize(sz);doc.setTextColor(col||C.navy)};
    const section=(title,y)=>{font('bold',11,C.navy);txt(title,M,y);doc.setDrawColor(C.teal);doc.setLineWidth(.9);doc.line(M,y+2,M+12,y+2);doc.setDrawColor(C.line);doc.setLineWidth(.2);doc.line(M+12,y+2,PW-M,y+2);return y+8};
    const riskCol=k=>k==='bad'?C.bad:k==='warn'?C.warn:C.ok;
    const fmtDate=d=>d.toLocaleString('pl-PL',{dateStyle:'long',timeStyle:'short'});
    const confAvg=sm?sm.conf:r.frames.reduce((a,f)=>a+(f.conf||0),0)/r.frames.length;

    /* strona 1 */
    if(logo) doc.addImage(logo.d,'PNG',M,11,40,40*logo.h/logo.w);
    font('bold',19,C.navy);txt('Raport techniki i obciążeń',PW-M,17,{align:'right'});
    font('normal',9,C.grey);txt(`${exd.pl} – ${vd.pl} · ${r.source==='demo'?'dane przykładowe (demo)':r.source==='file'?'analiza z filmu':'analiza z kamery'}`,PW-M,23,{align:'right'});
    doc.setFillColor(C.teal);doc.rect(M,29,CW,1.2,'F');
    let y=36;
    const info=[['Ćwiczący',r.prof.name||'—'],['Ćwiczenie',`${exd.pl} – ${vd.short}`],['Data',fmtDate(r.startedAt)],['Ciężar sztangi',`${pl(r.prof.load,r.prof.load%1?1:0)} kg`],['Masa ciała / wzrost',`${pl(r.prof.bm)} kg / ${pl(r.prof.h*100)} cm`],['Czas serii',`${pl(r.dur,1)} s`]];
    const cw=CW/3; doc.setFillColor(C.bg);doc.roundedRect(M,y,CW,30,2.5,2.5,'F');
    info.forEach((it,i)=>{const cx=M+5+(i%3)*cw,cy=y+8+Math.floor(i/3)*13.5;font('semibold',7,C.grey);txt(it[0].toUpperCase(),cx,cy);font('semibold',10,C.navy);txt(doc.splitTextToSize(it[1],cw-7)[0],cx,cy+5)});
    y+=30+6;
    // ocena ogólna
    const rk=sm?sm.risk:'warn', rc=riskCol(rk);
    doc.setFillColor(rc);doc.roundedRect(M,y,CW,20,2.5,2.5,'F');
    font('bold',13,'#FFFFFF');txt(sm?`Ocena serii: ${RISK_PL[rk]}`:'Nie wykryto powtórzeń',M+6,y+8.3);
    font('normal',9,'#FFFFFF');
    const mainTxt=sm&&sm.main?`Najczęstsza uwaga: ${sm.main.f.t} (${sm.main.n} z ${sm.n} powt.).`:sm?'Bez istotnych uwag w ocenianych elementach techniki.':'Sprawdź ustawienie telefonu i powtórz serię.';
    txt(doc.splitTextToSize(mainTxt,CW-12)[0],M+6,y+14.8);
    y+=20+7;
    // KPI
    const conf=Math.round(confAvg), cl=confLevel(conf);
    const kp=[['Powtórzenia',sm?String(sm.n):'0',sm&&sm.loss!=null?`spadek prędkości ${pl(Math.max(0,sm.loss))}%`:'w serii'],
      [r.ex==='squat'?'Min. kąt kolana':'Min. kąt biodra',sm?`${Math.round(r.ex==='squat'?sm.minKnee:sm.minHip)}°`:'—',`± ${pl(errDeg(conf))}°`],
      ['Maks. L5/S1 (szac.)',sm&&conf>=50?`${pl(sm.maxL5/1000,1)} kN`:'—',sm&&conf>=50?(sm.maxL5>6400?'powyżej 6400 N':sm.maxL5>3400?'powyżej 3400 N':'poniżej 3400 N'):'za niska pewność'],
      ['Pewność pomiaru',`${conf}/100`,cl.t.split(' – ')[0]]];
    const kw=(CW-12)/4;
    kp.forEach((k,i)=>{const x0=M+i*(kw+4);doc.setFillColor('#FFFFFF');doc.setDrawColor(C.line);doc.setLineWidth(.3);doc.roundedRect(x0,y,kw,25,2,2,'FD');doc.setFillColor(i===2&&sm&&conf>=50?(sm.maxL5>6400?C.bad:sm.maxL5>3400?C.warn:C.ok):i===3?(conf>=75?C.ok:conf>=50?C.warn:C.bad):C.teal);doc.rect(x0,y+3,1.3,19,'F');
      font('semibold',6.8,C.grey);txt(k[0].toUpperCase(),x0+4,y+6.5);font('bold',k[1].length>7?14:17,C.navy);txt(k[1],x0+4,y+15.5);font('normal',7.3,C.grey);txt(doc.splitTextToSize(k[2],kw-6)[0],x0+4,y+21)});
    y+=25+8;
    // obrazy
    y=section('Obraz z serii',y);
    const wImg=reps.filter(p=>p.img); const deep=wImg.length?wImg.reduce((a,b)=>((r.ex==='squat'?a.minKnee:a.minHip)<=(r.ex==='squat'?b.minKnee:b.minHip)?a:b)):null;
    const worst=wImg.length?wImg.reduce((a,b)=>(a.maxL5>=b.maxL5?a:b)):null;
    const pics=[]; if(deep) pics.push([deep,`Najniższa pozycja – powt. ${deep.idx}`]); if(worst&&worst!==deep) pics.push([worst,`Największe obciążenie L5/S1 – powt. ${worst.idx}`]);
    if(pics.length){
      const gap=6,iw=(CW-gap)/2,maxH=70; const dims=pics.map(([p])=>{let w=iw,h=iw*p.img.h/p.img.w;if(h>maxH){h=maxH;w=h*p.img.w/p.img.h}return {w,h}}); const hh=Math.max(...dims.map(d=>d.h));
      pics.forEach(([p,title],i)=>{const {w,h}=dims[i],x0=M+i*(iw+gap)+(iw-w)/2;doc.addImage(p.img.img,'JPEG',x0,y,w,h,undefined,'FAST');doc.setDrawColor(C.line);doc.rect(x0,y,w,h,'S');
        font('semibold',8.5,C.navy);txt(title,M+i*(iw+gap),y+hh+5);font('normal',7.5,C.grey);txt(`kolano ${p.minKnee!=null?Math.round(p.minKnee)+'°':'–'} · biodro ${p.minHip!=null?Math.round(p.minHip)+'°':'–'} · L5/S1 ${pl(p.maxL5/1000,1)} kN${p.img.priv?' · tło rozmyte':''}`,M+i*(iw+gap),y+hh+9.3)});
      y+=hh+15;
    }else{font('normal',9,C.grey);txt('Brak zarejestrowanych klatek z powtórzeniami.',M,y+3);y+=10}
    // korekty
    y=section('Najważniejsze korekty',y);
    const cues=[]; const seen=new Set(); for(const p of reps) for(const f of p.flags) if(f.sev!=='info'&&!seen.has(f.id)){seen.add(f.id);cues.push({...f,reps:reps.filter(q=>q.flags.some(g=>g.id===f.id)).map(q=>q.idx)})}
    if(!cues.length){font('normal',9.5,C.navy);txt(doc.splitTextToSize(reps.length?'Nie wykryto błędów w ocenianych elementach (głębokość, pochylenie tułowia, tor sztangi, pięty, wyprost bioder). Utrzymaj technikę przy większym ciężarze.':'Brak powtórzeń do oceny.',CW),M,y);y+=12}
    for(const c of cues.slice(0,4)){ if(y>PH-30){doc.addPage();y=20}
      const lines=doc.splitTextToSize(c.cue,CW-10); doc.setFillColor(c.sev==='bad'?C.bad:C.warn);doc.circle(M+2,y-1.2,1.5,'F');
      font('semibold',9.5,C.navy);txt(`${c.t} – powt. ${c.reps.join(', ')}`,M+7,y); font('normal',9,C.grey);txt(lines,M+7,y+4.8); y+=5+lines.length*4.3+3.5 }

    /* strona 2: powtórzenia */
    doc.addPage(); y=20;
    y=section('Powtórzenia',y);
    const cols=[['Nr',9],['Ocena',27],['Kolano\nmin.',15],['Biodro\nmin.',15],['Tułów\nmaks.',15],['L5/S1\nmaks.',19],['Mom.\nkolana',16],['Mom.\nbiodra',16],['Sztanga\n–stopa',17],['Prędk.\nw górę',16],['Pew-\nność',15]];
    const sw=cols.reduce((a,c)=>a+c[1],0),sc=CW/sw; const xs=[];let ax=M;cols.forEach(c=>{xs.push(ax);ax+=c[1]*sc});
    doc.setFillColor(C.navy);doc.rect(M,y,CW,10,'F');font('semibold',7,'#FFFFFF');
    cols.forEach((c,i)=>{const ls=c[0].split('\n');txt(ls,i<2?xs[i]+2:xs[i]+c[1]*sc-2,y+4,{align:i<2?'left':'right',lineHeightFactor:1.1})});
    y+=10;
    reps.forEach((p,ri)=>{ if(y>PH-30){doc.addPage();y=20}
      if(ri%2) {doc.setFillColor('#FAFBFA');doc.rect(M,y,CW,8,'F')}
      const R=(i,v)=>txt(v,xs[i]+cols[i][1]*sc-2,y+5.3,{align:'right'}); const lo=p.conf<50;
      font('bold',9,C.navy);txt(String(p.idx),xs[0]+2,y+5.3);
      doc.setFillColor(riskCol(p.risk));doc.circle(xs[1]+3,y+4,1.4,'F');font('semibold',8,C.navy);txt(RISK_PL[p.risk],xs[1]+6,y+5.3);
      font('normal',8.5,C.navy);R(2,p.minKnee!=null?Math.round(p.minKnee)+'°':'–');R(3,p.minHip!=null?Math.round(p.minHip)+'°':'–');R(4,p.maxLean!=null?Math.round(p.maxLean)+'°':'–');
      doc.setTextColor(lo?C.grey:p.maxL5>6400?C.bad:p.maxL5>3400?C.warn:C.navy);R(5,lo?'–':pl(Math.round(p.maxL5/10)*10)+' N');doc.setTextColor(C.navy);
      R(6,lo?'–':pl(p.maxMk)+' Nm');R(7,lo?'–':pl(p.maxMh)+' Nm');R(8,p.maxOff!=null?pl(p.maxOff)+' cm':'–');R(9,p.vel!=null?pl(p.vel,2)+' m/s':'–');R(10,Math.round(p.conf)+'');
      doc.setDrawColor(C.line);doc.setLineWidth(.15);doc.line(M,y+8,M+CW,y+8); y+=8;
    });
    if(!reps.length){font('normal',9,C.grey);txt('Nie wykryto pełnych powtórzeń.',M,y+5);y+=8}
    font('normal',7.2,C.grey);txt(doc.splitTextToSize('Kolano i biodro: 180° = pełny wyprost. Tułów: pochylenie linii biodro–bark od pionu. Momenty na jedną nogę. Sztanga–stopa: poziome odchylenie sztangi od środka stopy (+ do przodu). Prędkość: średnia prędkość sztangi w fazie koncentrycznej.',CW),M,y+4.5);
    y+=13;
    // wykresy
    y=section('Przebieg serii',y);
    const fr=r.frames, dur=r.dur||fr[fr.length-1].t, stp=Math.max(1,Math.ceil(fr.length/500)), pts=fr.filter((_,i)=>i%stp===0);
    const chart=(key,title,x0,y0,cw2,ch,opt={})=>{
      font('semibold',9,C.navy);txt(title,x0,y0+3);
      const px=x0+12,py=y0+6,pw=cw2-13,ph=ch-14; let lo=Infinity,hi=-Infinity; for(const p of pts){const v=p[key];if(v!=null){lo=Math.min(lo,v);hi=Math.max(hi,v)}}
      if(!isFinite(lo)){lo=0;hi=1} if(opt.bands){lo=0;hi=Math.max(hi*1.1,opt.bands[1]*1.05)} else if(opt.zero){const a=Math.max(Math.abs(lo),Math.abs(hi))*1.15||1;lo=-a;hi=a} else {lo=Math.max(0,Math.floor((lo-5)/10)*10);hi=Math.min(190,Math.ceil((hi+5)/10)*10)}
      const X=t=>px+t/dur*pw,Y=v=>py+(1-(v-lo)/(hi-lo))*ph;
      doc.setFillColor('#FFFFFF');doc.setDrawColor(C.line);doc.setLineWidth(.25);doc.rect(px,py,pw,ph,'FD');
      if(opt.bands){doc.saveGraphicsState();doc.setGState(new doc.GState({opacity:.12}));doc.setFillColor(C.warn);doc.rect(px,Y(opt.bands[1]),pw,Y(opt.bands[0])-Y(opt.bands[1]),'F');doc.setFillColor(C.bad);doc.rect(px,py,pw,Y(opt.bands[1])-py,'F');doc.restoreGraphicsState()}
      // pasy powtórzeń
      doc.saveGraphicsState();doc.setGState(new doc.GState({opacity:.08}));doc.setFillColor(C.blue);for(const p of reps) doc.rect(X(p.t0),py,Math.max(.3,X(p.tTop)-X(p.t0)),ph,'F');doc.restoreGraphicsState();
      font('normal',6.3,C.grey);for(const p of reps) txt(String(p.idx),(X(p.t0)+X(p.tTop))/2,py+3,{align:'center'});
      doc.setDrawColor('#E6EAE9');doc.setLineWidth(.12);for(let i=0;i<=4;i++){const v=lo+(hi-lo)*i/4;doc.line(px,Y(v),px+pw,Y(v));txt(opt.fmt?opt.fmt(v):Math.round(v)+'°',px-1.2,Y(v)+1.1,{align:'right'})}
      const nt=Math.min(6,Math.max(2,Math.round(dur/5)+1));for(let k=0;k<nt;k++){const t=dur*k/(nt-1);txt(pl(t,0)+' s',X(t),py+ph+3.6,{align:'center'})}
      doc.setDrawColor(opt.col||C.tealD);doc.setLineWidth(.5);let seg=[];const flush=()=>{if(seg.length>1){const l=[];for(let q=1;q<seg.length;q++)l.push([seg[q][0]-seg[q-1][0],seg[q][1]-seg[q-1][1]]);doc.lines(l,seg[0][0],seg[0][1],[1,1],'S',false)}seg=[]};
      let pt=null;for(const p of pts){const v=p[key];if(v==null||(pt!=null&&p.t-pt>.5))flush();if(v!=null){seg.push([X(p.t),Y(v)]);pt=p.t}}flush();
    };
    const chW=(CW-8)/2,chH=47;
    chart('knee','Kąt kolana',M,y,chW,chH);chart('hip','Kąt biodra',M+chW+8,y,chW,chH);
    chart('l5','Ściskanie L5/S1 (szac.)',M,y+chH+8,chW,chH,{bands:[3400,6400],col:C.blue,fmt:v=>pl(v/1000,1)+'k'});
    chart('barOff','Sztanga względem środka stopy',M+chW+8,y+chH+8,chW,chH,{zero:true,col:C.blue,fmt:v=>pl(v)+' cm'});
    y+=2*(chH+8)+1;

    if(y>PH-70){doc.addPage();y=20}
    y=section('Pewność pomiaru',y);
    doc.setFillColor(conf>=75?C.ok:conf>=50?C.warn:C.bad);doc.circle(M+8,y+6,7.5,'F');font('bold',12,'#FFFFFF');txt(String(conf),M+8,y+8,{align:'center'});
    font('semibold',10,C.navy);txt(`${cl.t} · błąd kątów ok. ± ${pl(errDeg(conf))}°, obciążeń ok. ± ${pl(errLoad(conf))}%`,M+23,y+5);
    const reasons=confReasons(r.confC,r.view); font('normal',8.8,C.grey);
    const rl=doc.splitTextToSize(reasons.length?'Co poprawić w nagraniu: '+reasons.join(' '):'Warunki nagrania dobre: sylwetka w kadrze, widok z boku, stabilny obraz.',CW-23); txt(rl,M+23,y+10); y+=Math.max(17,10+rl.length*4)+1;
    if(y>PH-40){doc.addPage();y=20}
    y=section('Metodyka',y);
    font('normal',7.4,C.grey);
    const meth=`Pozycje stawów wyznacza model MediaPipe PoseLandmarker działający lokalnie na urządzeniu – nagranie nie jest nigdzie wysyłane. Kąty liczone są w płaszczyźnie obrazu (2D, widok z boku). Obciążenia szacuje quasi-statyczny model ciała: masy i środki mas segmentów wg tablic antropometrycznych (Winter, de Leva), skala z długości nóg i wzrostu, sztanga na barkach (przysiad) lub w dłoniach (martwy ciąg). Ściskanie L5/S1 = moment zginający / 6 cm ramienia prostowników + składowa osiowa ciężaru. Progi 3400 N i 6400 N (NIOSH, praca fizyczna) to punkt odniesienia, nie granica bezpieczeństwa dla trenujących. Model pomija przyspieszenia i zgięcie odcinka lędźwiowego – wyniki są orientacyjne i nie przewidują urazu u konkretnej osoby.`;
    const ml=doc.splitTextToSize(meth,CW);txt(ml,M,y,{lineHeightFactor:1.25});y+=ml.length*3.3;

    const n=doc.getNumberOfPages();
    for(let i=1;i<=n;i++){doc.setPage(i);doc.setDrawColor(C.line);doc.setLineWidth(.2);doc.line(M,PH-17,PW-M,PH-17);
      font('normal',6.8,C.grey);txt('Wyniki orientacyjne, generowane automatycznie – nie stanowią porady medycznej. Interpretacji dokonuje trener lub fizjoterapeuta.',M,PH-12.5);
      font('semibold',8,C.tealD);txt('Vidmo',M,PH-7);font('normal',8,C.grey);txt('· BikeRC P.S.A. · www.bikerc.pl · wojciech@bikerc.pl',M+11,PH-7);txt(`Strona ${i} z ${n}`,PW-M,PH-7,{align:'right'})}
    doc.setProperties({title:`Raport Vidmo${r.prof.name?' – '+r.prof.name:''}`,author:'Vidmo',subject:'Raport techniki i obciążeń',creator:'Vidmo'});
    $('sheet-title').textContent='Raport PDF gotowy';
    deliver(doc.output('blob'),baseName(r)+'-raport.pdf','application/pdf');
    toast('Raport PDF gotowy.'); if(!opt.auto) Coach.say('Raport PDF gotowy.',{p:2,v:'minimal',key:'pdf',ttl:8000});
  }catch(e){console.error(e);toast('Nie udało się wygenerować raportu PDF: '+(e&&e.message||e)+(opt.auto?' Spróbuj przyciskiem „Raport PDF”.':''),true,9000)}
  reportBusy=false; btn.disabled=false;btn.textContent=old;syncDock();
}

/* ---------- zdarzenia, pełny ekran, dok ---------- */
const toggleCam=()=>S.running?stopAll():startCamera();
const MQL=matchMedia(MOBILE_MQ);
function applyLayoutDefaults(){const mob=MQL.matches;$('c-chart').open=!mob;$('c-set').open=!mob;$('c-tips').open=true}
applyLayoutDefaults(); MQL.addEventListener?.('change',applyLayoutDefaults);
function isFs(){const st=$('stage');return document.fullscreenElement===st||document.webkitFullscreenElement===st||st.classList.contains('fake-fs')}
function updateFs(){const f=isFs();$('s-fs').textContent=f?'✕':'⛶';document.body.style.overflow=$('stage').classList.contains('fake-fs')?'hidden':'';syncDock()}
async function toggleFs(){const st=$('stage');if(isFs()){st.classList.remove('fake-fs');if(document.fullscreenElement||document.webkitFullscreenElement){try{await (document.exitFullscreen||document.webkitExitFullscreen).call(document)}catch(e){}}}else{const rq=st.requestFullscreen||st.webkitRequestFullscreen;if(rq){try{await rq.call(st)}catch(e){st.classList.add('fake-fs')}}else st.classList.add('fake-fs')}updateFs()}
document.addEventListener('fullscreenchange',updateFs); document.addEventListener('webkitfullscreenchange',updateFs);
function dkSet(el,ico,txt){el.querySelector('i').textContent=ico;el.querySelector('span').textContent=txt}
function syncDock(){
  const rec=!!S.rec,run=S.running,cdn=!!COACH.cd;
  const stopTxt=S.source==='file'?'Zamknij film':S.source==='demo'?'Zakończ demo':'Wyłącz kamerę';
  const dc=$('d-cam'); dkSet(dc,run?'⏹':'📷',run?(S.source==='camera'?'Wyłącz':'Zamknij'):'Kamera'); dc.classList.toggle('danger',run); dc.setAttribute('aria-label',run?stopTxt:'Uruchom kamerę');
  const ss=$('s-stop'); ss.hidden=!run; ss.textContent='⏹ '+stopTxt;
  const dr=$('d-rec'); dr.disabled=$('btn-rec').disabled; dkSet(dr,rec?'⏹':cdn?'✕':'●',rec?'Koniec':cdn?'Anuluj':'Seria'); dr.classList.toggle('danger',rec||cdn); dr.classList.toggle('primary',!rec&&!cdn);
  $('d-pdf').disabled=$('btn-pdf').disabled;
  $('s-flip').hidden=!(run&&S.source==='camera'); $('s-fs').hidden=!run;
  const sr=$('s-rec'); sr.hidden=!(run&&isFs()); sr.textContent=rec?'⏹ Zakończ serię':cdn?'✕ Anuluj':'● Start serii'; sr.classList.toggle('danger',rec);
  syncVctl();
}
const pickFile=()=>{if(S.rec){toast('Zakończ serię przed wczytaniem filmu.');return}$('file-video').click()};
const pickRec=()=>{if(S.rec){toast('Zakończ serię przed nagraniem filmu.');return}$('file-rec').click()};
function startDemo(){stopAll(true);S.source='demo';S.mt=0;DEMO.last=0;S.mirror=false;beginTracking().then(()=>{toast('Tryb demo: animowany przykład z danymi syntetycznymi. Seria zacznie się automatycznie.',false,6000);setTimeout(()=>{if(S.running&&S.source==='demo'&&!S.rec)startRecording()},600)})}
$('btn-cam').onclick=toggleCam; $('btn-empty-start').onclick=startCamera; $('d-cam').onclick=toggleCam;
$('d-rec').onclick=()=>$('btn-rec').click(); $('s-rec').onclick=()=>$('btn-rec').click(); $('d-pdf').onclick=()=>$('btn-pdf').click();
$('d-film').onclick=pickFile; $('btn-film').onclick=pickFile; $('btn-empty-film').onclick=pickFile; $('btn-empty-rec').onclick=pickRec; $('btn-empty-demo').onclick=startDemo;
$('s-flip').onclick=flipCamera; $('s-stop').onclick=()=>{if(S.rec)stopRecording();stopAll()}; $('s-fs').onclick=toggleFs;
$('seg-facing').onclick=e=>{const b=e.target.closest('button');if(b&&b.dataset.f!==S.facing)setFacing(b.dataset.f)}; syncFacingUI();
$('sh-close').onclick=closeSheet; $('sheet').addEventListener('click',e=>{if(e.target===$('sheet'))closeSheet()});
['sh-open','sh-dl','sh-share'].forEach(i=>$(i).addEventListener('click',()=>setTimeout(closeSheet,400)));
document.addEventListener('keydown',e=>{if(e.key==='Escape'&&!$('sheet').hidden)closeSheet()});
let deferredInstall=null;
window.addEventListener('beforeinstallprompt',e=>{e.preventDefault();deferredInstall=e;$('btn-install').hidden=false});
window.addEventListener('appinstalled',()=>{deferredInstall=null;$('btn-install').hidden=true});
$('btn-install').onclick=async()=>{if(!deferredInstall)return;deferredInstall.prompt();try{await deferredInstall.userChoice}catch(e){}deferredInstall=null;$('btn-install').hidden=true};
if(IS_IOS&&!isStandalone()) $('tip-ios').hidden=false;
if('serviceWorker' in navigator&&(location.protocol==='https:'||location.hostname==='localhost'||location.hostname==='127.0.0.1')&&qs.get('nosw')!=='1')
  window.addEventListener('load',()=>{const had=!!navigator.serviceWorker.controller;navigator.serviceWorker.register('./sw.js').then(reg=>{document.addEventListener('visibilitychange',()=>{if(!document.hidden)reg.update().catch(()=>{})})}).catch(e=>console.warn('SW',e));
    navigator.serviceWorker.addEventListener('controllerchange',()=>{if(!had)return;if(S.running||S.rec)toast('Dostępna nowa wersja – odśwież po zakończeniu serii.',false,8000);else location.reload()})});

/* ---------- trener głosowy ---------- */
const COACH={cd:null,state:'off',n:0,seenAt:0,startedAt:0,lostN:0,searchN:0,searchAt:0};
Coach.bindMute($('s-voice')); Coach.bindMute($('d-voice')); Coach.bindSettings($('btn-voice-cfg'));
function coachCancelCd(){if(COACH.cd){COACH.cd.cancel();COACH.cd=null;Coach.stop();$('btn-rec').textContent='● Rozpocznij serię';$('btn-rec').classList.add('primary');$('btn-rec').classList.remove('danger');syncDock()}}
function coachStartMeasure(){
  if(!S.running||COACH.cd) return;
  if(S.source==='camera'){
    $('btn-rec').textContent='✕ Anuluj odliczanie';$('btn-rec').classList.remove('primary');$('btn-rec').classList.add('danger');Coach.stop();
    COACH.cd=Coach.countdown({from:5,parent:$('stage'),go:'Start',onDone:()=>{COACH.cd=null;if(S.running&&!S.rec)startRecording();else syncDock()}}); syncDock();
  } else startRecording();
}
function coachTracking(){COACH.state='search';COACH.n=S.nPose;COACH.seenAt=0;COACH.startedAt=performance.now();COACH.lostN=0;COACH.searchN=0;Coach.resetCooldowns();
  if(S.source==='camera') Coach.say('Kamera uruchomiona. Ustaw telefon bokiem do ćwiczącego, cała sylwetka i sztanga w kadrze.',{p:1,v:'normal',key:'start',ttl:5000})}
function coachStopAll(){if(COACH.cd){COACH.cd.cancel();COACH.cd=null}COACH.state='off'}
function coachRecStart(){Coach.resetCooldowns(); Coach.say(S.source==='camera'?'Seria. Zaczynaj.':'Analiza serii rozpoczęta.',{p:2,v:'normal',key:'recstart',ttl:3000})}
function coachPose(now){
  if(S.nPose!==COACH.n){COACH.n=S.nPose;COACH.seenAt=now}
  const present=COACH.seenAt>0&&now-COACH.seenAt<1800&&!!S.lastM;
  if(COACH.state==='search'){
    if(present){COACH.state='ok';if(S.source==='camera')Coach.say('Widzę sylwetkę. Możesz zaczynać serię.',{p:1,v:'normal',key:'seen',ttl:4000})}
    else if(now-COACH.startedAt>6000&&COACH.searchN<2&&(!COACH.searchAt||now-COACH.searchAt>14000)){COACH.searchN++;COACH.searchAt=now;Coach.say('Nie widzę sylwetki. Wejdź w kadr, bokiem do telefonu.',{p:2,v:'minimal',key:'lost',ttl:5000})}
  }else if(COACH.state==='ok'&&!present){COACH.state='search';COACH.startedAt=now}
  if(S.conf!=null&&S.conf<50&&present&&!S.rec) Coach.say('Pewność pomiaru jest niska. Ustaw telefon bokiem i odsuń go tak, by cała sylwetka była w kadrze.',{p:1,v:'minimal',key:'lowconf',cd:30000,ttl:6000});
}
function coachRecEnd(r){
  const sm=setSummary(r.reps);
  if(!sm){Coach.say('Koniec serii. Nie wykryłem pełnych powtórzeń.',{p:3,v:'minimal',key:'recend',ttl:8000});return}
  const parts=[`Koniec serii. ${Coach.pl.num(sm.n,['powtórzenie','powtórzenia','powtórzeń'])}.`,`Ocena: ${RISK_PL[sm.risk]}.`];
  if(sm.main) parts.push(`Najczęstsza uwaga: ${sm.main.f.t}.`);
  if(sm.loss!=null&&sm.loss>20) parts.push(`Prędkość spadła o ${Math.round(sm.loss)} procent.`);
  parts.push('Raport PDF jest gotowy.'); Coach.say(parts.join(' '),{p:3,v:'minimal',key:'recend',ttl:20000});
}
setInterval(()=>{if(document.hidden||!S.running)return;if(S.source==='file'&&(video.paused||S.userPaused))return;coachPose(performance.now())},300);

$('btn-rec').onclick=()=>S.rec?stopRecording():COACH.cd?coachCancelCd():coachStartMeasure();
$('btn-snap').onclick=snapshot; $('btn-pdf').onclick=makeReport; $('btn-csv').onclick=exportCSV; $('btn-json').onclick=exportJSON;
['file-video','file-rec'].forEach(id=>$(id).onchange=e=>{const f=e.target.files&&e.target.files[0];if(f)startFile(f);e.target.value=''});
$('v-play').onclick=vPlayPause; $('v-back').onclick=()=>vStep(-1); $('v-fwd').onclick=()=>vStep(1);
$('seg-speed').onclick=e=>{const b=e.target.closest('button');if(!b)return;S.rate=+b.dataset.r;video.playbackRate=S.rate;syncVctl()};
$('v-seek').addEventListener('input',e=>{seeking=true;vSeekTo(e.target.value/1000);syncVctl()});
['change','pointerup','touchend'].forEach(ev=>$('v-seek').addEventListener(ev,()=>{seeking=false;syncVctl()}));
['timeupdate','play','pause','seeked','ratechange','ended'].forEach(ev=>video.addEventListener(ev,()=>{if(S.source==='file')syncVctl()}));
video.addEventListener('ended',()=>{if(S.source==='file'&&S.rec){stopRecording();toast('Film się skończył – seria zakończona.')}});
$('chk-mirror').onchange=()=>{S.mirror=effMirror()};
$('chk-priv').onchange=e=>setPrivacy(e.target.checked); $('s-priv').onclick=()=>setPrivacy(!S.priv);
$('chk-priv').checked=S.priv; $('s-priv').setAttribute('aria-pressed',S.priv);
$('chk-skel').onchange=e=>S.skel=e.target.checked;
$('sel-cam').onchange=()=>{if(S.running&&S.source==='camera')startCamera()};
$('sel-res').onchange=()=>{if(S.running&&S.source==='camera')startCamera()};
$('sel-model').value=S.modelName;
$('sel-model').onchange=e=>{S.modelUser=true;try{localStorage.setItem(MODEL_KEY,e.target.value)}catch(_){} modelPromise=initModel(e.target.value,S.delegate)};
$('seg-side').onclick=e=>{const b=e.target.closest('button');if(!b)return;S.side=b.dataset.s;document.querySelectorAll('#seg-side button').forEach(x=>x.setAttribute('aria-pressed',x===b))};
$('tabs').onclick=e=>{const b=e.target.closest('.tab');if(!b)return;S.sel=b.dataset.k;buildTabs();drawChart()};
$('c-chart').addEventListener('toggle',drawChart);
document.addEventListener('visibilitychange',async()=>{
  if(document.hidden){if(S.running&&S.source!=='demo')video.pause();return}
  if(!S.running) return; requestWake();
  if(S.source==='camera'&&S.stream&&S.stream.getVideoTracks().every(t=>t.readyState==='ended')){toast('Kamera zatrzymana w tle – uruchamiam ponownie…');await startCamera();return}
  if(S.source==='demo'){DEMO.last=0;return}
  if(!(S.source==='file'&&S.userPaused)) video.play().catch(()=>{}); S.lastVT=-1;
});
let rzT; const onResize=()=>{clearTimeout(rzT);rzT=setTimeout(()=>{if(S.running)fitCanvas();drawChart()},250)};
window.addEventListener('resize',onResize); window.addEventListener('orientationchange',onResize);
window.addEventListener('pagehide',releaseWake);
window.__vidmo={S,get RM(){return RM},startDemo,stopRecording,makeReport};
