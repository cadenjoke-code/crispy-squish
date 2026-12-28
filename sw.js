const prefix='squishy:'+self.registration.scope+':', version=prefix+'v3-1'
self.addEventListener('install',e=>e.waitUntil((async()=>{
 const c=await caches.open(version)
 await c.addAll(['index.html','manifest.webmanifest','icon-192.png','icon-512.png'].map(s=>new Request(new URL(s,self.registration.scope),{cache:'reload'})))
 await self.skipWaiting()
})()))
self.addEventListener('activate',e=>e.waitUntil((async()=>{
 for(const k of await caches.keys())if(k.startsWith(prefix)&&k!==version)await caches.delete(k)
 await self.clients.claim()
})()))
self.addEventListener('fetch',e=>{
 const url=new URL(e.request.url)
 if(e.request.method!=='GET'||!url.href.startsWith(self.registration.scope))return
 url.search=''
 if(url.href===self.registration.scope)url.pathname+='index.html'
 e.respondWith(caches.open(version).then(async c=>(await c.match(url.href))||fetch(e.request)))
})