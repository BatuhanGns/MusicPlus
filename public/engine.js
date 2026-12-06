/* MusicPlus 2.0 — Personalized Music Recommendation Engine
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

 /**
  * Single-pass, memory-efficient multi-window feature extraction.
  * Does not clone `rows` or `summary`.
  */
 function extractUserSignals(input) {
  const nowMs = Number(input?.nowMs) || Date.now();
  const rows = Array.isArray(input?.rows) ? input.rows : [];
  const summary = Array.isArray(input?.summary) ? input.summary : [];
  const savedTracks = Array.isArray(input?.savedTracks) ? input.savedTracks : [];
  const extraTracks = Array.isArray(input?.extraTracks) ? input.extraTracks : [];
  const songMetaMap = input?.songMetaMap || null;

  const trackMap = new Map();
  const artistMap = new Map();
  const coArtistMap = new Map();
  const sessionCoMap = new Map();
  const albumMap = new Map();

  const cut7 = nowMs - 7 * DAY_MS;
  const cut14 = nowMs - 14 * DAY_MS;
  const cut30 = nowMs - 30 * DAY_MS;
  const cut45 = nowMs - 45 * DAY_MS;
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
     fromArtistTop: false
    };
    trackMap.set(id, t);
   }
   return t;
  };

  const linkArtists = (map, a1, a2, weight) => {
   if (!a1 || !a2 || a1 === a2) return;
   let m = map.get(a1);
   if (!m) { m = new Map(); map.set(a1, m); }
   m.set(a2, (m.get(a2) || 0) + weight);
  };

  let totalPlays = 0;
  let prevSessionArtist = '';
  let prevSessionAt = 0;

  // 1. Detailed listening history (current year / local rows)
  for (let i = 0; i < rows.length; i++) {
   const r = rows[i];
   if (!Array.isArray(r)) continue;
   const id = String(r[1] || '').trim();
   if (!isValidId(id)) continue;
   const at = Date.parse(r[0]);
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

  // 4. Extra discovery pool (cached playlist tracks, artist top-tracks)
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
   if (ex.source === 'artist_top') t.fromArtistTop = true;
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
      lastAt: 0
     };
     artistMap.set(aid, a);
    }
    a.plays += t.plays;
    a.recent7d += t.recent7d;
    a.recent14d += t.recent14d;
    a.recent30d += t.recent30d;
    a.recent90d += t.recent90d;
    a.olderPlays += t.olderPlays;
    if (t.isLiked) a.likedCount++;
    a.trackCount++;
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
  const tier = classifyUserTier(totalPlays, uniquePlayedTracks);

  return {
   nowMs,
   tier,
   totalPlays,
   uniquePlayedTracks,
   savedCount: savedTracks.length,
   tracks,
   artists,
   artistMap,
   coArtistMap,
   sessionCoMap,
   albumMap,
   maxPlays,
   maxArtistPlays,
   maxLikedArtist
  };
 }

 /**
  * Computes repetition penalty and freshness bonus from recommendation history.
  * Recommended, Played, and Liked are treated as 3 separate signals.
  */
 function computeRecPenalty(t, recHistory, nowMs) {
  const h = getRecHist(recHistory, t.id);
  if (!h || !h.recCount) {
   return { recPenalty: 0, freshnessBonus: 0.22, recCount: 0, daysSinceRec: 999, playedAfterRec: false };
  }
  const lastRecAt = Number(h.lastRecAt) || 0;
  const hoursSinceRec = lastRecAt ? Math.max(0, (nowMs - lastRecAt) / HOUR_MS) : 9999;
  const daysSinceRec = hoursSinceRec / 24;

  let base = 0;
  if (hoursSinceRec < 12) base = 0.92;
  else if (daysSinceRec < 3) base = 0.62;
  else if (daysSinceRec < 7) base = 0.36;
  else if (daysSinceRec < 14) base = 0.16;
  else if (daysSinceRec < 21) base = 0.06;
  else base = 0;

  const consec = Math.max(0, Number(h.consecutiveCount) || 0);
  const consecMult = consec >= 2 ? (1 + 0.30 * Math.min(4, consec - 1)) : 1;

  // Played after recommendation vs ignored
  const playedAfter = !!h.playedAfterRec;
  let behaviorMult = 1;
  if (playedAfter) {
   // User engaged with it -> normal cooldown, never permanently banned
   behaviorMult = 0.72;
  } else if (h.recCount >= 2) {
   // Ignored multiple times -> stronger cooldown
   behaviorMult = 1.35;
  }

  const recPenalty = Math.min(1.85, base * consecMult * behaviorMult);
  const freshnessBonus = daysSinceRec >= 21 ? 0.08 : 0;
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

  // 2. Like signal (separate from plays!)
  const likeSignal = t.isLiked
   ? (t.plays === 0 ? 0.85 : t.daysSinceLast >= 30 ? 0.90 : 0.68)
   : 0;

  // 3. Album affinity
  const albKey = t.albumId || (t.album ? t.album.toLowerCase().trim() : '');
  const alb = albKey ? albumMap.get(albKey) : null;
  const likedAlbumScore = alb && alb.likedCount > 0 ? Math.min(1, alb.likedCount / 3) : 0;
  const albumAffinity = alb && alb.trackCount > 1 ? Math.min(1, (alb.plays / 10 + likedAlbumScore) * 0.5) : 0;

  // 4. Musical affinity (real fields only)
  const musicalAffinity = Math.max(coArtistScore, sessionCoScore, likedAlbumScore * 0.85, albumAffinity * 0.65);

  // 5. Recency & Nostalgia / Archive
  const recency = t.lastAt ? Math.exp(-t.daysSinceLast / 21) : (t.isLiked ? Math.exp(-t.daysSinceLiked / 35) * 0.5 : 0.05);
  const nostalgia = (t.plays >= 3 || t.isLiked) && t.daysSinceLast >= 21
   ? Math.min(1, t.daysSinceLast / 75) * Math.min(1, Math.max(t.plays, t.isLiked ? 4 : 0) / 8)
   : 0;
  const archiveDepth = t.daysSinceLast >= 60 && (t.plays >= 2 || t.isLiked)
   ? Math.min(1, t.daysSinceLast / 120) * 0.7 + Math.min(0.3, t.plays / 15)
   : 0;

  // 6. Discovery potential (unheard / low-play tracks with affinity)
  const discoveryPotential = t.plays <= 3
   ? (t.plays === 0 ? 0.55 : 0.38) + musicalAffinity * 0.35 + likedArtistScore * 0.25 + (t.inPlaylist || t.fromArtistTop ? 0.15 : 0)
   : 0;

  // 7. Overplay penalty (prevent same top-played songs from dominating)
  const overplayPenalty = (maxPlays >= 8 && t.plays > maxPlays * 0.72) ? 0.24 : (t.recent7d >= 5 ? 0.18 : 0);

  // 8. Recommendation History penalty (anti-repetition)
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
  const jitter = (hashSeed(`${uid}:${slot}:${t.id}`) - 0.5) * 0.10;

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

 /**
  * Controlled post-scoring diversity re-ranking:
  * - Strict unique track IDs per collection
  * - Max tracks per artist & per album
  * - Prevents back-to-back same artist or same album when alternatives exist
  */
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
   const t = item.track;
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

  // Second pass: relax consecutive-artist/album constraint, still respect artist/album caps
  for (let i = 0; i < deferred.length; i++) {
   const item = deferred[i];
   const t = item.track;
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

 function buildRecommendations(input) {
  const uid = String(input?.uid || 'anon');
  const nowMs = Number(input?.nowMs) || Date.now();
  const slot = Number.isFinite(Number(input?.slot)) ? Number(input.slot) : Math.floor(nowMs / (6 * HOUR_MS));
  const recHistory = input?.recHistory || null;

  const feat = extractUserSignals({ ...input, nowMs });
  if (!feat.tracks.length) return { collections: [], feat };

  const scored = feat.tracks.map(t => {
   const s = scoreTrack(t, feat, recHistory, uid, slot);
   return {
    track: Object.assign({}, t, { _score: s, _reasons: s.reasons }),
    score: s
   };
  });

  // Track how many collections already picked a track (to keep collections distinct)
  const crossUsed = new Map();
  const markCrossUsed = (list, weight = 1) => {
   for (let i = 0; i < list.length; i++) {
    const id = list[i].id;
    crossUsed.set(id, (crossUsed.get(id) || 0) + weight);
   }
  };
  const crossPenalty = (id, unit = 0.24) => (crossUsed.get(id) || 0) * unit;

  // 1. Yeniden Keşfet (30+ days unplayed favorites, or liked & unplayed recently, or declining favorite artists)
  const yenidenPool = scored
   .filter(x => {
    const t = x.track, c = x.score.components;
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

  // 2. Uzun Zamandır Dinlemediklerin (60+ days archive, distinct from Yeniden Keşfet)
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

  // 3. Yeni Keşifler (low-play or unheard tracks from likes, playlists, artist-top, co-artists)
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

  // 4. Beğendiklerine Benzer (artist/album/co-artist affinity to liked tracks + liked unheard gems)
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

  // 5. Favori Sanatçılarından (top played, liked & rising artists)
  const favArtistIds = new Set(
   feat.artists.slice(0, 12).map(a => a.id)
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

  // 6. Sana Özel (adaptive personal mix with anti-repetition and cross-collection penalty)
  const sanaPool = scored
   .slice()
   .sort((a, b) => (b.score.total - crossPenalty(b.track.id, 0.18)) - (a.score.total - crossPenalty(a.track.id, 0.18)));
  const sana = diversifyTracks(sanaPool, MAX_COLLECTION_TRACKS, { maxPerArtist: 3, maxPerAlbum: 2 });

  // 7. Son Zamanlarda Dinlediklerin (recent 14-30d active stream, capped at 100)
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

  return { collections: out, feat };
 }

 return {
  MAX_COLLECTION_TRACKS,
  extractUserSignals,
  computeRecPenalty,
  scoreTrack,
  diversifyTracks,
  buildRecommendations,
  classifyUserTier,
  hashSeed
 };
});
