// The map, behind a small interface so another provider can replace it (see map-google.js and docs/GOOGLE.md).
//
// A map adapter is created with  create(element, { center, zoom })  and returns:
//   setPins(pins)        pins: [{ id, lat, lng, label, state: 'live'|'soon'|'off', title }]
//   select(id | null)    highlight one pin and bring it into view
//   setOrigin(point, kind)   the "you are here" dot; kind: 'device' | 'chosen'
//   fit(points)          zoom to show these { lat, lng } points
//   onSelect(callback)   called with a pin id when the person taps a pin
//   onPickPoint(callback) called with { lat, lng } when the person long-presses or right-clicks the map
//   resize()             call after the element changes size
//   setBackground(points)   points: [{ id, lat, lng, flagged }]: plain dots under the pins (every mapped place)
//   showBackground(on)      returns { on, zoomedIn }; the dots only draw when zoomed in to street level
//   onBackgroundTap(callback)  called with a point id
//   setOffers(spots)        spots: [{ id, lat, lng, count, title }]: diamond markers for delivery offers
//   showOffers(on)          draw or hide them (at every zoom: there are only a few dozen)
//   onOfferTap(callback)    called with a spot id
//   onViewChange(callback)  called after the map is zoomed
//   zoomIn(point)           go to street level around a point
//
// Leaflet 1.9.4 is loaded by index.html as a classic script (window.L). Tiles: OpenStreetMap's standard tile
// server, with the required attribution. Fine for a personal page; see docs/OTHER-CITY.md, "Hosting".

const TILE_URL = 'https://tile.openstreetmap.org/{z}/{x}/{y}.png';
const ATTRIBUTION = '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors';

export function create(element, { center, zoom = 13 }) {
  const L = window.L;
  const map = L.map(element, { zoomControl: false, attributionControl: true }).setView([center.lat, center.lng], zoom);
  map.attributionControl.setPrefix('<a href="https://leafletjs.com">Leaflet</a>');
  L.control.zoom({ position: 'topright' }).addTo(map);
  L.tileLayer(TILE_URL, { maxZoom: 19, attribution: ATTRIBUTION }).addTo(map);

  // Zoomed out to the whole city, labelled pins pile up. Below this zoom they shrink to dots (styles.css).
  const FAR_ZOOM = 13;
  const markFar = () => element.classList.toggle('is-far', map.getZoom() < FAR_ZOOM);
  map.on('zoomend', markFar);
  markFar();

  const markers = new Map();
  let selectedId = null;
  let originMarker = null;
  let selectCallback = () => {};
  let pickCallback = () => {};

  const icon = (pin, selected) => L.divIcon({
    className: '',
    html: `<span class="pin pin--${pin.state}${pin.label ? '' : ' pin--blank'}${selected ? ' pin--selected' : ''}">${pin.label || ''}</span>`,
    iconSize: [0, 0],
  });

  function setPins(pins) {
    const keep = new Set(pins.map((p) => p.id));
    for (const [id, m] of markers) {
      if (!keep.has(id)) { m.marker.remove(); markers.delete(id); }
    }
    for (const pin of pins) {
      const selected = pin.id === selectedId;
      const z = (selected ? 3000 : 0) + (pin.state === 'live' ? 2000 : pin.state === 'soon' ? 1000 : 0);
      const existing = markers.get(pin.id);
      if (existing) {
        existing.pin = pin;
        existing.marker.setIcon(icon(pin, selected)).setZIndexOffset(z);
        existing.marker.options.title = pin.title;
      } else {
        const marker = L.marker([pin.lat, pin.lng], {
          icon: icon(pin, selected), zIndexOffset: z, title: pin.title, alt: pin.title, keyboard: true,
        }).addTo(map);
        marker.on('click', () => selectCallback(pin.id));
        markers.set(pin.id, { marker, pin });
      }
    }
  }

  function select(id) {
    const previous = selectedId;
    selectedId = id;
    for (const which of [previous, id]) {
      const entry = which && markers.get(which);
      if (!entry) continue;
      const on = which === id;
      entry.marker.setIcon(icon(entry.pin, on));
      if (on) entry.marker.setZIndexOffset(3000);
    }
    const entry = id && markers.get(id);
    if (entry) {
      const target = entry.marker.getLatLng();
      if (!map.getBounds().pad(-0.15).contains(target)) map.panTo(target);
    }
  }

  function setOrigin(point, kind = 'device') {
    if (originMarker) { originMarker.remove(); originMarker = null; }
    if (!point) return;
    originMarker = L.marker([point.lat, point.lng], {
      icon: L.divIcon({ className: '', html: `<span class="origin origin--${kind}"></span>`, iconSize: [0, 0] }),
      interactive: false, keyboard: false, zIndexOffset: 5000,
    }).addTo(map);
  }

  function fit(points, { maxZoom = 15 } = {}) {
    if (!points.length) return;
    map.fitBounds(L.latLngBounds(points.map((p) => [p.lat, p.lng])), { paddingTopLeft: [26, 22], paddingBottomRight: [26, 58], maxZoom, animate: false });
  }

  // Every mapped place: a few thousand dots, so they are drawn on one canvas instead of one element each, and
  // only from street level in, where they can be told apart and tapped.
  const BACKGROUND_ZOOM = 15;
  const canvas = L.canvas({ padding: 0.3, tolerance: 8 });
  const background = L.layerGroup();
  let backgroundOn = false;
  let backgroundTap = () => {};
  let viewCallback = () => {};
  const backgroundState = () => ({ on: backgroundOn, zoomedIn: map.getZoom() >= BACKGROUND_ZOOM });
  const syncBackground = () => {
    const { on, zoomedIn } = backgroundState();
    if (on && zoomedIn) background.addTo(map); else background.remove();
    viewCallback(backgroundState());
  };
  map.on('zoomend', syncBackground);

  function setBackground(points) {
    background.clearLayers();
    for (const p of points) {
      const dot = L.circleMarker([p.lat, p.lng], {
        renderer: canvas, radius: 4.5, weight: 1.5,
        color: p.flagged ? '#1F6F8B' : '#56617A', fillColor: p.flagged ? '#DCEEF4' : '#FFFFFF', fillOpacity: 1,
      });
      dot.on('click', () => backgroundTap(p.id));
      background.addLayer(dot);
    }
  }

  // Delivery offers: a diamond, so it cannot be mistaken for a deal pin (round) or a mapped place (dot).
  const offers = L.layerGroup();
  let offerTap = () => {};
  function setOffers(spots) {
    offers.clearLayers();
    for (const s of spots) {
      const marker = L.marker([s.lat, s.lng], {
        icon: L.divIcon({ className: '', html: `<span class="offerpin"><span>${s.count > 1 ? s.count : ''}</span></span>`, iconSize: [0, 0] }),
        zIndexOffset: -500, title: s.title, alt: s.title, keyboard: true,
      });
      marker.on('click', () => offerTap(s.id));
      offers.addLayer(marker);
    }
  }

  // Picks (tips from posts): a rounded square, so it reads as a fourth kind of thing.
  const picks = L.layerGroup();
  let pickTap = () => {};
  function setPicks(spots) {
    picks.clearLayers();
    for (const s of spots) {
      const marker = L.marker([s.lat, s.lng], {
        icon: L.divIcon({ className: '', html: `<span class="pickpin">${s.count > 1 ? s.count : ''}</span>`, iconSize: [0, 0] }),
        zIndexOffset: -200, title: s.title, alt: s.title, keyboard: true,
      });
      marker.on('click', () => pickTap(s.id));
      picks.addLayer(marker);
    }
  }

  map.on('contextmenu', (e) => pickCallback({ lat: e.latlng.lat, lng: e.latlng.lng }));

  return {
    setPins,
    select,
    setOrigin,
    fit,
    onSelect(cb) { selectCallback = cb; },
    onPickPoint(cb) { pickCallback = cb; },
    resize() { map.invalidateSize(); },
    setBackground,
    // Does not fire onViewChange itself (the caller already has the answer); zooming does.
    showBackground(on) {
      backgroundOn = on;
      const { zoomedIn } = backgroundState();
      if (on && zoomedIn) background.addTo(map); else background.remove();
      return backgroundState();
    },
    onBackgroundTap(cb) { backgroundTap = cb; },
    setOffers,
    showOffers(on) { if (on) offers.addTo(map); else offers.remove(); },
    onOfferTap(cb) { offerTap = cb; },
    setPicks,
    showPicks(on) { if (on) picks.addTo(map); else picks.remove(); },
    onPickTap(cb) { pickTap = cb; },
    panTo(point) { map.panTo([point.lat, point.lng]); },
    onViewChange(cb) { viewCallback = cb; },
    // Go to street level around a point (where distances start from), so "every place" means every place nearby.
    zoomIn(point) { map.setView([point.lat, point.lng], Math.max(map.getZoom(), BACKGROUND_ZOOM + 1), { animate: false }); },
  };
}
