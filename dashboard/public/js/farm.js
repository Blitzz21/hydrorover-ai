// Farm map for the "Location & setup" page:
// a spinning globe to find the farm, the farm pin with its address, the rover's loop (up to 5 points)
// and the lettuce stops pinned on that loop. The page (Blazor) owns saving; this file owns the map.
window.hydroFarm = (() => {
  const PH = [[4.2, 116.0], [21.6, 127.2]];
  const MAX_LOOP = 5, MAX_STOPS = 1000, SNAP_PX = 30;
  let map, ref, base = {}, mode = 'view', defaultSide = 'Both';
  let farm = null, loop = [], stops = [], loopLayer = null, stopLayer = null;
  let rover = null, trail = null, me = null, meRing = null, watchId = null, hint = null, readout = null;
  let shared = null, sharedRing = null; // the owner's shared location and the circle the farm pin must stay in
  const fmt = (v) => Number(v).toFixed(6);
  const call = (m, ...a) => { if (ref) ref.invokeMethodAsync(m, ...a).catch(() => { }); };

  const farmIcon = () => L.divIcon({ className: 'farm-pin', html: '<span><svg viewBox="0 0 24 24"><path d="M12 21s7-6.2 7-11.5A7 7 0 0 0 5 9.5C5 14.8 12 21 12 21z"/><path d="M12 13.5c-2.2 0-3.4-1.6-3.4-3.6 1.9-.1 3.4.8 3.4 3.6zm0 0c2.2 0 3.4-1.6 3.4-3.6-1.9-.1-3.4.8-3.4 3.6z" class="leaf"/></svg></span>', iconSize: [38, 46], iconAnchor: [19, 44] });
  const roverIcon = () => L.divIcon({ className: 'rover-marker', html: '<span></span>', iconSize: [22, 22], iconAnchor: [11, 11] });
  const loopIcon = (n) => L.divIcon({ className: 'loop-pt', html: '<span>' + n + '</span>', iconSize: [26, 26], iconAnchor: [13, 13] });
  const stopIcon = (n, side) => L.divIcon({ className: 'stop-pt side-' + side.toLowerCase(), html: '<span>' + n + '</span>', iconSize: [22, 22], iconAnchor: [11, 11] });

  // ───────── geometry: the loop and snapping stops onto it ─────────
  const closed = () => loop.length >= 3;
  function segments() {
    const s = [];
    for (let i = 0; i < loop.length - 1; i++) s.push([loop[i], loop[i + 1]]);
    if (closed()) s.push([loop[loop.length - 1], loop[0]]);
    return s;
  }
  /** Nearest point on the loop: {lat, lng, along (metres from point 1), seg, px (screen distance)}. */
  function snap(ll) {
    const segs = segments();
    if (!segs.length) return null;
    const p = map.latLngToLayerPoint(ll);
    let best = null, acc = 0;
    segs.forEach(([a, b], i) => {
      const A = map.latLngToLayerPoint(a), B = map.latLngToLayerPoint(b);
      const c = L.LineUtil.closestPointOnSegment(p, A, B);
      const at = map.layerPointToLatLng(c);
      const d = p.distanceTo(c);
      if (!best || d < best.px) best = { lat: at.lat, lng: at.lng, along: acc + map.distance(a, at), seg: i, px: d };
      acc += map.distance(a, b);
    });
    return best;
  }
  function loopLength() { return segments().reduce((t, [a, b]) => t + map.distance(a, b), 0); }
  function resnapAll() {
    if (loop.length < 2) { stops = []; return; }
    stops = stops.map(s => { const r = snap([s.lat, s.lng]); return r ? { ...s, lat: r.lat, lng: r.lng, along: r.along, seg: r.seg } : s; });
    order();
  }
  function order() { stops.sort((a, b) => a.along - b.along); }

  // ───────── drawing ─────────
  function drawLoop() {
    if (loopLayer) loopLayer.remove();
    loopLayer = L.layerGroup().addTo(map);
    if (loop.length >= 2) {
      L.polyline(closed() ? [...loop, loop[0]] : loop, { color: '#22c55e', weight: 6, opacity: .9, className: 'loop-line' }).addTo(loopLayer);
      // arrows showing the driving direction
      segments().forEach(([a, b]) => {
        const A = map.latLngToLayerPoint(a), B = map.latLngToLayerPoint(b);
        const ang = Math.atan2(B.y - A.y, B.x - A.x) * 180 / Math.PI;
        const mid = map.layerPointToLatLng(A.add(B).divideBy(2));
        L.marker(mid, { interactive: false, icon: L.divIcon({ className: 'loop-arrow', html: '<span style="transform:rotate(' + ang + 'deg)">➤</span>', iconSize: [16, 16], iconAnchor: [8, 8] }) }).addTo(loopLayer);
      });
    }
    loop.forEach((p, i) => {
      const m = L.marker(p, { icon: loopIcon(i + 1), draggable: mode === 'loop', zIndexOffset: 600 }).addTo(loopLayer);
      m.bindTooltip('Loop point ' + (i + 1) + (i === 0 ? ' · start' : ''), { direction: 'top', offset: [0, -12] });
      m.on('drag', () => { const q = m.getLatLng(); loop[i] = [q.lat, q.lng]; });
      m.on('dragend', () => { drawLoop(); resnapAll(); drawStops(); reportLoop(); reportStops(); });
    });
  }

  function drawStops() {
    if (stopLayer) stopLayer.remove();
    stopLayer = L.layerGroup().addTo(map);
    const segs = segments();
    stops.forEach((s, i) => {
      const seg = segs[s.seg] || segs[0];
      // Left/right are relative to the driving direction along the loop.
      if (seg) {
        const A = map.latLngToLayerPoint(seg[0]), B = map.latLngToLayerPoint(seg[1]);
        const len = Math.max(1, A.distanceTo(B)), dx = (B.x - A.x) / len, dy = (B.y - A.y) / len;
        const P = map.latLngToLayerPoint([s.lat, s.lng]);
        const sides = s.side === 'Both' ? [1, -1] : s.side === 'Left' ? [1] : [-1];
        sides.forEach(k => {
          const q = map.layerPointToLatLng(L.point(P.x + k * dy * 17, P.y - k * dx * 17));
          L.circleMarker(q, { radius: 6, color: '#166534', weight: 1.5, fillColor: '#86efac', fillOpacity: 1, interactive: false }).addTo(stopLayer);
        });
      }
      const m = L.marker([s.lat, s.lng], { icon: stopIcon(i + 1, s.side), draggable: mode === 'stops', zIndexOffset: 700 }).addTo(stopLayer);
      m.bindTooltip('Stop ' + (i + 1) + ' · ' + (s.side === 'Both' ? 'left and right' : s.side.toLowerCase()) + (mode === 'stops' ? ' · click to change side' : ''), { direction: 'top', offset: [0, -10] });
      m.on('click', () => {
        if (mode !== 'stops') return;
        s.side = s.side === 'Left' ? 'Both' : s.side === 'Both' ? 'Right' : 'Left';
        drawStops(); reportStops();
      });
      m.on('dragend', () => {
        const r = snap(m.getLatLng());
        if (r) Object.assign(s, { lat: r.lat, lng: r.lng, along: r.along, seg: r.seg });
        order(); drawStops(); reportStops();
      });
    });
  }

  function reportLoop() { call('OnLoopChanged', loop.map(p => ({ lat: p[0], lng: p[1] })), Math.round(loopLength() * 10) / 10); }
  function reportStops() { call('OnStopsChanged', stops.map((s, i) => ({ n: i + 1, lat: s.lat, lng: s.lng, side: s.side, alongM: Math.round(s.along * 100) / 100 }))); }
  function say(text) { call('OnMapHint', text || ''); }

  function placeFarm(lat, lng) {
    if (!farm) {
      farm = L.marker([lat, lng], { icon: farmIcon(), draggable: mode === 'pin' && !!shared, zIndexOffset: 500 }).addTo(map);
      farm.on('dragend', () => {
        let p = farm.getLatLng();
        // The farm must be where the owner really is: keep the pin inside the circle around their shared location.
        if (shared && map.distance(p, shared.ll) > shared.r) {
          const k = shared.r / map.distance(p, shared.ll);
          p = L.latLng(shared.ll.lat + (p.lat - shared.ll.lat) * k, shared.ll.lng + (p.lng - shared.ll.lng) * k);
          farm.setLatLng(p);
          say('The pin can move at most ' + Math.round(shared.r) + ' m from your shared location.');
        }
        call('OnPinMoved', p.lat, p.lng);
      });
    } else farm.setLatLng([lat, lng]);
    farm.bindTooltip('Farm · ' + fmt(lat) + ', ' + fmt(lng), { direction: 'top', offset: [0, -40] });
  }

  function setHint() {
    if (!hint) return;
    const text = {
      pin: '<b>Farm pin</b> · set from your shared location · drag it a little to fine-tune',
      loop: '<b>Rover loop</b> · click up to ' + MAX_LOOP + ' points in the order the rover drives · drag to adjust',
      stops: '<b>Lettuce stops</b> · click on the green loop line to add a stop · click a stop to change its side',
      view: ''
    }[mode];
    hint.getContainer().innerHTML = text;
    hint.getContainer().style.display = text ? '' : 'none';
  }

  function onClick(e) {
    const { lat, lng } = e.latlng;
    if (mode === 'pin') return say(farm ? 'Drag the pin to fine-tune it. It can move only a little from where you shared your location.' : 'Share your location to pin your farm.');
    if (mode === 'loop') {
      if (loop.length >= MAX_LOOP) return say('The loop has the maximum of ' + MAX_LOOP + ' points. Drag a point to move it, or remove one from the list.');
      loop.push([lat, lng]); say('');
      drawLoop(); resnapAll(); drawStops(); reportLoop(); reportStops();
      return;
    }
    if (mode === 'stops') {
      if (loop.length < 2) return say('Draw the rover loop first (step 2).');
      const r = snap(e.latlng);
      if (!r || r.px > SNAP_PX) return say('Click on the green loop line: stops must sit on the rover’s path.');
      if (stops.length >= MAX_STOPS) return say('That is the most stops one map can hold (' + MAX_STOPS + ').');
      stops.push({ lat: r.lat, lng: r.lng, along: r.along, seg: r.seg, side: defaultSide });
      order(); say(''); drawStops(); reportStops();
      return;
    }
    L.popup({ className: 'coord-popup' }).setLatLng(e.latlng)
      .setContent('<b>' + fmt(lat) + ', ' + fmt(lng) + '</b><button type="button" data-copy="' + fmt(lat) + ', ' + fmt(lng) + '">Copy</button>')
      .openOn(map);
  }

  // ───────── address lookup (OpenStreetMap Nominatim, max 1 request a second) ─────────
  let lastLookup = 0;
  async function nominatim(path) {
    const wait = 1100 - (Date.now() - lastLookup);
    if (wait > 0) await new Promise(r => setTimeout(r, wait));
    lastLookup = Date.now();
    const res = await fetch('https://nominatim.openstreetmap.org/' + path + (path.includes('?') ? '&' : '?') + 'format=jsonv2&addressdetails=1&accept-language=en');
    if (!res.ok) throw new Error('The address service did not answer (' + res.status + '). Try again in a moment.');
    return res.json();
  }
  // Overpass (what is mapped near a point). Public servers go down at times, so try each in turn.
  const OVERPASS = ['https://overpass-api.de/api/interpreter', 'https://maps.mail.ru/osm/tools/overpass/api/interpreter', 'https://overpass.kumi.systems/api/interpreter'];
  async function overpass(q) {
    const tries = OVERPASS.flatMap(url => [[url, 'GET'], [url, 'POST']]);
    const deadline = Date.now() + 20000; // give up after 20 s in total; the owner can still confirm the spot
    for (const [url, method] of tries) {
      const left = deadline - Date.now();
      if (left < 1500) break;
      try {
        const ctl = new AbortController(), t = setTimeout(() => ctl.abort(), Math.min(8000, left));
        const res = method === 'GET'
          ? await fetch(url + '?data=' + encodeURIComponent(q), { signal: ctl.signal })
          : await fetch(url, { method: 'POST', body: 'data=' + encodeURIComponent(q), headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, signal: ctl.signal });
        clearTimeout(t);
        if (!res.ok) continue;
        const j = await res.json().catch(() => null);
        if (j && Array.isArray(j.elements)) return j;
      } catch { /* next server */ }
    }
    throw new Error('No map server answered.');
  }
  function address(a, display) {
    a = a || {};
    const region = a.region || a.state || '';
    const province = a.province || (a.region && a.state && a.state !== a.region ? a.state : '') || a.county || a.state_district || '';
    return {
      country: a.country || '',
      region,
      province: province === region ? '' : province,
      city: a.city || a.town || a.municipality || '',
      barangay: a.quarter || a.village || a.suburb || a.neighbourhood || a.hamlet || a.city_district || '',
      display: display || ''
    };
  }

  // ───────── touring globe (d3-geo + world map, loaded only when needed) ─────────
  // Until the owner shares their location, the globe flies to a different place every 3 seconds and zooms in on it.
  // It never suggests where the farm is: the farm can only be pinned at the owner's real, shared location.
  const globe = (() => {
    const PLACES = [
      ['Tokyo', 'Japan', 35.68, 139.69], ['Seoul', 'South Korea', 37.57, 126.98], ['Bangkok', 'Thailand', 13.75, 100.5],
      ['Paris', 'France', 48.86, 2.35], ['New York', 'United States of America', 40.71, -74.0], ['Cairo', 'Egypt', 30.04, 31.24],
      ['Sydney', 'Australia', -33.87, 151.21], ['Hanoi', 'Vietnam', 21.03, 105.85], ['Rome', 'Italy', 41.9, 12.5],
      ['São Paulo', 'Brazil', -23.55, -46.63], ['New Delhi', 'India', 28.61, 77.21], ['Nairobi', 'Kenya', -1.29, 36.82],
      ['Madrid', 'Spain', 40.42, -3.7], ['Mexico City', 'Mexico', 19.43, -99.13], ['Jakarta', 'Indonesia', -6.2, 106.85],
      ['London', 'United Kingdom', 51.5, -0.13], ['Beijing', 'China', 39.9, 116.4], ['Toronto', 'Canada', 43.65, -79.38],
      ['Manila', 'Philippines', 14.6, 120.98], ['Cape Town', 'South Africa', -33.92, 18.42]
    ];
    const LEG = 3000, FLY = 1300;
    let el, canvas, ctx, proj, path, land, borders, countries, raf, w = 0, h = 0, base = 1, loadP = null;
    let rot = [-139.69, -35.68, 0], zoom = 1, leg = null, idx = -1, focus = null, me = null;
    const script = (src) => new Promise((res, rej) => { const s = document.createElement('script'); s.src = src; s.onload = res; s.onerror = () => rej(new Error('Could not load ' + src)); document.head.appendChild(s); });
    function load() {
      if (loadP) return loadP;
      loadP = (window.d3 && window.d3.geoOrthographic ? Promise.resolve() : script('https://cdn.jsdelivr.net/npm/d3-array@3').then(() => script('https://cdn.jsdelivr.net/npm/d3-geo@3')))
        .then(() => window.topojson ? null : script('https://cdn.jsdelivr.net/npm/topojson-client@3'))
        .then(() => fetch('https://cdn.jsdelivr.net/npm/world-atlas@2/countries-110m.json'))
        .then(r => r.json())
        .then(world => {
          land = topojson.feature(world, world.objects.land);
          borders = topojson.mesh(world, world.objects.countries, (a, b) => a !== b);
          countries = topojson.feature(world, world.objects.countries).features;
        });
      loadP.catch(() => { loadP = null; });
      return loadP;
    }
    function size() {
      const r = el.getBoundingClientRect(), dpr = window.devicePixelRatio || 1;
      w = r.width; h = r.height;
      canvas.width = w * dpr; canvas.height = h * dpr;
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      proj = d3.geoOrthographic().fitExtent([[16, 16], [w - 16, h - 16]], { type: 'Sphere' }).clipAngle(90);
      base = proj.scale();
      path = d3.geoPath(proj, ctx);
    }
    const country = (name) => countries && countries.find(f => f.properties && f.properties.name === name);
    /** How far to zoom so the country fills about 60% of the view (bigger countries zoom less). */
    function fitZoom(c, r) {
      if (!c) return 3;
      const keep = [proj.rotate(), proj.scale()];
      proj.rotate(r).scale(base);
      const [[x0, y0], [x1, y1]] = d3.geoPath(proj).bounds(c);
      proj.rotate(keep[0]).scale(keep[1]);
      const z = Math.min(w * .6 / Math.max(1, x1 - x0), h * .6 / Math.max(1, y1 - y0));
      return Math.max(1.6, Math.min(9, z));
    }
    function next(t) {
      idx = (idx + 1) % PLACES.length;
      const [city, cname, lat, lng] = PLACES[idx];
      const to = [-lng, -lat, 0], c = country(cname);
      leg = { t0: t, from: [...rot], fromZ: zoom, to, toZ: fitZoom(c, to), place: { city, cname, lat, lng, c } };
    }
    const ease = (k) => k < .5 ? 2 * k * k : 1 - Math.pow(-2 * k + 2, 2) / 2;
    function step(t) {
      if (!leg) { if (!me) next(t); else return; }
      const dt = t - leg.t0;
      const k = Math.min(1, dt / FLY), e = ease(k);
      let dl = leg.to[0] - leg.from[0]; dl = ((dl + 540) % 360) - 180;
      rot = [leg.from[0] + dl * e, leg.from[1] + (leg.to[1] - leg.from[1]) * e, 0];
      // fly out, then in: zoom dips half way so the trip between places reads as travel
      const mid = Math.min(leg.fromZ, leg.toZ, 1.3);
      zoom = k < .5 ? leg.fromZ + (mid - leg.fromZ) * ease(k * 2) : mid + (leg.toZ - mid) * ease((k - .5) * 2);
      focus = k > .75 ? leg.place : null;
      if (k >= 1) { rot[0] += (dt - FLY) * .0015; zoom = leg.toZ * (1 + (dt - FLY) / (LEG - FLY) * .06); }
      if (!me && dt >= LEG) next(t);
    }
    const visible = (lat, lng) => d3.geoDistance([lng, lat], [-rot[0], -rot[1]]) < Math.PI / 2 - .02;
    function pill(x, y, text, sub, color) {
      ctx.font = '800 15px Manrope, sans-serif';
      const tw = ctx.measureText(text).width; ctx.font = '600 11px "DM Sans", sans-serif';
      const sw = sub ? ctx.measureText(sub).width : 0, bw = Math.max(tw, sw) + 24, bh = sub ? 44 : 30, bx = x - bw / 2, by = y - bh - 18;
      ctx.beginPath(); ctx.roundRect ? ctx.roundRect(bx, by, bw, bh, 10) : ctx.rect(bx, by, bw, bh);
      ctx.fillStyle = 'rgba(255,255,255,.95)'; ctx.fill();
      ctx.beginPath(); ctx.moveTo(x - 7, by + bh); ctx.lineTo(x + 7, by + bh); ctx.lineTo(x, by + bh + 8); ctx.fill();
      ctx.textAlign = 'center'; ctx.fillStyle = color;
      ctx.font = '800 15px Manrope, sans-serif'; ctx.fillText(text, x, by + 20);
      if (sub) { ctx.font = '600 11px "DM Sans", sans-serif'; ctx.fillStyle = '#4b6253'; ctx.fillText(sub, x, by + 36); }
    }
    function dot(x, y, t, fill, ring) {
      const pulse = 7 + 8 * ((t / 1200) % 1);
      ctx.beginPath(); ctx.arc(x, y, pulse + 4, 0, 7); ctx.fillStyle = ring; ctx.fill();
      ctx.beginPath(); ctx.arc(x, y, 6, 0, 7); ctx.fillStyle = fill; ctx.fill(); ctx.strokeStyle = '#fff'; ctx.lineWidth = 2; ctx.stroke();
    }
    function draw(t) {
      proj.rotate(rot).scale(base * zoom);
      ctx.clearRect(0, 0, w, h);
      const [cx, cy] = proj.translate(), r = proj.scale();
      const g = ctx.createRadialGradient(cx - r * .35, cy - r * .35, r * .1, cx, cy, r);
      g.addColorStop(0, '#3b82c4'); g.addColorStop(1, '#0b2e52');
      ctx.beginPath(); path({ type: 'Sphere' }); ctx.fillStyle = g; ctx.fill();
      ctx.beginPath(); path(d3.geoGraticule10()); ctx.strokeStyle = 'rgba(255,255,255,.10)'; ctx.lineWidth = .6; ctx.stroke();
      ctx.beginPath(); path(land); ctx.fillStyle = '#4caf50'; ctx.fill();
      const p = leg && leg.place;
      if (p && p.c && !me) { ctx.beginPath(); path(p.c); ctx.fillStyle = '#b5f07a'; ctx.fill(); ctx.strokeStyle = '#facc15'; ctx.lineWidth = 2; ctx.stroke(); }
      ctx.beginPath(); path(borders); ctx.strokeStyle = 'rgba(20,60,20,.55)'; ctx.lineWidth = .6; ctx.stroke();
      ctx.beginPath(); path({ type: 'Sphere' }); ctx.strokeStyle = 'rgba(255,255,255,.35)'; ctx.lineWidth = 1.2; ctx.stroke();
      if (me && visible(me.lat, me.lng)) {
        const [x, y] = proj([me.lng, me.lat]);
        dot(x, y, t, '#2563eb', 'rgba(37,99,235,.28)'); pill(x, y, 'You are here', 'Pinning your farm…', '#1d4ed8');
      } else if (focus && visible(focus.lat, focus.lng)) {
        const [x, y] = proj([focus.lng, focus.lat]);
        dot(x, y, t, '#facc15', 'rgba(250,204,21,.3)'); pill(x, y, focus.cname === 'United States of America' ? 'United States' : focus.cname, focus.city, '#14532d');
      }
    }
    function frame(t) { step(t); draw(t); raf = requestAnimationFrame(frame); }
    return {
      async show(id) {
        el = document.getElementById(id);
        if (!el) return false;
        el.classList.add('on');
        try { await load(); } catch { el.classList.remove('on'); return false; }
        if (!canvas) { canvas = document.createElement('canvas'); el.prepend(canvas); ctx = canvas.getContext('2d'); window.addEventListener('resize', () => { if (el && el.offsetParent) size(); }); }
        size();
        cancelAnimationFrame(raf); raf = requestAnimationFrame(frame);
        return true;
      },
      hide() { if (el) el.classList.remove('on'); cancelAnimationFrame(raf); },
      /** Fly to the owner's real location and stop touring. */
      to(lat, lng) { me = { lat, lng }; leg = { t0: performance.now(), from: [...rot], fromZ: zoom, to: [-lng, -lat, 0], toZ: 7, place: null }; },
      /** Back to touring the world (the owner hasn't shared their location). */
      clear() { me = null; leg = null; },
      place() { return leg && leg.place ? leg.place.cname : ''; },
      dispose() { cancelAnimationFrame(raf); canvas = null; el = null; }
    };
  })();

  return {
    init(id, o, dotnet) {
      ref = dotnet;
      const el = document.getElementById(id);
      if (!el) return false;
      if (map) { map.remove(); map = null; }
      farm = rover = trail = me = meRing = loopLayer = stopLayer = shared = sharedRing = null;
      if (!window.L) { el.innerHTML = '<div class="map-empty"><b>Map library unavailable</b><small>The map needs an internet connection to load.</small></div>'; return false; }
      map = L.map(id, { zoomControl: true, worldCopyJump: true });
      base.street = L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', { maxZoom: 21, maxNativeZoom: 19, attribution: '© OpenStreetMap' });
      base.sat = L.tileLayer('https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}', { maxZoom: 21, maxNativeZoom: 19, attribution: 'Imagery © Esri' });
      base.street.addTo(map);
      L.control.layers({ 'Map': base.street, 'Satellite': base.sat }, null, { position: 'topright' }).addTo(map);
      L.control.scale({ imperial: false }).addTo(map);
      const Readout = L.Control.extend({ onAdd() { const d = L.DomUtil.create('div', 'map-readout'); d.textContent = 'Point at the map to see coordinates'; return d; } });
      readout = new Readout({ position: 'bottomleft' }).addTo(map);
      const Hint = L.Control.extend({ onAdd() { const d = L.DomUtil.create('div', 'map-hint'); L.DomEvent.disableClickPropagation(d); return d; } });
      hint = new Hint({ position: 'topleft' }).addTo(map);
      map.on('mousemove', (e) => { readout.getContainer().textContent = fmt(e.latlng.lat) + ', ' + fmt(e.latlng.lng); });
      map.on('click', onClick);
      map.on('zoomend', () => { drawLoop(); drawStops(); });
      map.on('popupopen', (e) => {
        const b = e.popup.getElement() && e.popup.getElement().querySelector('[data-copy]');
        if (b) b.onclick = () => { navigator.clipboard && navigator.clipboard.writeText(b.dataset.copy); b.textContent = 'Copied'; };
      });

      trail = L.polyline((o.trail || []), { color: '#16a34a', weight: 4, opacity: .85, dashArray: '1 7', lineCap: 'round' }).addTo(map);
      if (o.farm) placeFarm(o.farm[0], o.farm[1]);
      if (o.hasFix) rover = L.marker([o.lat, o.lng], { icon: roverIcon(), zIndexOffset: 800 }).addTo(map).bindPopup('Rover');
      loop = (o.loop || []).map(p => [p.lat, p.lng]);
      const anchor = o.farm || (o.hasFix ? [o.lat, o.lng] : null);
      if (anchor) map.setView(anchor, 18); else map.fitBounds(PH);
      stops = (o.stops || []).map(s => ({ lat: s.lat, lng: s.lng, side: s.side || 'Both', along: s.alongM || 0, seg: 0 }));
      resnapAll();
      drawLoop(); drawStops();
      mode = 'view'; setHint();
      return true;
    },
    setMode(m) {
      if (!map) return;
      mode = m;
      map.getContainer().classList.toggle('pin-mode', m !== 'view');
      // The pin can be dragged only after the owner shared their location this visit (and only inside that circle).
      if (farm) { m === 'pin' && shared ? farm.dragging.enable() : farm.dragging.disable(); }
      if ((m === 'loop' || m === 'stops') && !map.hasLayer(base.sat)) { map.removeLayer(base.street); base.sat.addTo(map); }
      if ((m === 'loop' || m === 'stops') && farm && map.getZoom() < 17) map.setView(farm.getLatLng(), 19);
      drawLoop(); drawStops(); setHint(); say('');
    },
    setDefaultSide(s) { defaultSide = s; },
    /** Length of the loop in metres (0 until it has 2 points). */
    length() { return map && loop.length >= 2 ? Math.round(loopLength() * 10) / 10 : 0; },
    /** The owner's shared location: the farm pin may move only inside this circle (accuracy, 50–300 m). */
    setShared(lat, lng, accuracy) {
      if (!map) return;
      const r = Math.max(50, Math.min(300, accuracy || 50));
      shared = { ll: L.latLng(lat, lng), r };
      if (sharedRing) sharedRing.remove();
      sharedRing = L.circle(shared.ll, { radius: r, color: '#2563eb', weight: 1.5, dashArray: '4 6', fillOpacity: .06, interactive: false }).addTo(map);
    },
    setPin(lat, lng, fly) {
      if (!map) return;
      placeFarm(lat, lng);
      if (fly) map.flyTo([lat, lng], Math.max(map.getZoom(), 18), { duration: 1 });
    },
    clearPin() { if (farm) { farm.remove(); farm = null; } },
    removeLoopPoint(i) { loop.splice(i, 1); drawLoop(); resnapAll(); drawStops(); reportLoop(); reportStops(); },
    clearLoop() { loop = []; stops = []; drawLoop(); drawStops(); reportLoop(); reportStops(); },
    setStopSide(i, side) { if (stops[i]) { stops[i].side = side; drawStops(); reportStops(); } },
    removeStop(i) { stops.splice(i, 1); drawStops(); reportStops(); },
    clearStops() { stops = []; drawStops(); reportStops(); },
    /** Puts back the saved loop and stops (used by "Discard changes"). */
    load(savedLoop, savedStops) {
      loop = (savedLoop || []).map(p => [p.lat, p.lng]);
      stops = (savedStops || []).map(s => ({ lat: s.lat, lng: s.lng, side: s.side || 'Both', along: s.alongM || 0, seg: 0 }));
      resnapAll(); drawLoop(); drawStops(); reportLoop(); reportStops();
    },
    focus(what) {
      if (!map) return;
      const pts = [...(farm ? [farm.getLatLng()] : []), ...loop, ...stops.map(s => [s.lat, s.lng])];
      if (what === 'rover' && rover) return map.setView(rover.getLatLng(), 19, { animate: true });
      if (pts.length > 1) map.fitBounds(L.latLngBounds(pts).pad(.25), { maxZoom: 20 });
      else if (pts.length === 1) map.setView(pts[0], 19);
      else map.fitBounds(PH);
    },
    update(lat, lng, hasFix) {
      if (!map) return;
      if (!hasFix) { if (rover) { rover.remove(); rover = null; } return; }
      if (!rover) rover = L.marker([lat, lng], { icon: roverIcon(), zIndexOffset: 800 }).addTo(map).bindPopup('Rover');
      rover.setLatLng([lat, lng]);
      const pts = trail.getLatLngs(), last = pts[pts.length - 1];
      if (!last || last.lat !== lat || last.lng !== lng) { pts.push(L.latLng(lat, lng)); if (pts.length > 300) pts.shift(); trail.setLatLngs(pts); }
    },
    /** One location reading from this device. Resolves [lat, lng, accuracyMetres] or rejects with a message. */
    locate() {
      return new Promise((resolve, reject) => {
        if (!navigator.geolocation) return reject('This browser cannot share its location. Open this page on a phone or laptop that can.');
        navigator.geolocation.getCurrentPosition(
          (p) => resolve([p.coords.latitude, p.coords.longitude, Math.round(p.coords.accuracy)]),
          (e) => reject(e.code === 1 ? 'The browser blocked location access. Allow location for this site in the browser’s settings, then press Find me.' : 'Could not get your location. Turn on location (GPS) on this device and press Find me.'),
          { enableHighAccuracy: true, timeout: 15000, maximumAge: 0 });
      });
    },
    /** Shows (or stops showing) this device's live position as a blue dot. */
    watchMe(on) {
      if (watchId != null) { navigator.geolocation.clearWatch(watchId); watchId = null; }
      if (me) { me.remove(); me = null; } if (meRing) { meRing.remove(); meRing = null; }
      if (!on || !navigator.geolocation || !map) return;
      watchId = navigator.geolocation.watchPosition((p) => {
        const ll = [p.coords.latitude, p.coords.longitude];
        if (!me) {
          meRing = L.circle(ll, { radius: p.coords.accuracy, color: '#2563eb', weight: 1, fillOpacity: .08, interactive: false }).addTo(map);
          me = L.circleMarker(ll, { radius: 7, color: '#fff', weight: 2, fillColor: '#2563eb', fillOpacity: 1 }).addTo(map).bindTooltip('You (live)');
        } else { me.setLatLng(ll); meRing.setLatLng(ll).setRadius(p.coords.accuracy); }
      }, () => { }, { enableHighAccuracy: true, maximumAge: 5000 });
    },
    async reverse(lat, lng) {
      const j = await nominatim('reverse?lat=' + lat + '&lon=' + lng + '&zoom=18');
      if (j.error) throw new Error('No address found for this point.');
      return address(j.address, j.display_name);
    },
    // Is the pin on a real place? Checks that an address exists, that it is not water,
    // that it belongs to a town, village or barangay, and (Overpass) that houses, buildings or farms are mapped nearby.
    async checkPlace(lat, lng) {
      const j = await nominatim('reverse?lat=' + lat + '&lon=' + lng + '&zoom=18');
      if (j.error || !j.address || !j.address.country_code)
        return { status: 'bad', reason: 'No place exists here. It is open sea or land with nothing on the map. Move the pin onto your farm.', address: null, nearby: 0 };
      const a = j.address, addr = address(a, j.display_name);
      const WATER = ['water', 'bay', 'strait', 'sea', 'ocean', 'river', 'riverbank', 'lake', 'lagoon', 'reservoir', 'coastline', 'reef', 'canal', 'stream'];
      if (j.category === 'waterway' || (['natural', 'water', 'place'].includes(j.category) && WATER.includes(j.type)))
        return { status: 'bad', reason: 'This spot is on water (' + (j.name || j.type) + '). Move the pin onto your farm.', address: addr, nearby: 0 };
      if (!(addr.city || addr.barangay || a.hamlet || a.village || a.town))
        return { status: 'bad', reason: 'This spot is not in any town, village or barangay. Move the pin onto your farm.', address: addr, nearby: 0 };
      const r = 250, around = '(around:' + r + ',' + lat + ',' + lng + ')';
      const q = '[out:json][timeout:12];(way' + around + '[building];node' + around + '[building];way' + around +
        '[landuse~"^(farmland|farmyard|greenhouse_horticulture|residential|orchard|plant_nursery|allotments|village_green)$"];' +
        'node' + around + '[place~"^(village|hamlet|isolated_dwelling|neighbourhood|quarter)$"];);out count;';
      try {
        const c = await overpass(q);
        const n = +((c.elements && c.elements[0] && c.elements[0].tags && c.elements[0].tags.total) || 0);
        if (n > 0) return { status: 'ok', reason: n + ' houses, buildings or farm areas are mapped within ' + r + ' m of this pin.', address: addr, nearby: n };
        return { status: 'warn', reason: 'The place exists, but no houses, buildings or farms are mapped within ' + r + ' m. Many farms are not mapped yet, so look at the satellite view before you save.', address: addr, nearby: 0 };
      } catch {
        return { status: 'unknown', reason: 'The place exists, but nearby houses and farms could not be checked right now. Look at the satellite view before you save.', address: addr, nearby: 0 };
      }
    },
    showGlobe(id) { return globe.show(id); },
    hideGlobe() { globe.hide(); },
    globeTo(lat, lng) { globe.to(lat, lng); },
    globePlace() { return globe.place(); },
    globeClear() { globe.clear(); },
    dispose() {
      if (watchId != null) { navigator.geolocation.clearWatch(watchId); watchId = null; }
      globe.dispose();
      if (map) { map.remove(); map = null; }
      ref = null;
    }
  };
})();
