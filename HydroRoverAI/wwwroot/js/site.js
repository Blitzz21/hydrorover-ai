window.hydro = {
  prefs: {
    get() {
      try { return JSON.parse(localStorage.getItem('hydro.prefs') || 'null'); } catch { return null; }
    },
    set(p) {
      try { localStorage.setItem('hydro.prefs', JSON.stringify(p)); } catch { /* private mode */ }
      document.documentElement.classList.toggle('hydro-dark', !!(p && p.dark));
    }
  },
  blur() {
    if (document.activeElement && document.activeElement !== document.body) document.activeElement.blur();
  },
  keys: (() => {
    let handler = null, last = 0;
    const map = { ArrowUp: 'Forward', ArrowDown: 'Backward', ArrowLeft: 'Left', ArrowRight: 'Right', w: 'Forward', s: 'Backward', a: 'Left', d: 'Right', ' ': 'Stop', Escape: 'EStop' };
    return {
      attach(ref) {
        this.detach();
        handler = e => {
          const tag = (document.activeElement && document.activeElement.tagName) || '';
          if (['INPUT', 'TEXTAREA', 'SELECT'].includes(tag)) return;
          const cmd = map[e.key] || map[(e.key || '').toLowerCase()];
          if (!cmd) return;
          e.preventDefault();
          const now = Date.now();
          if (cmd !== 'EStop' && now - last < 220) return; // throttle key repeat
          last = now;
          ref.invokeMethodAsync('OnKey', cmd);
        };
        window.addEventListener('keydown', handler);
      },
      detach() {
        if (handler) window.removeEventListener('keydown', handler);
        handler = null;
      }
    };
  })()
};

// Apply the stored theme to <html> before Blazor connects, so the page background matches.
(() => { const p = window.hydro.prefs.get(); if (p && p.dark) document.documentElement.classList.add('hydro-dark'); })();

window.hydroMap = (() => {
  // Philippines overview, used until the owner pins the farm.
  const PH = { center: [12.8797, 121.774], zoom: 6, bounds: [[4.2, 116.0], [21.6, 127.2]] };
  let map, rover, trail, farm, dot, readout, follow = true, editing = false, hint;
  const fmt = (v) => Number(v).toFixed(6);
  const roverIcon = () => L.divIcon({ className: 'rover-marker', html: '<span></span>', iconSize: [22, 22], iconAnchor: [11, 11] });
  const farmIcon = () => L.divIcon({ className: 'farm-pin', html: '<span><svg viewBox="0 0 24 24"><path d="M12 21s7-6.2 7-11.5A7 7 0 0 0 5 9.5C5 14.8 12 21 12 21z"/><path d="M12 13.5c-2.2 0-3.4-1.6-3.4-3.6 1.9-.1 3.4.8 3.4 3.6zm0 0c2.2 0 3.4-1.6 3.4-3.6-1.9-.1-3.4.8-3.4 3.6z" class="leaf"/></svg></span>', iconSize: [38, 46], iconAnchor: [19, 44] });

  function setHint() {
    if (!hint) return;
    hint.getContainer().innerHTML = editing
      ? '<b>Pin mode</b> · click the map or drag the pin to your farm'
      : (farm ? '' : '<b>No location yet</b> · press “Pin farm location” to set where the rover works');
    hint.getContainer().style.display = hint.getContainer().innerHTML ? '' : 'none';
  }

  function placeFarm(lat, lng) {
    if (!farm) {
      farm = L.marker([lat, lng], { icon: farmIcon(), draggable: editing, zIndexOffset: 500 }).addTo(map);
      farm.on('dragend', () => { const p = farm.getLatLng(); report(p.lat, p.lng); });
    } else farm.setLatLng([lat, lng]);
    farm.bindTooltip('Farm · ' + fmt(lat) + ', ' + fmt(lng), { direction: 'top', offset: [0, -40] });
    setHint();
  }

  let ref;
  function report(lat, lng) { if (ref) ref.invokeMethodAsync('OnPinMoved', lat, lng).catch(() => {}); }

  return {
    init(id, o, dotnet) {
      ref = dotnet;
      const el = document.getElementById(id);
      if (!el) return;
      if (map) { map.remove(); map = null; }
      farm = rover = trail = dot = null; editing = false; follow = true;
      if (!window.L) { el.innerHTML = '<div class="map-empty"><b>Map library unavailable</b><small>The map needs an internet connection to load.</small></div>'; return; }

      map = L.map(id, { zoomControl: true });
      const street = L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', { maxZoom: 21, maxNativeZoom: 19, attribution: '© OpenStreetMap' });
      const sat = L.tileLayer('https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}', { maxZoom: 21, maxNativeZoom: 19, attribution: 'Imagery © Esri' });
      (o.satellite ? sat : street).addTo(map);
      L.control.layers({ 'Map': street, 'Satellite': sat }, null, { position: 'topright' }).addTo(map);
      L.control.scale({ imperial: false }).addTo(map);

      const Readout = L.Control.extend({ onAdd() { const d = L.DomUtil.create('div', 'map-readout'); d.textContent = 'Point at the map to see coordinates'; return d; } });
      readout = new Readout({ position: 'bottomleft' }).addTo(map);
      const Hint = L.Control.extend({ onAdd() { const d = L.DomUtil.create('div', 'map-hint'); L.DomEvent.disableClickPropagation(d); return d; } });
      hint = new Hint({ position: 'topleft' }).addTo(map);

      map.on('mousemove', (e) => { readout.getContainer().textContent = fmt(e.latlng.lat) + ', ' + fmt(e.latlng.lng); });
      map.on('click', (e) => {
        const { lat, lng } = e.latlng;
        if (editing) { placeFarm(lat, lng); report(lat, lng); return; }
        L.popup({ className: 'coord-popup' }).setLatLng(e.latlng)
          .setContent('<b>' + fmt(lat) + ', ' + fmt(lng) + '</b><button type="button" data-copy="' + fmt(lat) + ', ' + fmt(lng) + '">Copy</button>')
          .openOn(map);
      });
      map.on('popupopen', (e) => {
        const b = e.popup.getElement() && e.popup.getElement().querySelector('[data-copy]');
        if (b) b.onclick = () => { navigator.clipboard && navigator.clipboard.writeText(b.dataset.copy); b.textContent = 'Copied'; };
      });
      map.on('dragstart', () => { follow = false; });

      // The rover's real GPS position is drawn whether or not a farm pin exists.
      const anchor = o.hasFix ? [o.lat, o.lng] : o.farm;
      if (o.farm) placeFarm(o.farm[0], o.farm[1]);
      const pts = anchor ? (o.trail || []).filter(p => map.distance(p, anchor) < 2000) : [];
      trail = L.polyline(pts, { color: '#16a34a', weight: 4, opacity: .85, dashArray: '1 7', lineCap: 'round' }).addTo(map);
      if (o.hasFix) rover = L.marker([o.lat, o.lng], { icon: roverIcon(), zIndexOffset: 800 }).addTo(map).bindPopup('Rover');
      if (anchor) map.setView(anchor, 19); else map.fitBounds(PH.bounds);
      setHint();
    },
    update(lat, lng, hasFix) {
      if (!map) return;
      if (!hasFix) { if (rover) { rover.remove(); rover = null; } return; }
      if (!rover) rover = L.marker([lat, lng], { icon: roverIcon(), zIndexOffset: 800 }).addTo(map).bindPopup('Rover');
      rover.setLatLng([lat, lng]);
      if (!trail) trail = L.polyline([], { color: '#16a34a', weight: 4, opacity: .85, dashArray: '1 7', lineCap: 'round' }).addTo(map);
      const pts = trail.getLatLngs();
      const last = pts[pts.length - 1];
      if (!last || last.lat !== lat || last.lng !== lng) { pts.push(L.latLng(lat, lng)); if (pts.length > 300) pts.shift(); trail.setLatLngs(pts); }
      if (!farm && !editing && map.getZoom() < 15) { map.setView([lat, lng], 19); return; }
      if (follow && !editing) map.panTo([lat, lng], { animate: true });
    },
    setEditing(on, lat, lng) {
      if (!map) return;
      editing = on;
      map.getContainer().classList.toggle('pin-mode', on);
      if (on && farm == null && lat != null) placeFarm(lat, lng);
      if (farm) { on ? farm.dragging.enable() : farm.dragging.disable(); }
      setHint();
    },
    /** Moves the pin without notifying .NET (used when coordinates are typed in). */
    setPin(lat, lng, fly) {
      if (!map) return;
      placeFarm(lat, lng);
      if (fly) map.flyTo([lat, lng], Math.max(map.getZoom(), 18), { duration: .8 });
    },
    clearPin() {
      if (farm) { farm.remove(); farm = null; }
      if (map) map.fitBounds(PH.bounds);
      setHint();
    },
    fitPhilippines() { if (map) map.flyToBounds(PH.bounds, { duration: .8 }); },
    recenter() {
      follow = true;
      if (!map) return;
      const t = rover ? rover.getLatLng() : farm ? farm.getLatLng() : null;
      t ? map.setView(t, 19, { animate: true }) : map.fitBounds(PH.bounds);
    },
    /** Device location from the browser. Resolves to [lat, lng, accuracyMeters] or rejects with a message. */
    locate() {
      return new Promise((resolve, reject) => {
        if (!navigator.geolocation) return reject('This browser cannot share its location.');
        navigator.geolocation.getCurrentPosition(
          (p) => resolve([p.coords.latitude, p.coords.longitude, Math.round(p.coords.accuracy)]),
          (e) => reject(e.code === 1 ? 'Location permission was denied. Allow it in the browser, or click the map instead.' : 'Could not get your location. Click the map instead.'),
          { enableHighAccuracy: true, timeout: 12000, maximumAge: 0 });
      });
    },
    dispose() { if (map) { map.remove(); map = null; rover = null; trail = null; farm = null; } ref = null; }
  };
})();
