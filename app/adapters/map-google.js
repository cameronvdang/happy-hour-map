// Google Maps version of the map adapter. Same interface as map-leaflet.js.
//
// NOT TESTED: written from Google's documentation on 2026-12-01 without an API key. Expect to fix small things
// the first time it runs. Turn it on with  ?map=google  after saving a key in the page's "About this map" panel
// (the key is kept in this browser's localStorage and is never in the repo). What to create: docs/GOOGLE.md.
//
// Advanced markers need a map ID. 'DEMO_MAP_ID' works for testing; make a real one before it is public.

let loading = null;

/** Load the Maps JavaScript API with a plain script tag (the "direct script loading" form in Google's docs). */
function loadGoogle(key) {
  if (loading) return loading;
  loading = new Promise((resolve, reject) => {
    window.__happyHourGoogleReady = resolve;
    const script = document.createElement('script');
    const params = new URLSearchParams({ key, v: 'weekly', loading: 'async', callback: '__happyHourGoogleReady' });
    script.src = `https://maps.googleapis.com/maps/api/js?${params}`;
    script.async = true;
    script.onerror = () => reject(new Error('Google Maps could not load. Check the key and its website restriction.'));
    document.head.append(script);
  }).then(() => Promise.all([
    window.google.maps.importLibrary('maps'),
    window.google.maps.importLibrary('marker'),
  ]));
  return loading;
}

export async function create(element, { center, zoom = 13, key, mapId = 'DEMO_MAP_ID' }) {
  if (!key) throw new Error('No Google Maps key saved in this browser.');
  const [{ Map: GoogleMap }, { AdvancedMarkerElement }] = await loadGoogle(key);
  const map = new GoogleMap(element, {
    center, zoom, mapId, disableDefaultUI: true, zoomControl: true, clickableIcons: false,
  });

  const markers = new Map();
  let selectedId = null;
  let originMarker = null;
  let selectCallback = () => {};
  let pickCallback = () => {};

  const content = (pin, selected) => {
    const el = document.createElement('span');
    el.className = `pin pin--google pin--${pin.state}${pin.label ? '' : ' pin--blank'}${selected ? ' pin--selected' : ''}`;
    el.textContent = pin.label || '';
    return el;
  };

  function setPins(pins) {
    const keep = new Set(pins.map((p) => p.id));
    for (const [id, m] of markers) {
      if (!keep.has(id)) { m.marker.map = null; markers.delete(id); }
    }
    for (const pin of pins) {
      const selected = pin.id === selectedId;
      const existing = markers.get(pin.id);
      if (existing) {
        existing.pin = pin;
        existing.marker.content = content(pin, selected);
        existing.marker.title = pin.title;
      } else {
        const marker = new AdvancedMarkerElement({
          map, position: { lat: pin.lat, lng: pin.lng }, content: content(pin, selected), title: pin.title,
        });
        marker.addListener('click', () => selectCallback(pin.id));
        markers.set(pin.id, { marker, pin });
      }
    }
  }

  function select(id) {
    const previous = selectedId;
    selectedId = id;
    for (const which of [previous, id]) {
      const entry = which && markers.get(which);
      if (entry) entry.marker.content = content(entry.pin, which === id);
    }
    const entry = id && markers.get(id);
    if (entry) map.panTo(entry.marker.position);
  }

  function setOrigin(point, kind = 'device') {
    if (originMarker) { originMarker.map = null; originMarker = null; }
    if (!point) return;
    const el = document.createElement('span');
    el.className = `origin origin--${kind}`;
    originMarker = new AdvancedMarkerElement({ map, position: point, content: el });
  }

  function fit(points) {
    if (!points.length) return;
    const bounds = new window.google.maps.LatLngBounds();
    for (const p of points) bounds.extend(p);
    map.fitBounds(bounds, 36);
  }

  map.addListener('contextmenu', (e) => pickCallback({ lat: e.latLng.lat(), lng: e.latLng.lng() }));

  return {
    setPins,
    select,
    setOrigin,
    fit,
    onSelect(cb) { selectCallback = cb; },
    onPickPoint(cb) { pickCallback = cb; },
    resize() {},
    // The every-place layer is not drawn on Google yet: these keep the page working without it.
    setBackground() {},
    showBackground(on) { return { on, zoomedIn: false }; },
    onBackgroundTap() {},
    setOffers() {},
    showOffers() {},
    onOfferTap() {},
    // Picks are drawn on the OpenStreetMap view only, for now.
    setPicks() {},
    showPicks() {},
    onPickTap() {},
    panTo() {},
    onViewChange() {},
    zoomIn() {},
  };
}
