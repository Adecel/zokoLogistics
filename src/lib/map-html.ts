// Map page (Leaflet + OpenStreetMap, free, no API key) shown in a WebView (phone)
// or an iframe (web). The app sends updates with zokoUpdate({ position, trail }).

export type MapPoint = { lat: number; lng: number; heading?: number | null };
export type MapData = { position: MapPoint | null; trail: [number, number][] };

// Pointe-Noire city centre, used until a first position arrives
const DEFAULT_CENTER: [number, number] = [-4.7786, 11.8635];

export const MAP_HTML = `<!doctype html>
<html><head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width, initial-scale=1, maximum-scale=1" />
<link rel="stylesheet" href="https://unpkg.com/leaflet@1.9.4/dist/leaflet.css" />
<script src="https://unpkg.com/leaflet@1.9.4/dist/leaflet.js"></script>
<style>
  html, body, #map { height: 100%; margin: 0; background: #E8EEF4; }
  .car { width: 22px; height: 22px; border-radius: 50%; background: #0A8FDC; border: 3px solid #fff;
         box-shadow: 0 0 0 6px rgba(10,143,220,0.25), 0 2px 6px rgba(0,0,0,0.3); }
  .waiting { position: absolute; z-index: 999; left: 50%; top: 12px; transform: translateX(-50%);
             background: #fff; color: #0B2545; font: 600 13px system-ui, sans-serif; padding: 6px 12px;
             border-radius: 999px; box-shadow: 0 2px 8px rgba(0,0,0,0.15); }
</style>
</head><body>
<div id="map"></div>
<div id="waiting" class="waiting">En attente de la position du chauffeur…</div>
<script>
  var map = L.map('map', { zoomControl: true, attributionControl: true }).setView(${JSON.stringify(DEFAULT_CENTER)}, 13);
  L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', {
    maxZoom: 19, attribution: '&copy; OpenStreetMap'
  }).addTo(map);
  var car = null, line = null, followed = false, userMoved = false;
  map.on('dragstart', function () { userMoved = true; });

  window.zokoUpdate = function (data) {
    if (!data) return;
    var trail = data.trail || [];
    if (trail.length > 1) {
      if (!line) line = L.polyline(trail, { color: '#0A8FDC', weight: 4, opacity: 0.6 }).addTo(map);
      else line.setLatLngs(trail);
    }
    var p = data.position;
    if (!p) return;
    document.getElementById('waiting').style.display = 'none';
    var ll = [p.lat, p.lng];
    if (!car) car = L.marker(ll, { icon: L.divIcon({ className: '', html: '<div class="car"></div>', iconSize: [28, 28], iconAnchor: [14, 14] }) }).addTo(map);
    else car.setLatLng(ll);
    if (!followed) { map.setView(ll, 15); followed = true; }
    else if (!userMoved) { map.panTo(ll, { animate: true }); }
  };

  // Web (iframe): updates arrive as messages
  window.addEventListener('message', function (e) {
    try { var d = typeof e.data === 'string' ? JSON.parse(e.data) : e.data; if (d && d.zoko) window.zokoUpdate(d.zoko); } catch (err) {}
  });
</script>
</body></html>`;
