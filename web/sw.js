'use strict';
const PREFIX='emote-atlas-v2-',SHELL=PREFIX+'shell-%%SIGNATURE%%',VIEWED=PREFIX+'viewed',SAVED=PREFIX+'saved',CONTROL=PREFIX+'config';
const ROOT=self.registration.scope,HOME=new URL('./',ROOT).href,HTML=new URL('表情图册.html',ROOT).href;
const ASSETS=['manifest.webmanifest','app-192.svg','app-240.png','app-512.png'].map(x=>new URL(x,ROOT).href);
const RAW='https://raw.githubusercontent.com/secmon0201/emote-atlas/main/';
const alternate='https://raw.githubusercontent.com/secmon0201/emote-atlas/refs/heads/main/';
const key=new URL('__settings__',ROOT).href;
let auto=true,serial=Promise.resolve(),epoch=0;
const config=caches.open(CONTROL).then(c=>c.match(key)).then(r=>r?r.text():'on').then(v=>auto=v!=='off').catch(()=>{});
self.addEventListener('install',e=>e.waitUntil((async()=>{
 const shell=await caches.open(SHELL);
 const valid=async r=>r.ok&&(await r.clone().text()).includes('name="application-version" content="%%VERSION%%"');
 let res=await fetch(HOME,{cache:'force-cache'});
 if(!await valid(res))res=await fetch(HOME,{cache:'reload'});
 if(!await valid(res))throw Error('shell unavailable');
 await shell.put(HOME,res);
 await Promise.all(ASSETS.filter(url=>!url.endsWith('.png')).map(async url=>{const r=await fetch(url,{cache:'force-cache'});if(r.ok)await shell.put(url,r)}));
 await self.skipWaiting()
})()));
self.addEventListener('activate',e=>e.waitUntil((async()=>{
 for(const n of await caches.keys())if(n.startsWith(PREFIX+'shell-')&&n!==SHELL)await caches.delete(n);
 await self.clients.claim()
})()));
self.addEventListener('message',ev=>{
 if(!ev.data||!ev.source?.url.startsWith(ROOT))return;
 if(ev.data.type==='auto')ev.waitUntil((async()=>{
  await config;auto=!!ev.data.value;epoch++;
  const c=await caches.open(CONTROL);await c.put(key,new Response(auto?'on':'off'));
  ev.ports[0]?.postMessage(true)
 })());
 if(ev.data.type==='firstView'&&Array.isArray(ev.data.value)){
  const start=epoch;
  serial=serial.then(async()=>{
   await config;
   if(!auto||epoch!==start)return;
   const c=await caches.open(VIEWED);
   for(const item of ev.data.value.slice(0,84)){
    if(!auto||epoch!==start)return;
    if(typeof item?.url!=='string'||!validImage(item.url)||!(item.blob instanceof Blob)||item.blob.type!=='image/png'||item.blob.size>12582912)continue;
    if(await caches.match(item.url,{cacheName:SAVED,ignoreVary:true})||await c.match(item.url,{ignoreVary:true}))continue;
    await c.put(item.url,new Response(item.blob,{headers:{'Content-Type':'image/png','Access-Control-Allow-Origin':'*'}}))
   }
   await trim(c)
  }).catch(()=>{});
  ev.waitUntil(serial.then(()=>ev.ports[0]?.postMessage(true)))
 }
 if(ev.data.type==='clearImages')ev.waitUntil((async()=>{
  epoch++;await serial;await Promise.all([caches.delete(VIEWED),caches.delete(SAVED)]);ev.ports[0]?.postMessage(true)
 })())
});
function validImage(href){
 let path='';
 for(const prefix of [ROOT,RAW,alternate])if(href.startsWith(prefix)){path=href.slice(prefix.length);break}
 if(!path||!path.endsWith('.png'))return false;
 try{return /^(AI 娘|枝江娱乐企划)\/[^/]+\/(配字|无字)_(240x240|512x512)\/[^/]+\.png$/.test(decodeURIComponent(path))}catch{return false}
}
async function documentResponse(req){
 const slot=new URL(req.url).pathname===new URL(HTML).pathname?HTML:HOME;
 const shell=await caches.open(SHELL);
 const ctl=new AbortController(),timer=setTimeout(()=>ctl.abort(),4500);
 try{
  const r=await fetch(req,{cache:'no-cache',signal:ctl.signal});
  if(r.ok&&r.headers.get('content-type')?.includes('text/html')){
   // Do not overwrite a known-good offline shell with a captive portal or a mixed release.
   const text=await r.clone().text();
   if(text.includes('name="application-version"')&&text.includes('id="tray"')){
    if(text.includes('content="%%VERSION%%"'))await shell.put(slot,r.clone()).catch(()=>{});
    return r
   }
  }
 }catch{}finally{clearTimeout(timer)}
 return (await shell.match(slot))||Response.error()
}
// On a normal navigation give a fresh response a short head start.
// If connectivity is slow, show the last validated page, and allow the
// background request to finish. Explicit file downloads remain network-first.
function serveNavigation(ev,url){
 const req=ev.request;
 const fresh=documentResponse(req);
 if(req.mode!=='navigate'||url===HTML||req.cache==='reload'){
  ev.respondWith(fresh);return
 }
 ev.waitUntil(fresh.then(()=>undefined,()=>undefined));
 ev.respondWith((async()=>{
  const local=await caches.match(HOME,{cacheName:SHELL,ignoreVary:true}).catch(()=>null);
  if(!local?.ok)return fresh;
  const race=await Promise.race([fresh.catch(()=>null),new Promise(resolve=>setTimeout(resolve,140))]);
  return race?.ok?race:local
 })())
}
async function trim(c){
 const keys=await c.keys();
 if(keys.length>180)await Promise.all(keys.slice(0,keys.length-160).map(k=>c.delete(k)))
}
function pngResponse(e,url){
 const start=epoch;
 const work=(async()=>{
  await config;
  for(const name of [SAVED,VIEWED]){
   const hit=await caches.match(url,{cacheName:name,ignoreVary:true});
   if(hit)return {response:hit}
  }
  const r=await fetch(e.request);
  if(!auto||start!==epoch||!r.ok||!r.headers.get('content-type')?.includes('image/png'))return {response:r};
  const copy=r.clone();
  serial=serial.then(async()=>{
   if(!auto||start!==epoch)return;
   const c=await caches.open(VIEWED);
   await c.put(url,copy);
   await trim(c)
  }).catch(()=>{});
  return {response:r,task:serial}
 })();
 e.waitUntil(work.then(x=>x.task).catch(()=>{}));
 return work.then(x=>x.response)
}
self.addEventListener('fetch',ev=>{
 const req=ev.request;if(req.method!=='GET'||req.headers.has('range'))return;
 const url=new URL(req.url);url.search='';url.hash='';
 if([HOME,HTML,HOME+'index.html'].includes(url.href)){serveNavigation(ev,url.href);return}
 if(ASSETS.includes(url.href)||url.href.startsWith(ROOT+'portraits/')&&/^[0-9a-f]{14}\.webp$/.test(url.href.slice((ROOT+'portraits/').length))){
  ev.respondWith((async()=>{
   const c=await caches.open(SHELL),hit=await c.match(url.href);if(hit)return hit;
   const r=await fetch(req);if(r.ok)await c.put(url.href,r.clone()).catch(()=>{});return r
  })());return
 }
 if(validImage(url.href))ev.respondWith(pngResponse(ev,url.href))
})
