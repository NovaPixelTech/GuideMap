// Leaflet wrapper. Leaflet is loaded globally via a classic script tag.

const TILE_URL =
  "https://{s}.basemaps.cartocdn.com/dark_all/{z}/{x}/{y}{r}.png";

const toLatLng = (c) => [c.lat, c.lng];

export class MapView {
  constructor(element) {
    this.map = L.map(element, {
      zoomControl: false,
      attributionControl: false,
      zoomSnap: 0.25,
      zoomDelta: 0.5,
      wheelPxPerZoomLevel: 90,
      worldCopyJump: true,
      maxBoundsViscosity: 0.7,
      preferCanvas: false,
    }).setView([48.8566, 2.3522], 12.75);

    L.tileLayer(TILE_URL, {
      subdomains: "abcd",
      maxZoom: 20,
      minZoom: 2,
      detectRetina: true,
      attribution:
        '&copy; <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noreferrer">OpenStreetMap</a> &copy; <a href="https://carto.com/attributions" target="_blank" rel="noreferrer">CARTO</a>',
    }).addTo(this.map);

    this.map.attributionControl = L.control
      .attribution({ position: "bottomright", prefix: false })
      .addTo(this.map);

    this.previewLayer = L.layerGroup().addTo(this.map);
    this.navLayer = L.layerGroup().addTo(this.map);
    this.userMarker = null;
    this.userHeadingEl = null;
    this.navState = null;
    this.follow = true;
    this.navigating = false;
    this.onFollowChange = null;

    this.map.on("dragstart", () => {
      if (this.navigating && this.follow) {
        this.follow = false;
        this.onFollowChange?.(false);
      }
    });

    // Keep the map crisp after container resizes (mobile address bar, rotation).
    if (typeof ResizeObserver !== "undefined") {
      this._resizeObserver = new ResizeObserver(() => this.map.invalidateSize({ pan: false }));
      this._resizeObserver.observe(element);
    }
    window.addEventListener("resize", () => this.map.invalidateSize({ pan: false }));
  }

  /* ---------------------------------------------------------
     Preview
     --------------------------------------------------------- */

  clearPreview() {
    this.previewLayer.clearLayers();
  }

  showRoute(route) {
    this.clearPreview();
    this.navLayer.clearLayers();
    if (!route?.path?.coords?.length) return;

    const latlngs = route.path.coords.map(toLatLng);

    L.polyline(latlngs, {
      color: "#3dff96",
      weight: 15,
      opacity: 0.13,
      lineCap: "round",
      lineJoin: "round",
      interactive: false,
      className: "route-glow",
    }).addTo(this.previewLayer);

    L.polyline(latlngs, {
      color: "#b6ffcf",
      weight: 4.5,
      opacity: 0.96,
      lineCap: "round",
      lineJoin: "round",
      interactive: false,
      className: "route-core",
    }).addTo(this.previewLayer);

    L.polyline(latlngs, {
      color: "#f2fff7",
      weight: 1.4,
      opacity: 0.7,
      dashArray: "2 20",
      lineCap: "round",
      interactive: false,
      className: "route-dash",
    }).addTo(this.previewLayer);

    this.addEndpointMarker(route.path.coords[0], "A", "pin-a");
    this.addEndpointMarker(route.path.coords[route.path.coords.length - 1], "B", "pin-b");

    this.fitRoute(route);
  }

  addEndpointMarker(coord, letter, kind) {
    const icon = L.divIcon({
      className: "map-pin-wrap",
      html: `<div class="map-pin ${kind}"><span>${letter}</span></div>`,
      iconSize: [38, 38],
      iconAnchor: [19, 30],
    });
    L.marker(toLatLng(coord), { icon, interactive: false, keyboard: false }).addTo(this.previewLayer);
  }

  fitRoute(route) {
    if (!route?.path?.coords?.length) return;
    const bounds = L.latLngBounds(route.path.coords.map(toLatLng));
    const mobile = window.innerWidth <= 860;
    this.map.fitBounds(bounds, {
      animate: true,
      duration: 0.8,
      paddingTopLeft: mobile ? [26, 88] : [500, 110],
      paddingBottomRight: mobile
        ? [26, Math.round(window.innerHeight * 0.66)]
        : [90, 100],
      maxZoom: 16.5,
    });
  }

  flyToPlace(place, zoom = 14) {
    if (!place) return;
    this.map.flyTo([place.lat, place.lng], zoom, { duration: 1.1 });
  }

  zoomIn() {
    this.map.zoomIn(1, { animate: true });
  }

  zoomOut() {
    this.map.zoomOut(1, { animate: true });
  }

  goTo(position, zoom = 16) {
    if (!position) return;
    this.map.flyTo([position.lat, position.lng], zoom, { duration: 1.2 });
  }

  /* ---------------------------------------------------------
     Navigation
     --------------------------------------------------------- */

  startNavigation(route, position) {
    this.navigating = true;
    this.follow = true;
    this.onFollowChange?.(true);
    this.previewLayer.clearLayers();
    this.navLayer.clearLayers();

    const start = position || route.path.coords[0];
    this.drawNavigationRoute(route, start);
    this.map.setView(toLatLng(start), 17, { animate: true, duration: 0.9 });
  }

  /** Swap the active route without dropping the live navigation session. */
  replaceNavigationRoute(route, position) {
    if (!this.navigating) return;
    this.navLayer.clearLayers();
    const start = position || route.path.coords[0];
    this.drawNavigationRoute(route, start);
    if (this.follow) {
      this.map.panTo(toLatLng(start), { animate: true, duration: 0.55 });
    }
  }

  drawNavigationRoute(route, start) {
    this.createUserMarker(start);

    const end = route.path.coords[route.path.coords.length - 1];
    const flagIcon = L.divIcon({
      className: "map-pin-wrap",
      html: '<div class="map-pin pin-b"><span>B</span></div>',
      iconSize: [38, 38],
      iconAnchor: [19, 30],
    });
    L.marker(toLatLng(end), { icon: flagIcon, interactive: false, keyboard: false }).addTo(this.navLayer);

    this.traveledLine = L.polyline([], {
      color: "#8da99a",
      weight: 5,
      opacity: 0.5,
      lineCap: "round",
      interactive: false,
      className: "route-traveled",
    }).addTo(this.navLayer);

    this.remainingGlow = L.polyline([], {
      color: "#36ff92",
      weight: 17,
      opacity: 0.17,
      lineCap: "round",
      interactive: false,
      className: "route-glow",
    }).addTo(this.navLayer);

    this.remainingLine = L.polyline([], {
      color: "#a9ffc7",
      weight: 5.5,
      opacity: 0.98,
      lineCap: "round",
      lineJoin: "round",
      interactive: false,
      className: "route-core",
    }).addTo(this.navLayer);
  }

  createUserMarker(position) {
    this.removeUserMarker();
    const icon = L.divIcon({
      className: "map-pin-wrap",
      html: `
        <div class="user-marker">
          <div class="user-heading">
            <svg viewBox="0 0 52 52" aria-hidden="true">
              <path d="M26 5 37.5 38 26 31.5 14.5 38 26 5Z" />
            </svg>
          </div>
          <div class="user-dot"></div>
        </div>`,
      iconSize: [52, 52],
      iconAnchor: [26, 26],
    });
    this.userMarker = L.marker(toLatLng(position), {
      icon,
      interactive: false,
      keyboard: false,
      zIndexOffset: 1000,
    }).addTo(this.navLayer);
    this.userHeadingEl = this.userMarker.getElement()?.querySelector(".user-heading") || null;
    this.navState = { ...position, heading: 0 };
  }

  removeUserMarker() {
    if (this.userMarker) {
      this.navLayer.removeLayer(this.userMarker);
      this.userMarker = null;
      this.userHeadingEl = null;
    }
  }

  setNavigationProgress(traveledCoords, remainingCoords) {
    if (!this.remainingLine) return;
    this.traveledLine?.setLatLngs(traveledCoords.map(toLatLng));
    this.remainingGlow?.setLatLngs(remainingCoords.map(toLatLng));
    this.remainingLine?.setLatLngs(remainingCoords.map(toLatLng));
  }

  updateNavigation({ position, heading }) {
    if (!this.userMarker || !position) return;
    this.userMarker.setLatLng(toLatLng(position));
    this.navState = { ...position, heading };

    if (this.userHeadingEl) {
      this.userHeadingEl.style.transform = `rotate(${heading || 0}deg)`;
    }
    if (this.follow) {
      const center = this.map.getCenter();
      const moved = center.distanceTo(L.latLng(position.lat, position.lng));
      if (moved > 1.5) {
        this.map.panTo(toLatLng(position), {
          animate: true,
          duration: 0.45,
          easeLinearity: 0.55,
          noMoveStart: true,
        });
      }
    }
  }

  setFollow(enabled) {
    this.follow = Boolean(enabled);
    if (this.follow && this.navState) {
      this.map.flyTo([this.navState.lat, this.navState.lng], Math.max(16, this.map.getZoom()), {
        duration: 0.7,
      });
    }
    this.onFollowChange?.(this.follow);
  }

  endNavigation() {
    this.navigating = false;
    this.follow = true;
    this.removeUserMarker();
    this.navLayer.clearLayers();
    this.traveledLine = null;
    this.remainingLine = null;
    this.remainingGlow = null;
    this.navState = null;
    this.onFollowChange?.(true);
  }
}
