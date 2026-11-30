// Map of Montréal building roof outlines, economic planning zones, and green spaces.
let map;
let placesLibraryPromise;
let activePlaceSearch = 0;
const googleMapsApiKeyPlaceholder = 'PASTE_YOUR_RESTRICTED_GOOGLE_MAPS_API_KEY_HERE';

const montrealIslandBounds = {
  south: 45.39,
  north: 45.72,
  west: -74.02,
  east: -73.47
};

proj4.defs(
  'EPSG:32188',
  '+proj=tmerc +lat_0=0 +lon_0=-73.5 +k=0.9999 +x_0=304800 +y_0=0 +datum=NAD83 +units=m +no_defs'
);

function toWgs84(coordinates) {
  if (typeof coordinates[0] === 'number') {
    const [longitude, latitude] = proj4('EPSG:32188', 'EPSG:4326', coordinates);
    return [longitude, latitude, ...coordinates.slice(2)];
  }
  return coordinates.map(toWgs84);
}

function convertGeoJSON(data) {
  const converted = {
    ...data,
    features: data.features.map(function (feature) {
      return {
        ...feature,
        geometry: {
          ...feature.geometry,
          coordinates: toWgs84(feature.geometry.coordinates)
        }
      };
    })
  };
  delete converted.crs;
  return converted;
}

function setStatus(message) {
  document.getElementById('status').textContent = message;
}

async function loadGoogleMapsApi() {
  let response;
  try {
    response = await fetch('google-maps-config.json', { cache: 'no-store' });
  } catch (error) {
    setStatus('Could not read google-maps-config.json. See the local setup instructions in README.md.');
    return;
  }

  if (!response.ok) {
    setStatus('Google Maps key is not configured. Copy google-maps-config.example.json to google-maps-config.json and add your restricted key.');
    return;
  }

  let config;
  try {
    config = await response.json();
  } catch (error) {
    setStatus('google-maps-config.json is not valid JSON.');
    return;
  }

  if (!config || typeof config !== 'object' ||
      typeof config.apiKey !== 'string' || !config.apiKey.trim() ||
      config.apiKey.trim() === googleMapsApiKeyPlaceholder) {
    setStatus('Replace the apiKey placeholder in site/google-maps-config.json with your restricted Google Maps API key.');
    return;
  }

  window.onGoogleMapsReady = function () {
    initializeGoogleMap().catch(function (error) {
      setStatus('The map could not be initialized. Check the browser console and Google Cloud API restrictions.');
      console.error(error);
    });
  };

  const script = document.createElement('script');
  const parameters = new URLSearchParams({
    key: config.apiKey.trim(),
    callback: 'onGoogleMapsReady',
    loading: 'async',
    v: 'weekly',
    language: 'en',
    region: 'CA'
  });
  script.src = 'https://maps.googleapis.com/maps/api/js?' + parameters.toString();
  script.async = true;
  script.onerror = function () {
    setStatus('Google Maps JavaScript API could not be loaded. Check your network and API key restrictions.');
    console.error('Google Maps JavaScript API script failed to load.');
  };
  document.head.appendChild(script);
}

async function initializeGoogleMap() {
  map = new google.maps.Map(document.getElementById('map'), {
    center: { lat: 45.55, lng: -73.65 },
    zoom: 10,
    mapTypeId: 'roadmap',
    mapTypeControl: false,
    streetViewControl: false
  });
  map.fitBounds(montrealIslandBounds);

  const infoWindow = new google.maps.InfoWindow();
  addMemory(map);

  const datasets = await Promise.all([
    fetch('../Data/intens_affect/economic_activities.geojson').then(checkResponse),
    fetch('../Data/affect_espacevertlocal/affect_espacevertlocal.json').then(checkResponse),
    fetch('../Data/buildings/building_footprints_in_economic_zones.geojson').then(checkResponse)
  ]);
  const allEconomic = convertGeoJSON(datasets[0]);
  const greenSpaces = convertGeoJSON(datasets[1]);
  const buildings = convertGeoJSON(datasets[2]);
  const distanceSlider = document.getElementById('distance-slider');
  const maxScreeningDistance = Number(distanceSlider.max);
  const screenedBuildings = buildings.features.filter(function (feature) {
    return Number(feature.properties.greenspace_distance_m) <= maxScreeningDistance;
  });

  const markerFeatureByBuilding = new Map();
  screenedBuildings.forEach(function (feature) {
    const center = getFeatureBoundsCenter(feature);
    markerFeatureByBuilding.set(feature, {
      type: 'Feature',
      id: feature.id,
      properties: feature.properties,
      geometry: {
        type: 'Point',
        coordinates: [center.lng, center.lat]
      }
    });
  });

  function buildingStyle(properties) {
    const distance = Number(properties.greenspace_distance_m);

    if (distance <= 50) {
      return {
        color: '#9a4c0b',
        fillColor: '#e99535',
        fillOpacity: 0.3,
        weight: 1
      };
    } else if (distance <= 100) {
      return {
        color: '#8a6a22',
        fillColor: '#f1cb73',
        fillOpacity: 0.24,
        weight: 0.8
      };
    }
    return {
      color: '#475569',
      fillColor: '#94a3b8',
      fillOpacity: 0.12,
      weight: 0.7
    };
  }

  function showFeaturePopup(position, html) {
    const content = document.createElement('div');
    content.innerHTML = html;
    infoWindow.setContent(content);
    infoWindow.setPosition(position);
    infoWindow.open({ map: map });
  }

  function getProperties(feature) {
    const properties = {};
    feature.forEachProperty(function (value, key) {
      properties[key] = value;
    });
    return properties;
  }

  function addFeaturePopup(layer, contentForFeature) {
    layer.addListener('click', function (event) {
      activePlaceSearch += 1;
      showFeaturePopup(event.latLng, contentForFeature(getProperties(event.feature)));
    });
  }

  function addBuildingPopup(layer) {
    layer.addListener('click', function (event) {
      openBuildingPopup(
        getProperties(event.feature),
        event.latLng,
        getGoogleFeatureBoundsCenter(event.feature)
      );
    });
  }

  function openBuildingPopup(properties, position, location) {
    const requestId = ++activePlaceSearch;
    const content = document.createElement('div');
    content.innerHTML = buildingPopup(properties) +
      '<br><strong>Nearby places (within 50 m)</strong><div>Searching…</div>';
    infoWindow.setContent(content);
    infoWindow.setPosition(position);
    infoWindow.open({ map: map });

    searchNearbyPlaces(location).then(function (places) {
      if (requestId !== activePlaceSearch) return;
      const results = document.createElement('div');
      results.append(renderNearbyPlaces(places));
      content.lastElementChild.replaceWith(results);
    }).catch(function (error) {
      if (requestId !== activePlaceSearch) return;
      content.lastElementChild.textContent =
        'Places search failed. Check the Places API configuration and try again.';
      console.error('Google Places nearby search failed:', error);
    });
  }

  async function searchNearbyPlaces(location) {
    if (!placesLibraryPromise) {
      placesLibraryPromise = google.maps.importLibrary('places').catch(function (error) {
        placesLibraryPromise = null;
        throw error;
      });
    }
    const { Place } = await placesLibraryPromise;
    const response = await Place.searchNearby({
      fields: [
        'displayName',
        'formattedAddress',
        'location',
        'primaryTypeDisplayName'
      ],
      locationRestriction: {
        center: location,
        radius: 50
      },
      maxResultCount: 10,
      rankPreference: 'DISTANCE'
    });
    if (!response || !Array.isArray(response.places)) {
      throw new Error('Places API returned an unexpected response.');
    }
    return response.places.filter(function (place) {
      return place && place.displayName;
    });
  }

  function renderNearbyPlaces(places) {
    const results = document.createElement('div');
    if (!places.length) {
      results.textContent = 'Unidentified building — no useful nearby places found.';
      return results;
    }

    if (places.length === 1) {
      const place = places[0];
      const name = document.createElement('strong');
      name.textContent = 'Possible nearby match (not a confirmed occupant): ' +
        place.displayName;
      results.append(name);
      appendPlaceDetails(results, place);
      return results;
    }

    const heading = document.createElement('strong');
    heading.textContent = 'Unidentified – possible nearby places';
    const list = document.createElement('ul');
    places.forEach(function (place) {
      const item = document.createElement('li');
      const name = document.createElement('strong');
      name.textContent = place.displayName;
      item.append(name);
      appendPlaceDetails(item, place);
      list.append(item);
    });
    results.append(heading, list);
    return results;
  }

  function appendPlaceDetails(container, place) {
    const details = [];
    if (place.primaryTypeDisplayName) {
      details.push(place.primaryTypeDisplayName);
    }
    if (place.formattedAddress) {
      details.push(place.formattedAddress);
    }
    if (details.length) {
      const detail = document.createElement('div');
      detail.textContent = details.join(' · ');
      container.append(detail);
    }
  }

  const filteredOutlinesLayer = new google.maps.Data({ map: map });
  const filteredMarkersLayer = new google.maps.Data({ map: map });
  const economicZoneLayer = new google.maps.Data({ map: map });
  const greenLayer = new google.maps.Data({ map: map });
  const selectedAreaLayer = new google.maps.Data({ map: map });
  const outlineZoomLevel = 13;
  const layerVisibility = {
    buildings: true,
    economicZones: false,
    greenSpaces: true
  };
  let activeRange = null;
  let matchingBuildings = [];
  let navigatorExpanded = false;
  let navigatorElements;

  function clearDataLayer(layer) {
    const features = [];
    layer.forEach(function (feature) {
      features.push(feature);
    });
    features.forEach(function (feature) {
      layer.remove(feature);
    });
  }

  function replaceGeoJSON(layer, features) {
    clearDataLayer(layer);
    if (features.length) {
      layer.addGeoJson({
        type: 'FeatureCollection',
        features: features
      });
    }
  }

  function updateDisplayedBuildingScale() {
    const showOutlines = layerVisibility.buildings &&
      map.getZoom() >= outlineZoomLevel;
    const showMarkers = layerVisibility.buildings && !showOutlines;

    filteredOutlinesLayer.setStyle(function (feature) {
      const style = buildingStyle({
        greenspace_distance_m: feature.getProperty('greenspace_distance_m')
      });
      return {
        strokeColor: style.color,
        strokeWeight: style.weight,
        fillColor: style.fillColor,
        fillOpacity: style.fillOpacity,
        visible: showOutlines,
        clickable: showOutlines
      };
    });
    filteredMarkersLayer.setStyle(function (feature) {
      const style = buildingStyle({
        greenspace_distance_m: feature.getProperty('greenspace_distance_m')
      });
      return {
        icon: {
          path: google.maps.SymbolPath.CIRCLE,
          scale: 7,
          strokeColor: '#ffffff',
          strokeWeight: 2,
          fillColor: style.fillColor,
          fillOpacity: 0.95
        },
        visible: showMarkers,
        clickable: showMarkers
      };
    });
  }

  map.addListener('zoom_changed', updateDisplayedBuildingScale);
  addBuildingPopup(filteredOutlinesLayer);
  addBuildingPopup(filteredMarkersLayer);

  function buildingPopup(properties) {
    return '<strong>Building roof outline (2016)</strong>' +
      '<br>Source ID: ' + safeText(properties.source_id) +
      '<br>Roof area: ' + safeText(properties.roof_area_m2) + ' m²' +
      '<br>Distance to mapped greenspace: ' +
      safeText(properties.greenspace_distance_m) + ' m' +
      '<br>Overlap with economic planning zone: ' +
      safeText(properties.economic_zone_overlap_percent) + '%';
  }

  replaceGeoJSON(economicZoneLayer, allEconomic.features);
  economicZoneLayer.setStyle({
    strokeColor: '#334155',
    strokeWeight: 1,
    fillColor: '#94a3b8',
    fillOpacity: 0,
    visible: layerVisibility.economicZones,
    clickable: layerVisibility.economicZones
  });
  addFeaturePopup(economicZoneLayer, function (properties) {
    return '<strong>Economic activity planning zone</strong><br>' +
      safeText(properties.Affectatio || 'Economic activities') +
      '<br>This broad zone is shown for context; building outlines are mapped separately.';
  });

  replaceGeoJSON(greenLayer, greenSpaces.features);
  greenLayer.setStyle({
    strokeColor: '#17683c',
    strokeWeight: 0.8,
    fillColor: '#36a269',
    fillOpacity: 0.38,
    visible: layerVisibility.greenSpaces,
    clickable: layerVisibility.greenSpaces
  });
  addFeaturePopup(greenLayer, function (properties) {
    const details = [];
    if (properties.ARRONDISSE) details.push('Borough: ' + safeText(properties.ARRONDISSE));
    if (properties.NUM_INDEX) details.push('Index: ' + safeText(properties.NUM_INDEX));
    if (properties.ParcPUM) details.push('PUM park designation: ' + safeText(properties.ParcPUM));
    return '<strong>Local greenspace</strong>' +
      (details.length ? '<br>' + details.join('<br>') : '<br>Mapped local green-space feature');
  });

  addLayerControl();
  addAreaNavigator();

  const distanceValue = document.getElementById('distance-value');
  const filterCount = document.getElementById('filter-count');
  const headlineCount = document.getElementById('headline-count');
  const headlineLabel = document.getElementById('headline-label');
  const distanceRangeForm = document.getElementById('distance-range-form');
  const minDistanceInput = document.getElementById('distance-min');
  const maxDistanceInput = document.getElementById('distance-max');
  const rangeError = document.getElementById('range-error');

  function updateAreaNavigator(features) {
    const select = navigatorElements.select;
    const arrowButtons = navigatorElements.arrowButtons;
    matchingBuildings = features.slice().sort(function (first, second) {
      return Number(first.properties.greenspace_distance_m) -
        Number(second.properties.greenspace_distance_m);
    });
    select.replaceChildren();

    matchingBuildings.forEach(function (feature, index) {
      const option = document.createElement('option');
      const properties = feature.properties;
      option.value = String(index);
      option.textContent = 'Area ' + safeText(properties.source_id) +
        ' · ' + Math.round(Number(properties.greenspace_distance_m)) + ' m';
      select.appendChild(option);
    });

    const hasMatches = matchingBuildings.length > 0;
    select.disabled = !hasMatches;
    arrowButtons.forEach(function (button) {
      button.disabled = !hasMatches;
    });
    clearDataLayer(selectedAreaLayer);
  }

  function focusArea(index, searchSelectedBuilding) {
    const feature = matchingBuildings[index];
    if (!feature) return;

    const select = navigatorElements.select;
    select.value = String(index);
    clearDataLayer(selectedAreaLayer);
    const addedFeatures = selectedAreaLayer.addGeoJson({
      type: 'FeatureCollection',
      features: [feature]
    });
    selectedAreaLayer.setStyle({
      strokeColor: '#1769aa',
      fillColor: '#f6d743',
      fillOpacity: 0.45,
      strokeWeight: 4,
      zIndex: 10
    });

    const bounds = new google.maps.LatLngBounds();
    addedFeatures.forEach(function (addedFeature) {
      addedFeature.getGeometry().forEachLatLng(function (latLng) {
        bounds.extend(latLng);
      });
    });
    if (!bounds.isEmpty()) {
      map.fitBounds(bounds, 35);
      google.maps.event.addListenerOnce(map, 'idle', function () {
        if (map.getZoom() > 17) map.setZoom(17);
        if (searchSelectedBuilding) {
          const center = getFeatureBoundsCenter(feature);
          openBuildingPopup(feature.properties, center, center);
        }
      });
    }
  }

  function updateDistanceFilter() {
    const maxDistance = Number(distanceSlider.value);
    const filteredFeatures = screenedBuildings.filter(function (feature) {
      const distance = Number(feature.properties.greenspace_distance_m);
      return activeRange
        ? distance >= activeRange.min && distance <= activeRange.max
        : distance <= maxDistance;
    });

    updateAreaNavigator(filteredFeatures);
    replaceGeoJSON(filteredOutlinesLayer, matchingBuildings);
    replaceGeoJSON(filteredMarkersLayer, matchingBuildings.map(function (feature) {
      return markerFeatureByBuilding.get(feature);
    }));
    updateDisplayedBuildingScale();

    distanceValue.textContent = maxDistance + ' m';
    headlineCount.textContent =
      matchingBuildings.length + ' of ' + screenedBuildings.length;
    headlineLabel.textContent = activeRange
      ? 'roof outlines from ' + activeRange.min + ' to ' + activeRange.max +
        ' m from mapped greenspace'
      : 'roof outlines within ' + maxDistance + ' m of mapped greenspace';

    if (matchingBuildings.length === 0) {
      filterCount.classList.add('filter-error');
      filterCount.textContent = activeRange
        ? 'No roof outlines found from ' + activeRange.min + ' to ' +
          activeRange.max + ' m from mapped greenspace.'
        : 'No roof outlines found within ' + maxDistance + ' m of mapped greenspace.';
    } else if (activeRange) {
      filterCount.classList.remove('filter-error');
      filterCount.textContent =
        'Range search active. Move the slider to return to maximum-distance filtering.';
    } else {
      filterCount.classList.remove('filter-error');
      filterCount.textContent = '';
    }
  }

  function resetMapView() {
    const select = navigatorElements.select;
    const panel = navigatorElements.panel;
    const zoomButton = navigatorElements.zoomButton;

    distanceSlider.value = distanceSlider.defaultValue;
    distanceRangeForm.reset();
    rangeError.textContent = '';
    rangeError.hidden = true;
    activeRange = null;
    navigatorExpanded = false;
    panel.hidden = true;
    zoomButton.textContent = 'Zoom';
    zoomButton.setAttribute('aria-expanded', 'false');
    updateDistanceFilter();
    select.selectedIndex = 0;
    map.fitBounds(montrealIslandBounds);
  }

  function addAreaNavigator() {
    const container = document.createElement('div');
    container.className = 'area-navigator';
    container.setAttribute('aria-label', 'Building navigator');
    container.innerHTML =
      '<div class="area-navigator-actions">' +
        '<button type="button" class="area-navigator-zoom" aria-expanded="false">Zoom</button>' +
        '<button type="button" class="area-navigator-reset" aria-label="Reset the distance filter and map view">Reset</button>' +
      '</div>' +
      '<div class="area-navigator-panel" hidden>' +
        '<label class="area-navigator-label" for="area-navigator-select">Filtered areas</label>' +
        '<select class="area-navigator-select" id="area-navigator-select" aria-label="Select a filtered economic area to zoom to"></select>' +
        '<button type="button" class="area-navigator-arrow" aria-label="Zoom to the previous filtered economic area">‹</button>' +
        '<button type="button" class="area-navigator-arrow" aria-label="Zoom to the next filtered economic area">›</button>' +
      '</div>';
    container.querySelectorAll('button, select').forEach(function (element) {
      element.addEventListener('click', function (event) {
        event.stopPropagation();
      });
    });
    container.addEventListener('click', function (event) {
      event.stopPropagation();
    });

    const zoomButton = container.querySelector('.area-navigator-zoom');
    const resetButton = container.querySelector('.area-navigator-reset');
    const panel = container.querySelector('.area-navigator-panel');
    const select = container.querySelector('.area-navigator-select');
    const arrowButtons = container.querySelectorAll('.area-navigator-arrow');
    navigatorElements = {
      zoomButton: zoomButton,
      panel: panel,
      select: select,
      arrowButtons: arrowButtons
    };
    zoomButton.addEventListener('click', function () {
      navigatorExpanded = !navigatorExpanded;
      panel.hidden = !navigatorExpanded;
      zoomButton.textContent = navigatorExpanded ? 'Hide' : 'Zoom';
      zoomButton.setAttribute('aria-expanded', String(navigatorExpanded));
      if (navigatorExpanded && matchingBuildings.length) {
        focusArea(Number(select.value) || 0);
      }
    });
    resetButton.addEventListener('click', resetMapView);
    select.addEventListener('change', function () {
      focusArea(Number(select.value), true);
    });
    arrowButtons[0].addEventListener('click', function () {
      if (matchingBuildings.length) {
        focusArea(
          (Number(select.value) - 1 + matchingBuildings.length) % matchingBuildings.length,
          true
        );
      }
    });
    arrowButtons[1].addEventListener('click', function () {
      if (matchingBuildings.length) {
        focusArea((Number(select.value) + 1) % matchingBuildings.length, true);
      }
    });
    map.controls[google.maps.ControlPosition.RIGHT_TOP].push(container);
  }

  function addLayerControl() {
    const container = document.createElement('fieldset');
    container.className = 'map-layer-control';
    container.setAttribute('aria-label', 'Map layers');
    container.innerHTML =
      '<legend>Map layers</legend>' +
      '<label><input type="checkbox" data-layer="buildings" checked> Filtered roof outlines</label>' +
      '<label><input type="checkbox" data-layer="economicZones"> Economic planning zones</label>' +
      '<label><input type="checkbox" data-layer="greenSpaces" checked> Local green spaces</label>';
    container.addEventListener('click', function (event) {
      event.stopPropagation();
    });
    container.addEventListener('change', function (event) {
      const input = event.target.closest('input[data-layer]');
      if (!input) return;
      layerVisibility[input.dataset.layer] = input.checked;
      economicZoneLayer.setStyle({
        strokeColor: '#334155',
        strokeWeight: 1,
        fillColor: '#94a3b8',
        fillOpacity: 0,
        visible: layerVisibility.economicZones,
        clickable: layerVisibility.economicZones
      });
      greenLayer.setStyle({
        strokeColor: '#17683c',
        strokeWeight: 0.8,
        fillColor: '#36a269',
        fillOpacity: 0.38,
        visible: layerVisibility.greenSpaces,
        clickable: layerVisibility.greenSpaces
      });
      updateDisplayedBuildingScale();
    });
    map.controls[google.maps.ControlPosition.LEFT_TOP].push(container);
  }

  document.getElementById('distance-range-form').addEventListener('submit', function (event) {
    event.preventDefault();
    const minDistance = minDistanceInput.valueAsNumber;
    const maxDistance = maxDistanceInput.valueAsNumber;

    if (!Number.isFinite(minDistance) || !Number.isFinite(maxDistance)) {
      rangeError.textContent = 'Enter both a minimum and maximum distance.';
      rangeError.hidden = false;
      return;
    }
    if (minDistance < 0 || maxDistance > maxScreeningDistance) {
      rangeError.textContent = 'Distances must be between 0 and ' +
        maxScreeningDistance + ' m.';
      rangeError.hidden = false;
      return;
    }
    if (minDistance > maxDistance) {
      rangeError.textContent = 'Minimum distance must not exceed maximum distance.';
      rangeError.hidden = false;
      return;
    }

    rangeError.textContent = '';
    rangeError.hidden = true;
    activeRange = { min: minDistance, max: maxDistance };
    updateDistanceFilter();
  });

  distanceSlider.addEventListener('input', function () {
    activeRange = null;
    rangeError.textContent = '';
    rangeError.hidden = true;
    updateDistanceFilter();
  });

  updateDistanceFilter();
  setStatus('Map data loaded.');

  function getFeatureBoundsCenter(feature) {
    const bounds = {
      minLat: Infinity,
      maxLat: -Infinity,
      minLng: Infinity,
      maxLng: -Infinity
    };
    function inspectCoordinates(coordinates) {
      if (typeof coordinates[0] === 'number') {
        bounds.minLng = Math.min(bounds.minLng, coordinates[0]);
        bounds.maxLng = Math.max(bounds.maxLng, coordinates[0]);
        bounds.minLat = Math.min(bounds.minLat, coordinates[1]);
        bounds.maxLat = Math.max(bounds.maxLat, coordinates[1]);
        return;
      }
      coordinates.forEach(inspectCoordinates);
    }
    inspectCoordinates(feature.geometry.coordinates);
    return {
      lat: (bounds.minLat + bounds.maxLat) / 2,
      lng: (bounds.minLng + bounds.maxLng) / 2
    };
  }

  function getGoogleFeatureBoundsCenter(feature) {
    const bounds = new google.maps.LatLngBounds();
    feature.getGeometry().forEachLatLng(function (latLng) {
      bounds.extend(latLng);
    });
    const center = bounds.getCenter();
    return { lat: center.lat(), lng: center.lng() };
  }
}

function checkResponse(response) {
  if (!response.ok) {
    throw new Error('Could not load data: ' + response.url + ' (' + response.status + ')');
  }
  return response.json();
}

// Keep text from dataset properties from being interpreted as HTML in popups.
function safeText(value) {
  return String(value).replace(/[&<>"']/g, function (character) {
    return ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[character];
  });
}

loadGoogleMapsApi();
