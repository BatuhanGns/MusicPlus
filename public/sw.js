/* MusicPlus PWA + Web Push */
const CACHE='musicplus-shell-v20';
const PRECACHE=['/','/engine.js','/achievements.js','/i18n.js','/locales/en.json','/manifest.json','/logo.png','/favicon.png','/icon-192.png','/icon-512.png','/icon-maskable-512.png','/apple-touch-icon.png','/badge.png','/offline.html'];
self.addEventListener('install',event=>event.waitUntil(caches.open(CACHE).then(cache=>cache.addAll(PRECACHE)).then(()=>self.skipWaiting())));
self.addEventListener('activate',event=>event.waitUntil(caches.keys().then(keys=>Promise.all(keys.filter(key=>key.startsWith('musicplus-')&&key!==CACHE).map(key=>caches.delete(key)))).then(()=>self.clients.claim())));
self.addEventListener('fetch',event=>{
 const req=event.request;if(req.method!=='GET')return;
 const url=new URL(req.url);if(url.origin!==self.location.origin||url.pathname.startsWith('/api/')||['/login','/logout','/callback'].includes(url.pathname))return;
 if(req.mode==='navigate'){
  event.respondWith(fetch(req).then(response=>{if(response&&response.ok){const copy=response.clone();caches.open(CACHE).then(cache=>cache.put('/',copy))}return response})
   .catch(async()=>await caches.match('/offline.html')||new Response('You are offline. Check your internet connection.',{status:503,headers:{'Content-Type':'text/plain; charset=utf-8'}})));
  return;
 }
 if(PRECACHE.includes(url.pathname)||/^\/locales\/[a-z]{2,3}(-[A-Za-z0-9]{2,4})?\.json$/.test(url.pathname)){
  event.respondWith(caches.match(req).then(cached=>cached||fetch(req).then(response=>{if(response&&response.ok){const copy=response.clone();caches.open(CACHE).then(cache=>cache.put(req,copy))}return response})));
 }
});
self.addEventListener('push',event=>{let d={};try{d=event.data.json()}catch{d={title:'MusicPlus',body:event.data?event.data.text():''}}
 event.waitUntil(self.registration.showNotification(d.title||'MusicPlus',{body:d.body||'',icon:'/icon-192.png',badge:'/badge.png',tag:d.tag,renotify:false,data:{url:d.url||'/'}}))});
self.addEventListener('notificationclick',event=>{event.notification.close();const url=event.notification.data&&event.notification.data.url||'/';
 event.waitUntil(self.clients.matchAll({type:'window',includeUncontrolled:true}).then(list=>{for(const client of list){if('focus'in client){if('navigate'in client)client.navigate(url).catch(()=>{});return client.focus()}}return self.clients.openWindow(url)}))});
