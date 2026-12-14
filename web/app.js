const $=id=>document.getElementById(id);
const state={channel:null,client:null,clientId:crypto.randomUUID(),peers:new Map(),pcs:new Map(),selected:null,room:"global",deferredInstall:null};
const iceServers=[{urls:"stun:stun.l.google.com:19302"},{urls:"stun:stun.cloudflare.com:3478"}];
const CHUNK=48*1024,MAX_BUFFER=512*1024;
const outgoing=new Map(),incomingByPeer=new Map();let requestQueue=[],activeRequest=null,approvedFileRequestId=null,pendingFiles=null;
function toast(msg){const el=$("toast");if(!el)return;el.textContent=msg;el.classList.add("show");setTimeout(()=>el.classList.remove("show"),2600)}
function esc(s){return String(s).replace(/[&<>"']/g,c=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]))}
function deviceName(){return localStorage.getItem("neurodrop-device-name")||(/Android/i.test(navigator.userAgent)?"Android":/iPhone|iPad/i.test(navigator.userAgent)?"iPhone / iPad":/Windows/i.test(navigator.userAgent)?"Windows PC":/Mac/i.test(navigator.userAgent)?"Mac":"Perangkat")}
function setStatus(t,ok=false){$("connectionStatus").textContent=t;$("connectionDot").classList.toggle("online",ok)}
function updatePeerCount(){const el=$("deviceCount");if(el)el.textContent=state.peers.size}
function connect(){
 const cfg=window.NEURODROP_CONFIG||{};
 if(!window.supabase||!cfg.url||!cfg.anonKey){setStatus("Supabase belum siap");$("deviceList").innerHTML='<div class="empty"><b>Konfigurasi Supabase belum siap</b><small>Periksa config.js dan koneksi internet.</small></div>';return}
 const client=window.supabase.createClient(cfg.url,cfg.anonKey,{realtime:{params:{eventsPerSecond:20}}});state.client=client;
 const ch=client.channel("room:"+state.room,{config:{broadcast:{self:false,ack:true},presence:{key:state.clientId}}});state.channel=ch;
 ch.on("broadcast",{event:"signal"},({payload})=>{if(payload?.to===state.clientId)handleSignal(payload.from,payload.data).catch(e=>console.error(e))});
 ch.on("presence",{event:"sync"},syncPeers).on("presence",{event:"join"},syncPeers).on("presence",{event:"leave"},syncPeers);
 ch.subscribe(async status=>{
  if(status==="SUBSCRIBED"){
   try{const result=await ch.track({id:state.clientId,name:deviceName(),joinedAt:Date.now()});if(result!=="ok")throw Error("Presence: "+result);setStatus("Online · room "+state.room.toUpperCase(),true);syncPeers()}
   catch(e){setStatus("Gagal mendaftarkan perangkat");console.error(e)}
  }else if(["CHANNEL_ERROR","TIMED_OUT","CLOSED"].includes(status)){setStatus("Koneksi Realtime: "+status);console.error("Supabase channel:",status)}
 });
}
function syncPeers(){
 const presence=state.channel?.presenceState?.()||{},next=new Map();
 for(const group of Object.values(presence))for(const p of group){if(p.id&&p.id!==state.clientId)next.set(p.id,{id:p.id,name:p.name||"Perangkat",channel:state.peers.get(p.id)?.channel})}
 for(const [id] of state.peers)if(!next.has(id)){state.pcs.get(id)?.close();state.pcs.delete(id)}
 state.peers=next;updatePeerCount();renderDevices();
}
async function signal(to,data){if(!state.channel)return;const status=await state.channel.send({type:"broadcast",event:"signal",payload:{from:state.clientId,to,data}});if(status!=="ok")console.warn("Signal tidak terkirim:",status)}
function getPeer(id){
 let pc=state.pcs.get(id);if(pc)return pc;
 pc=new RTCPeerConnection({iceServers});pc._pendingCandidates=[];pc._makingOffer=false;pc._ignoreOffer=false;pc._polite=state.clientId>id;state.pcs.set(id,pc);
 pc.onicecandidate=e=>{if(e.candidate)signal(id,{candidate:e.candidate.toJSON()})};
 pc.ondatachannel=e=>setupChannel(id,e.channel);
 pc.onconnectionstatechange=()=>{const p=state.peers.get(id);if(p){p.connection=pc.connectionState;renderDevices()}if(["failed","closed"].includes(pc.connectionState)&&pc.connectionState==="closed")state.pcs.delete(id)};
 pc.oniceconnectionstatechange=()=>{if(pc.iceConnectionState==="failed")pc.restartIce()};
 pc.onnegotiationneeded=async()=>{if(pc._negotiating)return;pc._negotiating=true;try{pc._makingOffer=true;await pc.setLocalDescription();await signal(id,{description:pc.localDescription})}catch(e){console.error("Negotiation:",e)}finally{pc._makingOffer=false;pc._negotiating=false}};
 return pc;
}
function setupChannel(id,dc){
 dc.binaryType="arraybuffer";dc.bufferedAmountLowThreshold=128*1024;
 dc.onopen=()=>{toast("Terhubung ke "+(state.peers.get(id)?.name||"perangkat"));renderDevices();if(pendingFiles?.peer===id){const files=pendingFiles.files;pendingFiles=null;sendFiles(files)}};
 dc.onclose=()=>{const p=state.peers.get(id);if(p)p.channel=null;renderDevices()};
 dc.onmessage=e=>receiveData(id,e.data).catch(console.error);
 const p=state.peers.get(id)||{id,name:"Perangkat"};p.channel=dc;state.peers.set(id,p);renderDevices();
}
async function handleSignal(from,data){
 const pc=getPeer(from);
 if(data.description){
  const offerCollision=data.description.type==="offer"&&(pc._makingOffer||pc.signalingState!=="stable");
  pc._ignoreOffer=!pc._polite&&offerCollision;
  if(pc._ignoreOffer)return;
  if(offerCollision&&pc._polite)await pc.setLocalDescription({type:"rollback"});
  await pc.setRemoteDescription(data.description);
  for(const c of pc._pendingCandidates.splice(0))try{await pc.addIceCandidate(c)}catch(e){console.warn(e)}
  if(data.description.type==="offer"){await pc.setLocalDescription();await signal(from,{description:pc.localDescription})}
 }else if(data.candidate){
  if(pc.remoteDescription)try{await pc.addIceCandidate(data.candidate)}catch(e){if(!pc._ignoreOffer)console.warn("ICE candidate:",e)}
  else pc._pendingCandidates.push(data.candidate);
 }
}
async function createPeer(id){const pc=getPeer(id);if(!pc._dataChannelCreated&&pc.signalingState==="stable"){pc._dataChannelCreated=true;setupChannel(id,pc.createDataChannel("files",{ordered:true}))}return pc}
function renderDevices(){
 const list=$("deviceList"),items=[...state.peers.values()];updatePeerCount();
 if(!items.length){list.innerHTML='<div class="empty"><b>Belum ada perangkat lain</b><small>Buka NEURO DROP di perangkat lain menggunakan room yang sama.</small></div>';return}
 const radius=items.length===1?0:Math.min(39,25+items.length*2);
 list.innerHTML=items.map((p,i)=>{const angle=items.length===1?-Math.PI/2:2*Math.PI*i/items.length-Math.PI/2,x=50+Math.cos(angle)*radius,y=50+Math.sin(angle)*radius,mobile=/Android|iPhone|iPad/i.test(p.name),open=p.channel?.readyState==="open";return '<div class="device '+(state.selected===p.id?"selected":"")+'" style="left:'+x+'%;top:'+y+'%"><button class="device-main" data-peer="'+esc(p.id)+'"><span class="device-avatar">'+(mobile?"▯":"▣")+'</span><b>'+esc(p.name)+'</b><small><i class="peer-dot '+(open?"online":"")+'"></i>'+(open?"Terhubung":"Ketuk untuk menghubungkan")+'</small></button></div>'}).join("");
 list.querySelectorAll("[data-peer]").forEach(btn=>btn.onclick=async()=>{const id=btn.dataset.peer;state.selected=id;renderDevices();$("fileInput").click();try{await createPeer(id)}catch(e){toast("Koneksi gagal: "+e.message)}});
}
function showTransfer(name,detail,status="Mengirim"){
 const el=document.createElement("div");el.className="transfer";el.innerHTML='<div class="transfer-top"><b>'+esc(name)+'</b><span>'+esc(status)+' · '+esc(detail)+'</span></div><div class="progress"><span></span></div>';if($("transfers").querySelector(".empty"))$("transfers").innerHTML="";$("transfers").prepend(el);return el;
}
function control(dc,obj){if(dc?.readyState!=="open")throw Error("Data channel belum terbuka");dc.send(JSON.stringify(obj))}
function waitDrain(dc){return new Promise(resolve=>{const done=()=>{dc.removeEventListener("bufferedamountlow",done);resolve()};dc.addEventListener("bufferedamountlow",done);if(dc.bufferedAmount<=dc.bufferedAmountLowThreshold)done()})}
async function sendFiles(files){
 const id=state.selected,dc=state.peers.get(id)?.channel;if(!dc||dc.readyState!=="open")return toast("Pilih dan hubungkan perangkat tujuan dahulu");
 for(const file of files){const transferId=crypto.randomUUID(),row=showTransfer(file.name,formatSize(file.size),"Menunggu persetujuan");outgoing.set(transferId,{file,row,peer:id,type:"file"});control(dc,{kind:"file-offer",id:transferId,name:file.name,size:file.size,mime:file.type||"application/octet-stream",fromName:deviceName()})}
 $("fileInput").value="";
}
async function sendFileData(id){
 const item=outgoing.get(id);if(!item)return;const dc=state.peers.get(item.peer)?.channel;if(!dc||dc.readyState!=="open"){item.row.querySelector(".transfer-top span").textContent="Gagal · koneksi terputus";outgoing.delete(id);return}
 const {file,row}=item;let sent=0;control(dc,{kind:"file-start",id,name:file.name,size:file.size,mime:file.type||"application/octet-stream"});
 while(sent<file.size){if(dc.readyState!=="open")throw Error("Koneksi terputus");if(dc.bufferedAmount>MAX_BUFFER)await waitDrain(dc);const chunk=await file.slice(sent,sent+CHUNK).arrayBuffer();dc.send(chunk);sent+=chunk.byteLength;row.querySelector(".progress span").style.width=(sent/file.size*100)+"%";row.querySelector(".transfer-top span").textContent="Mengirim · "+Math.round(sent/file.size*100)+"%"}
 control(dc,{kind:"file-end",id});row.querySelector(".transfer-top span").textContent="Terkirim · "+formatSize(file.size);row.querySelector(".progress span").style.width="100%";outgoing.delete(id);
}
function queueRequest(peer,m){requestQueue.push({peer,...m});renderRequest()}
function renderRequest(){
 activeRequest=requestQueue[0]||null;const modal=$("requestModal");if(!activeRequest||activeRequest.id===approvedFileRequestId){modal.classList.add("hidden");return}
 const p=state.peers.get(activeRequest.peer),isText=activeRequest.kind==="text-offer";
 $("requestTitle").textContent=isText?"Permintaan teks masuk":"Permintaan file masuk";
 $("requestDetails").innerHTML='<div class="request-device">'+esc(activeRequest.fromName||p?.name||"Perangkat")+'</div><div class="request-file">'+(isText?"Pesan teks":esc(activeRequest.name))+'</div><div class="request-meta">'+(isText?esc((activeRequest.text||"").slice(0,180)):esc(formatSize(activeRequest.size))+" · "+esc(activeRequest.mime||"File"))+'</div>';
 modal.classList.remove("hidden");
}
function answerRequest(accepted){
 const req=activeRequest;if(!req)return;const dc=state.peers.get(req.peer)?.channel;
 if(dc?.readyState==="open")control(dc,{kind:req.kind==="text-offer"?"text-response":"file-response",id:req.id,accepted});
 toast(accepted?"Permintaan diterima":"Permintaan ditolak");
 if(accepted&&req.kind==="file-offer"){approvedFileRequestId=req.id;$("requestModal").classList.add("hidden");return}
 requestQueue.shift();renderRequest();
}
function saveBlob(item){
 const blob=new Blob(item.parts,{type:item.mime}),url=URL.createObjectURL(blob),a=document.createElement("a");a.href=url;a.download=item.name;document.body.appendChild(a);a.click();a.remove();setTimeout(()=>URL.revokeObjectURL(url),60000);
}
async function receiveData(peer,data){
 if(typeof data!=="string"){
  const item=incomingByPeer.get(peer);if(!item)return;
  item.parts.push(data);item.received+=data.byteLength;item.row.querySelector(".progress span").style.width=(item.size?item.received/item.size*100:100)+"%";return;
 }
 let m;try{m=JSON.parse(data)}catch{return}
 if(m.kind==="file-offer"||m.kind==="text-offer")queueRequest(peer,m);
 else if(m.kind==="file-response"||m.kind==="text-response"){
  const item=outgoing.get(m.id);if(!item)return;
  if(m.accepted){if(item.type==="file")await sendFileData(m.id);else{const dc=state.peers.get(item.peer)?.channel;control(dc,{kind:"text",text:item.text});item.row.querySelector(".transfer-top span").textContent="Terkirim";outgoing.delete(m.id)}}
  else{item.row.querySelector(".transfer-top span").textContent="Ditolak penerima";outgoing.delete(m.id)}
 }else if(m.kind==="file-start"){
  const row=showTransfer(m.name,formatSize(m.size),"Menerima");incomingByPeer.set(peer,{id:m.id,name:m.name,size:m.size,mime:m.mime||"application/octet-stream",parts:[],received:0,row});
  if(m.size===0){saveBlob(incomingByPeer.get(peer));row.querySelector(".transfer-top span").textContent="Diterima · 0 B";incomingByPeer.delete(peer);if(requestQueue[0]?.id===m.id)requestQueue.shift();if(approvedFileRequestId===m.id)approvedFileRequestId=null;renderRequest()}
 }else if(m.kind==="file-end"){
  const item=incomingByPeer.get(peer);if(!item||item.id!==m.id)return;
  saveBlob(item);item.row.querySelector(".transfer-top span").textContent="Diterima · "+formatSize(item.size);item.row.querySelector(".progress span").style.width="100%";incomingByPeer.delete(peer);if(requestQueue[0]?.id===m.id)requestQueue.shift();renderRequest();
 }else if(m.kind==="text"){
  showTransfer("Teks diterima",(m.text||"").length+" karakter","Selesai");const panel=$("activityPanel");panel.classList.remove("hidden");toast("Teks diterima");
  const el=document.createElement("div");el.className="received-text";el.textContent=m.text||"";$("transfers").prepend(el);
 }
}
function formatSize(n){if(!n)return"0 B";const u=["B","KB","MB","GB","TB"],i=Math.min(4,Math.floor(Math.log(n)/Math.log(1024)));return(n/Math.pow(1024,i)).toFixed(i?1:0)+" "+u[i]}
$("acceptFile").onclick=()=>answerRequest(true);$("rejectFile").onclick=()=>answerRequest(false);
$("fileInput").onchange=e=>{const files=[...e.target.files];if(files.length)sendFiles(files);};
document.addEventListener("dragover",e=>e.preventDefault());document.addEventListener("drop",e=>{e.preventDefault();if(e.dataTransfer?.files?.length)sendFiles([...e.dataTransfer.files])});
$("sendText").onclick=()=>{const text=$("textInput").value.trim(),peer=state.selected,dc=state.peers.get(peer)?.channel;if(!text)return toast("Tulis teks dahulu");if(!dc||dc.readyState!=="open")return toast("Hubungkan perangkat dahulu");const id=crypto.randomUUID(),row=showTransfer("Pesan teks",text.length+" karakter","Menunggu persetujuan");outgoing.set(id,{peer,text,row,type:"text"});control(dc,{kind:"text-offer",id,text,fromName:deviceName()});$("textInput").value=""};
$("clearTransfers").onclick=()=>$("transfers").innerHTML='<div class="empty compact">Belum ada transfer.</div>';
$("newRoom").onclick=()=>{const chars="ABCDEFGHJKLMNPQRSTUVWXYZ23456789";let room="";for(let i=0;i<6;i++)room+=chars[Math.floor(Math.random()*chars.length)];$("roomInput").value=room;joinRoom(room)};
$("joinRoom").onclick=()=>joinRoom($("roomInput").value.trim());
async function joinRoom(room){if(!room)return toast("Masukkan kode room");room=room.trim().toLowerCase();if(!/^[a-z0-9-]{1,32}$/.test(room))return toast("Kode room hanya boleh huruf, angka, dan tanda -");state.room=room;state.peers.clear();state.pcs.forEach(pc=>pc.close());state.pcs.clear();state.selected=null;$("roomCode").textContent=room.toUpperCase();const old=state.channel;state.channel=null;if(old)await old.unsubscribe();renderDevices();connect();const url=new URL(location.href);url.searchParams.set("room",room);history.replaceState({}, "",url);toast("Bergabung ke room "+room.toUpperCase())}
$("pickFile").onclick=()=>$("fileInput").click();$("roomToggle").onclick=()=>$("roomPanel").classList.toggle("open");$("activityToggle").onclick=()=>$("activityPanel").classList.toggle("hidden");
$("copyRoom").onclick=async()=>{const url=new URL(location.href);url.searchParams.set("room",state.room);try{await navigator.clipboard.writeText(url.toString());toast("Tautan room disalin")}catch{toast("Tidak dapat menyalin tautan")}};
$("themeToggle").onclick=() =>document.body.classList.toggle("light");$("languageToggle").onclick=()=>toast("Bahasa Indonesia");$("infoButton").onclick=()=>toast("NEURO DROP · Berbagi langsung antar perangkat");
$("renameDevice").onclick=async()=>{const next=prompt("Nama perangkat:",deviceName());if(next?.trim()){localStorage.setItem("neurodrop-device-name",next.trim().slice(0,24));$("renameDevice").textContent=deviceName();if(state.channel?.state==="joined")await state.channel.track({id:state.clientId,name:deviceName(),joinedAt:Date.now()});toast("Nama perangkat diperbarui")}};
$("renameDevice").textContent=deviceName();
const initialRoom=new URLSearchParams(location.search).get("room");if(initialRoom){state.room=initialRoom.toLowerCase();$("roomInput").value=initialRoom;$("roomCode").textContent=initialRoom.toUpperCase()}
window.addEventListener("beforeinstallprompt",e=>{e.preventDefault();state.deferredInstall=e;const b=$("installBtn");if(b)b.classList.remove("hidden")});
if($("installBtn"))$("installBtn").onclick=async()=>{if(state.deferredInstall)await state.deferredInstall.prompt();state.deferredInstall=null};
connect();
