// Map of Montréal building roof outlines, economic planning zones, and green spaces.
let map;
let geocoder;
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

function polygonContainsPoint(point, rings) {
  let inside = false;
  let onBoundary = false;
  rings.forEach(function (ring) {
    for (let index = 0, previous = ring.length - 1;
      index < ring.length;
      previous = index, index += 1) {
      const first = ring[index];
      const second = ring[previous];
      const crossProduct = (point[1] - first[1]) *
        (second[0] - first[0]) - (point[0] - first[0]) *
        (second[1] - first[1]);
      if (Math.abs(crossProduct) < 1e-10 &&
          point[0] >= Math.min(first[0], second[0]) - 1e-10 &&
          point[0] <= Math.max(first[0], second[0]) + 1e-10 &&
          point[1] >= Math.min(first[1], second[1]) - 1e-10 &&
          point[1] <= Math.max(first[1], second[1]) + 1e-10) {
        onBoundary = true;
        return;
      }
      if ((first[1] > point[1]) !== (second[1] > point[1]) &&
          point[0] < (second[0] - first[0]) *
            (point[1] - first[1]) / (second[1] - first[1]) + first[0]) {
        inside = !inside;
      }
    }
  });
  return onBoundary || inside;
}

function findPolygonInteriorPoint(rings) {
  if (!Array.isArray(rings) || !rings.length) return null;
  const yValues = [];
  let minY = Infinity;
  let maxY = -Infinity;
  for (const ring of rings) {
    if (!Array.isArray(ring) || ring.length < 4) return null;
    for (let index = 0; index < ring.length; index += 1) {
      const coordinate = ring[index];
      if (!Array.isArray(coordinate) ||
          !Number.isFinite(coordinate[0]) ||
          !Number.isFinite(coordinate[1])) {
        return null;
      }
      yValues.push(coordinate[1]);
      minY = Math.min(minY, coordinate[1]);
      maxY = Math.max(maxY, coordinate[1]);
    }
  }

  const uniqueYValues = Array.from(new Set(yValues)).sort(function (first, second) {
    return first - second;
  });
  if (uniqueYValues.length < 2) return null;
  const scanlines = [];
  for (let index = 1; index < uniqueYValues.length; index += 1) {
    scanlines.push((uniqueYValues[index - 1] + uniqueYValues[index]) / 2);
  }
  const middleY = (minY + maxY) / 2;
  scanlines.sort(function (first, second) {
    return Math.abs(first - middleY) - Math.abs(second - middleY);
  });

  for (const latitude of scanlines) {
    const intersections = [];
    rings.forEach(function (ring) {
      for (let index = 1; index < ring.length; index += 1) {
        const first = ring[index - 1];
        const second = ring[index];
        if ((first[1] > latitude) !== (second[1] > latitude)) {
          intersections.push(
            first[0] + (latitude - first[1]) *
              (second[0] - first[0]) / (second[1] - first[1])
          );
        }
      }
    });
    intersections.sort(function (first, second) {
      return first - second;
    });
    // Paired crossings apply the even-odd rule to the outer ring and holes.
    for (let index = 1; index < intersections.length; index += 2) {
      const point = [
        (intersections[index - 1] + intersections[index]) / 2,
        latitude
      ];
      if (intersections[index] > intersections[index - 1] &&
          polygonContainsPoint(point, rings)) {
        return point;
      }
    }
  }
  return null;
}

function getPolygonArea(rings) {
  return Math.abs(rings.reduce(function (area, ring, ringIndex) {
    let ringArea = 0;
    for (let index = 1; index < ring.length; index += 1) {
      ringArea += ring[index - 1][0] * ring[index][1] -
        ring[index][0] * ring[index - 1][1];
    }
    return area + (ringIndex === 0 ? 1 : -1) * Math.abs(ringArea / 2);
  }, 0));
}

function getFeatureInteriorPoint(feature) {
  const geometry = feature.geometry;
  const polygons = geometry.type === 'Polygon'
    ? [geometry.coordinates]
    : geometry.type === 'MultiPolygon'
      ? geometry.coordinates
      : [];
  let largestPolygon = null;
  let largestArea = -1;
  polygons.forEach(function (polygon) {
    const area = getPolygonArea(polygon);
    if (area > largestArea) {
      largestArea = area;
      largestPolygon = polygon;
    }
  });
  return largestPolygon ? findPolygonInteriorPoint(largestPolygon) : null;
}

function polygonGeometryContainsPoint(point, geometry) {
  const polygons = geometry.type === 'Polygon'
    ? [geometry.coordinates]
    : geometry.type === 'MultiPolygon'
      ? geometry.coordinates
      : [];
  return polygons.some(function (polygon) {
    return polygonContainsPoint(point, polygon);
  });
}

function getGeometryBounds(geometry) {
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
  inspectCoordinates(geometry.coordinates);
  return bounds;
}

function getProperSegmentIntersection(first, second, third, fourth) {
  const firstDeltaX = second[0] - first[0];
  const firstDeltaY = second[1] - first[1];
  const secondDeltaX = fourth[0] - third[0];
  const secondDeltaY = fourth[1] - third[1];
  const denominator = firstDeltaX * secondDeltaY -
    firstDeltaY * secondDeltaX;
  if (Math.abs(denominator) < 1e-12) return false;

  const offsetX = third[0] - first[0];
  const offsetY = third[1] - first[1];
  const firstRatio = (offsetX * secondDeltaY -
    offsetY * secondDeltaX) / denominator;
  const secondRatio = (offsetX * firstDeltaY -
    offsetY * firstDeltaX) / denominator;
  const tolerance = 1e-9;
  return firstRatio > tolerance && firstRatio < 1 - tolerance &&
    secondRatio > tolerance && secondRatio < 1 - tolerance;
}

function findRingSelfIntersections(ring) {
  const intersections = [];
  const segmentCount = ring.length - 1;
  for (let first = 0; first < segmentCount; first += 1) {
    for (let second = first + 1; second < segmentCount; second += 1) {
      if (second === first + 1 ||
          (first === 0 && second === segmentCount - 1)) {
        continue;
      }
      if (getProperSegmentIntersection(
        ring[first],
        ring[first + 1],
        ring[second],
        ring[second + 1]
      )) {
        intersections.push([first, second]);
      }
    }
  }
  return intersections;
}

function repairSelfIntersectingPolygon(geometry) {
  if (!geometry || geometry.type !== 'Polygon' ||
      geometry.coordinates.length !== 1) {
    return null;
  }
  const ring = geometry.coordinates[0];
  const intersections = findRingSelfIntersections(ring);
  if (intersections.length !== 1) return null;
  const firstSegment = intersections[0][0];
  const secondSegment = intersections[0][1];
  // The known invalid roof has one crossing separated by a single vertex.
  if (secondSegment !== firstSegment + 2) return null;

  const candidateVertices = [firstSegment + 1, secondSegment];
  for (const vertexIndex of candidateVertices) {
    if (vertexIndex <= 0 || vertexIndex >= ring.length - 1) continue;
    const repairedRing = ring.slice();
    repairedRing.splice(vertexIndex, 1);
    if (!findRingSelfIntersections(repairedRing).length) {
      return {
        type: 'Polygon',
        coordinates: [repairedRing]
      };
    }
  }
  return null;
}

function getBuildingRepresentativePoint(feature) {
  let geometry = feature.geometry;
  let repaired = false;
  if (String(feature.properties.source_id) === '115604') {
    geometry = repairSelfIntersectingPolygon(geometry);
    if (!geometry) return null;
    repaired = true;
  }
  const point = findPolygonInteriorPoint(geometry.coordinates);
  return point ? { point: point, repaired: repaired } : null;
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
  const buildingFeatureBySourceId = new Map();
  const sourceBuildingFeatureBySourceId = new Map();
  const convertedBuildingFeatureBySourceId = new Map();
  const buildingSearchLocationBySourceId = new Map();
  const buildingIdentificationCache = new Map();
  const savedLocations = addMemory(map, function (sourceId) {
    const feature = buildingFeatureBySourceId.get(String(sourceId));
    if (!feature) return null;
    return {
      sourceId: feature.properties.source_id,
      roofArea: feature.properties.roof_area_m2,
      greenspaceDistance: feature.properties.greenspace_distance_m
    };
  }, function (feature) {
    return identifyBuilding(feature.properties);
  });

  const datasets = await Promise.all([
    fetch('../Data/intens_affect/economic_activities.geojson').then(checkResponse),
    fetch('../Data/affect_espacevertlocal/affect_espacevertlocal.json').then(checkResponse),
    fetch('../Data/buildings/building_footprints_in_economic_zones.geojson').then(checkResponse),
    fetch('../Data/limites-administratives-agglomeration.geojson').then(checkResponse),
    fetch('../Data/buildings/building_address_lookup.json').then(checkResponse)
  ]);
  const allEconomic = convertGeoJSON(datasets[0]);
  const greenSpaces = convertGeoJSON(datasets[1]);
  const buildings = convertGeoJSON(datasets[2]);
  const addressLookup = datasets[4];
  if (!addressLookup || addressLookup.schema_version !== 1 ||
      !addressLookup.by_source_id ||
      typeof addressLookup.by_source_id !== 'object') {
    throw new Error('Building address lookup data has an unsupported format.');
  }
  const buildingAddressBySourceId = new Map(
    Object.entries(addressLookup.by_source_id)
  );
  const buildingSourceIds = new Set(buildings.features.map(function (feature) {
    return String(feature.properties.source_id);
  }));
  if (buildingAddressBySourceId.size !== buildingSourceIds.size ||
      Array.from(buildingAddressBySourceId.keys()).some(function (sourceId) {
        return !buildingSourceIds.has(sourceId);
      })) {
    throw new Error('Building address lookup must contain every rooftop source_id exactly once.');
  }
  buildingAddressBySourceId.forEach(function (entry, sourceId) {
    const validStatus = entry && (
      entry.status === 'address' && typeof entry.address === 'string' &&
      entry.address.trim() ||
      entry.status === 'multiple' &&
      Number.isInteger(entry.address_point_count) &&
      entry.address_point_count > 1 ||
      entry.status === 'unidentified'
    );
    if (!buildingSourceIds.has(sourceId) || !validStatus) {
      throw new Error('Invalid building address lookup entry for source_id ' + sourceId + '.');
    }
  });

  function getMunicipalAddressLabel(sourceId) {
    const entry = buildingAddressBySourceId.get(String(sourceId));
    if (entry.status === 'address') return entry.address;
    if (entry.status === 'multiple') return 'Multiple addresses';
    return 'Address unidentified';
  }

  const boroughs = datasets[3].features
    .filter(function (feature) {
      return feature.properties.TYPE === 'Arrondissement';
    })
    .sort(function (first, second) {
      return first.properties.NOM.localeCompare(second.properties.NOM, 'en');
    })
    .map(function (feature) {
      return {
        id: String(feature.properties.CODEID),
        name: feature.properties.NOM,
        feature: feature,
        bounds: getGeometryBounds(feature.geometry)
      };
    });
  if (boroughs.length !== 19) {
    throw new Error('Expected 19 Montréal boroughs in the administrative boundaries dataset.');
  }

  function assignFeaturesToBoroughs(features) {
    const assignments = new Map(boroughs.map(function (borough) {
      return [borough.id, []];
    }));
    features.forEach(function (feature) {
      const point = getFeatureInteriorPoint(feature);
      if (!point) {
        throw new Error('Could not find an interior point for a mapped feature.');
      }
      const borough = boroughs.find(function (candidate) {
        const bounds = candidate.bounds;
        return point[0] >= bounds.minLng - 1e-10 &&
          point[0] <= bounds.maxLng + 1e-10 &&
          point[1] >= bounds.minLat - 1e-10 &&
          point[1] <= bounds.maxLat + 1e-10 &&
          polygonGeometryContainsPoint(point, candidate.feature.geometry);
      });
      if (borough) assignments.get(borough.id).push(feature);
    });
    return assignments;
  }

  const economicByBorough = assignFeaturesToBoroughs(allEconomic.features);
  const greenspacesByBorough = assignFeaturesToBoroughs(greenSpaces.features);
  const buildingsByBorough = assignFeaturesToBoroughs(buildings.features);
  const boroughSelect = document.getElementById('borough-select');
  const boroughPrevious = document.getElementById('borough-previous');
  const boroughNext = document.getElementById('borough-next');
  const boroughSelectionStatus = document.getElementById('borough-selection-status');
  boroughs.forEach(function (borough) {
    const option = document.createElement('option');
    option.value = borough.id;
    option.textContent = borough.name;
    boroughSelect.appendChild(option);
  });

  datasets[2].features.forEach(function (sourceFeature, index) {
    const sourceId = String(sourceFeature.properties.source_id);
    sourceBuildingFeatureBySourceId.set(sourceId, sourceFeature);
    convertedBuildingFeatureBySourceId.set(
      sourceId,
      buildings.features[index]
    );
  });
  const distanceSlider = document.getElementById('distance-slider');
  const maxScreeningDistance = Number(distanceSlider.max);
  const allScreenedBuildings = buildings.features.filter(function (feature) {
    return Number(feature.properties.greenspace_distance_m) <= maxScreeningDistance;
  });
  let selectedBoroughId = 'all';
  let screenedBuildings = allScreenedBuildings;
  let distanceFilterEdited = false;

  function getFeaturesForBorough(allFeatures, featuresByBorough) {
    if (selectedBoroughId === 'all') return allFeatures;
    return featuresByBorough.get(selectedBoroughId) || [];
  }

  function updateBoroughLayers() {
    const selectedBorough = boroughs.find(function (borough) {
      return borough.id === selectedBoroughId;
    });
    replaceGeoJSON(
      selectedBoroughLayer,
      selectedBorough ? [selectedBorough.feature] : []
    );
    screenedBuildings = selectedBoroughId === 'all'
      ? allScreenedBuildings
      : getFeaturesForBorough(
        buildings.features,
        buildingsByBorough
      ).filter(function (feature) {
        return Number(feature.properties.greenspace_distance_m) <=
          maxScreeningDistance;
      });
    replaceGeoJSON(
      economicZoneLayer,
      getFeaturesForBorough(allEconomic.features, economicByBorough)
    );
    replaceGeoJSON(
      greenLayer,
      getFeaturesForBorough(greenSpaces.features, greenspacesByBorough)
    );
    boroughSelectionStatus.textContent = selectedBorough
      ? 'Viewing: ' + selectedBorough.name
      : 'Viewing all Montréal';
  }

  function getBoroughDefaultDistance() {
    if (!screenedBuildings.length) return maxScreeningDistance;
    const boroughMaximum = screenedBuildings.reduce(function (maximum, feature) {
      return Math.max(
        maximum,
        Number(feature.properties.greenspace_distance_m)
      );
    }, 0);
    const step = Number(distanceSlider.step) || 1;
    return Math.min(
      maxScreeningDistance,
      Math.ceil(boroughMaximum / step) * step
    );
  }

  const markerFeatureByBuilding = new Map();
  allScreenedBuildings.forEach(function (feature) {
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
    buildingFeatureBySourceId.set(
      String(feature.properties.source_id),
      feature
    );
  });
  savedLocations.setBuildingFeatures(buildings.features);
  savedLocations.refreshNavigation();

  function buildingStyle(properties) {
    const distance = Number(properties.greenspace_distance_m);

    if (distance <= 50) {
      return {
        color: '#9a4c0b',
        fillColor: '#e99535',
        fillOpacity: 0.42,
        weight: 1.8
      };
    } else if (distance <= 100) {
      return {
        color: '#8a6a22',
        fillColor: '#f1cb73',
        fillOpacity: 0.34,
        weight: 1.6
      };
    }
    return {
      color: '#475569',
      fillColor: '#94a3b8',
      fillOpacity: 0.24,
      weight: 1.4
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
      const properties = getProperties(event.feature);
      const location = getGoogleFeatureBoundsCenter(event.feature);
      const building = buildingFeatureBySourceId.get(
        String(properties.source_id)
      );
      const geometry = building && building.geometry;
      if (savedLocations.selectBuilding(
        location,
        properties.source_id,
        geometry
      )) {
        return;
      }
      openBuildingPopup(
        properties,
        event.latLng,
        location,
        geometry
      );
    });
  }

  function openBuildingPopup(properties, position, location, geometry) {
    const requestId = ++activePlaceSearch;
    const content = document.createElement('div');
    content.className = 'building-popup';
    const pendingPlaces = document.createElement('div');
    pendingPlaces.className = 'building-popup-loading';
    pendingPlaces.textContent = 'Searching for possible business matches…';
    content.append(
      renderMunicipalAddress(properties),
      pendingPlaces,
      buildingPopup(properties, location, geometry)
    );
    infoWindow.setContent(content);
    infoWindow.setPosition(position);
    infoWindow.open({ map: map });

    function keepPopupVisible() {
      requestAnimationFrame(function () {
        if (requestId !== activePlaceSearch) return;
        const mapBounds = map.getDiv().getBoundingClientRect();
        const popup = map.getDiv().querySelector('.gm-style-iw-c');
        if (!popup) return;
        const popupBounds = popup.getBoundingClientRect();
        const padding = 12;
        let x = 0;
        let y = 0;

        if (popupBounds.left < mapBounds.left + padding) {
          x = popupBounds.left - mapBounds.left - padding;
        } else if (popupBounds.right > mapBounds.right - padding) {
          x = popupBounds.right - mapBounds.right + padding;
        }
        if (popupBounds.top < mapBounds.top + padding) {
          y = popupBounds.top - mapBounds.top - padding;
        } else if (popupBounds.bottom > mapBounds.bottom - padding) {
          y = popupBounds.bottom - mapBounds.bottom + padding;
        }

        if (x || y) map.panBy(x, y);
      });
    }

    keepPopupVisible();

    function updatePopup(updatedPopup) {
      content.replaceChildren(...updatedPopup.childNodes);
      keepPopupVisible();
    }

    identifyBuilding(properties).then(function (identification) {
      if (requestId !== activePlaceSearch) return;
      const updatedPopup = renderNearbyPlaces(
        identification,
        properties,
        location,
        geometry
      );
      updatePopup(updatedPopup);
    }).catch(function (error) {
      if (requestId !== activePlaceSearch) return;
      const errorPopup = renderBuildingPopupError(
        properties,
        'Business searches could not be completed. Check the Places API configuration.',
        location,
        geometry
      );
      updatePopup(errorPopup);
      console.error('Google Places searches could not be completed:', error);
    });
  }

  function identifyBuilding(properties) {
    const location = getBuildingSearchLocation(properties.source_id);
    const latitude = location.lat;
    const longitude = location.lng;
    const cacheKey = properties.source_id !== undefined &&
      properties.source_id !== null
      ? 'source:' + String(properties.source_id)
      : 'coordinate:' + latitude.toFixed(5) + ',' +
        longitude.toFixed(5);
    if (buildingIdentificationCache.has(cacheKey)) {
      return buildingIdentificationCache.get(cacheKey);
    }

    const addressEntry = buildingAddressBySourceId.get(
      String(properties.source_id)
    );
    const textSearchSkipped = addressEntry.status !== 'address';
    const nearbySearch = capturePlacesSearch(
      function () {
        return searchNearbyPlaces(location);
      },
      'Google Places Nearby Search failed:'
    );
    const textSearch = textSearchSkipped
      ? Promise.resolve({ places: [], error: null })
      : capturePlacesSearch(
        function () {
          return searchPlacesByAddress(addressEntry.address);
        },
        'Google Places Text Search failed:'
      );

    const identification = (async function () {
      const [nearbyResult, textResult] = await Promise.all([
        nearbySearch,
        textSearch
      ]);
      const nearbyPlaces = nearbyResult.places;
      const textPlaces = textResult.places;
      let geocodedAddress = null;
      let geocodingFailed = false;
      if (!nearbyResult.error &&
          (nearbyPlaces.length !== 1 || !hasPlacesAddress(nearbyPlaces[0]))) {
        try {
          geocodedAddress = await reverseGeocodeAddress(location);
        } catch (error) {
          geocodingFailed = true;
          console.error('Google reverse geocoding failed:', error);
        }
      }
      const addressDetails = getBuildingAddress(
        nearbyPlaces,
        geocodedAddress
      );
      const matches = mergePlaceResults(nearbyPlaces, textPlaces);
      if (nearbyResult.error || textResult.error || geocodingFailed) {
        if (buildingIdentificationCache.get(cacheKey) === identification) {
          buildingIdentificationCache.delete(cacheKey);
        }
      }
      return {
        places: matches,
        matches: matches,
        nearbySearchFailed: Boolean(nearbyResult.error),
        textSearchFailed: Boolean(textResult.error),
        textSearchSkipped: textSearchSkipped,
        geocodedAddress: geocodedAddress,
        geocodingFailed: geocodingFailed,
        address: addressDetails.address,
        addressSource: addressDetails.source
      };
    })();
    buildingIdentificationCache.set(cacheKey, identification);
    identification.catch(function () {
      if (buildingIdentificationCache.get(cacheKey) === identification) {
        buildingIdentificationCache.delete(cacheKey);
      }
    });
    return identification;
  }

  function getBuildingSearchLocation(sourceId) {
    const key = String(sourceId);
    if (buildingSearchLocationBySourceId.has(key)) {
      return buildingSearchLocationBySourceId.get(key);
    }
    const sourceFeature = sourceBuildingFeatureBySourceId.get(key);
    const convertedFeature = convertedBuildingFeatureBySourceId.get(key);
    if (!sourceFeature || !convertedFeature) {
      throw new Error('No roof geometry is available for source_id ' + key + '.');
    }

    const representative = getBuildingRepresentativePoint(sourceFeature);
    let projectionError = null;
    if (representative) {
      try {
        const [longitude, latitude] = proj4(
          'EPSG:32188',
          'EPSG:4326',
          representative.point
        );
        if (Number.isFinite(latitude) && Number.isFinite(longitude)) {
          const location = { lat: latitude, lng: longitude };
          buildingSearchLocationBySourceId.set(key, location);
          if (representative.repaired) {
            console.info(
              'Repaired invalid roof geometry in memory for source_id ' + key + '.'
            );
          }
          return location;
        }
      } catch (error) {
        projectionError = error;
      }
    }

    const fallback = getFeatureBoundsCenter(convertedFeature);
    if (projectionError) {
      console.warn(
        'Using the bounding-box centre for Places search for source_id ' +
          key + ': the interior point could not be projected.',
        projectionError
      );
    } else {
      console.warn(
        'Using the bounding-box centre for Places search for source_id ' +
          key + ': no valid interior point could be calculated.'
      );
    }
    buildingSearchLocationBySourceId.set(key, fallback);
    return fallback;
  }

  function hasPlacesAddress(place) {
    return typeof place.formattedAddress === 'string' &&
      place.formattedAddress.trim().length > 0;
  }

  async function reverseGeocodeAddress(location) {
    if (!geocoder) {
      geocoder = new google.maps.Geocoder();
    }
    const response = await geocoder.geocode({ location: location });
    if (!response || !Array.isArray(response.results)) {
      throw new Error('Geocoding API returned an unexpected response.');
    }
    const streetAddresses = response.results.filter(function (candidate) {
      if (!candidate.types || !candidate.types.includes('street_address') ||
          !candidate.geometry || !candidate.geometry.location) {
        return false;
      }
      const componentTypes = new Set();
      (candidate.address_components || []).forEach(function (component) {
        (component.types || []).forEach(function (type) {
          componentTypes.add(type);
        });
      });
      return componentTypes.has('street_number') &&
        componentTypes.has('route') &&
        typeof candidate.formatted_address === 'string' &&
        candidate.formatted_address.trim().length > 0;
    });
    streetAddresses.sort(function (first, second) {
      return distanceBetweenLocations(first.geometry.location, location) -
        distanceBetweenLocations(second.geometry.location, location);
    });
    const result = streetAddresses[0];
    return result ? result.formatted_address.trim() : null;
  }

  function distanceBetweenLocations(first, second) {
    const toRadians = function (degrees) {
      return degrees * Math.PI / 180;
    };
    const firstLatitude = toRadians(first.lat());
    const secondLatitude = toRadians(second.lat);
    const latitudeDelta = secondLatitude - firstLatitude;
    const longitudeDelta = toRadians(second.lng - first.lng());
    const haversine = Math.sin(latitudeDelta / 2) ** 2 +
      Math.cos(firstLatitude) * Math.cos(secondLatitude) *
      Math.sin(longitudeDelta / 2) ** 2;
    return 12742000 * Math.asin(Math.sqrt(haversine));
  }

  async function getPlacesLibrary() {
    if (!placesLibraryPromise) {
      placesLibraryPromise = google.maps.importLibrary('places').catch(function (error) {
        placesLibraryPromise = null;
        throw error;
      });
    }
    return placesLibraryPromise;
  }

  async function capturePlacesSearch(search, errorMessage) {
    try {
      return {
        places: await search(),
        error: null
      };
    } catch (error) {
      console.error(errorMessage, error);
      return {
        places: [],
        error: error
      };
    }
  }

  async function searchNearbyPlaces(location) {
    const { Place } = await getPlacesLibrary();
    const response = await Place.searchNearby({
      fields: [
        'id',
        'displayName',
        'formattedAddress',
        'location',
        'primaryTypeDisplayName'
      ],
      locationRestriction: {
        center: location,
        radius: 30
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

  async function searchPlacesByAddress(address) {
    const { Place } = await getPlacesLibrary();
    const nonBusinessTypes = new Set([
      'administrative_area_level_1',
      'administrative_area_level_2',
      'country',
      'intersection',
      'locality',
      'neighborhood',
      'political',
      'postal_code',
      'premise',
      'route',
      'street_address',
      'subpremise'
    ]);
    const response = await Place.searchByText({
      textQuery: 'businesses at ' + address,
      fields: [
        'id',
        'displayName',
        'formattedAddress',
        'primaryTypeDisplayName',
        'types'
      ],
      maxResultCount: 20
    });
    if (!response || !Array.isArray(response.places)) {
      throw new Error('Google Places Text Search returned an unexpected response.');
    }
    return response.places.filter(function (place) {
      if (!place || !place.displayName) return false;
      const types = Array.isArray(place.types) ? place.types : [];
      return types.length === 0 ||
        types.some(function (type) {
          return !nonBusinessTypes.has(type);
        });
    });
  }

  function normalizeAddressText(value) {
    return value.normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .toLowerCase()
      .replace(/[^a-z0-9\s]/g, ' ')
      .replace(/\s+/g, ' ')
      .trim();
  }

  function parseCivicNumber(value) {
    const match = value.match(/^(\d+)(?:-(\d+))?([a-z]?)$/i);
    if (!match) return null;

    const startDigits = match[1];
    const suffix = match[3].toLowerCase();
    const start = Number(startDigits);
    if (!match[2]) {
      return { start: start, end: start, suffix: suffix };
    }
    if (suffix) return null;

    const endDigits = match[2];
    let end = Number(endDigits);
    if (endDigits.length < startDigits.length) {
      const placeValue = 10 ** endDigits.length;
      end = Math.floor(start / placeValue) * placeValue + end;
      if (end < start) end += placeValue;
    }
    if (end < start) return null;
    return { start: start, end: end, suffix: '' };
  }

  function canonicalizeStreetType(value) {
    const aliases = new Map([
      ['r', 'rue'],
      ['rue', 'rue'],
      ['street', 'rue'],
      ['av', 'avenue'],
      ['ave', 'avenue'],
      ['avenue', 'avenue'],
      ['boul', 'boulevard'],
      ['boulv', 'boulevard'],
      ['blvd', 'boulevard'],
      ['boulevard', 'boulevard'],
      ['ch', 'chemin'],
      ['chem', 'chemin'],
      ['chemin', 'chemin'],
      ['rte', 'route'],
      ['route', 'route'],
      ['road', 'route'],
      ['rd', 'route'],
      ['pl', 'place'],
      ['place', 'place'],
      ['cres', 'croissant'],
      ['crescent', 'croissant'],
      ['croissant', 'croissant'],
      ['terr', 'terrasse'],
      ['terrasse', 'terrasse'],
      ['allee', 'allee'],
      ['cote', 'cote'],
      ['rang', 'rang'],
      ['montee', 'montee'],
      ['impasse', 'impasse']
    ]);
    return aliases.get(value) || null;
  }

  function parseCivicAddress(address) {
    if (typeof address !== 'string' || !address.trim()) return null;
    const unitPrefix = /^(?:#|suite\b|ste\b|unit\b|apt\b|apartment\b|appartement\b|app\b|unite\b|bureau\b|local\b)/i;
    const civicComponent = address.split(',')
      .map(function (component) { return component.trim(); })
      .find(function (component) {
        return !unitPrefix.test(component) && /^\d/.test(component);
      });
    if (!civicComponent) return null;

    const componentWithoutUnit = civicComponent
      .replace(/\b[A-Z]\d[A-Z][ -]?\d[A-Z]\d\b/gi, ' ')
      .replace(/\s+(?:suite|ste|unit|apt|apartment|appartement|app|unite|bureau|local)\.?\s*(?:#\s*)?[a-z0-9-]+\s*$/i, '')
      .replace(/\s+#\s*[a-z0-9-]+\s*$/i, '')
      .trim();
    const addressMatch = componentWithoutUnit.match(
      /^(\d+(?:\s*-\s*\d+)?[a-z]?)(?:\s+(.+))?$/i
    );
    if (!addressMatch || !addressMatch[2]) return null;

    const civicNumber = parseCivicNumber(
      addressMatch[1].replace(/\s+/g, '').toLowerCase()
    );
    if (!civicNumber) return null;

    const streetTokens = normalizeAddressText(addressMatch[2]).split(' ');
    if (!streetTokens.length) return null;
    let streetType = null;
    streetType = canonicalizeStreetType(streetTokens[0]);
    if (streetType) streetTokens.shift();
    else if (streetTokens[streetTokens.length - 1] === 'st') {
      streetType = 'rue';
      streetTokens.pop();
    } else {
      streetType = canonicalizeStreetType(
        streetTokens[streetTokens.length - 1]
      );
      if (streetType) streetTokens.pop();
    }
    const streetName = streetTokens.join(' ').trim();
    if (!streetType || !streetName) return null;
    return {
      civicNumber: civicNumber,
      streetType: streetType,
      streetName: streetName
    };
  }

  function civicNumberMatches(municipalNumber, placeNumber) {
    if (municipalNumber.suffix !== placeNumber.suffix) return false;
    if (municipalNumber.start === placeNumber.start &&
        municipalNumber.end === placeNumber.end) {
      return true;
    }
    return placeNumber.start === placeNumber.end &&
      placeNumber.start >= municipalNumber.start &&
      placeNumber.end <= municipalNumber.end;
  }

  function isMunicipalAddressMatch(municipalAddress, placeAddresses) {
    if (!municipalAddress || !placeAddresses.length) return false;
    const municipal = parseCivicAddress(municipalAddress);
    if (!municipal) return false;
    return placeAddresses.every(function (address) {
      const place = parseCivicAddress(address);
      return place &&
        place.streetType === municipal.streetType &&
        place.streetName === municipal.streetName &&
        civicNumberMatches(municipal.civicNumber, place.civicNumber);
    });
  }

  function mergePlaceResults(nearbyPlaces, textPlaces) {
    const matches = [];
    const matchesByPlaceId = new Map();
    function addPlaces(places, method) {
      places.forEach(function (place) {
        const placeId = typeof place.id === 'string' && place.id.trim()
          ? place.id
          : null;
        let match = placeId ? matchesByPlaceId.get(placeId) : null;
        if (!match) {
          match = {
            id: placeId,
            displayName: place.displayName,
            formattedAddress: place.formattedAddress || null,
            primaryTypeDisplayName: place.primaryTypeDisplayName || null,
            sources: [],
            addresses: [],
            nearby: method === 'Nearby Search'
          };
          matches.push(match);
          if (placeId) matchesByPlaceId.set(placeId, match);
        } else {
          if (method === 'Nearby Search') match.nearby = true;
          if (!match.formattedAddress && place.formattedAddress) {
            match.formattedAddress = place.formattedAddress;
          }
          if (!match.primaryTypeDisplayName &&
              place.primaryTypeDisplayName) {
            match.primaryTypeDisplayName = place.primaryTypeDisplayName;
          }
        }
        if (place.formattedAddress &&
            !match.addresses.includes(place.formattedAddress)) {
          match.addresses.push(place.formattedAddress);
        }
        if (!match.sources.includes(method)) match.sources.push(method);
      });
    }
    addPlaces(nearbyPlaces, 'Nearby Search');
    addPlaces(textPlaces, 'Address Text Search');
    return matches;
  }

  function renderNearbyPlaces(
    identification,
    properties,
    location,
    geometry
  ) {
    const results = document.createElement('div');
    results.className = 'building-popup';
    const matches = identification.matches;
    const municipalAddressEntry = buildingAddressBySourceId.get(
      String(properties.source_id)
    );
    const municipalAddress = municipalAddressEntry.status === 'address'
      ? municipalAddressEntry.address
      : null;
    const addressMatches = [];
    const nearbyMatches = [];
    matches.forEach(function (match) {
      if (isMunicipalAddressMatch(municipalAddress, match.addresses)) {
        addressMatches.push(match);
      } else if (match.nearby) {
        nearbyMatches.push(match);
      }
    });
    results.append(renderMunicipalAddress(properties));
    if (municipalAddressEntry.status !== 'address' &&
        identification.geocodedAddress) {
      const possibleMatch = renderPossibleNearbyMatch({
        address: identification.geocodedAddress,
        source: 'Address from Google Maps Geocoding · research lead'
      });
      if (possibleMatch) results.append(possibleMatch);
    }

    let addressMatchMessage;
    if (municipalAddressEntry.status !== 'address') {
      addressMatchMessage =
        'A single municipal address is unavailable for verification.';
    } else if (!parseCivicAddress(municipalAddress)) {
      addressMatchMessage =
        'The municipal address could not be compared confidently.';
    } else if (identification.nearbySearchFailed &&
        identification.textSearchFailed) {
      addressMatchMessage =
        'Address matches could not be verified because both searches failed.';
    } else if (identification.textSearchFailed) {
      addressMatchMessage =
        'Address Text Search failed; no matching business was confirmed.';
    } else {
      addressMatchMessage =
        'No businesses matching the municipal address were identified.';
    }
    results.append(renderPlaceSection(
      'Businesses at this address',
      addressMatches,
      true,
      addressMatchMessage
    ));
    results.append(renderPlaceSection(
      'Other nearby businesses',
      nearbyMatches,
      false,
      identification.nearbySearchFailed
        ? null
        : 'No other nearby businesses were identified within 30 m.'
    ));

    if (identification.nearbySearchFailed) {
      const error = document.createElement('div');
      error.className = 'building-popup-error';
      error.textContent = 'Nearby Search failed.';
      results.append(error);
    }
    if (identification.textSearchFailed) {
      const error = document.createElement('div');
      error.className = 'building-popup-error';
      error.textContent = 'Address Text Search failed.';
      results.append(error);
    }
    if (identification.geocodingFailed) {
      const error = document.createElement('div');
      error.className = 'building-popup-error';
      error.textContent = 'Reverse geocoding failed.';
      results.append(error);
    }
    results.append(buildingPopup(properties, location, geometry));
    return results;
  }

  function renderPlaceSection(title, matches, isAddressMatch, emptyMessage) {
    const section = document.createElement('div');
    section.className = 'building-popup-places';
    const heading = document.createElement('strong');
    heading.className = 'building-popup-places-title';
    heading.textContent = title;
    section.append(heading);

    if (isAddressMatch) {
      const note = document.createElement('small');
      note.className = 'building-popup-address-source';
      note.textContent =
        'Civic address match only; business occupancy is not confirmed.';
      section.append(note);
    }

    if (matches.length) {
      const list = document.createElement('ul');
      list.className = 'building-popup-place-list';
      matches.forEach(function (match) {
        list.append(renderNearbyPlace(match, isAddressMatch));
      });
      section.append(list);
    } else if (emptyMessage) {
      const empty = document.createElement('div');
      empty.className = 'building-popup-empty';
      empty.textContent = emptyMessage;
      section.append(empty);
    }
    return section;
  }

  function getBuildingAddress(places, geocodedAddress) {
    if (places.length === 1 && hasPlacesAddress(places[0])) {
      return {
        address: places[0].formattedAddress.trim(),
        source: 'Places · research lead'
      };
    } else if (geocodedAddress) {
      return {
        address: geocodedAddress,
        source: 'Address from Google Maps Geocoding · research lead'
      };
    }
    return { address: null, source: null };
  }

  function renderNearbyPlace(match, isAddressMatch) {
    const item = document.createElement('li');
    item.className = 'building-popup-place';
    const nameRow = document.createElement('div');
    nameRow.className = 'building-popup-place-name-row';
    const name = document.createElement('strong');
    name.className = 'building-popup-place-name';
    name.textContent = match.displayName;
    nameRow.append(name);
    const label = document.createElement('small');
    label.className = 'building-popup-possible';
    label.textContent = isAddressMatch
      ? 'Municipal civic-address match'
      : 'Possible nearby match';
    nameRow.append(label);
    item.append(nameRow);

    if (match.formattedAddress) {
      const address = document.createElement('div');
      address.className = 'building-popup-place-address';
      address.textContent = match.formattedAddress;
      item.append(address);
    }
    if (match.primaryTypeDisplayName) {
      const type = document.createElement('div');
      type.className = 'building-popup-place-type';
      type.textContent = match.primaryTypeDisplayName;
      item.append(type);
    }
    const source = document.createElement('small');
    source.className = 'building-popup-address-source';
    source.textContent = 'Found by ' + match.sources.join(' and ');
    item.append(source);
    return item;
  }

  function renderMunicipalAddress(properties) {
    const section = document.createElement('div');
    section.className = 'building-popup-address';
    const label = getMunicipalAddressLabel(properties.source_id);
    const entry = buildingAddressBySourceId.get(String(properties.source_id));
    if (entry.status === 'address') {
      section.append(createGoogleMapsAddressLink(label));
      const sourceLabel = document.createElement('small');
      sourceLabel.className = 'building-popup-address-source';
      sourceLabel.textContent = 'Ville de Montréal · municipal address data';
      section.append(sourceLabel);
    } else {
      const classification = document.createElement('strong');
      classification.textContent = label;
      section.append(classification);
    }
    return section;
  }

  function renderPossibleNearbyMatch(addressDetails) {
    if (!addressDetails.address) return null;
    const section = document.createElement('div');
    section.className = 'building-popup-address';
    const label = document.createElement('strong');
    label.textContent = 'Possible nearby match';
    section.append(label, createGoogleMapsAddressLink(addressDetails.address));
    if (addressDetails.source) {
      const sourceLabel = document.createElement('small');
      sourceLabel.className = 'building-popup-address-source';
      sourceLabel.textContent = addressDetails.source;
      section.append(sourceLabel);
    }
    return section;
  }

  function createGoogleMapsAddressLink(address) {
    const link = document.createElement('a');
    link.className = 'building-popup-address-link';
    link.href = 'https://www.google.com/maps/search/?api=1&query=' +
      encodeURIComponent(address.trim());
    link.target = '_blank';
    link.rel = 'noopener noreferrer';
    link.textContent = address.trim();
    return link;
  }

  function renderBuildingPopupError(properties, message, location, geometry) {
    const popup = document.createElement('div');
    popup.className = 'building-popup';
    popup.append(renderMunicipalAddress(properties));
    const error = document.createElement('div');
    error.className = 'building-popup-error';
    error.textContent = message;
    popup.append(error, buildingPopup(properties, location, geometry));
    return popup;
  }

  const filteredOutlinesLayer = new google.maps.Data({ map: map });
  const filteredMarkersLayer = new google.maps.Data({ map: map });
  const economicZoneLayer = new google.maps.Data({ map: map });
  const greenLayer = new google.maps.Data({ map: map });
  const selectedAreaLayer = new google.maps.Data({ map: map });
  const selectedBoroughLayer = new google.maps.Data({ map: map });
  selectedBoroughLayer.setStyle({
    strokeColor: '#b6533c',
    strokeWeight: 3,
    fillColor: '#e6a183',
    fillOpacity: 0.2,
    clickable: false,
    zIndex: 2
  });
  const outlineZoomLevel = 15;
  const layerVisibility = {
    buildings: true,
    economicZones: false,
    greenSpaces: true
  };
  let activeRange = null;
  let matchingBuildings = [];
  let navigatorExpanded = false;
  let navigatorElements;
  let areaFocusSequence = 0;
  let areaFocusMaxZoom;
  let areaFocusMaxZoomActive = false;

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

  function buildingPopup(properties, location, geometry) {
    const summary = document.createElement('div');
    summary.className = 'building-popup-summary';
    summary.textContent = 'Roof area: ' + properties.roof_area_m2 +
      ' m² · Greenspace: ' + properties.greenspace_distance_m +
      ' m · Source ID: ' + properties.source_id;
    const popup = document.createElement('div');
    popup.className = 'building-popup-building';
    popup.append(summary);

    const savedLocation = savedLocations.getForBuilding(
      properties.source_id,
      geometry
    );
    if (savedLocation) {
      const savedDetails = document.createElement('div');
      savedDetails.className = 'building-popup-saved';
      const savedTitle = document.createElement('strong');
      savedTitle.className = 'building-popup-saved-title';
      savedTitle.textContent = 'Saved location';
      const category = document.createElement('span');
      category.textContent = savedLocation.categoryLabel;
      savedDetails.append(savedTitle, category);
      if (savedLocation.note) {
        const note = document.createElement('span');
        note.className = 'building-popup-saved-note';
        note.textContent = savedLocation.note;
        savedDetails.append(note);
      }
      popup.append(savedDetails);
    }

    const saveButton = document.createElement('button');
    saveButton.type = 'button';
    saveButton.className = 'building-popup-save-button';
    saveButton.textContent = savedLocation
      ? 'Edit saved location'
      : 'Add to saved locations';
    saveButton.addEventListener('click', function (event) {
      event.stopPropagation();
      infoWindow.close();
      savedLocations.openBuildingForm(
        location,
        properties.source_id,
        geometry
      );
    });
    popup.append(saveButton);
    return popup;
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
      option.dataset.sourceId = String(properties.source_id);
      option.textContent = getMunicipalAddressLabel(properties.source_id) +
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
      clickable: false,
      zIndex: 10
    });

    const bounds = new google.maps.LatLngBounds();
    addedFeatures.forEach(function (addedFeature) {
      addedFeature.getGeometry().forEachLatLng(function (latLng) {
        bounds.extend(latLng);
      });
    });
    if (!bounds.isEmpty()) {
      const focusSequence = ++areaFocusSequence;
      if (!areaFocusMaxZoomActive) {
        areaFocusMaxZoom = map.get('maxZoom');
        areaFocusMaxZoomActive = true;
      }
      const maxZoom =
        typeof areaFocusMaxZoom === 'number'
          ? Math.min(areaFocusMaxZoom, 17)
          : 17;
      map.setOptions({ maxZoom: maxZoom });
      map.fitBounds(bounds, 35);
      google.maps.event.addListenerOnce(map, 'idle', function () {
        if (focusSequence !== areaFocusSequence) return;
        restoreAreaFocusMaxZoom();
        if (searchSelectedBuilding) {
          const center = getFeatureBoundsCenter(feature);
          openBuildingPopup(
            feature.properties,
            center,
            center,
            feature.geometry
          );
        }
      });
    }
  }

  function restoreAreaFocusMaxZoom() {
    if (!areaFocusMaxZoomActive) return;
    map.setOptions({
      maxZoom: areaFocusMaxZoom == null ? null : areaFocusMaxZoom
    });
    areaFocusMaxZoomActive = false;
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

    areaFocusSequence += 1;
    restoreAreaFocusMaxZoom();
    distanceSlider.value = distanceSlider.defaultValue;
    distanceRangeForm.reset();
    rangeError.textContent = '';
    rangeError.hidden = true;
    activeRange = null;
    distanceFilterEdited = false;
    boroughSelect.value = 'all';
    selectedBoroughId = 'all';
    updateBoroughLayers();
    navigatorExpanded = false;
    panel.hidden = true;
    zoomButton.textContent = 'Zoom';
    zoomButton.setAttribute('aria-expanded', 'false');
    updateDistanceFilter();
    select.selectedIndex = 0;
    infoWindow.close();
    savedLocations.closePopup();
    savedLocations.clearNavigationSelection();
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
    distanceFilterEdited = true;
    updateDistanceFilter();
  });

  distanceSlider.addEventListener('input', function () {
    activeRange = null;
    distanceFilterEdited = true;
    rangeError.textContent = '';
    rangeError.hidden = true;
    updateDistanceFilter();
  });

  boroughSelect.addEventListener('change', function () {
    selectedBoroughId = boroughSelect.value;
    const selectedBorough = boroughs.find(function (borough) {
      return borough.id === selectedBoroughId;
    });
    areaFocusSequence += 1;
    restoreAreaFocusMaxZoom();
    updateBoroughLayers();
    if (!distanceFilterEdited && !activeRange) {
      distanceSlider.value = selectedBorough
        ? String(getBoroughDefaultDistance())
        : distanceSlider.defaultValue;
    }
    updateDistanceFilter();
    infoWindow.close();
    if (selectedBorough) {
      const bounds = new google.maps.LatLngBounds();
      selectedBorough.feature.geometry.coordinates.forEach(function (polygon) {
        polygon.forEach(function (ring) {
          ring.forEach(function (coordinate) {
            bounds.extend({ lat: coordinate[1], lng: coordinate[0] });
          });
        });
      });
      map.fitBounds(bounds, 24);
    } else {
      map.fitBounds(montrealIslandBounds);
    }
  });

  function moveBoroughSelection(direction) {
    const optionCount = boroughSelect.options.length;
    boroughSelect.selectedIndex =
      (boroughSelect.selectedIndex + direction + optionCount) % optionCount;
    boroughSelect.dispatchEvent(new Event('change', { bubbles: true }));
  }

  boroughPrevious.addEventListener('click', function () {
    moveBoroughSelection(-1);
  });
  boroughNext.addEventListener('click', function () {
    moveBoroughSelection(1);
  });

  updateBoroughLayers();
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
