const $=id=>document.getElementById(id);
const state={channel:null,clientId:crypto.randomUUID(),peers:new Map(),pcs:new Map(),selected:null,room:"global",deferredInstall:null};
const iceServers=[{urls:"stun:stun.l.google.com:19302"},{urls:"stun:stun.cloudflare.com:3478"}];
const CHUNK=64*1024;let incoming=null;const outgoing=new Map();let requestQueue=[];let activeRequest=null;
function toast(msg){const el=$("toast");el.textContent=msg;el.classList.add("show");setTimeout(()=>el.classList.remove("show"),2600)}
function esc(s){return String(s).replace(/[&<>"']/g,c=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]))}
function deviceName(){let custom=localStorage.getItem("neurodrop-device-name");if(custom)return custom;let u=navigator.userAgent;return /Android/i.test(u)?"Android":/iPhone|iPad/i.test(u)?"iPhone / iPad":/Windows/i.test(u)?"Windows PC":/Mac/i.test(u)?"Mac":"Perangkat"}
function setStatus(text,online=false){$("connectionStatus").textContent=text;$("connectionDot").classList.toggle("online",online)}
function connect(){
 const cfg=window.NEURODROP_CONFIG||{};
 if(!window.supabase||!cfg.url||!cfg.anonKey){
  setStatus("Supabase belum siap");
  $("deviceList").innerHTML='<div class="empty"><b>Koneksi belum dikonfigurasi</b><small>Periksa pemuatan Supabase dan web/config.js.</small></div>';
  return;
 }
 const client=window.supabase.createClient(cfg.url,cfg.anonKey,{
  realtime:{params:{eventsPerSecond:10}}
 });
 const channel=client.channel("room:"+state.room,{
  config:{broadcast:{self:false,ack:true},presence:{key:state.clientId}}
 });
 state.channel=channel;
 channel.on("broadcast",{event:"signal"},({payload})=>{
  if(payload?.to===state.clientId)handleMessage({type:"signal",from:payload.from,payload:payload.payload});
 });
 channel.on("presence",{event:"sync"},syncPeers);
 channel.on("presence",{event:"join"},syncPeers);
 channel.on("presence",{event:"leave"},syncPeers);
 channel.subscribe(async status=>{
  if(status==="SUBSCRIBED"){
   const tracked=await channel.track({id:state.clientId,name:deviceName(),joinedAt:Date.now()});
   if(tracked!=="ok"){
    setStatus("Realtime aktif, gagal mendaftarkan perangkat ("+tracked+")");
    console.error("NEURO DROP presence track:",tracked);
    return;
   }
   setStatus("Online · mencari perangkat di room "+state.room.toUpperCase(),true);
   syncPeers();
  }else if(status==="CHANNEL_ERROR"||status==="TIMED_OUT"||status==="CLOSED"){
   setStatus("Realtime gagal: "+status);
   console.error("NEURO DROP Supabase channel status:",status);
  }
 });
}
function syncPeers(){
 const current=state.channel?.presenceState?.()||{},next=new Map();
 Object.values(current).flat().forEach(p=>{if(p.id&&p.id!==state.clientId)next.set(p.id,{id:p.id,name:p.name||"Perangkat",channel:state.peers.get(p.id)?.channel})});
 for(const [id] of state.peers){if(!next.has(id)){state.pcs.get(id)?.close();state.pcs.delete(id)}}
 state.peers=next;renderDevices();
}
function signal(to,payload){if(state.channel)state.channel.send({type:"broadcast",event:"signal",payload:{from:state.clientId,to,payload}})}
async function createPeer(id,initiator=false){
 let pc=state.pcs.get(id);if(pc)return pc;
 pc=new RTCPeerConnection({iceServers});state.pcs.set(id,pc);
 pc.onicecandidate=e=>{if(e.candidate)signal(id,{candidate:e.candidate})};
 pc.onconnectionstatechange=()=>{if(["failed","closed"].includes(pc.connectionState)){state.pcs.delete(id);const p=state.peers.get(id);if(p)p.channel=null;renderDevices()}};
 pc.ondatachannel=e=>setupChannel(id,e.channel);
 if(initiator){setupChannel(id,pc.createDataChannel("files",{ordered:true}));const offer=await pc.createOffer();await pc.setLocalDescription(offer);signal(id,{description:pc.localDescription})}
 return pc;
}
function setupChannel(id,dc){
 dc.binaryType="arraybuffer";dc.bufferedAmountLowThreshold=256*1024;dc.onopen=()=>{toast("Terhubung ke perangkat");renderDevices()};
 dc.onmessage=e=>receiveData(id,e.data);dc.onclose=renderDevices;
 const p=state.peers.get(id)||{id,name:"Perangkat"};p.channel=dc;state.peers.set(id,p);
}
async function handleMessage(m){
 if(m.type!=="signal")return;
 const pc=await createPeer(m.from),p=m.payload||{};
 if(p.description){await pc.setRemoteDescription(p.description);if(p.description.type==="offer"){const answer=await pc.createAnswer();await pc.setLocalDescription(answer);signal(m.from,{description:pc.localDescription})}}
 else if(p.candidate){try{await pc.addIceCandidate(p.candidate)}catch(e){console.warn(e)}}
}
function renderDevices(){
 const list=$("deviceList");
 const items=[...state.peers.values()];
 const count=$("deviceCount");
 if(count)count.textContent=items.length;
 if(!items.length){
  list.innerHTML='<div class="empty"><b>Belum ada perangkat lain</b><small>Perangkat yang membuka room yang sama akan muncul otomatis di sini.</small></div>';
  return;
 }
 const radius=items.length===1?0:Math.min(39,27+items.length);
 list.innerHTML=items.map((p,i)=>{
  const angle=items.length===1?-Math.PI/2:(Math.PI*2*i/items.length)-Math.PI/2;
  const x=items.length===1?50:50+Math.cos(angle)*radius;
  const y=items.length===1?50:50+Math.sin(angle)*radius;
  const mobile=/Android|iPhone|iPad/i.test(p.name||"");
  const connected=p.channel?.readyState==="open";
  return '<div class="device '+(state.selected===p.id?'selected':'')+'" style="left:'+x+'%;top:'+y+'%">'+
   '<button class="device-main" data-connect="'+esc(p.id)+'" aria-label="Hubungkan ke '+esc(p.name||"Perangkat")+'">'+
   '<span class="device-avatar">'+(mobile?'<svg viewBox="0 0 24 24"><rect x="6" y="2" width="12" height="20" rx="2"/><path d="M10 18h4"/></svg>':'<svg viewBox="0 0 24 24"><rect x="2" y="3" width="20" height="14" rx="2"/><path d="M8 21h8m-4-4v4"/></svg>')+'</span>'+
   '<b>'+esc(p.name||"Perangkat")+'</b><small><i class="peer-dot '+(connected?'online':'')+'"></i>'+(connected?"Terhubung":"Tersedia · ketuk untuk kirim")+'</small>'+
   '</button></div>';
 }).join("");
 list.querySelectorAll("[data-connect]").forEach(btn=>btn.onclick=async()=>{
  state.selected=btn.dataset.connect;
  renderDevices();
  await createPeer(state.selected,true);
  renderDevices();
 });
}
function showTransfer(name,detail,status="Mengirim"){
 const el=document.createElement("div");el.className="transfer";el.innerHTML='<div class="transfer-top"><b>'+esc(name)+'</b><span>'+esc(status)+' · '+esc(detail)+'</span></div><div class="progress"><span style="width:'+(status==="Selesai"?100:0)+'%"></span></div>';
 if($("transfers").querySelector(".empty"))$("transfers").innerHTML="";$("transfers").prepend(el);return el;
}
function control(ch,obj){ch.send(JSON.stringify(obj))}
function waitDrain(dc){return new Promise(resolve=>{const done=()=>{dc.removeEventListener("bufferedamountlow",done);resolve()};dc.addEventListener("bufferedamountlow",done);if(dc.bufferedAmount<=dc.bufferedAmountLowThreshold)done()})}
async function sendFiles(files){
 const dc=state.peers.get(state.selected)?.channel;
 if(!dc||dc.readyState!=="open")return toast("Hubungkan perangkat tujuan dahulu");
 for(const file of files){
  const id=crypto.randomUUID(),row=showTransfer(file.name,formatSize(file.size),"Menunggu persetujuan");
  outgoing.set(id,{file,row,peer:state.selected});
  control(dc,{kind:"file-offer",id,name:file.name,size:file.size,mime:file.type||"application/octet-stream",fromName:deviceName()});
  row.querySelector(".transfer-top span").textContent="Menunggu penerima menerima atau menolak";
 }
 $("fileInput").value="";
}
async function beginApprovedTransfer(id){
 const item=outgoing.get(id);if(!item)return;
 const dc=state.peers.get(item.peer)?.channel;
 if(!dc||dc.readyState!=="open"){item.row.querySelector(".transfer-top span").textContent="Gagal · koneksi terputus";outgoing.delete(id);return}
 const {file,row}=item;let sent=0;
 control(dc,{kind:"file-start",id,name:file.name,size:file.size,mime:file.type||"application/octet-stream"});
 row.querySelector(".transfer-top span").textContent="Mengirim · 0%";
 while(sent<file.size){
  if(dc.readyState!=="open"){row.querySelector(".transfer-top span").textContent="Gagal · koneksi terputus";outgoing.delete(id);return}
  if(dc.bufferedAmount>1024*1024)await waitDrain(dc);
  const buf=await file.slice(sent,sent+CHUNK).arrayBuffer();dc.send(buf);sent+=buf.byteLength;
  row.querySelector(".progress span").style.width=(sent/file.size*100)+"%";
  row.querySelector(".transfer-top span").textContent="Mengirim · "+Math.round(sent/file.size*100)+"%";
 }
 control(dc,{kind:"file-end",id});row.querySelector(".transfer-top span").textContent="Terkirim · "+formatSize(file.size);row.querySelector(".progress span").style.width="100%";outgoing.delete(id);
}
function showIncomingRequest(peer,m){
 requestQueue.push({peer,...m});renderIncomingRequest();
}
function renderIncomingRequest(){
 const modal=$("requestModal"),body=$("requestDetails");
 activeRequest=requestQueue[0]||null;
 if(!activeRequest){modal.classList.add("hidden");return}
 const p=state.peers.get(activeRequest.peer);
 $("requestTitle").textContent="Permintaan file masuk";
 body.innerHTML='<div class="request-device">'+esc(activeRequest.fromName||p?.name||"Perangkat")+'</div><div class="request-file">'+esc(activeRequest.name)+'</div><div class="request-meta">'+esc(formatSize(activeRequest.size))+' · '+esc(activeRequest.mime||"File")+'</div>';
 modal.classList.remove("hidden");
}
function respondToRequest(accepted){
 const req=activeRequest;if(!req)return;
 const dc=state.peers.get(req.peer)?.channel;
 if(dc?.readyState==="open")control(dc,{kind:"file-response",id:req.id,accepted});
 toast(accepted?"Pengiriman diterima":"Pengiriman ditolak");
 requestQueue.shift();renderIncomingRequest();
}
$("acceptFile").onclick=()=>respondToRequest(true);
$("rejectFile").onclick=()=>respondToRequest(false);
function receiveData(peer,data){
 if(typeof data!=="string"){
  if(!incoming||incoming.peer!==peer)return;
  incoming.parts.push(data);incoming.received+=data.byteLength;
  incoming.row.querySelector(".progress span").style.width=(incoming.received/incoming.size*100)+"%";
  if(incoming.received>=incoming.size){
   const item=incoming,blob=new Blob(item.parts,{type:item.mime}),url=URL.createObjectURL(blob),a=document.createElement("a");
   a.href=url;a.download=item.name;a.click();setTimeout(()=>URL.revokeObjectURL(url),60000);
   item.row.querySelector(".transfer-top span").textContent="Diterima · "+formatSize(item.size);incoming=null;
  }return;
 }
 let m;try{m=JSON.parse(data)}catch{return}
 if(m.kind==="file-offer"){showIncomingRequest(peer,m)}
 else if(m.kind==="file-response"){
  const item=outgoing.get(m.id);if(!item)return;
  if(m.accepted){item.row.querySelector(".transfer-top span").textContent="Diterima · memulai transfer";beginApprovedTransfer(m.id)}
  else{item.row.querySelector(".transfer-top span").textContent="Ditolak oleh penerima";outgoing.delete(m.id)}
 }
 else if(m.kind==="file-start"){
  incoming={...m,peer,parts:[],received:0,row:showTransfer(m.name,formatSize(m.size),"Menerima")};
  if(m.size===0){const blob=new Blob([],{type:m.mime}),url=URL.createObjectURL(blob),a=document.createElement("a");a.href=url;a.download=m.name;a.click();setTimeout(()=>URL.revokeObjectURL(url),60000);incoming.row.querySelector(".transfer-top span").textContent="Diterima · 0 B";incoming=null}
 }
 else if(m.kind==="text"){showTransfer("Teks diterima",(m.text||"").length+" karakter","Selesai");toast("Teks diterima")}
}
function formatSize(n){if(!n)return"0 B";const u=["B","KB","MB","GB","TB"],i=Math.min(4,Math.floor(Math.log(n)/Math.log(1024)));return(n/Math.pow(1024,i)).toFixed(i?1:0)+" "+u[i]}
$("fileInput").onchange=e=>sendFiles([...e.target.files]);
document.addEventListener("dragover",e=>e.preventDefault());document.addEventListener("drop",e=>{e.preventDefault();if(e.dataTransfer?.files?.length)sendFiles([...e.dataTransfer.files])});
$("sendText").onclick=()=>{const text=$("textInput").value.trim(),dc=state.peers.get(state.selected)?.channel;if(!text)return toast("Tulis teks dahulu");if(!dc||dc.readyState!=="open")return toast("Hubungkan perangkat dahulu");control(dc,{kind:"text",text});showTransfer("Teks terkirim",text.length+" karakter","Selesai");$("textInput").value=""};
$("clearTransfers").onclick=()=>$("transfers").innerHTML='<div class="empty compact">Belum ada transfer.</div>';
$("newRoom").onclick=()=>{const chars="ABCDEFGHJKLMNPQRSTUVWXYZ23456789";let room="";for(let i=0;i<6;i++)room+=chars[Math.floor(Math.random()*chars.length)];$("roomInput").value=room;joinRoom(room)};
$("joinRoom").onclick=()=>joinRoom($("roomInput").value.trim());
async function joinRoom(room){
 if(!room)return toast("Masukkan kode room");state.room=room.toLowerCase();state.peers.clear();state.pcs.forEach(p=>p.close());state.pcs.clear();state.selected=null;$("roomCode").textContent=room.toUpperCase();const old=state.channel;state.channel=null;if(old)await old.unsubscribe();renderDevices();
connect();toast("Bergabung ke room "+room.toUpperCase());
}
window.addEventListener("beforeinstallprompt",e=>{e.preventDefault();state.deferredInstall=e;$("installBtn").classList.remove("hidden")});
$("installBtn").onclick=async()=>{if(state.deferredInstall)await state.deferredInstall.prompt();state.deferredInstall=null};


$("pickFile").onclick=()=>$("fileInput").click();
$("roomToggle").onclick=()=>$("roomPanel").classList.toggle("open");
$("activityToggle").onclick=()=>$("activityPanel").classList.toggle("hidden");
$("copyRoom").onclick=async()=>{const url=new URL(location.href);url.searchParams.set("room",state.room);try{await navigator.clipboard.writeText(url.toString());toast("Tautan room disalin")}catch{toast("Tidak dapat menyalin tautan")}};
$("themeToggle").onclick=() => document.body.classList.toggle("light");
$("languageToggle").onclick=()=>toast("Bahasa Indonesia");
$("infoButton").onclick=()=>toast("NEURO DROP · Berbagi file langsung antar perangkat");
$("renameDevice").onclick=()=>{const current=deviceName(),next=prompt("Nama perangkat:",current);if(next&&next.trim()){localStorage.setItem("neurodrop-device-name",next.trim().slice(0,24));$("renameDevice").textContent=next.trim().slice(0,24);if(state.channel)state.channel.track({id:state.clientId,name:deviceName()});toast("Nama perangkat diperbarui")}};
$("renameDevice").textContent=deviceName();
const initialRoom=new URLSearchParams(location.search).get("room");if(initialRoom){state.room=initialRoom.toLowerCase();$("roomInput").value=initialRoom;$("roomCode").textContent=initialRoom.toUpperCase()}


connect();
