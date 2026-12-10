/* MusicPlus 2.1 — Personalized Music Recommendation & Top-5 Artist Engine
 * UMD module: works in Browser (window.MusicPlusEngine) & Node.js (module.exports)
 */
(function (root, factory) {
 if (typeof module === 'object' && module.exports) {
  module.exports = factory();
 } else {
  root.MusicPlusEngine = factory();
 }
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
 'use strict';

 const MAX_COLLECTION_TRACKS = 100;
 const MAX_ARTIST_COLLECTION_TRACKS = 50;
 const DAY_MS = 86400000;
 const HOUR_MS = 3600000;
 const SESSION_GAP_MS = 25 * 60 * 1000;

 function isValidId(id) {
  return /^[A-Za-z0-9]{10,30}$/.test(String(id || ''));
 }

 function hashSeed(str) {
  let h = 2166136261;
  const s = String(str || '');
  for (let i = 0; i < s.length; i++) {
   h ^= s.charCodeAt(i);
   h = Math.imul(h, 16777619);
  }
  return (h >>> 0) / 4294967296;
 }

 function splitPipe(v) {
  return String(v || '').split('|').map(x => x.trim()).filter(Boolean);
 }

 function classifyUserTier(totalPlays, uniquePlayedTracks) {
  if (totalPlays < 40 || uniquePlayedTracks < 15) return 'new';
  if (totalPlays < 300 && uniquePlayedTracks < 120) return 'medium';
  return 'veteran';
 }

 function getSongMeta(songMetaMap, id) {
  if (!songMetaMap) return null;
  if (typeof songMetaMap.get === 'function') return songMetaMap.get(id) || null;
  return songMetaMap[id] || null;
 }

 function getRecHist(recHistory, id) {
  if (!recHistory) return null;
  if (typeof recHistory.get === 'function') return recHistory.get(id) || null;
  return recHistory[id] || null;
 }

 function toHiddenSet(hiddenTrackIds) {
  if (!hiddenTrackIds) return new Set();
  if (hiddenTrackIds instanceof Set) return hiddenTrackIds;
  if (Array.isArray(hiddenTrackIds)) return new Set(hiddenTrackIds.map(x => String(x || '').trim()).filter(Boolean));
  return new Set();
 }

 /**
  * Single-pass, memory-efficient multi-window feature extraction.
  * Deduplicates sync-duplicate rows (same trackId within 5s window).
  * Does not clone or mutate `rows` or `summary`.
  */
 function extractUserSignals(input) {
  const nowMs = Number(input?.nowMs) || Date.now();
  const tz = String(input?.tz || 'Europe/Istanbul');
  let tzFmt = null;
  try {
   tzFmt = new Intl.DateTimeFormat('sv-SE', {
    timeZone: tz,
    year: 'numeric', month: '2-digit', day: '2-digit',
    hour: '2-digit', minute: '2-digit', hourCycle: 'h23'
   });
  } catch { tzFmt = null; }
  const seasonOfMonth = m => (m === 12 || m <= 2) ? 'winter' : (m <= 5 ? 'spring' : (m <= 8 ? 'summer' : 'autumn'));
  const rows = Array.isArray(input?.rows) ? input.rows : [];
  const summary = Array.isArray(input?.summary) ? input.summary : [];
  const savedTracks = Array.isArray(input?.savedTracks) ? input.savedTracks : [];
  const extraTracks = Array.isArray(input?.extraTracks) ? input.extraTracks : [];
  const songMetaMap = input?.songMetaMap || null;
  const hiddenSet = toHiddenSet(input?.hiddenTrackIds);

  const trackMap = new Map();
  const artistMap = new Map();
  const coArtistMap = new Map();
  const sessionCoMap = new Map();
  const albumMap = new Map();
  const seenPlayKeys = new Set();

  // Per-artist daily play accumulators for anti-binge damping (7d / 30d / 90d)
  const artistDaily = new Map(); // aid -> { d7: Map<day,w>, d30: Map<day,w>, d90: Map<day,w>, tracks90: Set, days90: Set, realPlays: number }

  const cut7 = nowMs - 7 * DAY_MS;
  const cut14 = nowMs - 14 * DAY_MS;
  const cut30 = nowMs - 30 * DAY_MS;
  const cut90 = nowMs - 90 * DAY_MS;

  const ensureTrack = (id, name, aIds, aNames) => {
   let t = trackMap.get(id);
   if (!t) {
    const cached = getSongMeta(songMetaMap, id);
    t = {
     id,
     uri: 'spotify:track:' + id,
     name: String(name || cached?.name || 'Unknown track'),
     artistIds: aIds.length ? aIds : [],
     artistNames: aNames.length ? aNames : (cached?.artists ? cached.artists.split(',').map(x => x.trim()).filter(Boolean) : []),
     album: cached?.album || '',
     albumId: '',
     image: cached?.image || '',
     duration_ms: 0,
     plays: 0,
     ms: 0,
     recent7d: 0,
     recent14d: 0,
     recent30d: 0,
     recent90d: 0,
     olderPlays: 0,
     firstAt: 0,
     lastAt: 0,
     isLiked: false,
     likedAtMs: 0,
     daysSinceLiked: 9999,
     inPlaylist: false,
     fromArtistTop: false,
     isHidden: hiddenSet.has(id),
     hourSlots: { early: 0, noon: 0, evening: 0, night: 0 },
     seasonPlays: { winter: 0, spring: 0, summer: 0, autumn: 0 }
    };
    trackMap.set(id, t);
   }
   return t;
  };

  const ensureArtistDaily = aid => {
   let ad = artistDaily.get(aid);
   if (!ad) {
    ad = {
     d7: new Map(),
     d30: new Map(),
     d90: new Map(),
     tracks90: new Set(),
     days90: new Set(),
     realPlays: 0
    };
    artistDaily.set(aid, ad);
   }
   return ad;
  };

  const linkArtists = (map, a1, a2, weight) => {
   if (!a1 || !a2 || a1 === a2) return;
   let m = map.get(a1);
   if (!m) { m = new Map(); map.set(a1, m); }
   m.set(a2, (m.get(a2) || 0) + weight);
  };

  let totalPlays = 0;
  let dedupedPlays = 0;
  let prevSessionArtist = '';
  let prevSessionAt = 0;

  // 1. Detailed listening history (current year / local rows)
  for (let i = 0; i < rows.length; i++) {
   const r = rows[i];
   if (!Array.isArray(r)) continue;
   const id = String(r[1] || '').trim();
   if (!isValidId(id)) continue;
   const at = Date.parse(r[0]);

   // Deduplicate sync duplicates (same track within 5s bucket or identical timestamp string)
   const playKey = Number.isFinite(at) ? `${id}|${Math.floor(at / 5000)}` : `${id}|${String(r[0] || '')}`;
   if (seenPlayKeys.has(playKey)) {
    dedupedPlays++;
    continue;
   }
   seenPlayKeys.add(playKey);

   const aIds = splitPipe(r[3]);
   const aNames = splitPipe(r[4]);
   const t = ensureTrack(id, r[2], aIds, aNames);
   const ms = Math.max(0, Number(r[5]) || 0);
   t.plays++;
   t.ms += ms;
   if (ms > 0 && !t.duration_ms) t.duration_ms = ms;
   totalPlays++;

   if (Number.isFinite(at)) {
    if (!t.firstAt || at < t.firstAt) t.firstAt = at;
    if (at > t.lastAt) t.lastAt = at;
    if (at >= cut7) t.recent7d++;
    if (at >= cut14) t.recent14d++;
    if (at >= cut30) t.recent30d++;
    if (at >= cut90) t.recent90d++;
    else t.olderPlays++;
    const ls = tzFmt ? tzFmt.format(new Date(at)) : new Date(at).toISOString().replace('T', ' ').slice(0, 16);
    const hh = Number(ls.slice(11, 13)) || 0;
    const mm = Number(ls.slice(14, 16)) || 0;
    const mod = hh * 60 + mm;
    if (mod >= 330 && mod <= 630) t.hourSlots.early++;
    else if (mod >= 690 && mod <= 900) t.hourSlots.noon++;
    if (mod >= 1260 || mod <= 30) t.hourSlots.evening++;
    else if (mod > 30 && mod <= 300) t.hourSlots.night++;
    const mo = Number(ls.slice(5, 7)) || 1;
    t.seasonPlays[seasonOfMonth(mo)]++;

    // Multi-artist credit & daily-damped window tracking
    const len = Math.max(aIds.length, aNames.length);
    const dayKey = Math.floor(at / DAY_MS);
    for (let j = 0; j < len; j++) {
     const name = aNames[j] || '';
     const aid = aIds[j] || (name ? 'name:' + name.toLowerCase() : '');
     if (!aid) continue;
     const w = len === 1 ? 1 : (j === 0 ? 0.85 : 0.55 / Math.sqrt(len - 1));
     const ad = ensureArtistDaily(aid);
     ad.realPlays += w;
     if (at >= cut90) {
      ad.tracks90.add(id);
      ad.days90.add(dayKey);
      ad.d90.set(dayKey, (ad.d90.get(dayKey) || 0) + w);
      if (at >= cut30) ad.d30.set(dayKey, (ad.d30.get(dayKey) || 0) + w);
      if (at >= cut7) ad.d7.set(dayKey, (ad.d7.get(dayKey) || 0) + w);
     }
    }

    const primary = aIds[0] || (aNames[0] ? 'name:' + aNames[0] : '');
    if (primary && prevSessionArtist && prevSessionAt && Math.abs(at - prevSessionAt) <= SESSION_GAP_MS) {
     if (primary !== prevSessionArtist) {
      linkArtists(sessionCoMap, primary, prevSessionArtist, 1);
      linkArtists(sessionCoMap, prevSessionArtist, primary, 1);
     }
    }
    if (primary) {
     prevSessionArtist = primary;
     prevSessionAt = at;
    }
   } else {
    t.olderPlays++;
   }
  }

  // 2. Past years summary
  for (let i = 0; i < summary.length; i++) {
   const r = summary[i];
   if (!Array.isArray(r)) continue;
   const id = String(r[1] || '').trim();
   if (!isValidId(id)) continue;
   const pl = Math.max(0, Number(r[5]) || 0);
   if (!pl) continue;
   const aIds = splitPipe(r[3]);
   const aNames = splitPipe(r[4]);
   const t = ensureTrack(id, r[2], aIds, aNames);
   t.plays += pl;
   t.olderPlays += pl;
   t.ms += Math.max(0, Number(r[6]) || 0);
   totalPlays += pl;

   const len = Math.max(aIds.length, aNames.length);
   for (let j = 0; j < len; j++) {
    const name = aNames[j] || '';
    const aid = aIds[j] || (name ? 'name:' + name.toLowerCase() : '');
    if (!aid) continue;
    const w = len === 1 ? 1 : (j === 0 ? 0.85 : 0.55 / Math.sqrt(len - 1));
    ensureArtistDaily(aid).realPlays += pl * w;
   }
  }

  const uniquePlayedTracks = trackMap.size;

  // 3. Spotify Saved Tracks (Liked Songs)
  for (let i = 0; i < savedTracks.length; i++) {
   const st = savedTracks[i];
   if (!st || !isValidId(st.id)) continue;
   const aIds = Array.isArray(st.artistIds) ? st.artistIds.filter(Boolean) : [];
   const aNames = Array.isArray(st.artistNames) && st.artistNames.length
    ? st.artistNames
    : String(st.artists || '').split(',').map(x => x.trim()).filter(Boolean);
   const t = ensureTrack(st.id, st.name, aIds, aNames);
   if (!t.artistIds.length && aIds.length) t.artistIds = aIds;
   if (!t.artistNames.length && aNames.length) t.artistNames = aNames;
   if (st.album && !t.album) t.album = st.album;
   if (st.albumId && !t.albumId) t.albumId = st.albumId;
   if (st.image && !t.image) t.image = st.image;
   if (st.uri) t.uri = st.uri;
   if (st.duration_ms && !t.duration_ms) t.duration_ms = Number(st.duration_ms) || 0;
   t.isLiked = true;
   const addedMs = Number(st.addedAtMs) || Date.parse(st.added_at || '');
   if (Number.isFinite(addedMs) && addedMs > 0) {
    t.likedAtMs = addedMs;
    t.daysSinceLiked = Math.max(0, (nowMs - addedMs) / DAY_MS);
   }
  }

  // 4. Extra discovery pool (cached playlist tracks, artist albums/top-tracks)
  for (let i = 0; i < extraTracks.length; i++) {
   const ex = extraTracks[i];
   if (!ex || !isValidId(ex.id)) continue;
   const aIds = Array.isArray(ex.artistIds) ? ex.artistIds.filter(Boolean) : [];
   const aNames = Array.isArray(ex.artistNames) && ex.artistNames.length
    ? ex.artistNames
    : String(ex.artists || '').split(',').map(x => x.trim()).filter(Boolean);
   const t = ensureTrack(ex.id, ex.name, aIds, aNames);
   if (!t.artistIds.length && aIds.length) t.artistIds = aIds;
   if (!t.artistNames.length && aNames.length) t.artistNames = aNames;
   if (ex.album && !t.album) t.album = ex.album;
   if (ex.albumId && !t.albumId) t.albumId = ex.albumId;
   if (ex.image && !t.image) t.image = ex.image;
   if (ex.uri) t.uri = ex.uri;
   if (ex.duration_ms && !t.duration_ms) t.duration_ms = Number(ex.duration_ms) || 0;
   if (ex.source === 'playlist') t.inPlaylist = true;
   if (ex.source === 'artist_top' || ex.source === 'artist_album') t.fromArtistTop = true;
  }

  // 5. Aggregate per-artist, co-artist & album signals
  const tracks = [...trackMap.values()];
  for (let i = 0; i < tracks.length; i++) {
   const t = tracks[i];
   t.daysSinceLast = t.lastAt ? Math.max(0, (nowMs - t.lastAt) / DAY_MS) : (t.likedAtMs ? Math.max(30, t.daysSinceLiked) : 365);
   t.daysSinceFirst = t.firstAt ? Math.max(0, (nowMs - t.firstAt) / DAY_MS) : t.daysSinceLast;
   t.primaryArtist = t.artistIds[0] || (t.artistNames[0] ? 'name:' + t.artistNames[0].toLowerCase() : 'unknown');

   // Album affinity aggregation
   const albKey = t.albumId || (t.album ? t.album.toLowerCase().trim() : '');
   if (albKey) {
    let al = albumMap.get(albKey);
    if (!al) { al = { key: albKey, plays: 0, likedCount: 0, trackCount: 0 }; albumMap.set(albKey, al); }
    al.plays += t.plays;
    al.trackCount++;
    if (t.isLiked) al.likedCount++;
   }

   // Artist aggregation
   const len = Math.max(t.artistIds.length, t.artistNames.length);
   for (let j = 0; j < len; j++) {
    const name = t.artistNames[j] || '';
    const aid = t.artistIds[j] || (name ? 'name:' + name.toLowerCase() : '');
    if (!aid) continue;
    let a = artistMap.get(aid);
    if (!a) {
     a = {
      id: aid,
      name: name || 'Unknown artist',
      plays: 0,
      recent7d: 0,
      recent14d: 0,
      recent30d: 0,
      recent90d: 0,
      olderPlays: 0,
      likedCount: 0,
      trackCount: 0,
      playedTrackCount: 0,
      lastAt: 0
     };
     artistMap.set(aid, a);
    }
    if (name && a.name === 'Unknown artist') a.name = name;
    a.plays += t.plays;
    a.recent7d += t.recent7d;
    a.recent14d += t.recent14d;
    a.recent30d += t.recent30d;
    a.recent90d += t.recent90d;
    a.olderPlays += t.olderPlays;
    if (t.isLiked) a.likedCount++;
    a.trackCount++;
    if (t.plays > 0) a.playedTrackCount++;
    if (t.lastAt > a.lastAt) a.lastAt = t.lastAt;
   }

   // Co-artist links on multi-artist tracks
   if (t.artistIds.length > 1) {
    for (let j = 0; j < t.artistIds.length; j++) {
     for (let k = j + 1; k < t.artistIds.length; k++) {
      linkArtists(coArtistMap, t.artistIds[j], t.artistIds[k], Math.max(1, t.plays + (t.isLiked ? 2 : 0)));
      linkArtists(coArtistMap, t.artistIds[k], t.artistIds[j], Math.max(1, t.plays + (t.isLiked ? 2 : 0)));
     }
    }
   }
  }

  // Compute artist trends (rising vs declining)
  for (const a of artistMap.values()) {
   const prev14to30 = Math.max(0, a.recent30d - a.recent14d);
   const prev30to90 = Math.max(0, a.recent90d - a.recent30d);
   a.trendRatio = (a.recent14d + 0.5) / (prev14to30 + 0.8);
   a.mediumTrend = (a.recent30d + 1) / (prev30to90 / 2 + 1);
   a.isRising = (a.recent14d >= 2 && a.trendRatio > 1.25) || (a.recent7d >= 2 && a.mediumTrend > 1.3);
   a.isDeclining = a.plays >= 6 && a.recent30d === 0 && (a.recent90d >= 2 || a.olderPlays >= 5);
   a.daysSinceLast = a.lastAt ? Math.max(0, (nowMs - a.lastAt) / DAY_MS) : 365;
  }

  const artists = [...artistMap.values()].sort((a, b) => (b.plays + b.likedCount * 3) - (a.plays + a.likedCount * 3) || a.name.localeCompare(b.name, 'tr'));
  const maxPlays = Math.max(1, ...tracks.map(t => t.plays));
  const maxArtistPlays = Math.max(1, ...artists.map(a => a.plays));
  const maxLikedArtist = Math.max(1, ...artists.map(a => a.likedCount));
  const nowLs = tzFmt ? tzFmt.format(new Date(nowMs)) : new Date(nowMs).toISOString().replace('T', ' ').slice(0, 16);
  const currentSeason = seasonOfMonth(Number(nowLs.slice(5, 7)) || 1);
  const tier = classifyUserTier(totalPlays, uniquePlayedTracks);

  return {
   nowMs,
   tier,
   totalPlays,
   tz,
   currentSeason,
   dedupedPlays,
   uniquePlayedTracks,
   savedCount: savedTracks.length,
   tracks,
   artists,
   artistMap,
   artistDaily,
   coArtistMap,
   sessionCoMap,
   albumMap,
   maxPlays,
   maxArtistPlays,
   maxLikedArtist
  };
 }

 /**
  * Separate Top-5 Favorite Artists algorithm:
  * - Weights: 50% last 7d, 30% last 30d, 20% last 90d
  * - Normalizes across active windows when history is partial
  * - Daily-damped to prevent single binge-day distortion
  * - Fair multi-artist weighting via artistDaily
  * - Identifies by Spotify Artist ID (never force-fills <5 artists)
  */
 function computeTopFavoriteArtists(inputOrFeat, limit = 5) {
  const feat = (inputOrFeat && inputOrFeat.artistMap && inputOrFeat.artistDaily)
   ? inputOrFeat
   : extractUserSignals(inputOrFeat || {});

  const sumDamped = dayMap => {
   if (!dayMap || !dayMap.size) return 0;
   let s = 0;
   for (const w of dayMap.values()) {
    s += Math.min(w, 4) + Math.log1p(Math.max(0, w - 4));
   }
   return s;
  };

  const candidates = [];
  let max7 = 0, max30 = 0, max90 = 0, maxOlder = 0;

  for (const a of feat.artists) {
   const ad = feat.artistDaily.get(a.id);
   const realPlays = ad ? ad.realPlays : a.plays;
   if (realPlays < 1 && a.plays < 1) continue; // Only artists with real plays in MusicPlus

   const s7 = ad ? sumDamped(ad.d7) : 0;
   const s30 = ad ? sumDamped(ad.d30) : 0;
   const s90 = ad ? sumDamped(ad.d90) : 0;
   const uTracks90 = ad ? ad.tracks90.size : 0;
   const activeDays90 = ad ? ad.days90.size : 0;

   if (s7 > max7) max7 = s7;
   if (s30 > max30) max30 = s30;
   if (s90 > max90) max90 = s90;
   if (realPlays > maxOlder) maxOlder = realPlays;

   candidates.push({
    artist: a,
    s7,
    s30,
    s90,
    realPlays,
    uTracks90,
    activeDays90
   });
  }

  if (!candidates.length) return [];

  const has7 = max7 > 0;
  const has30 = max30 > 0;
  const has90 = max90 > 0;
  const wSum = (has7 ? 0.50 : 0) + (has30 ? 0.30 : 0) + (has90 ? 0.20 : 0);

  const ranked = candidates.map(c => {
   let affinity = 0;
   if (wSum > 0) {
    const n7 = has7 ? (c.s7 / max7) : 0;
    const n30 = has30 ? (c.s30 / max30) : 0;
    const n90 = has90 ? (c.s90 / max90) : 0;
    affinity = ((has7 ? 0.50 * n7 : 0) + (has30 ? 0.30 * n30 : 0) + (has90 ? 0.20 * n90 : 0)) / wSum;
    // Gentle consistency & breadth tie-breaker (does not override 50/30/20)
    const breadth = 0.05 * Math.min(1, c.uTracks90 / 6) + 0.03 * Math.min(1, c.activeDays90 / 7);
    affinity += breadth;
   } else {
    // Fallback when user only has >90d historical summary plays
    affinity = maxOlder > 0 ? (Math.log1p(c.realPlays) / Math.log1p(maxOlder)) : 0;
   }
   const likeBoost = c.artist.likedCount > 0 ? 0.02 * Math.min(1, c.artist.likedCount / 4) : 0;
   const score = affinity + likeBoost;

   return {
    id: c.artist.id,
    name: c.artist.name,
    isSpotifyId: isValidId(c.artist.id),
    score: Number(score.toFixed(6)),
    plays: c.artist.plays,
    recent7d: c.artist.recent7d,
    recent30d: c.artist.recent30d,
    recent90d: c.artist.recent90d,
    likedCount: c.artist.likedCount,
    uniqueTracks90: c.uTracks90,
    activeDays90: c.activeDays90,
    lastAt: c.artist.lastAt
   };
  });

  ranked.sort((a, b) =>
   (b.score - a.score) ||
   (b.isSpotifyId - a.isSpotifyId) ||
   (b.plays - a.plays) ||
   a.name.localeCompare(b.name, 'tr')
  );

  // Deduplicate by Spotify ID or lowercase name, never force-fill < limit
  const out = [];
  const seenIds = new Set();
  for (const r of ranked) {
   if (seenIds.has(r.id)) continue;
   seenIds.add(r.id);
   out.push(r);
   if (out.length >= limit) break;
  }
  return out;
 }

 /**
  * Computes repetition penalty and freshness bonus from recommendation history.
  * Stronger anti-repetition on consecutive refreshes; old favorites return after cooldown.
  */
 function computeRecPenalty(t, recHistory, nowMs) {
  const h = getRecHist(recHistory, t.id);
  if (!h || !h.recCount) {
   return { recPenalty: 0, freshnessBonus: 0.24, recCount: 0, daysSinceRec: 999, playedAfterRec: false };
  }
  const lastRecAt = Number(h.lastRecAt) || 0;
  const hoursSinceRec = lastRecAt ? Math.max(0, (nowMs - lastRecAt) / HOUR_MS) : 9999;
  const daysSinceRec = hoursSinceRec / 24;

  let base = 0;
  if (hoursSinceRec < 12) base = 1.05;
  else if (daysSinceRec < 3) base = 0.72;
  else if (daysSinceRec < 7) base = 0.42;
  else if (daysSinceRec < 14) base = 0.20;
  else if (daysSinceRec < 21) base = 0.08;
  else base = 0;

  const consec = Math.max(0, Number(h.consecutiveCount) || 0);
  const consecMult = consec >= 2 ? (1 + 0.32 * Math.min(4, consec - 1)) : 1;

  const playedAfter = !!h.playedAfterRec;
  let behaviorMult = 1;
  if (playedAfter) {
   behaviorMult = 0.72;
  } else if (h.recCount >= 2) {
   behaviorMult = 1.38;
  }

  const recPenalty = Math.min(2.1, base * consecMult * behaviorMult);
  const freshnessBonus = daysSinceRec >= 21 ? 0.10 : 0;
  return { recPenalty, freshnessBonus, recCount: h.recCount, daysSinceRec, playedAfterRec: playedAfter };
 }

 function scoreTrack(t, feat, recHistory, uid, slot) {
  const { artistMap, coArtistMap, sessionCoMap, albumMap, maxPlays, maxArtistPlays, maxLikedArtist, nowMs, tier } = feat;
  const reasons = [];

  // 1. Listening affinity & repeat tendency
  const trackAffinity = t.plays > 0 ? Math.log1p(t.plays) / Math.log1p(maxPlays) : 0;
  const recentIntensity = Math.min(1, (t.recent7d * 1.4 + Math.max(0, t.recent30d - t.recent7d) * 0.65 + Math.max(0, t.recent90d - t.recent30d) * 0.2) / 6);
  const repeatTendency = t.recent14d >= 2 ? Math.min(1, t.recent14d / 4) : (t.plays >= 4 ? 0.4 : 0);

  let artistAffinity = 0;
  let likedArtistScore = 0;
  let risingScore = 0;
  let decliningArtist = false;
  let coArtistScore = 0;
  let sessionCoScore = 0;

  const len = Math.max(t.artistIds.length, t.artistNames.length);
  for (let i = 0; i < len; i++) {
   const name = t.artistNames[i] || '';
   const aid = t.artistIds[i] || (name ? 'name:' + name.toLowerCase() : '');
   const a = artistMap.get(aid);
   if (!a) continue;

   artistAffinity = Math.max(artistAffinity, Math.log1p(a.plays) / Math.log1p(maxArtistPlays));
   if (a.likedCount > 0) {
    likedArtistScore = Math.max(likedArtistScore, Math.log1p(a.likedCount) / Math.log1p(maxLikedArtist));
   }
   if (a.isRising) {
    risingScore = Math.max(risingScore, Math.min(1, (a.trendRatio - 1) / 2));
   }
   if (a.isDeclining) decliningArtist = true;

   const mates = coArtistMap.get(aid);
   if (mates) {
    for (const [mId, w] of mates) {
     const ma = artistMap.get(mId);
     if (ma && (ma.plays >= 4 || ma.likedCount >= 1)) {
      coArtistScore = Math.max(coArtistScore, Math.min(1, 0.5 + w * 0.08));
     }
    }
   }
   const sMates = sessionCoMap.get(aid);
   if (sMates) {
    for (const [mId, w] of sMates) {
     const ma = artistMap.get(mId);
     if (ma && (ma.plays >= 4 || ma.likedCount >= 1)) {
      sessionCoScore = Math.max(sessionCoScore, Math.min(1, 0.35 + w * 0.12));
     }
    }
   }
  }

  // 2. Like signal
  const likeSignal = t.isLiked
   ? (t.plays === 0 ? 0.85 : t.daysSinceLast >= 30 ? 0.90 : 0.68)
   : 0;

  // 3. Album affinity
  const albKey = t.albumId || (t.album ? t.album.toLowerCase().trim() : '');
  const alb = albKey ? albumMap.get(albKey) : null;
  const likedAlbumScore = alb && alb.likedCount > 0 ? Math.min(1, alb.likedCount / 3) : 0;
  const albumAffinity = alb && alb.trackCount > 1 ? Math.min(1, (alb.plays / 10 + likedAlbumScore) * 0.5) : 0;

  // 4. Musical affinity
  const musicalAffinity = Math.max(coArtistScore, sessionCoScore, likedAlbumScore * 0.85, albumAffinity * 0.65);

  // 5. Recency & Nostalgia / Archive
  const recency = t.lastAt ? Math.exp(-t.daysSinceLast / 21) : (t.isLiked ? Math.exp(-t.daysSinceLiked / 35) * 0.5 : 0.05);
  const nostalgia = (t.plays >= 3 || t.isLiked) && t.daysSinceLast >= 21
   ? Math.min(1, t.daysSinceLast / 75) * Math.min(1, Math.max(t.plays, t.isLiked ? 4 : 0) / 8)
   : 0;
  const archiveDepth = t.daysSinceLast >= 60 && (t.plays >= 2 || t.isLiked)
   ? Math.min(1, t.daysSinceLast / 120) * 0.7 + Math.min(0.3, t.plays / 15)
   : 0;

  // 6. Discovery potential
  const discoveryPotential = t.plays <= 3
   ? (t.plays === 0 ? 0.55 : 0.38) + musicalAffinity * 0.35 + likedArtistScore * 0.25 + (t.inPlaylist || t.fromArtistTop ? 0.15 : 0)
   : 0;

  // 7. Overplay penalty
  const overplayPenalty = (maxPlays >= 8 && t.plays > maxPlays * 0.72) ? 0.24 : (t.recent7d >= 5 ? 0.18 : 0);

  // 8. Recommendation History penalty
  const recInfo = computeRecPenalty(t, recHistory, nowMs);

  // 9. Adaptive tier weights
  let wListen, wRecency, wLike, wAffinity, wTrend, wNostalgia;
  if (tier === 'new') {
   wListen = 0.20; wRecency = 0.22; wLike = 0.30; wAffinity = 0.18; wTrend = 0.06; wNostalgia = 0.04;
  } else if (tier === 'medium') {
   wListen = 0.28; wRecency = 0.20; wLike = 0.20; wAffinity = 0.16; wTrend = 0.10; wNostalgia = 0.06;
  } else {
   wListen = 0.26; wRecency = 0.18; wLike = 0.18; wAffinity = 0.18; wTrend = 0.12; wNostalgia = 0.08;
  }

  const listenAffinity = 0.45 * trackAffinity + 0.35 * artistAffinity + 0.20 * repeatTendency;
  const jitter = (hashSeed(`${uid}:${slot}:${t.id}`) - 0.5) * 0.12;

  const total =
   listenAffinity * wListen +
   Math.max(recency, recentIntensity * 0.85) * wRecency +
   Math.max(likeSignal, likedArtistScore * 0.65) * wLike +
   musicalAffinity * wAffinity +
   risingScore * wTrend +
   nostalgia * wNostalgia +
   recInfo.freshnessBonus -
   recInfo.recPenalty -
   overplayPenalty +
   jitter;

  if (t.isLiked) reasons.push('Beğenilen şarkı');
  if (trackAffinity > 0.6) reasons.push('Sık dinlediklerinden');
  if (risingScore > 0.35) reasons.push('Son dönemde yükselen sanatçı');
  if (sessionCoScore > 0.35 || coArtistScore > 0.35) reasons.push('Müzikal yakınlık');
  if (nostalgia > 0.35) reasons.push('Özlenen favori');
  if (t.plays === 0 && (t.isLiked || t.inPlaylist || t.fromArtistTop)) reasons.push('Yeni keşif adayı');

  return {
   total,
   tier,
   components: {
    listenAffinity,
    recency,
    recentIntensity,
    repeatTendency,
    likeSignal,
    likedArtistScore,
    likedAlbumScore,
    musicalAffinity,
    risingScore,
    nostalgia,
    archiveDepth,
    discoveryPotential,
    overplayPenalty,
    recPenalty: recInfo.recPenalty,
    freshnessBonus: recInfo.freshnessBonus,
    jitter
   },
   decliningArtist,
   recInfo,
   reasons
  };
 }

 function diversifyTracks(scoredItems, limit, opts = {}) {
  const cap = Math.min(MAX_COLLECTION_TRACKS, Math.max(1, Number(limit) || MAX_COLLECTION_TRACKS));
  const maxPerArtist = opts.maxPerArtist || 4;
  const maxPerAlbum = opts.maxPerAlbum || 3;

  const out = [];
  const seenIds = new Set();
  const artistCounts = new Map();
  const albumCounts = new Map();
  const deferred = [];
  let lastArtist = '';
  let lastAlbum = '';

  for (let i = 0; i < scoredItems.length; i++) {
   const item = scoredItems[i];
   const t = item.track || item;
   if (!t || !t.id || seenIds.has(t.id)) continue;

   const ak = t.primaryArtist || 'unknown';
   const al = t.album ? t.album.toLowerCase().trim() : '';
   const ac = artistCounts.get(ak) || 0;
   const alc = al ? (albumCounts.get(al) || 0) : 0;

   if (ac >= maxPerArtist || (al && alc >= maxPerAlbum) || ak === lastArtist || (al && al === lastAlbum)) {
    deferred.push(item);
    continue;
   }

   seenIds.add(t.id);
   out.push(t);
   artistCounts.set(ak, ac + 1);
   if (al) albumCounts.set(al, alc + 1);
   lastArtist = ak;
   lastAlbum = al;
   if (out.length >= cap) return out;
  }

  for (let i = 0; i < deferred.length; i++) {
   const item = deferred[i];
   const t = item.track || item;
   if (!t || !t.id || seenIds.has(t.id)) continue;
   const ak = t.primaryArtist || 'unknown';
   const al = t.album ? t.album.toLowerCase().trim() : '';
   const ac = artistCounts.get(ak) || 0;
   const alc = al ? (albumCounts.get(al) || 0) : 0;
   if (ac >= maxPerArtist + 1 || (al && alc >= maxPerAlbum + 1)) continue;

   seenIds.add(t.id);
   out.push(t);
   artistCounts.set(ak, ac + 1);
   if (al) albumCounts.set(al, alc + 1);
   if (out.length >= cap) break;
  }

  return out;
 }

 function trackMatchesArtist(t, artist) {
  if (!t || !artist) return false;
  if (isValidId(artist.id) && Array.isArray(t.artistIds) && t.artistIds.includes(artist.id)) return true;
  const targetName = String(artist.name || '').toLowerCase();
  if (targetName && Array.isArray(t.artistNames)) {
   return t.artistNames.some(n => String(n || '').toLowerCase() === targetName);
  }
  return false;
 }

 /**
  * Builds a personalized 50-track (max) discovery collection for a single favorite artist.
  * Target mix: ~50% unheard (25), ~30% rarely played (15), ~20% familiar (10).
  * Redistributes unused quota cleanly without padding unrelated tracks.
  */
 function buildArtistCollection(artist, rankIdx, scored, uid, slot) {
  const cap = MAX_ARTIST_COLLECTION_TRACKS;
  const artistTracks = scored.filter(x => !x.track.isHidden && trackMatchesArtist(x.track, artist));
  if (!artistTracks.length) return null;

  const unheard = [];
  const rare = [];
  const familiar = [];

  for (const x of artistTracks) {
   const t = x.track;
   if (t.plays === 0) unheard.push(x);
   else if (t.plays <= 3 || (t.plays <= 5 && t.daysSinceLast >= 14)) rare.push(x);
   else familiar.push(x);
  }

  const sortBucket = (arr, mode) => arr.sort((a, b) => {
   const ca = a.score.components, cb = b.score.components;
   const ja = (hashSeed(`${uid}:${slot}:a${rankIdx}:${a.track.id}`) - 0.5) * 0.14;
   const jb = (hashSeed(`${uid}:${slot}:a${rankIdx}:${b.track.id}`) - 0.5) * 0.14;
   if (mode === 'unheard') {
    const sa = ca.discoveryPotential * 0.45 + ca.likeSignal * 0.25 + ca.musicalAffinity * 0.15 + ca.freshnessBonus - ca.recPenalty + ja;
    const sb = cb.discoveryPotential * 0.45 + cb.likeSignal * 0.25 + cb.musicalAffinity * 0.15 + cb.freshnessBonus - cb.recPenalty + jb;
    return sb - sa;
   }
   if (mode === 'rare') {
    const sa = ca.nostalgia * 0.30 + ca.likeSignal * 0.25 + ca.listenAffinity * 0.20 + ca.freshnessBonus - ca.recPenalty + ja;
    const sb = cb.nostalgia * 0.30 + cb.likeSignal * 0.25 + cb.listenAffinity * 0.20 + cb.freshnessBonus - cb.recPenalty + jb;
    return sb - sa;
   }
   const sa = ca.listenAffinity * 0.38 + ca.likeSignal * 0.26 + ca.recency * 0.18 + ca.freshnessBonus - ca.overplayPenalty - ca.recPenalty + ja;
   const sb = cb.listenAffinity * 0.38 + cb.likeSignal * 0.26 + cb.recency * 0.18 + cb.freshnessBonus - cb.overplayPenalty - cb.recPenalty + jb;
   return sb - sa;
  });

  sortBucket(unheard, 'unheard');
  sortBucket(rare, 'rare');
  sortBucket(familiar, 'familiar');

  // Target quotas: 50% unheard (25), 30% rare (15), 20% familiar (10)
  const picked = [];
  const seen = new Set();
  const takeFrom = (bucket, n) => {
   let taken = 0;
   for (const item of bucket) {
    if (taken >= n) break;
    if (seen.has(item.track.id)) continue;
    seen.add(item.track.id);
    picked.push(item);
    taken++;
   }
   return taken;
  };

  const tUnheard = takeFrom(unheard, 25);
  const tRare = takeFrom(rare, 15);
  const tFamiliar = takeFrom(familiar, 10);

  // Redistribute remaining quota to buckets with available candidates
  let rem = cap - (tUnheard + tRare + tFamiliar);
  if (rem > 0) {
   for (const bucket of [unheard, rare, familiar]) {
    if (rem <= 0) break;
    const extra = takeFrom(bucket, rem);
    rem -= extra;
   }
  }

  if (!picked.length) return null;

  // Album diversity within the artist's 50-track list
  const tracks = diversifyTracks(picked, cap, { maxPerArtist: cap, maxPerAlbum: 4 });
  const palettes = [
   ['#1a5c3a', '#06140c'],
   ['#245269', '#071117'],
   ['#4b346b', '#0d0914'],
   ['#6b3d28', '#150b07'],
   ['#574c19', '#121006']
  ];
  const [c1, c2] = palettes[rankIdx % palettes.length];
  const num = rankIdx + 1;

  return {
   id: `fav-artist-${num}`,
   titleKey: 'collection.favArtistTitle',
   subtitleKey: 'collection.favArtistSub',
   descKey: 'collection.favArtistDesc',
   title: `En Sevdiğin Sanatçı #${num}`,
   subtitle: artist.name,
   desc: `${artist.name} için yeni keşifler, az dinlediklerin ve tanıdık favorilerden oluşan özel seçki.`,
   icon: `#${num}`,
   c1,
   c2,
   artistId: artist.id,
   artistName: artist.name,
   artistRank: num,
   isArtistCollection: true,
   tracks,
   _meta: {
    unheardCount: tracks.filter(t => t.plays === 0).length,
    rareCount: tracks.filter(t => t.plays >= 1 && t.plays <= 3).length,
    familiarCount: tracks.filter(t => t.plays > 3).length
   }
  };
 }

 /**
  * Builds the 6th new collection: "Favorilerinin Karması" (max 100 tracks).
  * Balanced round-robin weave across all detected top artists (up to 5).
  * No single artist dominates; empty slots redistribute cleanly.
  */
 function buildFavoritesMix(topArtists, artistCollections, scored, uid, slot) {
  if (!topArtists.length) return null;
  const k = topArtists.length;
  const cap = MAX_COLLECTION_TRACKS;

  // Build per-artist ranked candidate lists (reusing artist collection blend + remaining tracks)
  const colByArtist = new Map();
  for (const c of artistCollections) colByArtist.set(c.artistId, c.tracks || []);

  const perArtistPools = topArtists.map((artist, idx) => {
   const primary = colByArtist.get(artist.id) || [];
   const primaryIds = new Set(primary.map(t => t.id));
   const extra = scored
    .filter(x => !x.track.isHidden && !primaryIds.has(x.track.id) && trackMatchesArtist(x.track, artist))
    .sort((a, b) => b.score.total - a.score.total)
    .map(x => x.track);
   // Interleave unheard/rare/familiar inside each artist pool
   const combined = primary.concat(extra);
   return { artist, idx, pool: combined, cursor: 0, taken: 0 };
  });

  // Balanced soft target per artist (e.g. for k=5: [22, 21, 20, 19, 18] -> sum 100; never lets #1 dominate)
  const base = Math.floor(cap / k);
  const maxQuota = Math.min(cap, Math.ceil(cap / k) + 3);
  const out = [];
  const seenIds = new Set();
  let lastAlbum = '';
  let lastArtist = '';

  // Round-robin weave across artists for cohesive playlist flow
  let progress = true;
  while (out.length < cap && progress) {
   progress = false;
   for (let pass = 0; pass < perArtistPools.length && out.length < cap; pass++) {
    const entry = perArtistPools[pass];
    if (entry.taken >= maxQuota && perArtistPools.some(e => e.taken < base && e.cursor < e.pool.length)) {
     continue;
    }
    let picked = null;
    // Try to pick next track avoiding back-to-back same album
    for (let i = entry.cursor; i < entry.pool.length; i++) {
     const t = entry.pool[i];
     if (!t || !t.id || seenIds.has(t.id)) continue;
     const al = t.album ? t.album.toLowerCase().trim() : '';
     if ((al && al === lastAlbum) || (t.primaryArtist === lastArtist && k > 1)) {
      continue;
     }
     picked = t;
     break;
    }
    // Relax album/artist spacing for this entry if needed
    if (!picked) {
     while (entry.cursor < entry.pool.length) {
      const t = entry.pool[entry.cursor++];
      if (t && t.id && !seenIds.has(t.id)) {
       picked = t;
       break;
      }
     }
    }
    if (picked) {
     seenIds.add(picked.id);
     out.push(picked);
     entry.taken++;
     lastAlbum = picked.album ? picked.album.toLowerCase().trim() : '';
     lastArtist = picked.primaryArtist || '';
     progress = true;
    }
   }
  }

  // Second pass if any artist had spare tracks and we are under cap
  if (out.length < cap) {
   let more = true;
   while (out.length < cap && more) {
    more = false;
    for (const entry of perArtistPools) {
     if (out.length >= cap) break;
     for (let i = 0; i < entry.pool.length; i++) {
      const t = entry.pool[i];
      if (t && t.id && !seenIds.has(t.id)) {
       seenIds.add(t.id);
       out.push(t);
       entry.taken++;
       more = true;
       break;
      }
     }
    }
   }
  }

  if (out.length < 3) return null;

  const names = topArtists.slice(0, 3).map(a => a.name).join(', ') + (topArtists.length > 3 ? '…' : '');
  return {
   id: 'favorilerinin-karmasi',
   titleKey: 'collection.favorilerininKarmasiTitle',
   subtitleKey: 'collection.favorilerininKarmasiSub',
   descKey: 'collection.favorilerininKarmasiDesc',
   title: 'Favorilerinin Karması',
   subtitle: names,
   desc: `En sevdiğin ${k} sanatçının yeni keşifleri ve favorilerinden dengeli olarak harmanlanan 100 şarkılık özel seçki.`,
   icon: '❖',
   c1: '#15663e',
   c2: '#071710',
   isMixCollection: true,
   tracks: out.slice(0, cap),
   _meta: {
    artistCount: k,
    perArtist: perArtistPools.map(e => ({ id: e.artist.id, name: e.artist.name, count: e.taken }))
   }
  };
 }

 function buildTimeAndSeasonCollections(feat, scored, uid, slot) {
  const out = [];
  const eligible = scored.filter(x => x.track && !x.track.isHidden && x.track.plays > 0);
  if (eligible.length < 4) return out;

  const makeTimeCol = (cfg) => {
   const ranked = [];
   let directCount = 0;
   for (let i = 0; i < eligible.length; i++) {
    const x = eligible[i];
    const t = x.track;
    const slotPlays = Number(t.hourSlots?.[cfg.slotKey]) || 0;
    if (slotPlays > 0) directCount++;
    const seed = hashSeed(`${uid}|${cfg.id}|${t.id}|${slot}`);
    const sc = cfg.score(x, t, slotPlays) + seed * 0.12 - (x.recPenalty || 0) * 0.8;
    if (sc > 0.05) ranked.push({ track: t, score: sc, _slotPlays: slotPlays });
   }
   ranked.sort((a, b) => (b._slotPlays > 0) - (a._slotPlays > 0) || b.score - a.score);
   const picked = diversifyTracks(ranked, 50, { maxPerArtist: 4, maxPerAlbum: 3 });
   if (picked.length < 4) return null;
   const hasDirectPlays = directCount >= 4;
   return {
    id: cfg.id,
    titleKey: cfg.titleKey,
    subtitleKey: cfg.subtitleKey,
    descKey: hasDirectPlays ? cfg.descKey : cfg.fallbackDescKey,
    hasDirectPlays,
    title: cfg.title,
    subtitle: cfg.subtitle,
    desc: hasDirectPlays ? cfg.desc : cfg.fallbackDesc,
    icon: cfg.icon,
    c1: cfg.c1,
    c2: cfg.c2,
    isMoodTimeCollection: true,
    timeWindow: cfg.windowLabel,
    tracks: picked
   };
  };

  const timeConfigs = [
   {
    id: 'erkenci',
    slotKey: 'early',
    titleKey: 'collection.erkenciTitle',
    subtitleKey: 'collection.erkenciSub',
    descKey: 'collection.erkenciDesc',
    fallbackDescKey: 'collection.erkenciFallbackDesc',
    title: 'Erkenci',
    subtitle: '05:30 – 10:30',
    windowLabel: '05:30 – 10:30',
    desc: 'Sabah saatlerinde en sık dinlediğin, güne başlarken tercih ettiğin dinamik parçalar.',
    fallbackDesc: 'Sabah saatlerine ve güne enerjik başlamaya uygun favori parçaların.',
    icon: '☀',
    c1: '#6e4f16',
    c2: '#141006',
    score: (x, t, sp) => sp * 3.2 + Math.log1p(t.recent30d) * 1.4 + (Number(x.total ?? x.score?.total ?? x.score) || 0) * 0.65
   },
   {
    id: 'ogle-molasi',
    slotKey: 'noon',
    titleKey: 'collection.ogleMolasiTitle',
    subtitleKey: 'collection.ogleMolasiSub',
    descKey: 'collection.ogleMolasiDesc',
    fallbackDescKey: 'collection.ogleMolasiFallbackDesc',
    title: 'Öğle Molası',
    subtitle: '11:30 – 15:00',
    windowLabel: '11:30 – 15:00',
    desc: 'Gün ortasında çalışma veya mola aralarında sık tekrarladığın tempolu parçalar.',
    fallbackDesc: 'Gün ortası temposuna ve kısa molalara eşlik edecek favori parçaların.',
    icon: '⚡',
    c1: '#1a5440',
    c2: '#07120e',
    score: (x, t, sp) => sp * 3.2 + Math.log1p(t.recent14d) * 1.5 + (Number(x.total ?? x.score?.total ?? x.score) || 0) * 0.65
   },
   {
    id: 'uykudan-once',
    slotKey: 'evening',
    titleKey: 'collection.uykudanOnceTitle',
    subtitleKey: 'collection.uykudanOnceSub',
    descKey: 'collection.uykudanOnceDesc',
    fallbackDescKey: 'collection.uykudanOnceFallbackDesc',
    title: 'Uykudan Önce',
    subtitle: '21:00 – 00:30',
    windowLabel: '21:00 – 00:30',
    desc: 'Akşam kapanışında dinlediğin, sevdiğin sanatçılara ait daha sakin parçalar.',
    fallbackDesc: 'Akşam kapanışı için sevdiğin sanatçılardan seçilen sakin parçalar.',
    icon: '☾',
    c1: '#2d3561',
    c2: '#090b16',
    score: (x, t, sp) => sp * 3.4 + (t.isLiked ? 1.5 : 0) + Math.log1p(t.plays) * 0.7 + (Number(x.total ?? x.score?.total ?? x.score) || 0) * 0.6
   },
   {
    id: 'gece-kusu',
    slotKey: 'night',
    titleKey: 'collection.geceKusuTitle',
    subtitleKey: 'collection.geceKusuSub',
    descKey: 'collection.geceKusuDesc',
    fallbackDescKey: 'collection.geceKusuFallbackDesc',
    title: 'Gece Kuşu',
    subtitle: '00:30 – 05:00',
    windowLabel: '00:30 – 05:00',
    desc: 'Gece yarısından sonra dinlediğin derin odaklı veya nostaljik parçalar.',
    fallbackDesc: 'Gece yarısı sonrası derin odak ve nostalji için arşivinden seçilen parçalar.',
    icon: '✦',
    c1: '#3b2152',
    c2: '#0c0712',
    score: (x, t, sp) => sp * 3.6 + Math.log1p(t.olderPlays) * 1.3 + (Number(x.total ?? x.score?.total ?? x.score) || 0) * 0.55
   }
  ];

  for (const cfg of timeConfigs) {
   const col = makeTimeCol(cfg);
   if (col) out.push(col);
  }

  const seasonMeta = {
   winter: { titleKey: 'collection.seasonWinterTitle', subtitleKey: 'collection.seasonWinterSub', descKey: 'collection.seasonWinterDesc', title: 'Kış Seçkisi', subtitle: 'Kış Havası', desc: 'Kış aylarındaki dinleme alışkanlıkların ve bu dönemin öne çıkan favorileri.', icon: '❄', c1: '#1d4466', c2: '#070f18' },
   spring: { titleKey: 'collection.seasonSpringTitle', subtitleKey: 'collection.seasonSpringSub', descKey: 'collection.seasonSpringDesc', title: 'İlkbahar Seçkisi', subtitle: 'Taze Ritimler', desc: 'İlkbahar aylarındaki dinlemelerin ve taze favorilerin.', icon: '✿', c1: '#1d5c42', c2: '#07120d' },
   summer: { titleKey: 'collection.seasonSummerTitle', subtitleKey: 'collection.seasonSummerSub', descKey: 'collection.seasonSummerDesc', title: 'Yaz Seçkisi', subtitle: 'Yaz Enerjisi', desc: 'Yaz aylarında öne çıkan enerjik şarkıların.', icon: '☼', c1: '#6e4714', c2: '#140d06' },
   autumn: { titleKey: 'collection.seasonAutumnTitle', subtitleKey: 'collection.seasonAutumnSub', descKey: 'collection.seasonAutumnDesc', title: 'Sonbahar Seçkisi', subtitle: 'Sonbahar Havası', desc: 'Sonbahar dönemindeki dinlemelerin ve sıcak favorilerin.', icon: '❦', c1: '#63331c', c2: '#140a06' }
  }[feat.currentSeason || 'winter'];

  const sRanked = [];
  for (let i = 0; i < eligible.length; i++) {
   const x = eligible[i], t = x.track;
   const sPlays = Number(t.seasonPlays?.[feat.currentSeason]) || 0;
   const seed = hashSeed(`${uid}|season|${feat.currentSeason}|${t.id}|${slot}`);
   const sc = sPlays * 2.4 + Math.log1p(t.recent30d) * 1.4 + (Number(x.total ?? x.score?.total ?? x.score) || 0) * 0.7 + seed * 0.15 - (x.recPenalty || 0) * 0.8;
   sRanked.push({ track: t, score: sc, _sPlays: sPlays });
  }
  sRanked.sort((a, b) => (b._sPlays > 0) - (a._sPlays > 0) || b.score - a.score);
  const seasonPicked = diversifyTracks(sRanked, 60, { maxPerArtist: 4, maxPerAlbum: 3 });
  if (seasonPicked.length >= 4) {
   out.push({
    id: 'mevsim-seckisi',
    titleKey: seasonMeta.titleKey,
    subtitleKey: seasonMeta.subtitleKey,
    descKey: seasonMeta.descKey,
    title: seasonMeta.title,
    subtitle: seasonMeta.subtitle,
    desc: seasonMeta.desc,
    icon: seasonMeta.icon,
    c1: seasonMeta.c1,
    c2: seasonMeta.c2,
    isMoodTimeCollection: true,
    tracks: seasonPicked
   });
  }
  return out;
 }

 function buildRecommendations(input) {
  const uid = String(input?.uid || 'anon');
  const nowMs = Number(input?.nowMs) || Date.now();
  const slot = Number.isFinite(Number(input?.slot)) ? Number(input.slot) : Math.floor(nowMs / (6 * HOUR_MS));
  const recHistory = input?.recHistory || null;

  const feat = extractUserSignals({ ...input, nowMs });
  const topArtists = computeTopFavoriteArtists(feat, 5);
  feat.topArtists = topArtists;

  if (!feat.tracks.length) return { collections: [], topArtists, feat };

  const scored = feat.tracks
   .filter(t => !t.isHidden)
   .map(t => {
    const s = scoreTrack(t, feat, recHistory, uid, slot);
    return {
     track: Object.assign({}, t, { _score: s, _reasons: s.reasons }),
     score: s
    };
   });

  const crossUsed = new Map();
  const markCrossUsed = (list, weight = 1) => {
   for (let i = 0; i < list.length; i++) {
    const id = list[i].id;
    crossUsed.set(id, (crossUsed.get(id) || 0) + weight);
   }
  };
  const crossPenalty = (id, unit = 0.24) => (crossUsed.get(id) || 0) * unit;

  // --- Existing Collections (Preserved) ---
  // 1. Yeniden Keşfet
  const yenidenPool = scored
   .filter(x => {
    const t = x.track;
    if (t.recent7d > 0) return false;
    return (t.plays >= 3 && t.daysSinceLast >= 21) ||
     (t.isLiked && t.plays >= 1 && t.daysSinceLast >= 25) ||
     (x.score.decliningArtist && t.daysSinceLast >= 18);
   })
   .sort((a, b) => {
    const sa = a.score.components.nostalgia * 0.42 + a.score.components.likeSignal * 0.24 + a.score.components.listenAffinity * 0.24 + a.score.components.freshnessBonus - a.score.components.recPenalty + a.score.components.jitter;
    const sb = b.score.components.nostalgia * 0.42 + b.score.components.likeSignal * 0.24 + b.score.components.listenAffinity * 0.24 + b.score.components.freshnessBonus - b.score.components.recPenalty + b.score.components.jitter;
    return sb - sa;
   });
  const yeniden = diversifyTracks(yenidenPool, MAX_COLLECTION_TRACKS, { maxPerArtist: 4, maxPerAlbum: 3 });
  markCrossUsed(yeniden.slice(0, 40), 1);

  // 2. Uzun Zamandır Dinlemediklerin
  const usedYeniden = new Set(yeniden.slice(0, 35).map(t => t.id));
  const uzunAll = scored.filter(x => x.track.daysSinceLast >= 60 && (x.track.plays >= 2 || (x.track.isLiked && x.track.daysSinceLiked >= 45)));
  const uzunDistinct = uzunAll.filter(x => !usedYeniden.has(x.track.id));
  const uzunPool = (uzunDistinct.length >= 6 ? uzunDistinct : uzunAll)
   .sort((a, b) => {
    const sa = a.score.components.archiveDepth * 0.45 + a.score.components.listenAffinity * 0.28 + a.score.components.likeSignal * 0.20 + a.score.components.freshnessBonus - a.score.components.recPenalty - crossPenalty(a.track.id, 0.25) + a.score.components.jitter;
    const sb = b.score.components.archiveDepth * 0.45 + b.score.components.listenAffinity * 0.28 + b.score.components.likeSignal * 0.20 + b.score.components.freshnessBonus - b.score.components.recPenalty - crossPenalty(b.track.id, 0.25) + b.score.components.jitter;
    return sb - sa;
   });
  const uzunZamandir = diversifyTracks(uzunPool, MAX_COLLECTION_TRACKS, { maxPerArtist: 4, maxPerAlbum: 3 });
  markCrossUsed(uzunZamandir.slice(0, 35), 1);

  // 3. Yeni Keşifler
  const yeniPool = scored
   .filter(x => {
    const t = x.track;
    if (t.plays > 3 || t.recent7d >= 2) return false;
    return t.plays === 0 || t.daysSinceFirst <= 60 || x.score.components.risingScore > 0.15 || x.score.components.musicalAffinity > 0.2 || x.score.components.likedArtistScore > 0.2;
   })
   .sort((a, b) => {
    const sa = a.score.components.discoveryPotential * 0.38 + a.score.components.musicalAffinity * 0.28 + a.score.components.risingScore * 0.20 + a.score.components.likeSignal * 0.12 + a.score.components.freshnessBonus - a.score.components.recPenalty - crossPenalty(a.track.id, 0.22) + a.score.components.jitter;
    const sb = b.score.components.discoveryPotential * 0.38 + b.score.components.musicalAffinity * 0.28 + b.score.components.risingScore * 0.20 + b.score.components.likeSignal * 0.12 + b.score.components.freshnessBonus - b.score.components.recPenalty - crossPenalty(b.track.id, 0.22) + b.score.components.jitter;
    return sb - sa;
   });
  const yeniKesifler = diversifyTracks(yeniPool, MAX_COLLECTION_TRACKS, { maxPerArtist: 3, maxPerAlbum: 2 });
  markCrossUsed(yeniKesifler.slice(0, 35), 1);

  // 4. Beğendiklerine Benzer
  const benzerPool = scored
   .filter(x => {
    const t = x.track, c = x.score.components;
    if (feat.maxPlays >= 10 && t.plays > feat.maxPlays * 0.72) return false;
    return c.likedArtistScore > 0 || c.likedAlbumScore > 0 || (t.isLiked && t.plays <= 3) || (t.isLiked && t.daysSinceLast >= 14);
   })
   .sort((a, b) => {
    const sa = a.score.components.likedArtistScore * 0.34 + a.score.components.likedAlbumScore * 0.26 + a.score.components.musicalAffinity * 0.24 + (a.track.isLiked && a.track.plays === 0 ? 0.22 : 0) + a.score.components.freshnessBonus - a.score.components.recPenalty - crossPenalty(a.track.id, 0.24) + a.score.components.jitter;
    const sb = b.score.components.likedArtistScore * 0.34 + b.score.components.likedAlbumScore * 0.26 + b.score.components.musicalAffinity * 0.24 + (b.track.isLiked && b.track.plays === 0 ? 0.22 : 0) + b.score.components.freshnessBonus - b.score.components.recPenalty - crossPenalty(b.track.id, 0.24) + b.score.components.jitter;
    return sb - sa;
   });
  const begendiklerineBenzer = diversifyTracks(benzerPool, MAX_COLLECTION_TRACKS, { maxPerArtist: 4, maxPerAlbum: 3 });
  markCrossUsed(begendiklerineBenzer.slice(0, 35), 1);

  // 5. Favori Sanatçılarından
  const favArtistIds = new Set(
   topArtists.map(a => a.id)
    .concat(feat.artists.slice(0, 12).map(a => a.id))
    .concat(feat.artists.filter(a => a.isRising).slice(0, 5).map(a => a.id))
    .concat(feat.artists.filter(a => a.likedCount >= 2).slice(0, 6).map(a => a.id))
  );
  const favPool = scored
   .filter(x => x.track.artistIds.some(id => favArtistIds.has(id)) || x.track.artistNames.some(n => favArtistIds.has('name:' + n.toLowerCase())))
   .sort((a, b) => {
    const sa = a.score.components.listenAffinity * 0.32 + a.score.components.likeSignal * 0.24 + a.score.components.risingScore * 0.20 + a.score.components.freshnessBonus - a.score.components.overplayPenalty - a.score.components.recPenalty - crossPenalty(a.track.id, 0.18) + a.score.components.jitter;
    const sb = b.score.components.listenAffinity * 0.32 + b.score.components.likeSignal * 0.24 + b.score.components.risingScore * 0.20 + b.score.components.freshnessBonus - b.score.components.overplayPenalty - b.score.components.recPenalty - crossPenalty(b.track.id, 0.18) + b.score.components.jitter;
    return sb - sa;
   });
  const favoriSanatcilar = diversifyTracks(favPool, MAX_COLLECTION_TRACKS, { maxPerArtist: 5, maxPerAlbum: 3 });
  markCrossUsed(favoriSanatcilar.slice(0, 30), 1);

  // 6. Sana Özel
  const sanaPool = scored
   .slice()
   .sort((a, b) => (b.score.total - crossPenalty(b.track.id, 0.18)) - (a.score.total - crossPenalty(a.track.id, 0.18)));
  const sana = diversifyTracks(sanaPool, MAX_COLLECTION_TRACKS, { maxPerArtist: 3, maxPerAlbum: 2 });

  // 7. Son Zamanlarda Dinlediklerin
  let recentCandidates = scored.filter(x => x.track.lastAt && x.track.daysSinceLast <= 14);
  if (recentCandidates.length < 4) recentCandidates = scored.filter(x => x.track.lastAt && x.track.daysSinceLast <= 30);
  const recentPool = recentCandidates.sort((a, b) => (b.track.lastAt - a.track.lastAt) || (b.track.recent14d - a.track.recent14d));
  const sonZamanlarda = diversifyTracks(recentPool, MAX_COLLECTION_TRACKS, { maxPerArtist: 4, maxPerAlbum: 3 });

  const out = [];
  if (sana.length >= 4) {
   out.push({
    id: 'sana-ozel',
    titleKey: 'collection.sanaOzelTitle',
    subtitleKey: 'collection.sanaOzelSub',
    descKey: 'collection.sanaOzelDesc',
    title: 'Made For You',
    subtitle: 'Personal mix',
    desc: 'Crafted from your listening habits, likes, seasonal trends, and diversity balance.',
    icon: '✦',
    c1: '#1d5c3c',
    c2: '#07120c',
    tracks: sana,
    _meta: { tier: feat.tier, savedCount: feat.savedCount }
   });
  }
  if (yeniden.length >= 4) {
   out.push({
    id: 'yeniden-kesfet',
    titleKey: 'collection.yenidenTitle',
    subtitleKey: 'collection.yenidenSub',
    descKey: 'collection.yenidenDesc',
    title: 'Rediscover',
    subtitle: 'Missed favorites',
    desc: 'Tracks you loved in the past and haven\'t played in a while.',
    icon: '↻',
    c1: '#633326',
    c2: '#160b08',
    tracks: yeniden
   });
  }
  if (yeniKesifler.length >= 4) {
   out.push({
    id: 'yeni-kesifler',
    titleKey: 'collection.yeniTitle',
    subtitleKey: 'collection.yeniSub',
    descKey: 'collection.yeniDesc',
    title: 'New Discoveries',
    subtitle: 'Fresh selection',
    desc: 'Tracks you\'ve barely played or can rediscover from your library.',
    icon: '★',
    c1: '#5c4a17',
    c2: '#141006',
    tracks: yeniKesifler
   });
  }
  if (begendiklerineBenzer.length >= 4) {
   out.push({
    id: 'begendiklerine-benzer',
    titleKey: 'collection.benzerTitle',
    subtitleKey: 'collection.benzerSub',
    descKey: 'collection.benzerDesc',
    title: 'Similar to Your Likes',
    subtitle: 'Like affinity',
    desc: 'Selected from artists, albums, and musical neighbors of your liked songs.',
    icon: '♥',
    c1: '#1b4d3e',
    c2: '#061410',
    tracks: begendiklerineBenzer
   });
  }
  if (favoriSanatcilar.length >= 4 && favArtistIds.size >= 2) {
   out.push({
    id: 'favori-sanatcilar',
    titleKey: 'collection.favTitle',
    subtitleKey: 'collection.favSub',
    descKey: 'collection.favDesc',
    title: 'From Favorite Artists',
    subtitle: 'Featured artists',
    desc: 'Tracks from your most-played, liked, and recently rising artists.',
    icon: '♫',
    c1: '#3f2c63',
    c2: '#0d0916',
    tracks: favoriSanatcilar
   });
  }
  if (uzunZamandir.length >= 4) {
   out.push({
    id: 'uzun-zamandir',
    titleKey: 'collection.uzunTitle',
    subtitleKey: 'collection.uzunSub',
    descKey: 'collection.uzunDesc',
    title: 'Long Time No Hear',
    subtitle: 'From the archive',
    desc: 'Past tracks you haven\'t played in a long time.',
    icon: '▤',
    c1: '#24405c',
    c2: '#070d14',
    tracks: uzunZamandir
   });
  }
  if (sonZamanlarda.length >= 3) {
   out.push({
    id: 'son-zamanlarda',
    titleKey: 'collection.sonTitle',
    subtitleKey: 'collection.sonSub',
    descKey: 'collection.sonDesc',
    title: 'Recently Played',
    subtitle: 'Current rotation',
    desc: 'Tracks standing out in your recent listening.',
    icon: '◷',
    c1: '#174a5c',
    c2: '#061014',
    tracks: sonZamanlarda
   });
  }

  // --- New 6 Collections: 5 Top-Artist Collections + 1 Favorites Mix ---
  const artistCollections = [];
  for (let i = 0; i < topArtists.length; i++) {
   const ac = buildArtistCollection(topArtists[i], i, scored, uid, slot);
   if (ac) {
    artistCollections.push(ac);
    out.push(ac);
   }
  }

  const mixCol = buildFavoritesMix(topArtists, artistCollections, scored, uid, slot);
  if (mixCol) {
   out.push(mixCol);
  }

  const timeSeasonCols = buildTimeAndSeasonCollections(feat, scored, uid, slot);
  for (const tsc of timeSeasonCols) out.push(tsc);

  return { collections: out, topArtists, feat };
 }

 return {
  MAX_COLLECTION_TRACKS,
  MAX_ARTIST_COLLECTION_TRACKS,
  extractUserSignals,
  computeTopFavoriteArtists,
  computeRecPenalty,
  scoreTrack,
  diversifyTracks,
  buildRecommendations,
  classifyUserTier,
  hashSeed
 };
});
