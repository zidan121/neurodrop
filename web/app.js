const $=id=>document.getElementById(id);
const state={ws:null,peers:new Map(),pcs:new Map(),selected:null,room:"global",deferredInstall:null};
const backend=(window.NEURODROP_BACKEND||"").trim().replace(/\/$/,"");
const iceServers=[{urls:"stun:stun.l.google.com:19302"},{urls:"stun:stun.cloudflare.com:3478"}];
const CHUNK=64*1024;let incoming=null;
function toast(msg){const el=$("toast");el.textContent=msg;el.classList.add("show");setTimeout(()=>el.classList.remove("show"),2600)}
function esc(s){return String(s).replace(/[&<>"']/g,c=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]))}
function deviceName(){let u=navigator.userAgent;return /Android/i.test(u)?"Android":/iPhone|iPad/i.test(u)?"iPhone / iPad":/Windows/i.test(u)?"Windows PC":/Mac/i.test(u)?"Mac":"Perangkat"}
function connect(){
 if(!backend){$("connectionStatus").textContent="Backend belum dikonfigurasi";$("deviceList").innerHTML='<div class="empty"><span>⚙</span><b>Backend Rust belum aktif</b><small>Deploy Render lalu isi web/config.js dengan URL backend.</small></div>';return}
 const base=new URL(backend);const wsUrl=(base.protocol==="https:"?"wss:":"ws:")+"//"+base.host+"/ws";
 const ws=new WebSocket(wsUrl);state.ws=ws;
 ws.onopen=()=>{ws.send(JSON.stringify({name:deviceName(),room:state.room}));$("connectionStatus").textContent="Terhubung · menunggu perangkat";$("connectionDot").classList.add("online")};
 ws.onclose=()=>{$("connectionStatus").textContent="Terputus · menyambungkan ulang";$("connectionDot").classList.remove("online");if(state.ws===ws)setTimeout(connect,2500)};
 ws.onerror=()=>ws.close();ws.onmessage=e=>{try{handleMessage(JSON.parse(e.data))}catch(err){console.warn(err)}};
}
function signal(to,payload){if(state.ws?.readyState===1)state.ws.send(JSON.stringify({type:"signal",to,payload}))}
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
 dc.binaryType="arraybuffer";dc.bufferedAmountLowThreshold=256*1024;
 dc.onopen=()=>{toast("Terhubung ke perangkat");renderDevices()};
 dc.onmessage=e=>receiveData(id,e.data);dc.onclose=renderDevices;
 const p=state.peers.get(id)||{id,name:"Perangkat"};p.channel=dc;state.peers.set(id,p);
}
async function handleMessage(m){
 if(m.type==="peers"){m.peers.forEach(p=>state.peers.set(p.id,p));renderDevices();return}
 if(m.type==="peer-joined"){state.peers.set(m.peer.id,m.peer);renderDevices();return}
 if(m.type==="peer-left"){state.peers.delete(m.peer.id);state.pcs.get(m.peer.id)?.close();state.pcs.delete(m.peer.id);renderDevices();return}
 if(m.type==="signal"){
  const pc=await createPeer(m.from),p=m.payload||{};
  if(p.description){await pc.setRemoteDescription(p.description);if(p.description.type==="offer"){const answer=await pc.createAnswer();await pc.setLocalDescription(answer);signal(m.from,{description:pc.localDescription})}}
  else if(p.candidate){try{await pc.addIceCandidate(p.candidate)}catch(e){console.warn(e)}}return;
 }
 if(m.type==="text"){const text=m.payload?.text||"";showTransfer("Teks diterima",text.length+" karakter","Selesai");toast("Teks: "+text.slice(0,90))}
}
function renderDevices(){
 const list=$("deviceList"),items=[...state.peers.values()];$("deviceCount").textContent=items.length;
 if(!items.length){list.innerHTML='<div class="empty"><span>⌁</span><b>Belum ada perangkat lain</b><small>Buka NEURO DROP di perangkat lain pada room yang sama.</small></div>';return}
 list.innerHTML=items.map(p=>'<div class="device"><div class="device-avatar">▣</div><div class="device-info"><b>'+esc(p.name||"Perangkat")+'</b><small>'+(p.channel?.readyState==="open"?"Terhubung langsung":"Tersedia · siap dihubungkan")+'</small></div><button data-connect="'+esc(p.id)+'">'+(p.channel?.readyState==="open"?"Terhubung":"Hubungkan")+'</button></div>').join("");
 list.querySelectorAll("[data-connect]").forEach(b=>b.onclick=async()=>{state.selected=b.dataset.connect;await createPeer(state.selected,true);renderDevices()});
}
function showTransfer(name,detail,status="Mengirim"){
 const el=document.createElement("div");el.className="transfer";el.innerHTML='<div class="transfer-top"><b>'+esc(name)+'</b><span>'+esc(status)+' · '+esc(detail)+'</span></div><div class="progress"><span style="width:'+(status==="Selesai"?100:0)+'%"></span></div>';
 if($("transfers").querySelector(".empty"))$("transfers").innerHTML="";$("transfers").prepend(el);return el;
}
function control(ch,obj){ch.send(JSON.stringify(obj))}
function waitDrain(dc){return new Promise(resolve=>{const done=()=>{dc.removeEventListener("bufferedamountlow",done);resolve()};dc.addEventListener("bufferedamountlow",done);if(dc.bufferedAmount<=dc.bufferedAmountLowThreshold)done()})}
async function sendFiles(files){
 const dc=state.peers.get(state.selected)?.channel;if(!dc||dc.readyState!=="open")return toast("Hubungkan perangkat tujuan dahulu");
 for(const file of files){
  const id=crypto.randomUUID(),row=showTransfer(file.name,formatSize(file.size));let sent=0;
  control(dc,{kind:"file-start",id,name:file.name,size:file.size,mime:file.type||"application/octet-stream"});
  while(sent<file.size){if(dc.bufferedAmount>1024*1024)await waitDrain(dc);const buf=await file.slice(sent,sent+CHUNK).arrayBuffer();dc.send(buf);sent+=buf.byteLength;row.querySelector(".progress span").style.width=(sent/file.size*100)+"%";row.querySelector(".transfer-top span").textContent=formatSize(sent)+" / "+formatSize(file.size)}
  control(dc,{kind:"file-end",id});row.querySelector(".transfer-top span").textContent="Selesai · "+formatSize(file.size);row.querySelector(".progress span").style.width="100%";
 }
}
function receiveData(peer,data){
 if(typeof data!=="string"){
  if(!incoming)return;incoming.parts.push(data);incoming.received+=data.byteLength;
  incoming.row.querySelector(".progress span").style.width=(incoming.received/incoming.size*100)+"%";
  if(incoming.received>=incoming.size){const item=incoming,blob=new Blob(item.parts,{type:item.mime}),url=URL.createObjectURL(blob),a=document.createElement("a");a.href=url;a.download=item.name;a.click();setTimeout(()=>URL.revokeObjectURL(url),60000);item.row.querySelector(".transfer-top span").textContent="Diterima · "+formatSize(item.size);incoming=null}
  return;
 }
 let m;try{m=JSON.parse(data)}catch{return}
 if(m.kind==="file-start"){incoming={...m,parts:[],received:0,row:showTransfer(m.name,formatSize(m.size),"Menerima")};if(m.size===0){const blob=new Blob([],{type:m.mime}),url=URL.createObjectURL(blob),a=document.createElement("a");a.href=url;a.download=m.name;a.click();setTimeout(()=>URL.revokeObjectURL(url),60000);incoming.row.querySelector(".transfer-top span").textContent="Diterima · 0 B";incoming=null}}
 else if(m.kind==="text"){showTransfer("Teks diterima",(m.text||"").length+" karakter","Selesai");toast("Teks diterima")}
}
function formatSize(n){if(!n)return"0 B";const u=["B","KB","MB","GB","TB"],i=Math.min(4,Math.floor(Math.log(n)/Math.log(1024)));return(n/Math.pow(1024,i)).toFixed(i?1:0)+" "+u[i]}
$("fileInput").onchange=e=>sendFiles([...e.target.files]);
$("dropZone").ondragover=e=>{e.preventDefault();$("dropZone").classList.add("drag")};$("dropZone").ondragleave=()=>$("dropZone").classList.remove("drag");
$("dropZone").ondrop=e=>{e.preventDefault();$("dropZone").classList.remove("drag");sendFiles([...e.dataTransfer.files])};
$("sendText").onclick=()=>{const text=$("textInput").value.trim(),dc=state.peers.get(state.selected)?.channel;if(!text)return toast("Tulis teks dahulu");if(!dc||dc.readyState!=="open")return toast("Hubungkan perangkat dahulu");control(dc,{kind:"text",text});showTransfer("Teks terkirim",text.length+" karakter","Selesai");$("textInput").value=""};
$("clearTransfers").onclick=()=>$("transfers").innerHTML='<div class="empty compact">Belum ada transfer.</div>';
$("newRoom").onclick=async()=>{if(!backend)return toast("Backend belum dikonfigurasi");try{const r=await fetch(backend+"/api/room",{method:"POST"}).then(x=>x.json());$("roomInput").value=r.room;joinRoom(r.room)}catch{toast("Tidak dapat membuat room")}};
$("joinRoom").onclick=()=>joinRoom($("roomInput").value.trim());
function joinRoom(room){if(!room)return toast("Masukkan kode room");state.room=room.toLowerCase();state.peers.clear();state.pcs.forEach(p=>p.close());state.pcs.clear();$("roomCode").textContent=room.toUpperCase();const old=state.ws;state.ws=null;old?.close();connect();renderDevices();toast("Bergabung ke room "+room.toUpperCase())}
window.addEventListener("beforeinstallprompt",e=>{e.preventDefault();state.deferredInstall=e;$("installBtn").classList.remove("hidden")});
$("installBtn").onclick=async()=>{if(state.deferredInstall)await state.deferredInstall.prompt();state.deferredInstall=null};
if("serviceWorker"in navigator)window.addEventListener("load",()=>navigator.serviceWorker.register("./sw.js").catch(console.warn));
connect();
