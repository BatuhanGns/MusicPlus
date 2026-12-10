require('dotenv').config();
const fs=require('fs'),path=require('path'),crypto=require('crypto'),express=require('express'),session=require('cookie-session'),{google}=require('googleapis');
const AchievementsEngine=require('./public/achievements.js');
const PKG=require('./package.json'),APP_VERSION=String(PKG.version||'1.1.0').replace(/^v/,''),APP_LICENSE=String(PKG.license||'AGPL-3.0-only'),APP_REPO=typeof PKG.repository==='string'?PKG.repository:(PKG.repository?.url||'').replace(/^git\+|\.git$/g,'');
let webpush=null;try{webpush=require('web-push')}catch{console.warn('web-push kurulu degil: bildirimler kapali (npm install calistir)')}
const E=process.env,PORT=Number(E.PORT)||3000,MODE=String(E.Mode||'').trim().toLowerCase()==='development'?'development':'auto',BASE=MODE==='development'?(E.DEV_BASE_URL||`http://localhost:${PORT}`):(E.RENDER_EXTERNAL_URL||E.BASE_URL||''),TZ=E.TZ||'Europe/Istanbul';
const requestBase=req=>{if(MODE==='development')return BASE;const b=String(E.BASE_URL||'').trim().replace(/\/+$/,'');return b||`${req.protocol}://${req.get('host')}`};
const MAX_USERS_RAW=Number(E.MAX_USERS);
// MAX_USERS: Optional user limit (0 or undefined = unlimited; e.g. 1 for single-user)
const MAX_USERS=Number.isFinite(MAX_USERS_RAW)&&MAX_USERS_RAW>0?Math.floor(MAX_USERS_RAW):0;
const KEEP=Number(E.SUMMARY_YEARS)||3,ITEMS='items',DEDUPE=10;
const SCOPES='user-read-recently-played user-read-currently-playing user-read-playback-state user-modify-playback-state streaming user-read-private playlist-read-private playlist-modify-private playlist-modify-public user-library-read user-library-modify user-follow-read user-follow-modify';
const ch=(a,n)=>Array.from({length:Math.ceil(a.length/n)},(_,i)=>a.slice(i*n,i*n+n));
const loc=iso=>new Date(iso).toLocaleString('sv-SE',{timeZone:TZ}); // 2026-12-04 15:30:00
const now=()=>{const s=loc(Date.now());return{y:+s.slice(0,4),m:s.slice(0,7),d:s.slice(0,10)}};
const addDays=(dStr,days)=>{const d=new Date(dStr+'T00:00:00Z');d.setUTCDate(d.getUTCDate()+days);return d.toISOString().slice(0,10)};
const sleep=ms=>new Promise(r=>setTimeout(r,ms));
const mutex=()=>{let c=Promise.resolve();return f=>{const p=c.then(f);c=p.catch(()=>{});return p}};
const lock=mutex(),lock2=mutex(); // lock: sync/history writes, lock2: settings/device writes
const diag={okAt:0,err:null};
const noteErr=(src,e)=>{const body=e&&e.spotifyBody?String(e.spotifyBody).slice(0,500):'';diag.err={at:Date.now(),src,msg:String(e&&e.message||e).slice(0,220)};console.error('['+src+']',e&&e.message||e,body?'| Spotify:'+body:'')};

/* ---------- Google Sheets (Optional database: falls back to Local-First Mode) ---------- */
const KEY=(E.GOOGLE_PRIVATE_KEY||'').trim().replace(/^["']|["']$/g,'').replace(/\\n/g,'\n');
const SID=String(E.SHEET_ID||'').trim(),G_EMAIL=String(E.GOOGLE_CLIENT_EMAIL||'').trim();
const SHEETS_CONFIGURED=!!(SID&&G_EMAIL&&KEY);
const jwt=SHEETS_CONFIGURED?new google.auth.JWT(G_EMAIL,null,KEY,['https://www.googleapis.com/auth/spreadsheets']):null;
const sh=SHEETS_CONFIGURED?google.sheets({version:'v4',auth:jwt}):null;
const sheetsState={configured:SHEETS_CONFIGURED,status:SHEETS_CONFIGURED?'connecting':'unconfigured',error:null,lastOk:0,lastErr:0};
const noteSheetsOk=()=>{if(!SHEETS_CONFIGURED)return;sheetsState.status='connected';sheetsState.error=null;sheetsState.lastOk=Date.now()};
const noteSheetsErr=e=>{if(!SHEETS_CONFIGURED)return;sheetsState.status='error';sheetsState.error=String(e?.message||e).slice(0,180);sheetsState.lastErr=Date.now()};
const sheetsUnavailableErr=()=>{const e=new Error('Google Sheets yapılandırılmamış (Yerel mod)');e.code='SHEETS_UNCONFIGURED';return e};
const HD=['played_at','track_id','track_name','artist_ids','artist_names','duration_ms'],SH=['year','track_id','track_name','artist_ids','artist_names','plays','total_ms'];
const HEAD={Secrets:['user_id','name','spotify_id','refresh_token','last_sync_ms'],NewListening:['user_id','played_at','track_id','track_name','artist_names','duration_ms'],
 Playlists:['user_id','playlist_id','name','tracks','updated'],
 Settings:['user_id','json','updated'],PushSubs:['user_id','endpoint','p256dh','auth','created','device'],NotifLog:['user_id','key','sent_at'],Config:['key','value'],
 Achievements:['userId','achievementId','achievementCategory','targetValue','currentValue','unlocked','unlockedAt','updatedAt']};
const CORE=Object.keys(HEAD);
const header=n=>/_Detailed$/.test(n)?HD:/_Summary$/.test(n)?SH:HEAD[n];
// Retry on 429/5xx. When idem=false (append), retry only on 429 to avoid duplicates
async function gx(f,idem=true){if(!SHEETS_CONFIGURED)throw sheetsUnavailableErr();for(let i=0;;i++){try{const res=await f();noteSheetsOk();return res}catch(e){const c=+(e.code||e.response?.status||0);if(i<4&&(c===429||(idem&&c>=500))){await sleep(1200*2**i);continue}noteSheetsErr(e);throw e}}}
const getRange=range=>gx(()=>sh.spreadsheets.values.get({spreadsheetId:SID,range}));
let tabsP=null;const tabP=new Map(),rc=new Map(),rv=new Map();
const tabsInfo=()=>tabsP||(tabsP=gx(()=>sh.spreadsheets.get({spreadsheetId:SID,fields:'sheets.properties(sheetId,title)'})).then(r=>new Map(r.data.sheets.map(s=>[s.properties.title,s.properties.sheetId]))).catch(e=>{tabsP=null;throw e}));
const bump=n=>{rc.delete(n);rv.set(n,(rv.get(n)||0)+1)};
// Create tab and write header if missing; do not cache failures so next call retries
function ensure(n){
 if(!header(n))return Promise.reject(new Error('bilinmeyen sekme: '+n));
 let p=tabP.get(n);if(p)return p;
 p=(async()=>{let t=await tabsInfo(),fresh=false;
  if(!t.has(n)){
   try{const r=await gx(()=>sh.spreadsheets.batchUpdate({spreadsheetId:SID,requestBody:{requests:[{addSheet:{properties:{title:n,gridProperties:{rowCount:2,columnCount:header(n).length}}}}]}}));t.set(n,r.data.replies[0].addSheet.properties.sheetId);fresh=true}
   catch(e){if(!/already exists/i.test(e.message))throw e;tabsP=null;t=await tabsInfo()}}
  const put=()=>gx(()=>sh.spreadsheets.values.update({spreadsheetId:SID,range:n+'!A1',valueInputOption:'RAW',requestBody:{values:[header(n)]}}));
  if(fresh)await put();else{const v=(await getRange(n+'!A1:A1')).data.values;if(!v||!v[0]||!v[0][0])await put()}
 })().catch(e=>{tabP.delete(n);throw e});
 tabP.set(n,p);return p}
// If tab was deleted manually, reset cache and retry once
async function withTab(n,f){for(let i=0;;i++){try{await ensure(n);return await f()}catch(e){if(i<1&&/Unable to parse range|Requested entity was not found/i.test(e.message)){tabsP=null;tabP.delete(n);continue}throw e}}}
const read=async(n,fresh)=>{const c=rc.get(n);if(!fresh&&c&&c.t>Date.now()-6000)return c.v.map(r=>r.slice());
 const ver=rv.get(n)||0,v=await withTab(n,async()=>((await getRange(n)).data.values||[]).slice(1));
 if((rv.get(n)||0)===ver)rc.set(n,{t:Date.now(),v});return v.map(r=>r.slice())};
const gridInfo=async n=>{const r=await gx(()=>sh.spreadsheets.get({spreadsheetId:SID,fields:'sheets.properties(sheetId,title,gridProperties(rowCount,columnCount))'}));const p=(r.data.sheets||[]).map(x=>x.properties).find(x=>x.title===n);if(!p)throw new Error('sekme bulunamadı: '+n);return{sheetId:p.sheetId,rows:p.gridProperties?.rowCount||1,cols:p.gridProperties?.columnCount||1}};
// Empty cells in Google Sheets still count toward grid capacity. Keep the grid sized
// strictly to used rows/columns; shrinking removes unused cells.
const resizeGrid=async(n,rows,cols)=>{const g=await gridInfo(n),r=Math.max(2,Math.floor(rows)),c=Math.max(1,Math.floor(cols));if(g.rows===r&&g.cols===c)return;
 await gx(()=>sh.spreadsheets.batchUpdate({spreadsheetId:SID,requestBody:{requests:[{updateSheetProperties:{properties:{sheetId:g.sheetId,gridProperties:{rowCount:r,columnCount:c}},fields:'gridProperties.rowCount,gridProperties.columnCount'}}]}}))};
const widthOf=(n,rows)=>Math.max(header(n).length,...rows.map(r=>Array.isArray(r)?r.length:0));
const append=async(n,rows)=>{if(!rows.length)return;await withTab(n,async()=>{const width=widthOf(n,rows),g=await gridInfo(n);if(g.cols!==width)await resizeGrid(n,g.rows,width);
 let endRow=null;for(const c of ch(rows,4000)){const r=await gx(()=>sh.spreadsheets.values.append({spreadsheetId:SID,range:n+'!A1',valueInputOption:'RAW',insertDataOption:'INSERT_ROWS',requestBody:{values:c}}),false);const m=String(r.data.updates?.updatedRange||'').match(/!\$?[A-Z]+\$?\d+:\$?[A-Z]+\$?(\d+)$/);if(m)endRow=Number(m[1])}
 if(endRow)await resizeGrid(n,endRow,width)});bump(n)};
// write replaces the full data table: resizes to needed bounds and removes excess
// rows/columns physically.
const write=async(n,rows)=>{await withTab(n,async()=>{const width=widthOf(n,rows),neededRows=Math.max(2,rows.length+1);await resizeGrid(n,neededRows,width);let i=0;
 for(const c of ch(rows,4000)){await gx(()=>sh.spreadsheets.values.update({spreadsheetId:SID,range:`${n}!A${2+i}`,valueInputOption:'RAW',requestBody:{values:c}}));i+=c.length}
 });bump(n)};
const cell=async(n,a1,v)=>{await withTab(n,()=>gx(()=>sh.spreadsheets.values.update({spreadsheetId:SID,range:`${n}!${a1}`,valueInputOption:'RAW',requestBody:{values:[[v]]}})));bump(n)};
const delRows=async(n,from,to)=>{const id=(await tabsInfo()).get(n);await gx(()=>sh.spreadsheets.batchUpdate({spreadsheetId:SID,requestBody:{requests:[{deleteDimension:{range:{sheetId:id,dimension:'ROWS',startIndex:from,endIndex:to}}}]}}))};
// Safely replace a large table: append new rows below old ones, then delete old rows in one request
async function replaceRows(n,rows){await ensure(n);const old=(await read(n,true)).length;
 if(!rows.length&&!old)return;
 try{await append(n,rows)}catch(e){try{const cur=(await read(n,true)).length;if(cur>old)await delRows(n,1+old,1+cur)}catch{}bump(n);throw e}
 if(old)await delRows(n,1,1+old);bump(n)}

/* ---------- Spotify ---------- */
const b64=Buffer.from(E.SPOTIFY_CLIENT_ID+':'+E.SPOTIFY_CLIENT_SECRET).toString('base64');
// Parse Spotify responses in one place: 204/empty is valid; non-JSON on error
// produces an explicit error preserving HTTP status and Retry-After.
async function spotifyJson(r,label){
 const raw=await r.text().catch(()=>''),status=r.status;
 let data={};
 if(raw.trim()){
  try{data=JSON.parse(raw)}catch{
   if(r.ok)return{}; // 2xx with non-JSON body: treat as success
   const e=new Error(`${label} HTTP ${status}: ${raw.slice(0,180)||'yanıt gövdesi okunamadı'}`);
   e.status=status;e.httpStatus=status;e.spotifyBody=raw;
   e.retryAfter=Math.max(1,Number(r.headers.get('Retry-After'))||60);throw e;
  }
 }
 if(!r.ok){
  const err=data?.error,detail=(typeof err==='string'?err:err?.message)||data?.error_description||data?.message||raw.slice(0,180)||'yanıt gövdesi boş';
  const e=new Error(`${label} HTTP ${status}: ${detail}`);e.status=status;e.httpStatus=status;e.spotifyBody=raw;
  e.retryAfter=Math.max(1,Number(r.headers.get('Retry-After'))||60);throw e;
 }
 return data&&typeof data==='object'?data:{};
}
const tokenReq=async b=>spotifyJson(await fetch('https://accounts.spotify.com/api/token',{method:'POST',headers:{Authorization:'Basic '+b64,'Content-Type':'application/x-www-form-urlencoded'},body:new URLSearchParams(b)}),'Spotify token');
const cache=new Map(),tokenRefreshes=new Map();
// Cache LRCLIB results in memory and deduplicate concurrent requests.
const lyricsCache=new Map(),lyricsInflight=new Map();
const spotifyScopeConfigKey=uid=>'spotify_scope:'+String(uid);
// Spotify token refresh may omit the scope field; persist granted scopes
// per user in the Config tab during OAuth.
async function getStoredSpotifyScope(u){
 try{
  const rows=await read('Config',true),key=spotifyScopeConfigKey(u.id);
  const row=[...rows].reverse().find(r=>r[0]===key);
  return row?String(row[1]||'').trim():'';
 }catch(e){noteErr('spotify scope read',e);return ''}
}
async function setStoredSpotifyScope(u,scope){
 const val=String(scope||'').trim();if(!val)return;
 const key=spotifyScopeConfigKey(u.id);
 try{
  await lock2(async()=>{
   const rows=(await read('Config',true)).filter(r=>r[0]!==key);
   rows.push([key,val]);
   await write('Config',rows);
  });
 }catch(e){noteErr('spotify scope write',e)}
}
async function at(u){
 const c=cache.get(u.id);if(c&&c.exp>Date.now())return c.t;
 if(tokenRefreshes.has(u.id))return tokenRefreshes.get(u.id);
 const pending=(async()=>{
  let j;
  try{j=await tokenReq({grant_type:'refresh_token',refresh_token:u.refresh})}
  catch(e){if(e.status===400&&/invalid_grant|refresh token/i.test(String(e.spotifyBody||e.message))){e.status=401;e.reauthorize=true;e.message='Spotify yenileme oturumu geçersiz. Yeniden bağlan.'}throw e}
  if(!j.access_token)throw new Error('Spotify token yenileme yanıtında access_token bulunamadı.');
  const scope=j.scope||c?.scope||(await getStoredSpotifyScope(u))||'';
  cache.set(u.id,{t:j.access_token,exp:Date.now()+((Number(j.expires_in)||3600)-90)*1000,scope});
  if(j.scope)setStoredSpotifyScope(u,j.scope).catch(()=>{});
  if(j.refresh_token&&j.refresh_token!==u.refresh){u.refresh=j.refresh_token;if(u.row)await cell('Secrets','D'+u.row,j.refresh_token).catch(e=>noteErr('refresh token',e))}
  return j.access_token;
 })();
 tokenRefreshes.set(u.id,pending);
 try{return await pending}finally{if(tokenRefreshes.get(u.id)===pending)tokenRefreshes.delete(u.id)}
}
const profileCache=new Map(); // /v1/me product info: refreshed hourly
async function sp(u,p,o={},retried401=false){
 const url=p.startsWith('http')?p:'https://api.spotify.com/v1'+p;
 const method=String(o.method||'GET').toUpperCase(),headers={Authorization:'Bearer '+await at(u),...(o.headers||{})};
 let body;
 if(Object.prototype.hasOwnProperty.call(o,'rawBody'))body=o.rawBody;
 else if(o.body!==undefined){headers['Content-Type']=headers['Content-Type']||'application/json';body=JSON.stringify(o.body)}
 const r=await fetch(url,{method,headers,body});
 // Refresh once if access token expired early or was revoked.
 if(r.status===401&&!retried401){cache.delete(u.id);return sp(u,p,o,true)}
 return spotifyJson(r,`Spotify ${method} ${p.split('?')[0]}`);
}
// Lightweight Now Playing endpoint: 204/empty means no active track.
async function currentlyPlaying(u){
 const j=await sp(u,'/me/player/currently-playing');
 if(!j||!Object.keys(j).length)return{is_playing:false,progress_ms:0,item:null,timestamp_ms:null,checked_at:Date.now()};
 const it=j.item||null,type=j.currently_playing_type||'unknown';
 let item=null;if(it){const isEpisode=type==='episode';const imgs=(isEpisode?(it.images||it.show?.images||[]):(it.album?.images||[])).filter(x=>x?.url&&/^https:\/\//i.test(x.url)).map(x=>({url:x.url,width:Number(x.width)||0,height:Number(x.height)||0}));item={id:it.id||'',isEpisode,name:it.name||'Bilinmeyen parça',artists:isEpisode?(it.show?.name||'Podcast'):(it.artists||[]).map(a=>a.name).filter(Boolean).join(', '),album:isEpisode?(it.show?.name||''):((it.album&&it.album.name)||''),image:imgs[0]?.url||'',images:imgs,duration_ms:Number(it.duration_ms)||0,url:it.external_urls?.spotify||''}}
 return{is_playing:!!j.is_playing,progress_ms:Math.max(0,Number(j.progress_ms)||0),item,type,timestamp_ms:Number.isFinite(Number(j.timestamp))&&Number(j.timestamp)>0?Number(j.timestamp):null,checked_at:Date.now()};
}

/* ---------- Playback (Web API + Web Playback SDK) ---------- */
// Normalize /me/player responses to unify SDK and Connect devices;
// never expose tokens outside the server.
const playerCache=new Map(),devicesCache=new Map(),queueCache=new Map(),playlistCache=new Map(),playlistTracksCache=new Map(),playlistIdSetCache=new Map(),playlistAddInflight=new Map();
function normItem(it,type){
 if(!it)return null;const isEpisode=type==='episode'||it.type==='episode';
 const imgs=(isEpisode?(it.images||it.show?.images||[]):(it.album?.images||[])).filter(x=>x?.url&&/^https:\/\//i.test(x.url)).map(x=>({url:x.url,width:Number(x.width)||0,height:Number(x.height)||0}));
 return{id:it.id||'',uri:it.uri||'',isEpisode,name:it.name||'Bilinmeyen parça',
  artists:isEpisode?(it.show?.name||'Podcast'):(it.artists||[]).map(a=>a.name).filter(Boolean).join(', '),
  artistList:isEpisode?[]:(it.artists||[]).map(a=>({id:a.id||'',name:a.name||''})).filter(a=>a.name),
  album:isEpisode?(it.show?.name||''):((it.album&&it.album.name)||''),
  albumId:isEpisode?'':(it.album?.id||''),
  image:imgs[0]?.url||'',images:imgs,
  duration_ms:Number(it.duration_ms)||0,url:it.external_urls?.spotify||''}}
async function playerSnapshot(u){
 const c=playerCache.get(u.id);if(c&&Date.now()-c.t<1200)return{...c.v,snapshot_age_ms:Math.max(0,Date.now()-c.t)};
 let j={};try{j=await sp(u,'/me/player?additional_types=track,episode')}catch(e){playerCache.delete(u.id);throw e}
 const device=j.device?{id:j.device.id||'',name:j.device.name||'Spotify cihazı',type:j.device.type||'',volume_percent:Number.isFinite(j.device.volume_percent)?j.device.volume_percent:null,is_active:!!j.device.is_active,is_restricted:!!j.device.is_restricted}:null;
 const v={active:!!device,is_playing:!!j.is_playing,progress_ms:Math.max(0,Number(j.progress_ms)||0),
  // Spotify timestamp marks last state change, not sample time;
  // client uses it to discard stale responses, not as a playback anchor.
  timestamp_ms:Number.isFinite(Number(j.timestamp))&&Number(j.timestamp)>0?Number(j.timestamp):null,
  item:normItem(j.item,j.currently_playing_type),device,shuffle:!!j.shuffle_state,repeat:j.repeat_state||'off',checked_at:Date.now(),snapshot_age_ms:0};
 playerCache.set(u.id,{t:Date.now(),v});return v}
async function playerDevices(u,force=false){
 const c=devicesCache.get(u.id);if(!force&&c&&Date.now()-c.t<5000)return c.v;
 const d=await sp(u,'/me/player/devices'),v=(d.devices||[]).map(x=>({id:x.id||'',name:x.name||'Spotify cihazı',type:x.type||'',is_active:!!x.is_active,is_restricted:!!x.is_restricted,volume_percent:Number.isFinite(x.volume_percent)?x.volume_percent:null}));
 devicesCache.set(u.id,{t:Date.now(),v});return v}
async function playerQueue(u,force=false){
 const c=queueCache.get(u.id);if(!force&&c&&Date.now()-c.t<2000)return c.v;
 const j=await sp(u,'/me/player/queue');
 const cur=normItem(j?.currently_playing,j?.currently_playing?.type);
 const queue=(Array.isArray(j?.queue)?j.queue:[]).slice(0,50).map(it=>normItem(it,it?.type)).filter(Boolean);
 const v={currently_playing:cur,queue,checked_at:Date.now()};
 queueCache.set(u.id,{t:Date.now(),v});if(queueCache.size>200)queueCache.delete(queueCache.keys().next().value);return v}
function playerErr(s,e){
 const body=String(e.spotifyBody||''),scope=/insufficient.client.scope|scope/i.test(body),premium=/premium/i.test(body);
 if(e.status===401)return s.status(401).json({error:'Spotify oturumunun süresi doldu. Yeniden bağlan.',reauthorize:true});
 if(e.status===403)return s.status(403).json({error:premium?'Bu işlem için Spotify Premium gerekli.':scope?'Oynatma için Spotify izni gerekiyor. Bağlantıyı yenile.':'Spotify bu oynatma isteğine izin vermedi.',reauthorize:scope,premium});
 if(e.status===404)return s.status(404).json({error:'Aktif Spotify cihazı bulunamadı.',noDevice:true});
 if(e.status===429)return s.status(429).json({error:'Spotify istek sınırına ulaşıldı. Kısa bir süre sonra dene.',retryAfter:e.retryAfter||1});
 return s.status(e.status||500).json({error:e.message||'Spotify komutu uygulanamadı.'})}
function spotifyLibraryErr(s,e,label='Spotify kitaplık işlemi',partial=null){
 noteErr(label,e);
 const body=String(e.spotifyBody||''),scope=/insufficient.client.scope|scope/i.test(body);
 const prefix=partial?.playlistCreated?'Playlist oluşturuldu ancak şarkılar eklenemedi: ':'';
 if(e.status===401)return s.status(401).json({error:prefix+'Spotify oturumunun süresi doldu. Yeniden bağlan.',reauthorize:true,...(partial||{})});
 if(e.status===403)return s.status(403).json({error:prefix+(scope?'Playlist/kitaplık işlemi için Spotify izni gerekiyor. Bağlantıyı yenile.':'Spotify bu playlist/kitaplık işlemine izin vermedi.'),reauthorize:scope,...(partial||{})});
 if(e.status===404)return s.status(404).json({error:prefix+'Hedef Spotify playlist’i veya kaynağı bulunamadı.',...(partial||{})});
 if(e.status===429)return s.status(429).json({error:prefix+'Spotify istek sınırına ulaşıldı. Kısa bir süre sonra dene.',retryAfter:e.retryAfter||1,...(partial||{})});
 return s.status(e.status||500).json({error:prefix+(e.message||'Spotify kitaplık isteği başarısız oldu.'),...(partial||{})}
)}
const playerCommandAt=new Map(),PLAYER_COMMAND_GAP=350;

/* ---------- Users ---------- */
const users=async()=>(await read('Secrets')).map((r,i)=>({id:r[0],name:r[1],spotify:r[2],refresh:r[3],last:+r[4]||0,row:i+2}));
const saveUsers=us=>write('Secrets',us.map(u=>[u.id,u.name,u.spotify,u.refresh,u.last]));
const saveLast=u=>cell('Secrets','E'+u.row,u.last); // Single cell update: avoids rewriting the entire table

/* ---------- Sync: Spotify -> Sheets ---------- */
const ML=new Map(); // Latest timestamp written in this process to prevent duplicates if saveLast fails
async function syncUser(u){
 const after=Math.max(u.last,ML.get(u.id)||0);
 const d=await sp(u,'/me/player/recently-played?limit=50'+(after?'&after='+after:''));
 const it=(d.items||[]).filter(i=>i.track&&i.track.id).reverse();if(!it.length)return 0;
 const rows=it.map(i=>[i.played_at,i.track.id,i.track.name,i.track.artists.map(a=>a.id).join('|'),i.track.artists.map(a=>a.name).join('|'),i.track.duration_ms]);
 await append(`User${u.id}_Detailed`,rows);
 u.last=Math.max(...it.map(i=>+new Date(i.played_at)));ML.set(u.id,u.last);
 await saveLast(u);
 await append('NewListening',rows.map(r=>[u.id,r[0],r[1],r[2],r[4],r[5]])).catch(e=>noteErr('NewListening',e));
 return rows.length}
async function rollover(u){
 const Y=now().y,dn=`User${u.id}_Detailed`,sn=`User${u.id}_Summary`;await ensure(dn);await ensure(sn);
 const f=(await withTab(dn,()=>getRange(dn+'!A2:A2'))).data.values;
 const stale=f&&f[0]&&f[0][0]&&+loc(f[0][0]).slice(0,4)<Y; // Check first row only; skip full read if no prior-year rows exist
 if(stale){const d=await read(dn,true),old=d.filter(r=>+loc(r[0]).slice(0,4)<Y);
  const m=new Map((await read(sn,true)).map(r=>[r[0]+'|'+r[1],r.map((x,i)=>i>4?+x:x)]));
  for(const r of old){const y=loc(r[0]).slice(0,4),k=y+'|'+r[1],e=m.get(k)||[y,r[1],r[2],r[3],r[4],0,0];e[5]++;e[6]+=+r[5];m.set(k,e)}
  await write(sn,[...m.values()]);await replaceRows(dn,d.filter(r=>+loc(r[0]).slice(0,4)>=Y))}
 if(stale||now().m.endsWith('-01')){const x=await read(sn,true),keep=x.filter(r=>+r[0]>=Y-KEEP);if(keep.length<x.length)await write(sn,keep)}}
const syncAll=()=>lock(async()=>{const log=[];
 try{const us=await users();
  for(const u of us){try{const added=await syncUser(u);log.push([u.name,added]);await rollover(u);await syncAchievementsForUser(u,{notify:added>0}).catch(e=>noteErr('basarim',e));diag.okAt=Date.now()}catch(e){noteErr(u.name,e);log.push([u.name,e.message])}}
  const cut=Date.now()-72*36e5,nl=await read('NewListening'),f=nl.filter(r=>+new Date(r[1])>cut);if(f.length<nl.length)await write('NewListening',f)}catch(e){noteErr('genel',e);log.push(['hata',e.message])}
 await notifyTick().catch(e=>noteErr('bildirim',e));
 return log});
// Write Spotify -> Sheets first; browser fetches incremental rows via /api/data
const syncMe=id=>lock(async()=>{const us=await users(),u=us.find(x=>x.id===id);if(!u)throw new Error('kullanıcı yok');
 try{const n=await syncUser(u);await rollover(u);await syncAchievementsForUser(u,{notify:n>0}).catch(e=>noteErr('basarim',e));diag.okAt=Date.now();return n}catch(e){noteErr(u.name,e);throw e}});

/* ---------- Settings + Web Push Notifications ---------- */
const DEF={subRemind:false,subRenewalDate:'',achNotify:false,period:'week',weekStart:1},PERIODS=['today','week','month','year','all'];
const isIsoDate=s=>{if(!/^\d{4}-\d{2}-\d{2}$/.test(s))return false;const d=new Date(s+'T00:00:00Z');return Number.isFinite(d.getTime())&&d.toISOString().slice(0,10)===s};
const clean=o=>{const r={};if(typeof o.subRemind==='boolean')r.subRemind=o.subRemind;if(typeof o.achNotify==='boolean')r.achNotify=o.achNotify;
 if(typeof o.subRenewalDate==='string'){const d=o.subRenewalDate.trim();if(d===''||isIsoDate(d))r.subRenewalDate=d}
 if(PERIODS.includes(o.period))r.period=o.period;if(o.weekStart===0||o.weekStart===1)r.weekStart=o.weekStart;return r};
async function prefsOf(id){const r=(await read('Settings')).find(x=>x[0]===id);let j={};try{j=JSON.parse(r?.[1]||'{}')}catch{}return{...DEF,...clean(j)}}
async function savePrefs(id,p){const rows=(await read('Settings',true)).filter(x=>x[0]!==id);rows.push([id,JSON.stringify(p),new Date().toISOString()]);await write('Settings',rows)}
let vapidP=null; // VAPID keys: generated once and persisted to Sheets Config tab if missing in env
const vapid=()=>vapidP||(vapidP=(async()=>{if(!webpush)throw new Error('web-push kurulu değil (npm install)');
 let pub=E.VAPID_PUBLIC_KEY,priv=E.VAPID_PRIVATE_KEY;
 if(!pub||!priv){const c=new Map((await read('Config',true)).map(r=>[r[0],r[1]]));pub=c.get('vapid_public');priv=c.get('vapid_private');
  if(!pub||!priv){const k=webpush.generateVAPIDKeys();pub=k.publicKey;priv=k.privateKey;await append('Config',[['vapid_public',pub],['vapid_private',priv]])}}
 webpush.setVapidDetails(E.VAPID_SUBJECT||(BASE&&BASE.startsWith('https')?BASE:'mailto:admin@example.com'),pub,priv);return pub})().catch(e=>{vapidP=null;throw e}));
async function pushTo(uid,msg){let k;try{k=await vapid()}catch(e){noteErr('push',e);return{sent:0,failed:0,devices:0,available:false}}
 const subs=(await read('PushSubs',true)).filter(r=>r[0]===uid),dead=[];let sent=0,failed=0;
 await Promise.all(subs.map(async r=>{try{await webpush.sendNotification({endpoint:r[1],keys:{p256dh:r[2],auth:r[3]}},JSON.stringify(msg),{TTL:86400,urgency:'high'});sent++}
  catch(e){failed++;if(e.statusCode===404||e.statusCode===410)dead.push(r[1]);else noteErr('push',e)}}));
 if(dead.length)await lock2(async()=>write('PushSubs',(await read('PushSubs',true)).filter(r=>!dead.includes(r[1]))));
 return{sent,failed,devices:subs.length,available:true}}
// Optional subscription renewal reminder: sends one push notification 1 day before renewal date.
async function notifyTick(){
 if(!webpush)return;
 const N=now(),tomorrow=addDays(N.d,1);
 const pushRows=await read('PushSubs'),subs=new Set(pushRows.map(r=>r[0]));if(!subs.size)return;
 const us=await users();
 const log=new Set((await read('NotifLog',true)).map(r=>r[0]+'|'+r[1]));
 for(const u of us){
  if(!subs.has(u.id))continue;
  const prefs=await prefsOf(u.id);
  if(!prefs.subRemind||!prefs.subRenewalDate||prefs.subRenewalDate!==tomorrow)continue;
  const key='sub-remind|'+prefs.subRenewalDate;
  if(log.has(u.id+'|'+key))continue;
  const msg={title:'Abonelik yenileme hatırlatıcısı',body:'Spotify aboneliğin yarın yenilenecek. Ödeme işlemini kontrol etmeyi unutma.',url:'/#settings',tag:'sub-reminder-'+prefs.subRenewalDate};
  const result=await pushTo(u.id,msg);
  if(result.sent){log.add(u.id+'|'+key);await append('NotifLog',[[u.id,key,new Date().toISOString()]])}
 }
}

/* ---------- Achievements ---------- */
const achUserKey=u=>String(u.spotify||u.id);
function parseAchRows(rows,uid,legacyUid=null){
 const m=new Map();
 const matchId=raw=>String(raw)===String(uid)||(legacyUid&&String(legacyUid)!==String(uid)&&String(raw)===String(legacyUid));
 for(const r of rows){
  if(!matchId(r[0]))continue;
  const id=String(r[1]||'');if(!id)continue;
  const prev=m.get(id);
  const unlocked=r[5]==='true'||r[5]===true||r[5]==='1';
  const unlockedAt=String(r[6]||'');
  const curVal=Number(r[4])||0;
  if(!prev||String(r[0])===String(uid)){
   m.set(id,{userId:String(uid),achievementId:id,achievementCategory:String(r[2]||''),targetValue:Number(r[3])||0,currentValue:Math.max(curVal,prev?.currentValue||0),unlocked:unlocked||Boolean(prev?.unlocked),unlockedAt:(prev?.unlocked&&prev?.unlockedAt)||unlockedAt,updatedAt:String(r[7]||'')});
  }
 }
 return m;
}
async function syncAchievementsForUser(u,opts={}){
 const key=achUserKey(u),legacyKey=String(u.id);
 const [detRows,sumRows,achRows]=await Promise.all([read(`User${u.id}_Detailed`),read(`User${u.id}_Summary`),read('Achievements',true)]);
 const existingMap=parseAchRows(achRows,key,legacyKey);
 if(Array.isArray(opts.localAchievements)){
  for(const la of opts.localAchievements){
   if(!la||!la.id)continue;
   const prev=existingMap.get(la.id);
   const unlocked=Boolean(prev?.unlocked||la.unlocked);
   const unlockedAt=(prev?.unlocked&&prev?.unlockedAt)?prev.unlockedAt:(la.unlocked&&la.unlockedAt?String(la.unlockedAt):'');
   existingMap.set(la.id,{userId:key,achievementId:la.id,achievementCategory:String(la.cat||prev?.achievementCategory||''),targetValue:Number(la.targetValue)||prev?.targetValue||0,currentValue:Math.max(Number(la.currentValue)||0,prev?.currentValue||0),unlocked,unlockedAt,updatedAt:prev?.updatedAt||''});
  }
 }
 const ev=AchievementsEngine.evaluateAchievements({rows:detRows,summary:sumRows,existingMap,tz:TZ});
 const nowIso=new Date().toISOString();
 let changed=existingMap.size!==ev.achievements.length||achRows.some(r=>String(r[0])===legacyKey&&legacyKey!==key);
 const userRows=ev.achievements.map(a=>{
  const prev=existingMap.get(a.id);
  const same=prev&&prev.currentValue===a.currentValue&&prev.unlocked===a.unlocked&&prev.unlockedAt===a.unlockedAt&&prev.targetValue===a.targetValue;
  if(!same)changed=true;
  return [key,a.id,a.cat,a.targetValue,a.currentValue,a.unlocked?'true':'false',a.unlockedAt||'',same&&prev?.updatedAt?prev.updatedAt:nowIso];
 });
 if(changed){
  const others=achRows.filter(r=>String(r[0])!==key&&String(r[0])!==legacyKey);
  await write('Achievements',[...others,...userRows]);
 }
 if(opts.notify&&ev.newlyUnlocked.length&&webpush){
  try{
   const prefs=await prefsOf(u.id);
   if(prefs.achNotify){
    const logRows=await read('NotifLog',true);
    const sentSet=new Set(logRows.map(r=>r[0]+'|'+r[1]));
    const toNotify=ev.newlyUnlocked.filter(a=>!sentSet.has(u.id+'|ach:'+a.id));
    if(toNotify.length){
     const logAdditions=[];
     if(toNotify.length<=3){
      for(const a of toNotify){
       const res=await pushTo(u.id,{title:'New Achievement Unlocked! 🏆',body:`${a.title}: ${a.notifyText}`,url:'/#stats',tag:'ach-'+a.id});
       if(res.sent)logAdditions.push([u.id,'ach:'+a.id,new Date().toISOString()]);
      }
     }else{
      const latest=toNotify[toNotify.length-1];
      const res=await pushTo(u.id,{title:`${toNotify.length} New Achievements Unlocked! 🏆`,body:`${latest.title} +${toNotify.length-1} more.`,url:'/#stats',tag:'ach-batch-'+Date.now()});
      if(res.sent){const ts=new Date().toISOString();for(const a of toNotify)logAdditions.push([u.id,'ach:'+a.id,ts])}
     }
     if(logAdditions.length)await append('NotifLog',logAdditions);
    }
   }
  }catch(e){noteErr('ach-notify',e)}
 }
 return ev;
}

/* ---------- Statistics ---------- */
async function stats(u,year){
 const N=now(),T=new Map(),A=new Map(),hours=Array(24).fill(0),days=new Set();let count=0,ms=0;
 const add=(id,name,ids,names,p,t)=>{count+=p;ms+=t;
  const e=T.get(id)||{name,artists:names.replace(/\|/g,', '),plays:0,ms:0};e.plays+=p;e.ms+=t;T.set(id,e);
  const ns=names.split('|');ids.split('|').forEach((a,i)=>{const x=A.get(a)||{name:ns[i],plays:0,ms:0};x.plays+=p;x.ms+=t;A.set(a,x)})};
 const cur=year===N.y;
 if(cur)for(const r of await read(`User${u.id}_Detailed`)){const s=loc(r[0]);add(r[1],r[2],r[3],r[4],1,+r[5]);hours[+s.slice(11,13)]++;days.add(s.slice(0,10))}
 else for(const r of await read(`User${u.id}_Summary`))if(+r[0]===year)add(r[1],r[2],r[3],r[4],+r[5],+r[6]);
 const leap=year%4===0,diy=leap?366:365,elapsed=cur?Math.floor((Date.UTC(N.y,+N.m.slice(5)-1,+N.d.slice(8))-Date.UTC(N.y,0,0))/864e5):diy;
 const top=m=>[...m.values()].sort((a,b)=>b.plays-a.plays).slice(0,10);
 return{year,years:Array.from({length:KEEP+1},(_,i)=>N.y-i),count,ms,avgMs:ms/elapsed,active:cur?days.size:null,diy,hours:cur?hours:null,tracks:top(T),artists:top(A)}}

/* ---------- Import Helpers ---------- */
const lc=s=>String(s||'').toLowerCase().trim(),clip=s=>String(s??'').replace(/\|/g,'/').slice(0,300);
const h53=s=>{let a=0xdeadbeef,b=0x41c6ce57;for(let i=0;i<s.length;i++){const c=s.charCodeAt(i);a=Math.imul(a^c,2654435761);b=Math.imul(b^c,1597334677)}
 a=Math.imul(a^(a>>>16),2246822507)^Math.imul(b^(b>>>13),3266489909);b=Math.imul(b^(b>>>16),2246822507)^Math.imul(a^(a>>>13),3266489909);return(4294967296*(2097151&b)+(a>>>0)).toString(36)};
// Reuse known track/artist IDs from Sheets; assign deterministic fallback IDs for unknown entries
function resolver(ex,sm){const A=new Map(),T=new Map();
 for(const r of[...ex,...sm]){const ids=(r[3]||'').split('|'),ns=(r[4]||'').split('|');
  ns.forEach((n,i)=>{if(ids[i]&&!A.has(lc(n)))A.set(lc(n),ids[i])});const k=lc(r[2])+'|'+lc(ns[0]);if(r[1]&&!T.has(k))T.set(k,r[1])}
 return(id,nm,ar)=>{const ak=lc(ar),tk=lc(nm)+'|'+ak;return{tid:id||T.get(tk)||'n:'+h53(tk),aid:ar?(A.get(ak)||'a:'+h53(ak)):'a:0',an:ar||'Bilinmeyen sanatçı'}}}

/* ---------- Application ---------- */
const SESSION_SECRET=String(E.SESSION_SECRET||'').trim()||(MODE==='development'?'dev-local-secret':crypto.randomBytes(32).toString('hex'));
const app=express();app.set('trust proxy',1);
app.use('/api/import',express.json({limit:'30mb'}));app.use('/api/backup/import',express.json({limit:'30mb'}));app.use('/api/collections',express.json({limit:'128kb'}));app.use(express.json());
app.get('/api/health',(q,s)=>s.json({ok:true,version:APP_VERSION,t:Date.now()})); // Keep-alive endpoint: does not touch Sheets or Spotify
const LOCALES_DIR=path.join(__dirname,'locales'),LOCALE_CODE_RE=/^[a-z]{2,3}(-[A-Za-z0-9]{2,4})?$/;
let localesListCache=null;
function discoverLocales(){
 if(localesListCache&&localesListCache.exp>Date.now())return localesListCache.list;
 const list=[];
 try{
  for(const fn of fs.readdirSync(LOCALES_DIR)){
   if(!fn.endsWith('.json')||fn==='schema.json')continue;
   const code=fn.slice(0,-5);
   if(!LOCALE_CODE_RE.test(code))continue;
   try{
    const raw=JSON.parse(fs.readFileSync(path.join(LOCALES_DIR,fn),'utf8'));
    if(raw?.meta&&raw.meta.code===code&&raw.meta.name&&raw.meta.nativeName){
     list.push({code,name:String(raw.meta.name),nativeName:String(raw.meta.nativeName),locale:String(raw.meta.locale||code),version:Number(raw.meta.version)||1});
    }
   }catch{}
  }
 }catch{}
 list.sort((a,b)=>a.code==='en'?-1:b.code==='en'?1:a.nativeName.localeCompare(b.nativeName,'en'));
 localesListCache={exp:Date.now()+60000,list};
 return list;
}
app.get('/api/locales',(q,s)=>{s.set('Cache-Control','public, max-age=60');s.json({languages:discoverLocales(),default:'en',version:APP_VERSION})});
app.get('/locales/:file',(q,s)=>{
 const file=String(q.params.file||'');
 if(!file.endsWith('.json'))return s.status(404).end();
 const code=file.slice(0,-5);
 if(!LOCALE_CODE_RE.test(code))return s.status(400).json({error:'Invalid locale code.'});
 const target=path.join(LOCALES_DIR,code+'.json');
 if(!target.startsWith(LOCALES_DIR+path.sep)||!fs.existsSync(target))return s.status(404).json({error:'Locale not found.'});
 s.set('Cache-Control','public, max-age=3600');
 s.type('application/json').sendFile(target);
});
app.use(session({name:'mp',secret:SESSION_SECRET,maxAge:30*864e5,sameSite:'lax',secure:MODE!=='development'}));
const wrap=f=>(q,s)=>f(q,s).catch(e=>{console.error(q.path,e.message);s.status(500).json({error:e.message})});
const localUsers=new Map();
const need=f=>wrap(async(q,s)=>{if(!q.session?.uid)return s.status(401).json({error:'giriş gerekli'});
 const lu=q.session.localUser&&q.session.localUser.id===q.session.uid?q.session.localUser:null;
 if(!SHEETS_CONFIGURED){
  const u=lu||localUsers.get(q.session.uid);
  if(!u){q.session=null;return s.status(401).json({error:'giriş gerekli'})}
  localUsers.set(u.id,u);
  return f(q,s,u,[u]);
 }
 try{
  const us=await users(),u=us.find(x=>x.id===q.session.uid);
  if(u)return f(q,s,u,us);
  if(lu){localUsers.set(lu.id,lu);return f(q,s,lu,[lu])}
  q.session=null;return s.status(401).json({error:'kullanıcı yok'});
 }catch(e){
  if(lu){localUsers.set(lu.id,lu);return f(q,s,lu,[lu])}
  throw e;
 }
});
// show_dialog=true prompts re-consent when scopes change.
app.get('/login',(q,s)=>s.redirect('https://accounts.spotify.com/authorize?'+new URLSearchParams({response_type:'code',client_id:E.SPOTIFY_CLIENT_ID,scope:SCOPES,redirect_uri:requestBase(q)+'/callback',show_dialog:'true'})));
app.get('/callback',wrap(async(q,s)=>{
 if(q.query.error)return s.status(400).send('Spotify giriş işlemi tamamlanmadı: '+String(q.query.error).slice(0,100));
 if(!q.query.code)return s.status(400).send('Spotify giriş kodu eksik. Lütfen yeniden giriş yap.');
 const t=await tokenReq({grant_type:'authorization_code',code:q.query.code,redirect_uri:requestBase(q)+'/callback'});
 if(!t.access_token)throw new Error('Spotify token yanıtında access_token bulunamadı.');
 const me=await spotifyJson(await fetch('https://api.spotify.com/v1/me',{headers:{Authorization:'Bearer '+t.access_token}}),'Spotify /v1/me');
 if(!me.id)throw new Error('Spotify /v1/me yanıtında kullanıcı ID bulunamadı.');
 let uid=null,usedLocal=false;
 if(SHEETS_CONFIGURED){
  try{
   uid=await lock(async()=>{const us=await users();let u=us.find(x=>x.spotify===me.id);
    if(!u){if(MAX_USERS>0&&us.length>=MAX_USERS)return null;
     u={id:String(1+Math.max(0,...us.map(x=>+x.id))),name:me.display_name||me.id,spotify:me.id,refresh:t.refresh_token,last:0};us.push(u);await saveUsers(us);
     await ensure(`User${u.id}_Detailed`);await ensure(`User${u.id}_Summary`)}
    else{u.refresh=t.refresh_token||u.refresh;u.name=me.display_name||u.name;await saveUsers(us)}
    cache.delete(u.id);
    return u.id});
   if(uid===null)return s.status(403).send(`Bu sunucuda maksimum kullanıcı sınırına (${MAX_USERS}) ulaşıldı.`);
  }catch(e){noteErr('callback sheets fallback',e);usedLocal=true}
 }else usedLocal=true;
 if(usedLocal){
  uid='sp:'+me.id;
  const lu={id:uid,name:me.display_name||me.id,spotify:me.id,refresh:t.refresh_token,last:0};
  localUsers.set(uid,lu);
  q.session.localUser=lu;
  cache.delete(uid);
 }else{q.session.localUser=null}
 // Cache new access token immediately to avoid redundant initial refreshes.
 cache.set(uid,{t:t.access_token,exp:Date.now()+((Number(t.expires_in)||3600)-60)*1000,scope:t.scope||''});
 if(!usedLocal)setStoredSpotifyScope({id:uid},t.scope).catch(()=>{});
 q.session.uid=uid;
 if(!usedLocal)syncMe(uid).catch(e=>noteErr('ilk eşitleme',e));
 s.redirect('/')}));
app.get('/logout',(q,s)=>{q.session=null;s.redirect('/')});
app.get('/api/me',need(async(q,s,u,us)=>{
 let prof=profileCache.get(u.id);
 if(!prof||prof.exp<Date.now()){
  try{prof={...await sp(u,'/me'),exp:Date.now()+36e5};profileCache.set(u.id,prof)}
  catch(e){noteErr('profil',e);prof=prof||{}}
 }
 let prefs={...DEF};
 if(SHEETS_CONFIGURED&&!String(u.id).startsWith('sp:')){try{prefs=await prefsOf(u.id)}catch(e){noteErr('prefs read',e)}}
 s.json({id:u.id,name:u.name,spotifyId:u.spotify,avatar:prof.images?.[0]?.url||'',tz:TZ,version:APP_VERSION,license:APP_LICENSE,repo:APP_REPO,years:Array.from({length:KEEP+1},(_,i)=>now().y-i),multiUser:us.length>1,prefs,push:!!webpush,product:prof.product||null,scopes:cache.get(u.id)?.scope||null,
  sheets:{configured:SHEETS_CONFIGURED,status:sheetsState.status,error:sheetsState.error}});
}));
app.get('/api/sheets/status',need(async(q,s)=>{s.json({configured:SHEETS_CONFIGURED,status:sheetsState.status,error:sheetsState.error,lastOk:sheetsState.lastOk,lastErr:sheetsState.lastErr})}));
app.post('/api/sheets/reconnect',need(async(q,s,u)=>{
 if(!SHEETS_CONFIGURED)return s.json({configured:false,status:'unconfigured',error:null});
 try{
  sheetsState.status='connecting';
  for(const n of CORE)await ensure(n);
  let migrated=false;
  if(String(u.id).startsWith('sp:')&&q.session?.localUser){
   const lu=q.session.localUser;
   const newId=await lock(async()=>{
    const us=await users();let ex=us.find(x=>x.spotify===lu.spotify);
    if(!ex){if(MAX_USERS>0&&us.length>=MAX_USERS)return null;
     ex={id:String(1+Math.max(0,...us.map(x=>+x.id))),name:lu.name,spotify:lu.spotify,refresh:lu.refresh,last:0};us.push(ex);await saveUsers(us);
     await ensure(`User${ex.id}_Detailed`);await ensure(`User${ex.id}_Summary`)}
    else{ex.refresh=lu.refresh||ex.refresh;ex.name=lu.name||ex.name;await saveUsers(us)}
    return ex.id;
   });
   if(newId){q.session.uid=newId;q.session.localUser=null;localUsers.delete(u.id);migrated=true}
  }
  return s.json({configured:true,status:sheetsState.status,error:null,migrated});
 }catch(e){
  noteSheetsErr(e);
  return s.status(503).json({configured:true,status:sheetsState.status,error:sheetsState.error});
 }
}));
app.get('/api/playing',need(async(q,s,u)=>{try{s.set('Cache-Control','no-store');s.json(await currentlyPlaying(u))}catch(e){if(e.status===429)return s.status(429).json({error:e.message,retryAfter:e.retryAfter||60});if(e.status===401||e.status===403){
 const insufficient=/insufficient.client.scope|scope/i.test(String(e.spotifyBody||''));
 return s.status(e.status).json({error:insufficient?'Spotify Now Playing izni henüz hesaba uygulanmamış. Spotify bağlantısını yeniden yetkilendir.':'Spotify oynatma durumu alınamadı. Spotify bağlantısını yeniden yetkilendirmeyi dene.',reauthorize:true});
 }throw e}}));
/* Web Playback SDK only receives short-lived access tokens; refresh tokens stay server-side. */
app.get('/api/player/token',need(async(q,s,u)=>{s.set('Cache-Control','no-store');try{s.json({access_token:await at(u)})}catch(e){playerErr(s,e)}}));
app.get('/api/player',need(async(q,s,u)=>{s.set('Cache-Control','no-store');try{s.json(await playerSnapshot(u))}catch(e){playerErr(s,e)}}));
app.get('/api/player/devices',need(async(q,s,u)=>{s.set('Cache-Control','no-store');try{s.json({devices:await playerDevices(u,q.query.refresh==='1')})}catch(e){playerErr(s,e)}}));
app.get('/api/player/queue',need(async(q,s,u)=>{s.set('Cache-Control','no-store');try{s.json(await playerQueue(u,q.query.refresh==='1'))}catch(e){playerErr(s,e)}}));
app.post('/api/player/command',need(async(q,s,u)=>{
 const b=q.body||{},action=String(b.action||''),deviceId=b.device_id?String(b.device_id):'';
 const elapsed=Date.now()-(playerCommandAt.get(u.id)||0);if(elapsed<PLAYER_COMMAND_GAP)return s.status(429).json({error:'Biraz bekle, kontrol hazır oluyor.',retryAfter:1});
 playerCommandAt.set(u.id,Date.now());
 const dq=deviceId?'&device_id='+encodeURIComponent(deviceId):'',qq=deviceId?'?device_id='+encodeURIComponent(deviceId):'';
 try{
  if(action==='play'){
   const body={};if(Array.isArray(b.uris)&&b.uris.length)body.uris=b.uris.slice(0,100);
   if(b.context_uri)body.context_uri=String(b.context_uri);
   if(Number.isInteger(b.offset))body.offset={position:Math.max(0,b.offset)};
   if(b.position_ms!=null)body.position_ms=Math.max(0,Math.floor(Number(b.position_ms)||0));
   await sp(u,'/me/player/play'+qq,{method:'PUT',body:Object.keys(body).length?body:undefined});
  }else if(action==='pause')await sp(u,'/me/player/pause'+qq,{method:'PUT'});
  else if(action==='next')await sp(u,'/me/player/next'+qq,{method:'POST'});
  else if(action==='previous')await sp(u,'/me/player/previous'+qq,{method:'POST'});
  else if(action==='seek')await sp(u,'/me/player/seek?position_ms='+Math.max(0,Math.floor(Number(b.position_ms)||0))+dq,{method:'PUT'});
  else if(action==='volume')await sp(u,'/me/player/volume?volume_percent='+Math.max(0,Math.min(100,Math.floor(Number(b.volume_percent)||0)))+dq,{method:'PUT'});
  else if(action==='transfer'){if(!deviceId)return s.status(400).json({error:'Cihaz seçilmedi.'});await sp(u,'/me/player',{method:'PUT',body:{device_ids:[deviceId],play:!!b.play}})}
  else if(action==='shuffle'){
   const on=b.state===true||b.state==='true'||b.state===1||b.state==='1';
   await sp(u,'/me/player/shuffle?state='+(on?'true':'false')+dq,{method:'PUT'});
  }else if(action==='repeat'){
   const state=['off','track','context'].includes(b.state)?b.state:'off';
   await sp(u,'/me/player/repeat?state='+encodeURIComponent(state)+dq,{method:'PUT'});
  }
  else return s.status(400).json({error:'Geçersiz oynatma komutu.'});
  playerCache.delete(u.id);devicesCache.delete(u.id);queueCache.delete(u.id);s.set('Cache-Control','no-store');s.json({ok:true,action});
 }catch(e){playerErr(s,e)}
}));
/* Spotify Library / Follow: /me/library and /me/library/contains endpoints (URI-based, max 40 URIs/req). */
const isValidSpotifyId=id=>/^[A-Za-z0-9]{10,30}$/.test(String(id||''));
async function spotifyLibraryModify(u,uris,save){
 const cleanUris=[...new Set((Array.isArray(uris)?uris:[]).map(x=>String(x||'').trim()).filter(Boolean))];
 if(!cleanUris.length)return 0;
 const method=save?'PUT':'DELETE';
 for(const batch of ch(cleanUris,40)){
  await sp(u,'/me/library?uris='+encodeURIComponent(batch.join(',')),{method});
 }
 return cleanUris.length;
}
app.get('/api/library/contains',need(async(q,s,u)=>{
 const ids=[...new Set(String(q.query.ids||'').split(',').map(x=>x.trim()).filter(isValidSpotifyId))].slice(0,40);
 if(!ids.length)return s.json({liked:[]});
 try{
  const uris=ids.map(id=>'spotify:track:'+id);
  const flags=await sp(u,'/me/library/contains?uris='+encodeURIComponent(uris.join(',')));
  const arr=Array.isArray(flags)?flags:[];
  s.set('Cache-Control','no-store');
  s.json({liked:ids.map((id,i)=>({id,saved:!!arr[i]}))});
 }catch(e){spotifyLibraryErr(s,e,'Beğenilen şarkı kontrolü')}
}));
app.put('/api/library/tracks',need(async(q,s,u)=>{
 const id=String(q.body?.id||'').trim();
 if(!isValidSpotifyId(id))return s.status(400).json({error:'Geçersiz şarkı.'});
 const saved=!!q.body?.saved;
 try{
  await spotifyLibraryModify(u,['spotify:track:'+id],saved);
  s.set('Cache-Control','no-store');s.json({ok:true,id,saved});
 }catch(e){spotifyLibraryErr(s,e,'Beğenilen şarkı güncelleme')}
}));
function normSavedTrackEntry(entry){
 const t=entry?.track||entry;
 if(!t||!isValidSpotifyId(t.id)||t.type==='episode')return null;
 const images=(t.album?.images||[]).filter(x=>x&&x.url);
 const image=(images.find(x=>x.width&&x.width<=320)||images[1]||images[0])?.url||'';
 const artistObjs=(t.artists||[]).filter(a=>a&&a.name);
 return{
  id:t.id,
  uri:t.uri||('spotify:track:'+t.id),
  name:t.name||'',
  artists:artistObjs.map(a=>a.name).join(', '),
  artistIds:artistObjs.map(a=>a.id).filter(Boolean),
  artistNames:artistObjs.map(a=>a.name),
  album:t.album?.name||'',
  albumId:t.album?.id||'',
  image,
  duration_ms:Number(t.duration_ms)||0,
  added_at:String(entry?.added_at||'')
 };
}
app.get('/api/library/tracks',need(async(q,s,u)=>{
 const limit=Math.min(50,Math.max(1,Math.floor(Number(q.query.limit)||50)));
 const offset=Math.max(0,Math.floor(Number(q.query.offset)||0));
 try{
  const scopeStr=String(cache.get(u.id)?.scope||(await getStoredSpotifyScope(u))||'').trim();
  if(scopeStr&&!scopeStr.split(/\s+/).includes('user-library-read')){
   const e=new Error('Beğenilen şarkılar için Spotify "user-library-read" izni gerekiyor. Lütfen Spotify bağlantını yenile.');
   e.status=403;e.spotifyBody='insufficient client scope: user-library-read';throw e;
  }
  const d=await sp(u,`/me/tracks?limit=${limit}&offset=${offset}`);
  const items=(Array.isArray(d?.items)?d.items:[]).map(normSavedTrackEntry).filter(Boolean);
  const total=Math.max(0,Number(d?.total)||0);
  const curOffset=Math.max(0,Number(d?.offset ?? offset)||0);
  const hasMore=Boolean(d?.next)||(curOffset+limit<total);
  s.set('Cache-Control','no-store');
  s.json({items,total,limit,offset:curOffset,nextOffset:hasMore?curOffset+limit:null,hasMore});
 }catch(e){spotifyLibraryErr(s,e,'Beğenilen şarkılar listeleme')}
}));
/* Controlled Spotify request queue + deduplication + TTL cache */
const trackMetaCache=new Map(),artistMetaCache=new Map(),artistTopTracksCache=new Map(),artistDetailCache=new Map(),albumDetailCache=new Map();
const inflightTrack=new Map(),inflightArtist=new Map(),inflightArtistTracks=new Map(),inflightArtistDetail=new Map(),inflightAlbumDetail=new Map();
const spMetaQueue=(()=>{let active=0;const q=[];const pump=()=>{while(active<3&&q.length){const job=q.shift();active++;job().finally(()=>{active--;pump()})}};return fn=>new Promise((ok,no)=>{q.push(()=>fn().then(ok,no));pump()})})();
async function spWithRetry(u,p,o={},maxRetries=2){
 for(let attempt=0;;attempt++){
  try{return await sp(u,p,o)}
  catch(e){
   if(e.status===429&&attempt<maxRetries){
    const wait=Math.min(30,Math.max(1,Number(e.retryAfter)||2))*1000;
    await sleep(wait);continue;
   }
   throw e;
  }
 }
}
function trimMap(m,max){if(m.size<=max)return;for(const k of m.keys()){m.delete(k);if(m.size<=Math.floor(max*0.85))break}}
function normTrackMeta(t){
 const images=(t.album?.images||[]).filter(x=>x&&x.url);
 const image=(images.find(x=>x.width&&x.width<=320)||images[1]||images[0])?.url||'';
 const bigImage=(images[0]||images[1])?.url||image;
 return{id:t.id,uri:t.uri||('spotify:track:'+t.id),name:t.name||'',artists:(t.artists||[]).map(a=>a.name).filter(Boolean).join(', '),artistList:(t.artists||[]).map(a=>({id:a.id||'',name:a.name||''})).filter(a=>a.name),album:t.album?.name||'',albumId:t.album?.id||'',release_date:t.album?.release_date||'',duration_ms:Number(t.duration_ms)||0,track_number:Number(t.track_number)||0,image,bigImage,url:t.external_urls?.spotify||'',isEpisode:t.type==='episode',missing:false};
}
function normArtistMeta(a){
 const images=(a.images||[]).filter(x=>x&&x.url);
 const image=(images.find(x=>x.width&&x.width<=320)||images[1]||images[0])?.url||'';
 return{id:a.id,name:a.name||'',image,missing:false};
}
async function lookupSingleTrack(u,id){
 const nowMs=Date.now(),cached=trackMetaCache.get(id);
 if(cached&&cached.exp>nowMs)return cached.val;
 if(inflightTrack.has(id))return inflightTrack.get(id);
 const p=spMetaQueue(async()=>{
  try{
   const t=await spWithRetry(u,`/tracks/${encodeURIComponent(id)}`);
   const val=t&&t.id?normTrackMeta(t):{id,missing:true,name:'',artists:'',album:'',image:''};
   trackMetaCache.set(id,{val,exp:Date.now()+24*36e5});
   trimMap(trackMetaCache,5000);
   return val;
  }catch(e){
   if(e.status===404){
    const val={id,missing:true,name:'',artists:'',album:'',image:''};
    trackMetaCache.set(id,{val,exp:Date.now()+6*36e5});
    return val;
   }
   if(cached)return cached.val;
   throw e;
  }
 }).finally(()=>inflightTrack.delete(id));
 inflightTrack.set(id,p);
 return p;
}
async function lookupSingleArtist(u,id){
 const nowMs=Date.now(),cached=artistMetaCache.get(id);
 if(cached&&cached.exp>nowMs)return cached.val;
 if(inflightArtist.has(id))return inflightArtist.get(id);
 const p=spMetaQueue(async()=>{
  try{
   const a=await spWithRetry(u,`/artists/${encodeURIComponent(id)}`);
   const val=a&&a.id?normArtistMeta(a):{id,missing:true,name:'',image:''};
   artistMetaCache.set(id,{val,exp:Date.now()+24*36e5});
   trimMap(artistMetaCache,1500);
   return val;
  }catch(e){
   if(e.status===404){
    const val={id,missing:true,name:'',image:''};
    artistMetaCache.set(id,{val,exp:Date.now()+6*36e5});
    return val;
   }
   if(cached)return cached.val;
   throw e;
  }
 }).finally(()=>inflightArtist.delete(id));
 inflightArtist.set(id,p);
 return p;
}
async function fetchArtistDiscoveryTracks(u,aid,artistName=''){
 const nowMs=Date.now(),cached=artistTopTracksCache.get(aid);
 if(cached&&cached.exp>nowMs)return cached.tracks;
 if(inflightArtistTracks.has(aid))return inflightArtistTracks.get(aid);
 const p=spMetaQueue(async()=>{
  const out=[],seen=new Set();
  const pushTrack=(t,alb)=>{
   if(!t||!isValidSpotifyId(t.id)||t.type==='episode'||seen.has(t.id))return;
   seen.add(t.id);
   const imgs=(alb?.images||t.album?.images||[]).filter(x=>x&&x.url);
   const image=(imgs.find(x=>x.width&&x.width<=320)||imgs[1]||imgs[0])?.url||'';
   const artists=(t.artists||[]).filter(Boolean);
   out.push({
    id:t.id,uri:t.uri||('spotify:track:'+t.id),name:t.name||'',
    artists:artists.map(a=>a.name).filter(Boolean).join(', '),
    artistIds:artists.map(a=>a.id).filter(Boolean),
    artistNames:artists.map(a=>a.name).filter(Boolean),
    album:alb?.name||t.album?.name||'',albumId:alb?.id||t.album?.id||'',
    image,duration_ms:Number(t.duration_ms)||0,added_at:'',source:'artist_album'
   });
  };
  try{
   const albs=await spWithRetry(u,`/artists/${encodeURIComponent(aid)}/albums?include_groups=album,single&limit=5`);
   const albItems=(Array.isArray(albs?.items)?albs.items:[]).slice(0,3);
   for(const alb of albItems){
    if(!alb?.id)continue;
    const tr=await spWithRetry(u,`/albums/${encodeURIComponent(alb.id)}/tracks?limit=50`).catch(()=>null);
    for(const t of(Array.isArray(tr?.items)?tr.items:[]))pushTrack(t,alb);
    if(out.length>=35)break;
   }
   if(!out.length&&artistName){
    const qStr=encodeURIComponent(`artist:"${artistName}"`);
    const sr=await spWithRetry(u,`/search?q=${qStr}&type=track&limit=10`).catch(()=>null);
    for(const t of(Array.isArray(sr?.tracks?.items)?sr.tracks.items:[]))pushTrack(t,null);
   }
   if(out.length){
    artistTopTracksCache.set(aid,{tracks:out,exp:Date.now()+12*36e5});
    trimMap(artistTopTracksCache,500);
   }
   return out.length?out:(cached?.tracks||[]);
  }catch(e){
   if(cached?.tracks)return cached.tracks;
   throw e;
  }
 }).finally(()=>inflightArtistTracks.delete(aid));
 inflightArtistTracks.set(aid,p);
 return p;
}
app.post('/api/discovery/artist-tracks',need(async(q,s,u)=>{
 const ids=[...new Set((Array.isArray(q.body?.artistIds)?q.body.artistIds:[]).map(x=>String(x||'').trim()).filter(isValidSpotifyId))].slice(0,5);
 const nameMap=q.body?.artistNames&&typeof q.body.artistNames==='object'?q.body.artistNames:{};
 if(!ids.length)return s.json({tracks:[]});
 const out=[],seen=new Set();
 for(const aid of ids){
  try{
   const list=await fetchArtistDiscoveryTracks(u,aid,String(nameMap[aid]||''));
   for(const t of list){if(!seen.has(t.id)){seen.add(t.id);out.push(t)}}
  }catch(e){
   if(e.status===429)break;
  }
 }
 s.set('Cache-Control','private, max-age=1800');
 s.json({tracks:out});
}));
/* Track & artist metadata lookup with single-item queue/cache; client caches results in IndexedDB. */
app.post('/api/tracks/lookup',need(async(q,s,u)=>{
 const ids=[...new Set((Array.isArray(q.body?.ids)?q.body.ids:[]).map(x=>String(x||'').trim()).filter(x=>/^[A-Za-z0-9]{10,30}$/.test(x)))].slice(0,50);
 if(!ids.length)return s.json({tracks:[]});
 try{
  const tracks=[];
  for(const id of ids){
   try{tracks.push(await lookupSingleTrack(u,id))}
   catch(e){
    if(e.status===429)throw e;
    tracks.push({id,missing:true,name:'',artists:'',album:'',image:''});
   }
  }
  s.set('Cache-Control','private, max-age=300');s.json({tracks});
 }catch(e){
  if(e.status===429)return s.status(429).json({error:'Spotify istek sınırına ulaşıldı. Kısa bir süre sonra dene.',retryAfter:e.retryAfter||1});
  return playerErr(s,e);
 }
}));
app.post('/api/artists/lookup',need(async(q,s,u)=>{
 const ids=[...new Set((Array.isArray(q.body?.ids)?q.body.ids:[]).map(x=>String(x||'').trim()).filter(x=>/^[A-Za-z0-9]{10,30}$/.test(x)))].slice(0,50);
 if(!ids.length)return s.json({artists:[]});
 try{
  const artists=[];
  for(const id of ids){
   try{artists.push(await lookupSingleArtist(u,id))}
   catch(e){
    if(e.status===429)throw e;
    artists.push({id,missing:true,name:'',image:''});
   }
  }
  s.set('Cache-Control','private, max-age=300');s.json({artists});
 }catch(e){
  if(e.status===429)return s.status(429).json({error:'Spotify istek sınırına ulaşıldı. Kısa bir süre sonra dene.',retryAfter:e.retryAfter||1});
  return playerErr(s,e);
 }
}));
async function fetchArtistDetail(u,aid){
 const nowMs=Date.now(),cached=artistDetailCache.get(aid);
 if(cached&&cached.exp>nowMs)return cached.val;
 if(inflightArtistDetail.has(aid))return inflightArtistDetail.get(aid);
 const p=(async()=>{
  const a=await spMetaQueue(()=>spWithRetry(u,`/artists/${encodeURIComponent(aid)}`));
  if(!a||!a.id)throw Object.assign(new Error('Sanatçı bulunamadı.'),{status:404});
  const aImgs=(a.images||[]).filter(x=>x&&x.url);
  const artist={
   id:a.id,name:a.name||'Bilinmeyen sanatçı',
   image:(aImgs[0]||aImgs[1])?.url||'',
   thumb:(aImgs.find(x=>x.width&&x.width<=320)||aImgs[1]||aImgs[0])?.url||'',
   url:a.external_urls?.spotify||`https://open.spotify.com/artist/${a.id}`,
   genres:Array.isArray(a.genres)?a.genres.slice(0,4):[],
   followers:Number.isFinite(Number(a.followers?.total))?Number(a.followers.total):null
  };
  const [albsRes,tracks]=await Promise.all([
   spMetaQueue(()=>spWithRetry(u,`/artists/${encodeURIComponent(aid)}/albums?include_groups=album,single&limit=20`)).catch(()=>null),
   fetchArtistDiscoveryTracks(u,aid,artist.name).catch(()=>[])
  ]);
  const seenAlb=new Set();
  const albums=(Array.isArray(albsRes?.items)?albsRes.items:[]).filter(alb=>{
   if(!alb?.id||seenAlb.has(alb.id))return false;
   seenAlb.add(alb.id);return true;
  }).map(alb=>{
   const imgs=(alb.images||[]).filter(x=>x&&x.url);
   return{
    id:alb.id,name:alb.name||'Albüm',
    image:(imgs.find(x=>x.width&&x.width<=320)||imgs[1]||imgs[0])?.url||'',
    bigImage:(imgs[0]||imgs[1])?.url||'',
    release_date:alb.release_date||'',
    total_tracks:Number(alb.total_tracks)||0,
    album_type:alb.album_type||'album',
    url:alb.external_urls?.spotify||`https://open.spotify.com/album/${alb.id}`
   };
  });
  const val={artist,albums,tracks:Array.isArray(tracks)?tracks.slice(0,25):[]};
  artistDetailCache.set(aid,{val,exp:Date.now()+15*60*1000});
  trimMap(artistDetailCache,300);
  return val;
 })().finally(()=>inflightArtistDetail.delete(aid));
 inflightArtistDetail.set(aid,p);
 return p;
}
async function fetchAlbumDetail(u,albid){
 const nowMs=Date.now(),cached=albumDetailCache.get(albid);
 if(cached&&cached.exp>nowMs)return cached.val;
 if(inflightAlbumDetail.has(albid))return inflightAlbumDetail.get(albid);
 const p=(async()=>{
  const alb=await spMetaQueue(()=>spWithRetry(u,`/albums/${encodeURIComponent(albid)}`));
  if(!alb||!alb.id)throw Object.assign(new Error('Albüm bulunamadı.'),{status:404});
  const imgs=(alb.images||[]).filter(x=>x&&x.url);
  const image=(imgs[0]||imgs[1])?.url||'';
  const thumb=(imgs.find(x=>x.width&&x.width<=320)||imgs[1]||imgs[0])?.url||image;
  const artistList=(alb.artists||[]).map(a=>({id:a.id||'',name:a.name||''})).filter(a=>a.name);
  let rawTracks=Array.isArray(alb.tracks?.items)?alb.tracks.items.slice():[];
  if(alb.tracks?.next&&rawTracks.length<100){
   const more=await spMetaQueue(()=>spWithRetry(u,`/albums/${encodeURIComponent(albid)}/tracks?limit=50&offset=${rawTracks.length}`)).catch(()=>null);
   if(Array.isArray(more?.items))rawTracks=rawTracks.concat(more.items);
  }
  const tracks=rawTracks.filter(t=>t&&t.id).map((t,idx)=>({
   id:t.id,uri:t.uri||('spotify:track:'+t.id),name:t.name||'Bilinmeyen parça',
   track_number:Number(t.track_number)||idx+1,disc_number:Number(t.disc_number)||1,
   duration_ms:Number(t.duration_ms)||0,
   artists:(t.artists||[]).map(a=>a.name).filter(Boolean).join(', '),
   artistList:(t.artists||[]).map(a=>({id:a.id||'',name:a.name||''})).filter(a=>a.name),
   album:alb.name||'',albumId:alb.id,image:thumb,
   url:t.external_urls?.spotify||`https://open.spotify.com/track/${t.id}`
  }));
  const val={
   id:alb.id,uri:alb.uri||('spotify:album:'+alb.id),name:alb.name||'Bilinmeyen albüm',
   image,thumb,release_date:alb.release_date||'',total_tracks:Number(alb.total_tracks)||tracks.length,
   album_type:alb.album_type||'album',label:alb.label||'',
   artists:artistList.map(a=>a.name).join(', '),artistList,
   url:alb.external_urls?.spotify||`https://open.spotify.com/album/${alb.id}`,
   tracks
  };
  albumDetailCache.set(albid,{val,exp:Date.now()+15*60*1000});
  trimMap(albumDetailCache,300);
  return val;
 })().finally(()=>inflightAlbumDetail.delete(albid));
 inflightAlbumDetail.set(albid,p);
 return p;
}
app.get('/api/artist/:id',need(async(q,s,u)=>{
 const id=String(q.params.id||'').trim();
 if(!isValidSpotifyId(id))return s.status(400).json({error:'Geçersiz sanatçı kimliği.'});
 try{s.set('Cache-Control','private, max-age=300');s.json(await fetchArtistDetail(u,id))}
 catch(e){if(e.status===429)return s.status(429).json({error:'Spotify istek sınırına ulaşıldı. Kısa bir süre sonra dene.',retryAfter:e.retryAfter||1});playerErr(s,e)}
}));
app.get('/api/album/:id',need(async(q,s,u)=>{
 const id=String(q.params.id||'').trim();
 if(!isValidSpotifyId(id))return s.status(400).json({error:'Geçersiz albüm kimliği.'});
 try{s.set('Cache-Control','private, max-age=300');s.json({album:await fetchAlbumDetail(u,id)})}
 catch(e){if(e.status===429)return s.status(429).json({error:'Spotify istek sınırına ulaşıldı. Kısa bir süre sonra dene.',retryAfter:e.retryAfter||1});playerErr(s,e)}
}));
app.get('/api/track/:id',need(async(q,s,u)=>{
 const id=String(q.params.id||'').trim();
 if(!isValidSpotifyId(id))return s.status(400).json({error:'Geçersiz şarkı kimliği.'});
 try{
  const t=await lookupSingleTrack(u,id);
  if(!t||t.missing)return s.status(404).json({error:'Şarkı bulunamadı.'});
  s.set('Cache-Control','private, max-age=300');s.json({track:t});
 }catch(e){if(e.status===429)return s.status(429).json({error:'Spotify istek sınırına ulaşıldı. Kısa bir süre sonra dene.',retryAfter:e.retryAfter||1});playerErr(s,e)}
}));
// Synced lyrics: try direct match first, fall back to LRCLIB search.
const lyricNorm=v=>String(v||'').normalize('NFKD').replace(/[\u0300-\u036f]/g,'').toLocaleLowerCase('en').replace(/[^a-z0-9]+/g,' ').trim();
async function lrclibJson(path){
 const controller=new AbortController(),timeout=setTimeout(()=>controller.abort(),9000);
 try{const r=await fetch('https://lrclib.net'+path,{headers:{'User-Agent':'MusicPlus/1.3 (open-source Spotify listening analytics)'},signal:controller.signal});
  if(r.status===404)return null;if(!r.ok)throw new Error('LRCLIB HTTP '+r.status);return await r.json();
 }finally{clearTimeout(timeout)}
}
app.get('/api/lyrics',need(async(q,s)=>{
 const track=String(q.query.track||'').trim().slice(0,240),artist=String(q.query.artist||'').trim().slice(0,240);
 const album=String(q.query.album||'').trim().slice(0,240),duration=Math.max(0,Math.min(86400,Number(q.query.duration)||0));
 if(!track||!artist)return s.status(400).json({error:'Şarkı ve sanatçı bilgisi gerekli.'});
 const key=[track.toLowerCase(),artist.toLowerCase(),album.toLowerCase(),Math.round(duration)].join('|');
 const cached=lyricsCache.get(key);if(cached&&cached.exp>Date.now())return s.json(cached.data);
 try{
  if(lyricsInflight.has(key))return s.json(await lyricsInflight.get(key));
  const job=(async()=>{
   let found=null;
   // Try /api/get for exact match; fallback to search if album/duration differ.
   const direct=new URLSearchParams({track_name:track,artist_name:artist});
   if(album)direct.set('album_name',album);if(duration)direct.set('duration',String(Math.round(duration/1000)));
   found=await lrclibJson('/api/get?'+direct.toString());
   if(!found?.syncedLyrics){
    // LRCLIB search tolerates minor album/title metadata variations.
    const search=new URLSearchParams({q:[track,artist].filter(Boolean).join(' ')});
    const results=await lrclibJson('/api/search?'+search.toString());
    if(Array.isArray(results)){
     const wantedTrack=lyricNorm(track),wantedArtists=artist.split(/[,;&]/).map(lyricNorm).filter(Boolean);
     const hasText=x=>(typeof x.syncedLyrics==='string'&&x.syncedLyrics.trim())||(typeof x.plainLyrics==='string'&&x.plainLyrics.trim());
     const candidates=results.filter(hasText);
     const score=x=>{const t=lyricNorm(x.trackName),ar=lyricNorm(x.artistName),al=lyricNorm(x.albumName);let n=0;
       if(t===wantedTrack)n+=12;else if(t.includes(wantedTrack)||wantedTrack.includes(t))n+=6;
       if(wantedArtists.some(v=>ar===v||ar.includes(v)||v.includes(ar)))n+=8;
       if(album&&al===lyricNorm(album))n+=3;
       if(duration&&Number(x.duration)>0){const diff=Math.abs(Number(x.duration)-duration/1000);n+=diff<=3?4:diff<=8?2:diff<=20?0:-5;}
       if(typeof x.syncedLyrics==='string'&&x.syncedLyrics.trim())n+=5;
       return n;};
     candidates.sort((a,b)=>score(b)-score(a));
     if(candidates.length&&score(candidates[0])>=12){
      if(!found?.plainLyrics||(typeof candidates[0].syncedLyrics==='string'&&candidates[0].syncedLyrics.trim()))found=candidates[0];
     }
    }
   }
   const rawSynced=typeof found?.syncedLyrics==='string'?found.syncedLyrics:'';
   const rawPlain=typeof found?.plainLyrics==='string'?found.plainLyrics:'';
   const data={syncedLyrics:rawSynced&&rawSynced.length<=100000?rawSynced:null,plainLyrics:rawPlain&&rawPlain.length<=100000?rawPlain:null};
   const hasAny=!!(data.syncedLyrics||data.plainLyrics);
   lyricsCache.set(key,{data,exp:Date.now()+(hasAny?6*3600*1000:10*60*1000)});
   if(lyricsCache.size>300)lyricsCache.delete(lyricsCache.keys().next().value);
   return data;
  })().finally(()=>{if(lyricsInflight.get(key)===job)lyricsInflight.delete(key)});
  lyricsInflight.set(key,job);
  return s.json(await job);
 }catch(e){noteErr('LRCLIB söz arama',e);return s.status(502).json({error:'Şarkı sözleri şu anda alınamadı.'})}
}));
// Rate-limit playback commands per user to prevent burst requests to Spotify.
const playerControlAt=new Map(),PLAYER_CONTROL_GAP=850;
const PLAYER_ACTIONS={play:{method:'PUT',path:'/me/player/play'},pause:{method:'PUT',path:'/me/player/pause'},next:{method:'POST',path:'/me/player/next'},previous:{method:'POST',path:'/me/player/previous'}};
app.post('/api/playing/control',need(async(q,s,u)=>{
 const action=String(q.body?.action||''),cfg=PLAYER_ACTIONS[action];if(!cfg)return s.status(400).json({error:'Geçersiz oynatma komutu.'});
 const elapsed=Date.now()-(playerControlAt.get(u.id)||0);if(elapsed<PLAYER_CONTROL_GAP)return s.status(429).json({error:'Biraz bekle, kontrol hazır oluyor.',retryAfter:1});
 playerControlAt.set(u.id,Date.now());
 try{await sp(u,cfg.path,{method:cfg.method});s.set('Cache-Control','no-store');return s.json({ok:true,action})}
 catch(e){if(e.status===429)return s.status(429).json({error:'Spotify kısa süreli istek sınırına ulaştı.',retryAfter:e.retryAfter||1});
  if(e.status===403){const scope=/insufficient.client.scope|scope/i.test(String(e.spotifyBody||''));return s.status(403).json({error:scope?'Oynatma kontrolü için Spotify izni gerekli. Spotify bağlantısını yenile.':'Spotify bu oynatma komutuna izin vermedi. Hesabın Premium olduğundan ve bir cihazda Spotify açık olduğundan emin ol.',reauthorize:scope})}
  if(e.status===404)return s.status(404).json({error:'Aktif Spotify cihazı bulunamadı. Önce Spotify uygulamasında bir parça başlat.'});
  return s.status(e.status||500).json({error:e.message||'Spotify komutu uygulanamadı.'})}
}));
// Weekly leaderboard: returns display name and aggregate metrics only; never shares listening details.
const weekStartDate=()=>{const d=new Date(now().d+'T00:00:00Z'),offset=(d.getUTCDay()+6)%7;d.setUTCDate(d.getUTCDate()-offset);return d.toISOString().slice(0,10)};
app.get('/api/leaderboard',need(async(q,s,u,us)=>{
 const start=weekStartDate();
 if(!SHEETS_CONFIGURED||sheetsState.status==='error'||us.length<=1)return s.json({weekStart:start,multiUser:false,local:!SHEETS_CONFIGURED||sheetsState.status==='error',entries:[]});
 const sorted=us.slice().sort((a,b)=>String(a.id).localeCompare(String(b.id),undefined,{numeric:true}));
 const rows=await Promise.all(sorted.map(async(x,i)=>{const data=await read(`User${x.id}_Detailed`,true);let ms=0,plays=0;
  for(const r of data){if(r[0]&&loc(r[0]).slice(0,10)>=start){plays++;ms+=Math.max(0,Number(r[5])||0)}}
  return{name:String(x.name||'').trim()||`Kullanıcı ${i+1}`,ms,plays};}));
 rows.sort((a,b)=>b.ms-a.ms||b.plays-a.plays);
 s.json({weekStart:start,multiUser:true,entries:rows.map((r,i)=>({rank:i+1,...r}))});
}));
app.get('/api/stats',need(async(q,s,u)=>s.json(await stats(u,+q.query.year||now().y))));
app.get('/api/recent',need(async(q,s,u)=>{const cut=Date.now()-72*36e5;
 s.json((await read('NewListening')).filter(r=>r[0]===u.id&&+new Date(r[1])>cut).reverse().slice(0,50).map(r=>({at:r[1],name:r[3],artists:(r[4]||'').replace(/\|/g,', ')})))}));
/* Sheets main data: client sends current row count (n) and last timestamp (last);
   returns incremental rows if aligned, or full dataset on mismatch/import/year rollover.
   Summary table is verified via fingerprint (sfp). */
const fp=a=>a.length+':'+a.reduce((x,v)=>x+(+v||0),0);
app.get('/api/data',need(async(q,s,u)=>{
 const Y=now().y;
 if(!SHEETS_CONFIGURED||String(u.id).startsWith('sp:'))return s.json({local:true,y:Y,sheetsStatus:sheetsState.status});
 try{
  const n=+q.query.n||0,dn=`User${u.id}_Detailed`,sn=`User${u.id}_Summary`;await ensure(dn);await ensure(sn);
  if(n>0&&+q.query.y===Y){
   // Clamp incremental read ranges to actual grid dimensions.
   // Open-ended ranges could otherwise exceed shrunk grid bounds.
   const[dg,sg]=await Promise.all([gridInfo(dn),gridInfo(sn)]),ranges=[];let di=-1,si=-1;
   if(n+1<=dg.rows&&dg.cols>=6){di=ranges.length;ranges.push(`${dn}!A${n+1}:F${dg.rows}`)}
   if(sg.rows>=2&&sg.cols>=6){si=ranges.length;ranges.push(`${sn}!F2:F${sg.rows}`)}
   const vr=ranges.length?(await gx(()=>sh.spreadsheets.values.batchGet({spreadsheetId:SID,ranges}))).data.valueRanges:[];
   const dv=di>=0?(vr[di].values||[]):[],sv=si>=0?(vr[si].values||[]):[],sfp=fp(sv.map(x=>x[0]));
   if(dv.length&&dv[0][0]===q.query.last){const out={full:false,y:Y,sfp,rows:dv.slice(1)};if(q.query.sfp!==sfp)out.summary=await read(sn,true);return s.json(out)}}
  const rows=await read(dn,true),summary=await read(sn,true);
  return s.json({full:true,y:Y,sfp:fp(summary.map(x=>x[5])),rows,summary});
 }catch(e){
  noteSheetsErr(e);
  return s.json({local:true,y:Y,sheetsStatus:sheetsState.status,error:sheetsState.error});
 }
}));
app.post('/api/sync/me',need(async(q,s,u)=>{
 const localPull=async()=>{
  const after=Math.max(Number(q.body?.after)||0,u.last||0);
  const d=await sp(u,'/me/player/recently-played?limit=50'+(after?'&after='+after:''));
  const it=(d.items||[]).filter(i=>i.track&&i.track.id).reverse();
  const rows=it.map(i=>[i.played_at,i.track.id,i.track.name,i.track.artists.map(a=>a.id).join('|'),i.track.artists.map(a=>a.name).join('|'),i.track.duration_ms]);
  if(it.length){u.last=Math.max(...it.map(i=>+new Date(i.played_at)));}
  return{local:true,sheetsStatus:sheetsState.status,added:rows.length,rows,last:u.last||after};
 };
 if(!SHEETS_CONFIGURED||String(u.id).startsWith('sp:'))return s.json(await localPull());
 try{return s.json({added:await syncMe(u.id),sheetsStatus:sheetsState.status})}
 catch(e){if(e.code==='SHEETS_UNCONFIGURED'||/spreadsheet|sheets|invalid_grant|ENOTFOUND|ECONNRESET|ETIMEDOUT/i.test(String(e.message))){noteSheetsErr(e);return s.json(await localPull())}throw e}
}));
app.get('/api/cron',wrap(async(q,s)=>{if(q.query.key!==E.CRON_KEY)return s.sendStatus(403);s.json(await syncAll())}));

/* Settings + Push */
app.get('/api/settings',need(async(q,s,u)=>{
 if(!SHEETS_CONFIGURED||String(u.id).startsWith('sp:'))return s.json({local:true,prefs:{...DEF}});
 try{return s.json({prefs:await prefsOf(u.id)})}catch(e){noteSheetsErr(e);return s.json({local:true,prefs:{...DEF}})}
}));
app.post('/api/settings',need(async(q,s,u)=>{
 if(!SHEETS_CONFIGURED||String(u.id).startsWith('sp:'))return s.json({local:true,savedRemote:false,...DEF,...clean(q.body||{})});
 try{return s.json(await lock2(async()=>{const p={...await prefsOf(u.id),...clean(q.body||{})};await savePrefs(u.id,p);return p}))}
 catch(e){noteSheetsErr(e);return s.json({local:true,savedRemote:false,...DEF,...clean(q.body||{})})}
}));
app.get('/api/push/key',need(async(q,s)=>s.json({key:await vapid()})));
app.post('/api/push/subscribe',need(async(q,s,u)=>{const b=q.body?.sub,ep=b?.endpoint,k=b?.keys;
 if(!/^https:\/\//.test(ep||'')||!k?.p256dh||!k?.auth)return s.status(400).json({error:'geçersiz abonelik'});
 await lock2(async()=>{const rows=(await read('PushSubs',true)).filter(r=>r[1]!==ep);rows.push([u.id,ep,k.p256dh,k.auth,new Date().toISOString(),String(q.body.ua||'').slice(0,80)]);
  const mine=rows.filter(r=>r[0]===u.id);await write('PushSubs',rows.filter(r=>r[0]!==u.id||mine.slice(-5).includes(r)))}); // Max 5 devices per user
 s.json({ok:true})}));
app.post('/api/push/unsubscribe',need(async(q,s,u)=>{await lock2(async()=>write('PushSubs',(await read('PushSubs',true)).filter(r=>!(r[0]===u.id&&r[1]===q.body?.endpoint))));s.json({ok:true})}));
app.post('/api/push/test',need(async(q,s,u)=>s.json(await pushTo(u.id,{title:'MusicPlus',body:'Bildirimler çalışıyor ✓',url:'/#settings',tag:'test'}))));

/* Import: Spotify "Extended streaming history" (.json) and "Account data" (StreamingHistory) */
app.post('/api/import',need(async(q,s,u)=>{
 const b=q.body||{},dry=!!b.dry,DT=Array.isArray(b.detailed)?b.detailed:[],SM=Array.isArray(b.summary)?b.summary:[];
 if(DT.length+SM.length>800000)return s.status(413).json({error:'dosya çok büyük'});
 s.json(await lock(async()=>{
  const Y=now().y,dn=`User${u.id}_Detailed`,sn=`User${u.id}_Summary`;
  const ex=await read(dn,true),sm=await read(sn,true),R=resolver(ex,sm);
  const seen=new Map();for(const r of ex){const a=seen.get(r[1])||[];a.push(Math.round(Date.parse(r[0])/1000));seen.set(r[1],a)}
  const add=[];let dupes=0,bad=0;
  for(const x of DT){const t=Date.parse(x[0]),ms=+x[4];if(!isFinite(t)||!isFinite(ms)||!x[2]){bad++;continue}
   const iso=new Date(t).toISOString();if(+loc(iso).slice(0,4)!==Y){bad++;continue}
   const{tid,aid,an}=R(x[1],x[2],x[3]),sec=Math.round(t/1000),a=seen.get(tid)||[];
   if(a.some(v=>Math.abs(v-sec)<=DEDUPE)){dupes++;continue} // Same track and timestamp: already recorded
   a.push(sec);seen.set(tid,a);add.push([iso,tid,clip(x[2]),aid,clip(an),Math.round(ms)])}
  const agg=new Map();
  for(const x of SM){const y=+x[0],pl=+x[4],ms=+x[5];if(!(y>=Y-KEEP&&y<Y)||!x[2]||!(pl>0)){bad++;continue}
   const{tid,aid,an}=R(x[1],x[2],x[3]),k=y+'|'+tid,e=agg.get(k)||[y,tid,clip(x[2]),aid,clip(an),0,0];e[5]+=pl;e[6]+=ms||0;agg.set(k,e)}
  const yrs=new Map();for(const e of agg.values()){if(!yrs.has(e[0]))yrs.set(e[0],[]);yrs.get(e[0]).push(e)}
  let outSm=sm;const years=[];
  for(const[y,rows]of[...yrs].sort((a,b)=>b[0]-a[0])){ // Past year: keep whichever dataset has more plays
   const ip=rows.reduce((a,r)=>a+r[5],0),old=outSm.filter(r=>+r[0]===y),ep=old.reduce((a,r)=>a+(+r[5]||0),0);
   const action=!old.length?'add':ip>ep?'replace':'skip';
   if(action!=='skip')outSm=[...outSm.filter(r=>+r[0]!==y),...rows];
   years.push({y,plays:ip,existing:ep,action})}
  if(!dry){
   if(add.length)await replaceRows(dn,[...ex.map(r=>r.map((v,i)=>i===5?+v:v)),...add].sort((a,b)=>a[0]<b[0]?-1:a[0]>b[0]?1:0));
   if(outSm!==sm)await write(sn,outSm.map(r=>r.map((v,i)=>i===0||i>4?+v:v)))}
  return{ok:true,dry,added:add.length,dupes,bad,years}}))}));

/* JSON backup: owner's rows only. Tokens and refresh secrets are never exported. */
app.get('/api/export',need(async(q,s,u)=>{
 const detailed=await read(`User${u.id}_Detailed`,true),summary=await read(`User${u.id}_Summary`,true),settings=await prefsOf(u.id);
 const backup={app:'MusicPlus',schema:'musicplus.backup',version:1,exportedAt:new Date().toISOString(),
  user:{id:u.id,name:u.name,spotify:u.spotify},settings,
  detailed:detailed.map(r=>[r[0],r[1],r[2],r[3],r[4],Math.max(0,Number(r[5])||0)]),
  summary:summary.map(r=>[+r[0],r[1],r[2],r[3],r[4],Math.max(0,Number(r[5])||0),Math.max(0,Number(r[6])||0)])};
 s.set('Cache-Control','no-store');s.set('Content-Disposition',`attachment; filename="musicplus-backup-${now().d}.json"`);s.json(backup)}));
app.post('/api/backup/import',need(async(q,s,u)=>{
 const b=q.body||{},bk=b.backup,dry=!!b.dry,restoreSettings=!!b.restoreSettings;
 if(!bk||bk.schema!=='musicplus.backup'||bk.version!==1)return s.status(400).json({error:'Geçersiz MusicPlus yedek dosyası.'});
 if(bk.user?.id!=null&&String(bk.user.id)!==String(u.id))return s.status(403).json({error:'Bu yedek başka bir kullanıcıya ait.'});
 const DT=Array.isArray(bk.detailed)?bk.detailed:[],SM=Array.isArray(bk.summary)?bk.summary:[];
 if(DT.length+SM.length>800000)return s.status(413).json({error:'Yedek dosyası çok büyük.'});
 const txt=v=>String(v??'').slice(0,300);
 s.json(await lock(async()=>{
  const Y=now().y,dn=`User${u.id}_Detailed`,sn=`User${u.id}_Summary`;
  const ex=await read(dn,true),sm=await read(sn,true);
  const seen=new Map();for(const r of ex){const a=seen.get(r[1])||[];a.push(Math.round(Date.parse(r[0])/1000));seen.set(r[1],a)}
  const add=[];let dupes=0,bad=0,folded=0;
  const byYear=new Map(),bump=(y,tid,name,artists,album,plays,ms)=>{
   const key=y+'|'+String(tid),e=byYear.get(key)||[y,String(tid),txt(name),txt(artists),txt(album),0,0];
   e[5]+=plays;e[6]+=Math.max(0,ms||0);byYear.set(key,e)};
  for(const x of DT){
   if(!Array.isArray(x)||x.length<6||!x[1]||!x[2]){bad++;continue}
   const t=Date.parse(x[0]),ms=Number(x[5]);if(!isFinite(t)||!isFinite(ms)){bad++;continue}
   const iso=new Date(t).toISOString(),y=+loc(iso).slice(0,4),tid=String(x[1]);
   if(y===Y){
    const sec=Math.round(t/1000),a=seen.get(tid)||[];
    if(a.some(v=>Math.abs(v-sec)<=DEDUPE)){dupes++;continue}
    a.push(sec);seen.set(tid,a);add.push([iso,tid,txt(x[2]),txt(x[3]),txt(x[4]),Math.round(ms)]);
   }else if(y>=Y-KEEP&&y<Y){
    // Fold prior-year detailed records into yearly summary instead of discarding.
    bump(y,tid,x[2],x[3],x[4],1,ms);folded++;
   }else bad++;
  }
  for(const x of SM){
   if(!Array.isArray(x)||x.length<7){bad++;continue}
   const y=+x[0],plays=+x[5],ms=+x[6];if(!(y>=Y-KEEP&&y<Y)||!x[1]||!x[2]||!(plays>0)){bad++;continue}
   bump(y,x[1],x[2],x[3],x[4],plays,ms);
  }
  const years=[];let outSm=sm;
  const yearKeys=[...new Set([...byYear.values()].map(r=>r[0]))].sort((a,b)=>b-a);
  for(const y of yearKeys){
   const rows=[...byYear.values()].filter(r=>r[0]===y),ip=rows.reduce((a,r)=>a+r[5],0),old=sm.filter(r=>+r[0]===y),ep=old.reduce((a,r)=>a+(+r[5]||0),0);
   const action=!old.length?'add':ip>ep?'replace':'skip';if(action!=='skip')outSm=[...outSm.filter(r=>+r[0]!==y),...rows];
   years.push({y,plays:ip,existing:ep,action});
  }
  if(!dry){
   if(add.length)await replaceRows(dn,[...ex.map(r=>r.map((v,i)=>i===5?+v:v)),...add].sort((a,b)=>a[0]<b[0]?-1:a[0]>b[0]?1:0));
   if(outSm!==sm)await write(sn,outSm.map(r=>r.map((v,i)=>i===0||i>4?+v:v)));
   if(restoreSettings&&bk.settings&&typeof bk.settings==='object'){const p={...await prefsOf(u.id),...clean(bk.settings)};await savePrefs(u.id,p)}
  }
  return{ok:true,dry,added:add.length,dupes,bad,folded,years,settings:restoreSettings};
 }))}));

/* Playlists — Spotify API: POST /me/playlists and /playlists/{id}/items */
app.get('/api/playlists',need(async(q,s,u)=>{
 const force=q.query.refresh==='1',cached=playlistCache.get(u.id);
 if(!force&&cached&&Date.now()-cached.t<120000)return s.json(cached.data);
 try{
  // Populate missing spotify_id on legacy Secrets rows before owner filtering.
  //
  await ensureSpotifyIdentity(u);
  const d=await sp(u,'/me/playlists?limit=50'),l=(d.items||[]).filter(p=>p&&(p.owner?.id===u.spotify||p.collaborative))
   .map(p=>({id:p.id,name:p.name,tracks:p.tracks?.total??p.items?.total??0,image:p.images?.[0]?.url||null}));
  if(SHEETS_CONFIGURED&&!String(u.id).startsWith('sp:')){
   try{const rest=(await read('Playlists',true)).filter(r=>r[0]!==u.id);await write('Playlists',[...rest,...l.map(p=>[u.id,p.id,p.name,p.tracks,new Date().toISOString()])])}catch(se){noteErr('playlists cache',se)}
  }
  playlistCache.set(u.id,{t:Date.now(),data:l});s.json(l);
 }catch(e){
  if(e.status===401)throw e;
  // Fall back to cached playlist metadata when Spotify is unreachable.
  if(SHEETS_CONFIGURED&&!String(u.id).startsWith('sp:')){
   try{const stale=(await read('Playlists',true)).filter(r=>r[0]===u.id).map(r=>({id:r[1],name:r[2],tracks:+r[3]||0,image:null,stale:true}));if(stale.length)return s.json(stale)}catch{}
  }
  throw e;
 }
}));
function splitPipe(v){return String(v||'').split('|').map(x=>x.trim()).filter(Boolean)}
function aggregateListening(details,summaries){
 const tracks=new Map();
 const add=(r,plays,playedAt)=>{const id=String(r[1]||'').trim();if(!/^[A-Za-z0-9]{10,30}$/.test(id))return;
  let t=tracks.get(id);if(!t){t={id,name:String(r[2]||'Bilinmeyen şarkı'),artistIds:new Set(),artistNames:new Map(),plays:0,lastAt:0};tracks.set(id,t)}
  t.plays+=Math.max(0,Number(plays)||0);const ids=splitPipe(r[3]),names=splitPipe(r[4]);
  ids.forEach((aid,i)=>{t.artistIds.add(aid);if(names[i]&&!t.artistNames.has(aid))t.artistNames.set(aid,names[i])});
  const ts=playedAt?Date.parse(playedAt):0;if(Number.isFinite(ts))t.lastAt=Math.max(t.lastAt,ts);
 };
 details.forEach(r=>add(r,1,r[0]));summaries.forEach(r=>add(r,Number(r[5])||0,null));
 const artists=new Map();for(const t of tracks.values())for(const id of t.artistIds){let a=artists.get(id);if(!a){a={id,name:t.artistNames.get(id)||'Bilinmeyen sanatçı',plays:0};artists.set(id,a)}a.plays+=t.plays}
 return{tracks:[...tracks.values()],artists:[...artists.values()]};
}
app.post('/api/playlists/create',need(async(q,s,u)=>{
 const type=String(q.body?.type||''),count=Number(q.body?.count);if(!['top_tracks','top_artists','random','recent'].includes(type))return s.status(400).json({error:'Geçersiz playlist türü.'});
 if(!Number.isInteger(count)||count<1||count>100)return s.status(400).json({error:'Sayı 1 ile 100 arasında olmalı.'});
 const details=await read(`User${u.id}_Detailed`,true),summaries=await read(`User${u.id}_Summary`,true),all=aggregateListening(details,summaries);let selected=[],name='',description='MusicPlus dinleme geçmişine göre oluşturuldu.';
 if(type==='top_tracks'){
  selected=all.tracks.sort((a,b)=>b.plays-a.plays||a.name.localeCompare(b.name,'tr')).slice(0,count);name=`En Çok Dinlenen ${count} Şarkı`;
 }else if(type==='top_artists'){
  const top=all.artists.sort((a,b)=>b.plays-a.plays||a.name.localeCompare(b.name,'tr')).slice(0,count),ids=new Set(top.map(a=>a.id));
  selected=all.tracks.filter(t=>[...t.artistIds].some(id=>ids.has(id))).sort((a,b)=>b.plays-a.plays||a.name.localeCompare(b.name,'tr')).slice(0,10000);
  name=`En Çok Dinlenen ${count} Sanatçı`;description=`En çok dinlediğin ${top.length} sanatçının, dinleme geçmişinde bulunan şarkıları. MusicPlus tarafından oluşturuldu.`;
 }else if(type==='random'){
  selected=all.tracks.slice();for(let i=selected.length-1;i>0;i--){const j=Math.floor(Math.random()*(i+1));[selected[i],selected[j]]=[selected[j],selected[i]]}selected=selected.slice(0,count);name=`Rastgele ${count} Şarkı`;
 }else{
  const cutoff=Date.now()-30*24*60*60*1000,recent=aggregateListening(details.filter(r=>{const t=Date.parse(r[0]);return Number.isFinite(t)&&t>=cutoff}),[]);
  selected=recent.tracks.sort((a,b)=>b.plays-a.plays||a.name.localeCompare(b.name,'tr')).slice(0,count);name=`Son 30 Gün · En Çok Dinlenen ${count} Şarkı`;description='Son 30 günlük MusicPlus dinleme geçmişine göre oluşturuldu.';
 }
 const uris=[...new Set(selected.map(t=>'spotify:track:'+t.id))];if(!uris.length)return s.status(422).json({error:'Bu seçim için yeterli dinleme geçmişi bulunamadı. Önce Spotify verilerini eşitle.'});
 const created=await sp(u,'/me/playlists',{method:'POST',body:{name,description,public:false}});
 if(!created?.id)throw new Error('Spotify playlist oluşturdu ancak liste kimliği döndürmedi.');
 for(const batch of ch(uris,100))await sp(u,`/playlists/${created.id}/${ITEMS}`,{method:'POST',body:{uris:batch}});
 playlistCache.delete(u.id);playlistTracksCache.delete(u.id+':'+created.id);
 s.status(201).json({ok:true,id:created.id,name:created.name||name,count:uris.length,requested:count,type});
}));
// Discovery collections are saved per user into a private "Favori Şarkılar" Spotify playlist.
// Playlist ID is persisted per user in Config; recreated automatically if deleted on Spotify.
const DISCOVERY_COLLECTIONS=new Set(['sana-ozel','yeniden-kesfet','son-zamanlarda','favori-sanatcilar','yeni-kesifler','uzun-zamandir','begendiklerine-benzer','son-72','en-cok','tekrar-tekrar','muzik-arsivim']);
const FAV_PLAYLIST_NAME='Favori Şarkılar';
const FAV_PLAYLIST_DESC='MusicPlus tarafından oluşturuldu.';
const favPlaylistConfigKey=uid=>'fav_playlist:'+String(uid);
const legacyFavPlaylistConfigKey=uid=>'fav_playlist_'+String(uid);
const collectionSaveLocks=new Map();
const trackValidationCache=new Map();

// Eski Secrets satırlarında spotify_id boş olabilir. Bu durumda owner filtresi
//
async function ensureSpotifyIdentity(u){
 const existing=String(u.spotify||'').trim();
 if(existing){u.spotify=existing;return existing}
 const me=await sp(u,'/me');
 if(!me?.id)throw new Error('Spotify kullanıcı kimliği alınamadı.');
 u.spotify=String(me.id).trim();
 if(u.row)await cell('Secrets','C'+u.row,u.spotify).catch(e=>noteErr('spotify id',e));
 return u.spotify;
}

async function getStoredFavPlaylistId(u){
 try{
  const rows=await read('Config',true),key=favPlaylistConfigKey(u.id),legacy=legacyFavPlaylistConfigKey(u.id);
  // Prefer current key; legacy key kept for backward compatibility.
  const row=[...rows].reverse().find(r=>r[0]===key)||[...rows].reverse().find(r=>r[0]===legacy);
  if(!row||!row[1])return '';
  const raw=String(row[1]).trim();
  if(raw.startsWith('{')){
   try{
    const parsed=JSON.parse(raw);
    if(parsed?.spotifyId&&u.spotify&&parsed.spotifyId!==u.spotify)return '';
    return typeof parsed?.playlistId==='string'&&/^[A-Za-z0-9]{10,40}$/.test(parsed.playlistId.trim())?parsed.playlistId.trim():'';
   }catch{return ''}
  }
  return /^[A-Za-z0-9]{10,40}$/.test(raw)?raw:'';
 }catch(e){noteErr('fav playlist config read',e);return ''}
}

async function setStoredFavPlaylistId(u,playlistId){
 const key=favPlaylistConfigKey(u.id),legacy=legacyFavPlaylistConfigKey(u.id);
 const val=playlistId?JSON.stringify({playlistId:String(playlistId),spotifyId:String(u.spotify||''),updatedAt:new Date().toISOString()}):'';
 await lock2(async()=>{
  const rows=(await read('Config',true)).filter(r=>r[0]!==key&&r[0]!==legacy);
  if(val)rows.push([key,val]);
  await write('Config',rows);
 });
}
async function rememberFavPlaylist(u,playlistId){
 try{await setStoredFavPlaylistId(u,playlistId)}catch(e){noteErr('fav playlist config write',e)}
}

// Validate that selected IDs are real Spotify tracks (filtering out episodes/unavailable items).
//
//
async function validSpotifyTrackIds(u,ids){
 const valid=new Set(),pending=[],now=Date.now();
 for(const id of ids){
  const c=trackValidationCache.get(u.id+':'+id);
  if(c&&c.exp>now){if(c.ok)valid.add(id);continue}
  pending.push(id);
 }
 for(const batch of ch(pending,50)){
  const d=await sp(u,'/tracks?ids='+batch.map(encodeURIComponent).join(','));
  const arr=Array.isArray(d?.tracks)?d.tracks:Array.isArray(d)?d:[];
  const found=new Set(arr.filter(t=>t&&t.id&&t.type!=='episode').map(t=>t.id));
  for(const id of batch){
   const ok=found.has(id);
   trackValidationCache.set(u.id+':'+id,{ok,exp:Date.now()+6*36e5});
   if(ok)valid.add(id);
  }
 }
 if(trackValidationCache.size>6000)for(const k of trackValidationCache.keys()){trackValidationCache.delete(k);if(trackValidationCache.size<=5000)break}
 return ids.filter(id=>valid.has(id));
}

async function verifyFavoriPlaylist(u,id){
 const p=await sp(u,`/playlists/${encodeURIComponent(id)}?fields=id,name,description,public,owner`);
 if(!p?.id)throw new Error('Spotify playlist doğrulama yanıtında liste kimliği yok.');
 if(p.owner?.id&&p.owner.id!==u.spotify)throw new Error('Spotify playlist başka bir hesaba ait; güvenlik için kullanılmadı.');
 if(p.public===true){
  await sp(u,`/playlists/${encodeURIComponent(id)}`,{method:'PUT',body:{public:false}});
  p.public=false;
 }
 return p;
}
// Newly created playlists may take a few hundred ms to propagate on Spotify.
// Retry 404 briefly before failing.
async function verifyFavoriPlaylistWithRetry(u,id){
 let last;
 for(let i=0;i<3;i++){
  try{return await verifyFavoriPlaylist(u,id)}
  catch(e){last=e;if(e.status!==404||i===2)throw e;await sleep(350*(i+1))}
 }
 throw last;
}

async function findFavoriPlaylist(u,storedId){
 // Look up stored playlist ID directly first; fall back to scanning /me/playlists if 404.
 //
 if(storedId){
  try{
   const p=await sp(u,`/playlists/${encodeURIComponent(storedId)}?fields=id,name,description,public,owner`);
   if(p?.id){
    if(!p.owner?.id||p.owner.id===u.spotify)return p;
    // Ignore stored playlist belonging to a different Spotify account.
    //
    //
    console.warn('[Koleksiyon kaydetme]',`Kullanıcı ${u.id} için saklanan playlist (${storedId}) başka bir hesaba ait; yok sayıldı.`);
   }
  }catch(e){
   if(e.status!==404){noteErr('fav playlist lookup',e);throw e}
   console.info('[Koleksiyon kaydetme]',`Kullanıcı ${u.id} için saklanan playlist (${storedId}) Spotify'da bulunamadı; yeniden oluşturuluyor.`);
  }
 }
 let url='/me/playlists?limit=50&offset=0',pages=0,byDesc=null,byName=null;
 while(url&&pages++<100){
  const d=await sp(u,url);
  for(const p of d.items||[]){
   if(!p||p.owner?.id!==u.spotify)continue;
   if(!byDesc&&p.name===FAV_PLAYLIST_NAME&&String(p.description||'').trim()===FAV_PLAYLIST_DESC)byDesc=p;
   // Match both name and MusicPlus description marker to avoid hijacking user playlists.
   //
   if(!byName&&p.name===FAV_PLAYLIST_NAME&&String(p.description||'').includes('MusicPlus'))byName=p;
  }
  url=d.next||null;
 }
 return byDesc||byName;
}

async function existingPlaylistTrackIds(u,id,wanted){
 const found=new Set();let url=`/playlists/${encodeURIComponent(id)}/${ITEMS}?limit=100`,pages=0;
 while(url&&pages++<100&&found.size<wanted.size){
  const d=await sp(u,url);
  for(const entry of d.items||[]){const item=entry?.item||entry?.track;if(item?.id&&wanted.has(item.id))found.add(item.id)}
  url=d.next||null;
 }
 return found;
}

app.post('/api/collections/:id/save',need(async(q,s,u)=>{
 const collectionId=String(q.params.id||'');
 if(!DISCOVERY_COLLECTIONS.has(collectionId))return s.status(400).json({error:'Geçersiz keşif koleksiyonu.'});
 const raw=Array.isArray(q.body?.track_ids)?q.body.track_ids:[];
 const ids=[...new Set(raw.map(x=>String(x||'').trim()).filter(x=>/^[A-Za-z0-9]{10,30}$/.test(x)))].slice(0,300);
 if(!ids.length)return s.status(422).json({error:'Bu koleksiyonda Spotify’a eklenebilecek şarkı bulunamadı.'});
 const key=String(u.id);
 // Aynı kullanıcının iki farklı koleksiyonu aynı anda kaydedilirse ikinci istek
 // birincinin sonucunu döndürmemeli. İstekleri kullanıcı bazında sıraya koy;
 // böylece playlist tek kez oluşturulur ve her koleksiyon kendi şarkılarını ekler.
 const previous=collectionSaveLocks.get(key)||Promise.resolve();
 let release;
 const gate=new Promise(resolve=>{release=resolve});
 collectionSaveLocks.set(key,gate);
 try{
  await previous.catch(()=>{});
  const work=(async()=>{
   await at(u);
   await ensureSpotifyIdentity(u);
   const scopeStr=String(cache.get(u.id)?.scope||(await getStoredSpotifyScope(u))||'').trim();
   if(scopeStr&&!scopeStr.split(/\s+/).includes('playlist-modify-private')){
    const e=new Error('Favori Şarkılar playlist’i için Spotify "playlist-modify-private" izni gerekiyor. Lütfen Spotify bağlantını yenile.');
    e.status=403;e.spotifyBody='insufficient client scope: playlist-modify-private';
    throw e;
   }
   const validIds=await validSpotifyTrackIds(u,ids);
   if(!validIds.length){
    const e=new Error('Seçilen şarkıların hiçbiri Spotify kataloğunda bulunamadı. Koleksiyon güncel Spotify şarkıları içermiyor olabilir.');
    e.status=422;throw e;
   }
   const storedId=await getStoredFavPlaylistId(u);
   let playlist=await findFavoriPlaylist(u,storedId),created=false;
   if(!playlist){
    try{
     playlist=await sp(u,'/me/playlists',{method:'POST',body:{name:FAV_PLAYLIST_NAME,description:FAV_PLAYLIST_DESC,public:false}});
    }catch(e){e.stage='create_playlist';throw e}
    if(!playlist?.id)throw new Error('Spotify playlist oluşturma yanıtında playlist kimliği döndürmedi.');
    created=true;
    try{playlist=Object.assign(playlist,await verifyFavoriPlaylistWithRetry(u,playlist.id))}
    catch(e){e.stage=e.stage||'verify_playlist';throw e}
    await rememberFavPlaylist(u,playlist.id);
   }else{
    try{playlist=Object.assign(playlist,await verifyFavoriPlaylistWithRetry(u,playlist.id))}
    catch(e){e.stage=e.stage||'verify_playlist';throw e}
    if(playlist.id!==storedId)await rememberFavPlaylist(u,playlist.id);
   }
   try{
    const wanted=new Set(validIds);
    const present=created?new Set():await existingPlaylistTrackIds(u,playlist.id,wanted);
    const missing=validIds.filter(id=>!present.has(id));
    for(const batch of ch(missing,100)){
     try{
      const addRes=await sp(u,`/playlists/${encodeURIComponent(playlist.id)}/${ITEMS}`,{method:'POST',body:{uris:batch.map(id=>'spotify:track:'+id)}});
      if(!addRes||typeof addRes!=='object')throw new Error('Spotify şarkı ekleme yanıtı boş veya geçersiz.');
     }catch(e){e.stage=e.stage||'add_tracks';throw e}
    }
    // Verify tracks actually appear in playlist after add, retrying once on eventual consistency.
    //
    if(missing.length){
     let verified=await existingPlaylistTrackIds(u,playlist.id,wanted);
     let notAdded=validIds.filter(id=>!verified.has(id));
     if(notAdded.length){await sleep(700);verified=await existingPlaylistTrackIds(u,playlist.id,wanted);notAdded=validIds.filter(id=>!verified.has(id))}
     if(notAdded.length){
      const e=new Error(`Spotify ${notAdded.length} şarkıyı playlist’e eklemedi. Lütfen tekrar dene.`);
      e.status=502;e.stage='verify_tracks';e.spotifyBody='add verification failed: '+notAdded.slice(0,20).join(',');
      throw e;
     }
    }
    playlistCache.delete(u.id);playlistTracksCache.delete(u.id+':'+playlist.id);playlistIdSetCache.delete(u.id+':'+playlist.id);
    return{id:playlist.id,name:playlist.name||FAV_PLAYLIST_NAME,created,added:missing.length,total:ids.length,valid:validIds.length,skipped:ids.length-validIds.length,alreadySaved:!created&&!missing.length};
   }catch(e){
    playlistCache.delete(u.id);playlistTracksCache.delete(u.id+':'+playlist.id);playlistIdSetCache.delete(u.id+':'+playlist.id);
    e.partial={playlistCreated:created,playlistId:playlist.id,playlistName:playlist.name||FAV_PLAYLIST_NAME,stage:e.stage||'add_tracks'};
    throw e;
   }
  })();
  s.status(200).json(await work);
 }catch(e){spotifyLibraryErr(s,e,'Koleksiyon kaydetme',e.partial||null)}
 finally{
  release();
  if(collectionSaveLocks.get(key)===gate)collectionSaveLocks.delete(key);
 }
}));
async function tracksOf(u,id){let url=`/playlists/${id}/${ITEMS}?limit=100`,out=[];
 while(url&&out.length<1000){const d=await sp(u,url);out.push(...(d.items||[]).map(i=>i.track||i.item).filter(t=>t&&t.id));url=d.next}return out}
app.get('/api/playlists/:id/tracks',need(async(q,s,u)=>{
 const id=String(q.params.id||'');if(!/^[A-Za-z0-9]{10,40}$/.test(id))return s.status(400).json({error:'Geçersiz çalma listesi kimliği.'});
 const key=u.id+':'+id,c=playlistTracksCache.get(key);if(c&&Date.now()-c.t<60000)return s.json(c.v);
 try{
  const[meta,items]=await Promise.all([
   sp(u,`/playlists/${id}?fields=id,name,description,images,items.total`),
   tracksOf(u,id)
  ]);
  const tracks=items.map(t=>({id:t.id,uri:t.uri||('spotify:track:'+t.id),name:t.name||'Bilinmeyen şarkı',artists:(t.artists||[]).map(a=>a.name).filter(Boolean).join(', '),album:t.album?.name||'',image:(t.album?.images||[]).find(x=>x?.url)?.url||'',duration_ms:Number(t.duration_ms)||0,is_local:!!t.is_local,is_playable:t.is_playable!==false}));
  const v={id,name:meta.name||'',description:meta.description||'',image:(meta.images||[]).find(x=>x?.url)?.url||'',total:Number(meta.items?.total??meta.tracks?.total)||tracks.length,tracks};
  playlistTracksCache.set(key,{t:Date.now(),v});if(playlistTracksCache.size>200)playlistTracksCache.delete(playlistTracksCache.keys().next().value);
  s.json(v);
 }catch(e){if(e.status===401||e.status===403)return playerErr(s,e);throw e}
}));
async function getPlaylistTrackIdSet(u,id){
 const key=u.id+':'+id;
 const tc=playlistTracksCache.get(key);
 if(tc&&Date.now()-tc.t<60000&&Array.isArray(tc.v?.tracks)&&tc.v.tracks.length>=(Number(tc.v.total)||0)){
  const ids=new Set(tc.v.tracks.map(t=>t.id).filter(Boolean));
  playlistIdSetCache.set(key,{t:Date.now(),ids});
  return ids;
 }
 const sc=playlistIdSetCache.get(key);
 if(sc&&Date.now()-sc.t<120000)return sc.ids;
 const ids=new Set();
 let url=`/playlists/${encodeURIComponent(id)}/${ITEMS}?limit=100&fields=items(item(id),track(id)),next`,pages=0;
 while(url&&pages++<100){
  const d=await sp(u,url);
  for(const entry of d.items||[]){
   const item=entry?.item||entry?.track;
   if(item?.id)ids.add(item.id);
  }
  url=d.next||null;
 }
 playlistIdSetCache.set(key,{t:Date.now(),ids});
 if(playlistIdSetCache.size>200)playlistIdSetCache.delete(playlistIdSetCache.keys().next().value);
 return ids;
}
app.post('/api/playlists/:id/add',need(async(q,s,u)=>{
 const id=String(q.params.id||'');
 if(!/^[A-Za-z0-9]{10,40}$/.test(id))return s.status(400).json({error:'Geçersiz çalma listesi kimliği.'});
 const trackId=String(q.body?.trackId||'').trim();
 if(!/^[A-Za-z0-9]{10,30}$/.test(trackId))return s.status(400).json({error:'Geçersiz şarkı kimliği.'});
 const lockKey=`${u.id}:${id}:${trackId}`;
 if(playlistAddInflight.has(lockKey)){
  return s.status(409).json({error:'Bu şarkı için ekleme işlemi zaten devam ediyor.'});
 }
 const job=(async()=>{
  await at(u);
  await ensureSpotifyIdentity(u);
  const pl=await sp(u,`/playlists/${encodeURIComponent(id)}?fields=id,name,public,collaborative,owner`);
  if(!pl?.id){const e=new Error('Hedef Spotify çalma listesi bulunamadı.');e.status=404;throw e}
  if(pl.owner?.id&&pl.owner.id!==u.spotify&&!pl.collaborative){
   const e=new Error('Yalnızca kendi çalma listelerine şarkı ekleyebilirsin.');e.status=403;throw e;
  }
  const scopeStr=String(cache.get(u.id)?.scope||(await getStoredSpotifyScope(u))||'').trim();
  if(scopeStr){
   const scopes=scopeStr.split(/\s+/);
   const needed=pl.public===true?'playlist-modify-public':'playlist-modify-private';
   if(!scopes.includes(needed)&&!(pl.collaborative&&scopes.includes('playlist-modify-private'))){
    const e=new Error(`Bu çalma listesine ekleme için Spotify "${needed}" izni gerekiyor. Lütfen Spotify bağlantını yenile.`);
    e.status=403;e.spotifyBody='insufficient client scope: '+needed;
    throw e;
   }
  }
  let idSet;
  try{
   idSet=await getPlaylistTrackIdSet(u,id);
  }catch(checkErr){
   playlistIdSetCache.delete(u.id+':'+id);
   checkErr.message='Çalma listesi içeriği kontrol edilemediği için ekleme yapılmadı: '+(checkErr.message||'Spotify yanıt vermedi');
   throw checkErr;
  }
  if(idSet.has(trackId)){
   return{ok:true,added:false,alreadyExists:true,playlistId:id,playlistName:pl.name||''};
  }
  await sp(u,`/playlists/${encodeURIComponent(id)}/${ITEMS}`,{method:'POST',body:{uris:['spotify:track:'+trackId]}});
  idSet.add(trackId);
  playlistIdSetCache.set(u.id+':'+id,{t:Date.now(),ids:idSet});
  playlistCache.delete(u.id);playlistTracksCache.delete(u.id+':'+id);
  return{ok:true,added:true,alreadyExists:false,playlistId:id,playlistName:pl.name||''};
 })();
 playlistAddInflight.set(lockKey,job);
 try{
  const result=await job;
  s.set('Cache-Control','no-store');
  s.json(result);
 }catch(e){
  spotifyLibraryErr(s,e,'Çalma listesine şarkı ekleme');
 }finally{
  if(playlistAddInflight.get(lockKey)===job)playlistAddInflight.delete(lockKey);
 }
}));
app.post('/api/playlists/:id/action',need(async(q,s,u)=>{
 const id=String(q.params.id||''),a=String(q.body?.action||'');
 if(!/^[A-Za-z0-9]{10,40}$/.test(id))return s.status(400).json({error:'Geçersiz çalma listesi kimliği.'});
 try{
  let ts=await tracksOf(u,id);
  const order=async arr=>{const uris=arr.map(t=>t.uri),p=`/playlists/${id}/${ITEMS}`;
   await sp(u,p,{method:'PUT',body:{uris:uris.slice(0,100)}});for(const c of ch(uris.slice(100),100))await sp(u,p,{method:'POST',body:{uris:c}})};
  if(a==='sort_name')await order(ts.sort((x,y)=>x.name.localeCompare(y.name,'tr')));
  else if(a==='sort_artist')await order(ts.sort((x,y)=>x.artists[0].name.localeCompare(y.artists[0].name,'tr')||x.name.localeCompare(y.name,'tr')));
  else if(a==='sort_plays'){const pl=new Map();
   for(const r of await read(`User${u.id}_Detailed`))pl.set(r[1],(pl.get(r[1])||0)+1);
   for(const r of await read(`User${u.id}_Summary`))pl.set(r[1],(pl.get(r[1])||0)+ +r[5]);
   await order(ts.sort((x,y)=>(pl.get(y.id)||0)-(pl.get(x.id)||0)))}
  else if(a==='shuffle'){for(let i=ts.length-1;i>0;i--){const j=Math.floor(Math.random()*(i+1));[ts[i],ts[j]]=[ts[j],ts[i]]}await order(ts)}
  else if(a==='like_all'||a==='unlike_all'){
   const uris=[...new Set(ts.filter(t=>!t.is_local&&isValidSpotifyId(t.id)).map(t=>'spotify:track:'+t.id))];
   if(!uris.length)return s.status(422).json({error:'İşlem uygulanabilecek geçerli Spotify şarkısı bulunamadı.'});
   await spotifyLibraryModify(u,uris,a==='like_all');
  }else if(a==='follow_all'||a==='unfollow_all'){
   const uris=[...new Set(ts.flatMap(t=>(t.artists||[]).map(x=>x?.id)).filter(isValidSpotifyId).map(aid=>'spotify:artist:'+aid))];
   if(!uris.length)return s.status(422).json({error:'İşlem uygulanabilecek geçerli Spotify sanatçısı bulunamadı.'});
   await spotifyLibraryModify(u,uris,a==='follow_all');
  }else return s.status(400).json({error:'bilinmeyen işlem'});
  playlistCache.delete(u.id);playlistTracksCache.delete(u.id+':'+id);playlistIdSetCache.delete(u.id+':'+id);
  s.set('Cache-Control','no-store');
  s.json({ok:true,count:ts.length});
 }catch(e){spotifyLibraryErr(s,e,'Çalma listesi işlemi')}}));

/* Achievements */
app.get('/api/achievements',need(async(q,s,u)=>{
 if(!SHEETS_CONFIGURED||String(u.id).startsWith('sp:'))return s.json({local:true,sheetsStatus:sheetsState.status});
 try{
  const key=achUserKey(u),legacyKey=String(u.id);
  const [detRows,sumRows,achRows]=await Promise.all([read(`User${u.id}_Detailed`),read(`User${u.id}_Summary`),read('Achievements')]);
  const existingMap=parseAchRows(achRows,key,legacyKey);
  const ev=AchievementsEngine.evaluateAchievements({rows:detRows,summary:sumRows,existingMap,tz:TZ});
  s.set('Cache-Control','no-store');
  s.json(ev);
 }catch(e){
  if(e.code==='SHEETS_UNCONFIGURED'||/spreadsheet|sheets|invalid_grant|ENOTFOUND|ECONNRESET|ETIMEDOUT/i.test(String(e.message))){
   noteSheetsErr(e);return s.json({local:true,sheetsStatus:sheetsState.status,error:sheetsState.error});
  }
  throw e;
 }
}));
app.post('/api/achievements/sync',need(async(q,s,u)=>{
 if(!SHEETS_CONFIGURED||String(u.id).startsWith('sp:'))return s.json({ok:false,local:true,sheetsStatus:sheetsState.status});
 try{
  const notify=q.body?.notify!==false;
  const localAchievements=Array.isArray(q.body?.localAchievements)?q.body.localAchievements:null;
  const ev=await lock(()=>syncAchievementsForUser(u,{notify,localAchievements}));
  s.set('Cache-Control','no-store');
  s.json({ok:true,...ev});
 }catch(e){
  if(e.code==='SHEETS_UNCONFIGURED'||/spreadsheet|sheets|invalid_grant|ENOTFOUND|ECONNRESET|ETIMEDOUT/i.test(String(e.message))){
   noteSheetsErr(e);return s.json({ok:false,local:true,sheetsStatus:sheetsState.status,error:sheetsState.error});
  }
  throw e;
 }
}));

app.use(express.static('public',{setHeaders:(res,p)=>{if(/sw\.js$/.test(p))res.setHeader('Cache-Control','no-cache')}}));
app.listen(PORT,async()=>{console.log('MusicPlus :'+PORT);
 const miss=['SPOTIFY_CLIENT_ID','SPOTIFY_CLIENT_SECRET'].filter(k=>!E[k]);
 if(miss.length)console.error('EKSİK Spotify ortam değişkenleri:',miss.join(', '));
 if(MODE!=='development'&&!String(E.SESSION_SECRET||'').trim())console.warn('UYARI: SESSION_SECRET tanımlı değil; geçici oturum anahtarı üretildi (yeniden başlatmada oturumlar sıfırlanır).');
 if(SHEETS_CONFIGURED){
  try{for(const n of CORE)await ensure(n);console.log('Sheets hazır: '+CORE.length+' sekme kontrol edildi')}catch(e){noteErr('Sheets bağlantısı',e);noteSheetsErr(e);console.error('Sheets\'e bağlanılamadı (Yerel mod yedeklemesi aktif) → Hata:',e.message)}
  if(webpush)vapid().catch(e=>noteErr('push',e));
  setInterval(()=>syncAll().catch(e=>noteErr('zamanlayıcı',e)),30*60*1000);
 }else{
  console.log('MusicPlus yerel modda başlatıldı (Google Sheets yapılandırılmamış).');
 }
 if(BASE&&E.KEEP_ALIVE!=='off')setInterval(()=>fetch(BASE+'/api/health').catch(()=>{}),10*60*1000);});
