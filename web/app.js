const $=id=>document.getElementById(id);
const state={ws:null,id:null,peers:new Map(),pcs:new Map(),selected:null,transfers:[],room:"global",deferredInstall:null};
const iceServers=[{urls:"stun:stun.l.google.com:19302"},{urls:"stun:stun.cloudflare.com:3478"}];
const CHUNK=64*1024;
function toast(msg){const el=$("toast");el.textContent=msg;el.classList.add("show");setTimeout(()=>el.classList.remove("show"),2600)}
function esc(s){return String(s).replace(/[&<>"']/g,c=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]))}
function wsUrl(){return (location.protocol==="https:"?"wss://":"ws://")+location.host+"/ws"}
function connect(){
 const ws=new WebSocket(wsUrl());state.ws=ws;
 ws.onopen=()=>{ws.send(JSON.stringify({name:deviceName(),room:state.room}));$("connectionStatus").textContent="Terhubung · menunggu perangkat";$("connectionDot").classList.add("online")};
 ws.onclose=()=>{$("connectionStatus").textContent="Terputus · menyambungkan ulang";$("connectionDot").classList.remove("online");setTimeout(connect,1800)};
 ws.onerror=()=>ws.close();ws.onmessage=e=>{let m;try{m=JSON.parse(e.data)}catch{return}handleMessage(m)};
}
function deviceName(){const ua=navigator.userAgent;return /Android/i.test(ua)?"Android":/iPhone|iPad/i.test(ua)?"iPhone / iPad":/Windows/i.test(ua)?"Windows PC":/Mac/i.test(ua)?"Mac":"Perangkat"}
function sendSignal(to,payload){if(state.ws?.readyState===1)state.ws.send(JSON.stringify({type:"signal",to,payload}))}
async function createPeer(id,initiator){
 let pc=state.pcs.get(id);if(pc)return pc;
 pc=new RTCPeerConnection({iceServers});state.pcs.set(id,pc);
 pc.onicecandidate=e=>{if(e.candidate)sendSignal(id,{candidate:e.candidate})};
 pc.onconnectionstatechange=()=>{if(pc.connectionState==="failed"||pc.connectionState==="closed"){state.pcs.delete(id);renderDevices()}};
 pc.ondatachannel=e=>setupChannel(id,e.channel);
 if(initiator){const dc=pc.createDataChannel("files",{ordered:true});setupChannel(id,dc);const offer=await pc.createOffer();await pc.setLocalDescription(offer);sendSignal(id,{description:pc.localDescription})}
 return pc;
}
function setupChannel(id,dc){
 dc.binaryType="arraybuffer";dc.bufferedAmountLowThreshold=256*1024;
 dc.onopen=()=>{toast("Terhubung ke perangkat");renderDevices()};
 dc.onmessage=e=>receiveData(id,e.data);
 dc.onclose=()=>renderDevices();
 const entry=state.peers.get(id)||{id,name:"Perangkat"};entry.channel=dc;state.peers.set(id,entry);
}
async function handleMessage(m){
 if(m.type==="peers"){m.peers.forEach(p=>{state.peers.set(p.id,{...p});});renderDevices();return}
 if(m.type==="peer-joined"){state.peers.set(m.peer.id,{...m.peer});renderDevices();return}
 if(m.type==="peer-left"){state.peers.delete(m.peer.id);state.pcs.get(m.peer.id)?.close();state.pcs.delete(m.peer.id);renderDevices();return}
 if(m.type==="signal"){const pc=await createPeer(m.from,false),p=m.payload||{};if(p.description){await pc.setRemoteDescription(p.description);if(p.description.type==="offer"){const answer=await pc.createAnswer();await pc.setLocalDescription(answer);sendSignal(m.from,{description:pc.localDescription})}}else if(p.candidate){try{await pc.addIceCandidate(p.candidate)}catch(err){console.warn(err)}}return}
 if(m.type==="text"){const txt=m.payload?.text||"";toast("Teks diterima: "+txt.slice(0,100));showTransfer("Teks dari perangkat",txt.length+" karakter","Selesai")}
}
function renderDevices(){
 const list=$("deviceList"),items=[...state.peers.values()];$("deviceCount").textContent=items.length;
 if(!items.length){list.innerHTML='<div class="empty"><span>⌁</span><b>Belum ada perangkat lain</b><small>Buka NEURO DROP di perangkat lain pada room yang sama.</small></div>';return}
 list.innerHTML=items.map(p=>'<div class="device"><div class="device-avatar">▣</div><div class="device-info"><b>'+esc(p.name||"Perangkat")+'</b><small>'+(p.channel?.readyState==="open"?"Terhubung langsung":"Tersedia · siap dihubungkan")+'</small></div><button data-connect="'+esc(p.id)+'">'+(p.channel?.readyState==="open"?"Terhubung":"Hubungkan")+'</button></div>').join("");
 list.querySelectorAll("[data-connect]").forEach(b=>b.onclick=async()=>{state.selected=b.dataset.connect;await createPeer(state.selected,true);renderDevices()});
}
function showTransfer(name,detail,status="Mengirim"){
 const el=document.createElement("div");el.className="transfer";el.innerHTML='<div class="transfer-top"><b>'+esc(name)+'</b><span>'+esc(status)+' · '+esc(detail)+'</span></div><div class="progress"><span style="width:'+(status==="Selesai"?100:0)+'%"></span></div>';if($("transfers").querySelector(".empty"))$("transfers").innerHTML="";$("transfers").prepend(el);return el;
}
function sendControl(ch,obj){ch.send(JSON.stringify(obj))}
async function sendFiles(files){
 const peer=state.peers.get(state.selected),dc=peer?.channel;if(!dc||dc.readyState!=="open"){toast("Hubungkan perangkat tujuan terlebih dahulu");return}
 for(const file of files){
  const id=crypto.randomUUID(),entry=showTransfer(file.name,formatSize(file.size));let sent=0;
  sendControl(dc,{kind:"file-start",id,name:file.name,size:file.size,mime:file.type||"application/octet-stream"});
  while(sent<file.size){
   if(dc.bufferedAmount>1024*1024)await new Promise(resolve=>{dc.onbufferedamountlow=resolve});
   const chunk=file.slice(sent,sent+CHUNK);const buf=await chunk.arrayBuffer();dc.send(buf);sent+=buf.byteLength;
   entry.querySelector(".progress span").style.width=(sent/file.size*100)+"%";
   entry.querySelector(".transfer-top span").textContent=formatSize(sent)+" / "+formatSize(file.size);
  }
  sendControl(dc,{kind:"file-end",id});entry.querySelector(".transfer-top span").textContent="Selesai · "+formatSize(file.size);entry.querySelector(".progress span").style.width="100%";
 }
}
const incoming=new Map();
function receiveData(peer,data){
 if(typeof data!=="string"){const current=window.currentIncoming;if(!current)return;current.parts.push(data);current.received+=data.byteLength;current.row.querySelector(".progress span").style.width=(current.received/current.size*100)+"%";if(current.received>=current.size){const blob=new Blob(current.parts,{type:current.mime}),url=URL.createObjectURL(blob),a=document.createElement("a");a.href=url;a.download=current.name;a.click();setTimeout(()=>URL.revokeObjectURL(url),60000);current.row.querySelector(".transfer-top span").textContent="Diterima · "+formatSize(current.size);incoming.delete(current.id);window.currentIncoming=null}return}
 let m;try{m=JSON.parse(data)}catch{return}
 if(m.kind==="file-start"){const row=showTransfer(m.name,formatSize(m.size),"Menerima");const item={...m,parts:[],received:0,row};incoming.set(m.id,item);window.currentIncoming=item}
 else if(m.kind==="file-end"){const item=incoming.get(m.id);if(item&&item.received>=item.size)incoming.delete(m.id)}
 else if(m.kind==="text"){const value=m.text||"";showTransfer("Teks diterima",value.length+" karakter","Selesai");navigator.clipboard?.writeText(value).catch(()=>{});toast("Teks diterima dari perangkat")}
}
function formatSize(n){if(!n)return"0 B";const u=["B","KB","MB","GB","TB"],i=Math.floor(Math.log(n)/Math.log(1024));return(n/Math.pow(1024,i)).toFixed(i?1:0)+" "+u[i]}
$("fileInput").onchange=e=>sendFiles([...e.target.files]);
$("dropZone").ondragover=e=>{e.preventDefault();$("dropZone").classList.add("drag")};
$("dropZone").ondragleave=()=>$("dropZone").classList.remove("drag");
$("dropZone").ondrop=e=>{e.preventDefault();$("dropZone").classList.remove("drag");sendFiles([...e.dataTransfer.files])};
$("sendText").onclick=()=>{const text=$("textInput").value.trim(),ch=state.peers.get(state.selected)?.channel;if(!text)return toast("Tulis teks terlebih dahulu");if(!ch||ch.readyState!=="open")return toast("Hubungkan perangkat tujuan dahulu");sendControl(ch,{kind:"text",text});showTransfer("Teks terkirim",text.length+" karakter","Selesai");$("textInput").value=""};
$("clearTransfers").onclick=()=>$("transfers").innerHTML='<div class="empty compact">Belum ada transfer.</div>';
$("newRoom").onclick=async()=>{const r=await fetch("/api/room",{method:"POST"}).then(x=>x.json());$("roomInput").value=r.room;joinRoom(r.room)};
$("joinRoom").onclick=()=>joinRoom($("roomInput").value.trim());
function joinRoom(room){if(!room)return toast("Masukkan kode room");state.room=room.toLowerCase();state.peers.clear();state.pcs.forEach(p=>p.close());state.pcs.clear();$("roomCode").textContent=room.toUpperCase();state.ws?.close();connect();toast("Bergabung ke room "+room.toUpperCase())}
window.addEventListener("beforeinstallprompt",e=>{e.preventDefault();state.deferredInstall=e;$("installBtn").classList.remove("hidden")});
$("installBtn").onclick=async()=>{state.deferredInstall?.prompt();state.deferredInstall=null};
if("serviceWorker"in navigator)window.addEventListener("load",()=>navigator.serviceWorker.register("/sw.js").catch(console.warn));
connect();
