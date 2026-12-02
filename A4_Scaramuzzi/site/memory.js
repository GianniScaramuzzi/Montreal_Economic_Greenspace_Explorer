/* GEOG 464 memory.js: let your Google map remember what a reader adds.
   Personal route: points are saved in localStorage in this browser.
*/

// Configure the saved-location category, note limit, map area, and panel position.
const MEMORY = {
  categories: {
    investigate: { label: 'Worth investigating', colour: '#1f77b4' }
  },
  maxNote: 80,
  bounds: { south: 45.39, north: 45.72, west: -74.02, east: -73.47 },
  storageKey: null,
  position: 'bottomleft',
  collection: 'points',
  firebaseConfig: {
    apiKey: 'PASTE',
    authDomain: 'PASTE.firebaseapp.com',
    projectId: 'PASTE',
    appId: 'PASTE'
  }
};

// Firebase is optional; it is loaded only when a real Firebase config is supplied.
const MEMORY_SDK = 'https://www.gstatic.com/firebasejs/12.18.0/';

function addMemory(map, getBuildingInfo, getBuildingIdentification) {
  const shared = !String(MEMORY.firebaseConfig.apiKey).startsWith('PASTE');
  const storageKey = MEMORY.storageKey ||
    ('geog464-memory:' + location.pathname.replace(/[^/]*$/, ''));
  const panel = document.createElement('div');
  const positions = {
    bottomleft: google.maps.ControlPosition.BOTTOM_LEFT,
    bottomright: google.maps.ControlPosition.BOTTOM_RIGHT,
    topleft: google.maps.ControlPosition.TOP_LEFT,
    topright: google.maps.ControlPosition.TOP_RIGHT
  };
  let points = [];
  let buildingFeatures = [];
  let adding = false;
  let localStorageLoadFailed = false;
  let pendingMapSelection = 0;
  let markers = [];
  let selectedPointId = null;
  let selectedIndex = 0;
  let activeSavedPopup = 0;
  let myUid = 'me';
  let fb = null;
  const infoWindow = new google.maps.InfoWindow();

  panel.className = 'memory-panel';
  panel.innerHTML =
    '<button type="button" data-m="add">Add a location</button>' +
    '<div data-m="status" role="status">Loading...</div>' +
    '<ul data-m="legend"></ul>' +
    '<section class="memory-navigation" aria-label="Saved location navigation">' +
      '<div data-m="count" class="memory-navigation-count" aria-live="polite">No saved locations</div>' +
      '<div class="memory-navigation-controls">' +
        '<button type="button" data-m="previous">Previous</button>' +
        '<button type="button" data-m="next">Next</button>' +
      '</div>' +
      '<div data-m="details" class="memory-navigation-details" aria-live="polite">No saved locations yet.</div>' +
    '</section>' +
    '<button type="button" data-m="export">Download locations (GeoJSON)</button>';
  panel.addEventListener('click', function (event) {
    event.stopPropagation();
  });
  panel.querySelectorAll('button').forEach(function (button) {
    button.addEventListener('click', function (event) {
      event.stopPropagation();
    });
  });
  map.controls[positions[MEMORY.position] || google.maps.ControlPosition.BOTTOM_LEFT].push(panel);

  const $ = function (key) {
    return panel.querySelector(key);
  };

  Object.values(MEMORY.categories).forEach(function (category) {
    const item = document.createElement('li');
    const swatch = document.createElement('span');
    swatch.className = 'memory-swatch';
    swatch.style.backgroundColor = category.colour;
    item.append(swatch, document.createTextNode(category.label));
    $('[data-m="legend"]').append(item);
  });

  function status(text) {
    $('[data-m="status"]').textContent = text;
  }

  function markerIcon(point, selected) {
    const category = MEMORY.categories[point.cat] || { colour: '#666' };
    return {
      path: google.maps.SymbolPath.CIRCLE,
      scale: selected ? 13 : 9,
      strokeColor: selected ? '#1f315b' : '#ffffff',
      strokeWeight: selected ? 3 : 2,
      fillColor: selected ? '#f3cd48' : category.colour,
      fillOpacity: 0.95
    };
  }

  function updateNavigation() {
    const hasLocations = points.length > 0;
    const hasSelection = hasLocations && selectedIndex >= 0;
    const count = $('[data-m="count"]');
    const details = $('[data-m="details"]');
    $('[data-m="previous"]').disabled = !hasLocations;
    $('[data-m="next"]').disabled = !hasLocations;
    count.textContent = hasLocations
      ? hasSelection
        ? 'Location ' + (selectedIndex + 1) + ' of ' + points.length
        : 'No location selected · ' + points.length + ' saved'
      : 'No saved locations';
    details.replaceChildren();

    if (!hasSelection) {
      details.textContent = hasLocations
        ? 'Select Previous or Next to navigate.'
        : 'No saved locations yet.';
      return;
    }

    const point = points[selectedIndex];
    const category = document.createElement('strong');
    category.textContent =
      (MEMORY.categories[point.cat] || { label: point.cat }).label;
    const note = document.createElement('span');
    note.textContent = point.note || '(no note)';
    details.append(category, note);

    if (point.source_id !== undefined && point.source_id !== null) {
      const building = typeof getBuildingInfo === 'function'
        ? getBuildingInfo(point.source_id)
        : null;
      const buildingInfo = document.createElement('span');
      if (building) {
        buildingInfo.textContent =
          'Roof area: ' + building.roofArea + ' m² · Greenspace: ' +
          building.greenspaceDistance + ' m · Source ID: ' +
          building.sourceId;
      } else {
        buildingInfo.textContent = 'Building source ID: ' + point.source_id;
      }
      details.append(buildingInfo);
    }
  }

  function updateMarkerHighlight() {
    markers.forEach(function (marker, index) {
      marker.setIcon(markerIcon(points[index], index === selectedIndex));
    });
  }

  function selectLocation(index, zoom) {
    if (!points.length) return;
    selectedIndex = ((index % points.length) + points.length) % points.length;
    selectedPointId = points[selectedIndex].id;
    const point = points[selectedIndex];
    infoWindow.close();
    map.setCenter({ lat: point.lat, lng: point.lng });
    if (zoom) map.setZoom(18);
    updateMarkerHighlight();
    updateNavigation();
  }

  function clearNavigationSelection() {
    selectedIndex = -1;
    selectedPointId = null;
    updateMarkerHighlight();
    updateNavigation();
  }

  function popup(point) {
    const box = document.createElement('div');
    const popupId = ++activeSavedPopup;
    const building = findBuildingForPoint(point);
    if (building) box.className = 'memory-location-popup';
    let addressSection;
    let placesSection;

    if (building) {
      addressSection = document.createElement('div');
      addressSection.className = 'building-popup-address';
      placesSection = document.createElement('div');
      placesSection.className = 'building-popup-places';
      box.append(addressSection, placesSection);
      renderSavedBuildingIdentification(
        addressSection,
        placesSection,
        null
      );
      if (typeof getBuildingIdentification === 'function') {
        Promise.resolve().then(function () {
          return getBuildingIdentification(building);
        }).then(function (identification) {
          if (popupId !== activeSavedPopup) return;
          renderSavedBuildingIdentification(
            addressSection,
            placesSection,
            identification
          );
        }).catch(function (error) {
          if (popupId !== activeSavedPopup) return;
          renderSavedBuildingIdentification(
            addressSection,
            placesSection,
            null
          );
          console.error('Saved building information lookup failed:', error);
        });
      }
    }

    const categoryLabel = (
      MEMORY.categories[point.cat] || { label: point.cat }
    ).label;
    if (building) {
      const savedDetails = document.createElement('div');
      savedDetails.className = 'building-popup-saved';
      const savedHeading = document.createElement('strong');
      savedHeading.className = 'building-popup-saved-title';
      savedHeading.textContent = 'Saved location';
      const category = document.createElement('span');
      category.textContent = categoryLabel;
      savedDetails.append(savedHeading, category);
      if (point.note) {
        const note = document.createElement('span');
        note.className = 'building-popup-saved-note';
        note.textContent = point.note;
        savedDetails.append(note);
      }
      const sourceIdValue = building.properties &&
        building.properties.source_id !== undefined &&
        building.properties.source_id !== null
        ? building.properties.source_id
        : point.source_id;
      if (sourceIdValue !== undefined && sourceIdValue !== null) {
        const sourceId = document.createElement('span');
        sourceId.className = 'building-popup-summary';
        sourceId.textContent = 'Source ID: ' + sourceIdValue;
        savedDetails.append(sourceId);
      }
      box.append(savedDetails);
    } else {
      const heading = document.createElement('strong');
      heading.textContent = categoryLabel;
      const note = document.createElement('div');
      note.textContent = point.note || '(no note)';
      box.append(heading, note);
    }

    if (!shared || point.uid === myUid) {
      const removeButton = document.createElement('button');
      removeButton.type = 'button';
      removeButton.textContent = 'Delete my location';
      removeButton.style.marginTop = '6px';
      removeButton.addEventListener('click', function (event) {
        event.stopPropagation();
        removePoint(point.id);
      });
      box.append(removeButton);
    }
    return box;
  }

  function renderSavedBuildingIdentification(
    addressSection,
    placesSection,
    identification
  ) {
    addressSection.replaceChildren();
    if (identification && identification.address) {
      const addressLink = document.createElement('a');
      addressLink.className = 'building-popup-address-link';
      addressLink.href = 'https://www.google.com/maps/search/?api=1&query=' +
        encodeURIComponent(identification.address.trim());
      addressLink.target = '_blank';
      addressLink.rel = 'noopener noreferrer';
      addressLink.textContent = identification.address.trim();
      addressSection.append(addressLink);
      if (identification.addressSource) {
        const source = document.createElement('small');
        source.className = 'building-popup-address-source';
        source.textContent = identification.addressSource;
        addressSection.append(source);
      }
    } else {
      const unidentified = document.createElement('strong');
      unidentified.textContent = 'Address unidentified.';
      addressSection.append(unidentified);
    }

    placesSection.replaceChildren();
    const places = identification && Array.isArray(identification.places)
      ? identification.places
      : [];
    placesSection.hidden = places.length === 0;
    if (!places.length) return;

    if (places.length > 1) {
      const heading = document.createElement('strong');
      heading.className = 'building-popup-places-title';
      heading.textContent = 'Possible nearby businesses';
      placesSection.append(heading);
    }

    const list = places.length > 1
      ? document.createElement('ul')
      : placesSection;
    if (places.length > 1) list.className = 'building-popup-place-list';
    places.forEach(function (place) {
      const item = document.createElement(places.length > 1 ? 'li' : 'div');
      item.className = 'building-popup-place';
      const nameRow = document.createElement('div');
      nameRow.className = 'building-popup-place-name-row';
      const name = document.createElement('strong');
      name.className = 'building-popup-place-name';
      name.textContent = place.displayName;
      const possible = document.createElement('small');
      possible.className = 'building-popup-possible';
      possible.textContent = 'Possible nearby business';
      nameRow.append(name, possible);
      item.append(nameRow);
      if (place.primaryTypeDisplayName) {
        const type = document.createElement('div');
        type.className = 'building-popup-place-type';
        type.textContent = place.primaryTypeDisplayName;
        item.append(type);
      }
      list.append(item);
    });
    if (places.length > 1) placesSection.append(list);
  }

  function draw() {
    const previousIndex = selectedIndex;
    markers.forEach(function (marker) {
      marker.setMap(null);
    });
    markers = [];
    points.forEach(function (point) {
      const category = MEMORY.categories[point.cat] || { colour: '#666' };
      const marker = new google.maps.Marker({
        map: map,
        position: { lat: point.lat, lng: point.lng },
        title: category.label,
        icon: markerIcon(point, point.id === selectedPointId),
        clickable: !adding
      });
      marker.addListener('click', function (event) {
        if (event.domEvent) event.domEvent.stopPropagation();
        const index = points.findIndex(function (savedPoint) {
          return savedPoint.id === point.id;
        });
        if (index !== -1) selectLocation(index, false);
        infoWindow.setContent(popup(point));
        infoWindow.open({ map: map, anchor: marker });
      });
      markers.push(marker);
    });
    if (points.length) {
      if (previousIndex >= 0 || selectedPointId !== null) {
        const existingIndex = points.findIndex(function (point) {
          return point.id === selectedPointId;
        });
        selectedIndex = existingIndex === -1
          ? Math.min(previousIndex, points.length - 1)
          : existingIndex;
        selectedPointId = points[selectedIndex].id;
      } else {
        selectedIndex = -1;
        selectedPointId = null;
      }
      updateMarkerHighlight();
    } else {
      selectedIndex = 0;
      selectedPointId = null;
    }
    updateNavigation();
    status(
      (shared ? 'Shared: ' : 'Saved in this browser: ') +
      points.length + ' location' + (points.length === 1 ? '' : 's')
    );
  }

  function loadLocal() {
    try {
      const savedPoints = localStorage.getItem(storageKey);
      points = savedPoints === null ? [] : JSON.parse(savedPoints);
      if (!Array.isArray(points)) {
        throw new Error('Saved locations must be a JSON array.');
      }
    } catch (error) {
      points = [];
      localStorageLoadFailed = true;
      console.error('Could not load saved locations from browser storage:', error);
    }
    draw();
    if (localStorageLoadFailed) {
      status('Warning: saved locations could not be loaded; stored data was not changed.');
    }
  }

  function saveLocal() {
    if (localStorageLoadFailed) {
      status('Saved locations could not be loaded; storage was not changed.');
      return false;
    }
    try {
      localStorage.setItem(storageKey, JSON.stringify(points));
      return true;
    } catch (error) {
      status('This browser would not save it (private mode or blocked storage)');
      return false;
    }
  }

  async function startShared() {
    status('Connecting...');
    try {
      const app = await import(MEMORY_SDK + 'firebase-app.js');
      const fs = await import(MEMORY_SDK + 'firebase-firestore.js');
      const au = await import(MEMORY_SDK + 'firebase-auth.js');
      const firebaseApp = app.initializeApp(MEMORY.firebaseConfig);
      const db = fs.getFirestore(firebaseApp);
      const auth = au.getAuth(firebaseApp);
      await au.signInAnonymously(auth);
      myUid = auth.currentUser.uid;
      fb = { fs: fs, db: db };

      const query = fs.query(
        fs.collection(db, MEMORY.collection),
        fs.orderBy('ts', 'desc'),
        fs.limit(500)
      );
      fs.onSnapshot(query, function (snapshot) {
        points = snapshot.docs.map(function (document) {
          return { id: document.id, ...document.data() };
        });
        draw();
      }, function (error) {
        status('The database said no: ' + (error.code || error.message));
      });
    } catch (error) {
      console.error(error);
      status('Could not reach the database: ' +
        (error.code || error.message));
    }
  }

  function inside(lat, lng) {
    const bounds = MEMORY.bounds;
    return !bounds ||
      (lat >= bounds.south && lat <= bounds.north &&
       lng >= bounds.west && lng <= bounds.east);
  }

  function pointInRing(point, ring) {
    let contained = false;
    for (let index = 0, previous = ring.length - 1;
      index < ring.length;
      previous = index, index += 1) {
      const currentCoordinate = ring[index];
      const previousCoordinate = ring[previous];
      const cross =
        (point.lng - currentCoordinate[0]) *
          (previousCoordinate[1] - currentCoordinate[1]) -
        (point.lat - currentCoordinate[1]) *
          (previousCoordinate[0] - currentCoordinate[0]);
      const onSegment = Math.abs(cross) < 1e-10 &&
        point.lng >= Math.min(currentCoordinate[0], previousCoordinate[0]) - 1e-10 &&
        point.lng <= Math.max(currentCoordinate[0], previousCoordinate[0]) + 1e-10 &&
        point.lat >= Math.min(currentCoordinate[1], previousCoordinate[1]) - 1e-10 &&
        point.lat <= Math.max(currentCoordinate[1], previousCoordinate[1]) + 1e-10;
      if (onSegment) return true;

      const crossesRing = (currentCoordinate[1] > point.lat) !==
        (previousCoordinate[1] > point.lat);
      if (crossesRing && point.lng <
          (previousCoordinate[0] - currentCoordinate[0]) *
            (point.lat - currentCoordinate[1]) /
            (previousCoordinate[1] - currentCoordinate[1]) +
            currentCoordinate[0]) {
        contained = !contained;
      }
    }
    return contained;
  }

  function pointInPolygon(point, rings) {
    if (!rings.length || !pointInRing(point, rings[0])) return false;
    return !rings.slice(1).some(function (ring) {
      return pointInRing(point, ring);
    });
  }

  function pointInGeometry(point, geometry) {
    if (!geometry) return false;
    if (geometry.type === 'Polygon') {
      return pointInPolygon(point, geometry.coordinates);
    }
    if (geometry.type === 'MultiPolygon') {
      return geometry.coordinates.some(function (polygon) {
        return pointInPolygon(point, polygon);
      });
    }
    return false;
  }

  function findBuildingForPoint(point) {
    if (point.source_id !== undefined && point.source_id !== null) {
      const sourceId = String(point.source_id);
      return buildingFeatures.find(function (feature) {
        return feature.properties &&
          String(feature.properties.source_id) === sourceId;
      }) || null;
    }
    return buildingFeatures.find(function (feature) {
      return pointInGeometry(point, feature.geometry);
    }) || null;
  }

  function findBuildingLocation(sourceId, geometry) {
    if (sourceId === undefined || sourceId === null) return null;
    const sourceIdText = String(sourceId);
    return points.find(function (point) {
      return (!shared || point.uid === myUid) &&
        point.source_id !== undefined &&
        String(point.source_id) === sourceIdText;
    }) || points.find(function (point) {
      return (!shared || point.uid === myUid) &&
        point.source_id === undefined &&
        pointInGeometry(point, geometry);
    }) || null;
  }

  function getBuildingLocation(sourceId, geometry) {
    const point = findBuildingLocation(sourceId, geometry);
    if (!point) return null;
    return {
      ...point,
      categoryLabel: (
        MEMORY.categories[point.cat] || { label: point.cat }
      ).label
    };
  }

  async function addPoint(lat, lng, category, note, building, existingPoint) {
    note = (note || '').trim().slice(0, MEMORY.maxNote);
    lat = Math.round(lat * 1e5) / 1e5;
    lng = Math.round(lng * 1e5) / 1e5;

    if (!inside(lat, lng)) {
      status("That location is outside this map's area");
      return;
    }
    if (!MEMORY.categories[category]) {
      status('Choose a kind of location');
      return;
    }

    const locationData = {
      lat: lat,
      lng: lng,
      cat: category,
      note: note,
      uid: existingPoint ? existingPoint.uid : myUid,
      ts: Date.now()
    };
    if (building && building.sourceId !== undefined &&
        building.sourceId !== null) {
      locationData.source_id = building.sourceId;
    }

    if (shared) {
      if (!fb) {
        status('Not connected yet');
        return;
      }
      try {
        const collection = fb.fs.collection(fb.db, MEMORY.collection);
        const documentData = {
          ...locationData,
          uid: myUid,
          ts: fb.fs.serverTimestamp()
        };
        if (existingPoint) {
          await fb.fs.updateDoc(
            fb.fs.doc(fb.db, MEMORY.collection, existingPoint.id),
            documentData
          );
        } else {
          await fb.fs.addDoc(collection, documentData);
        }
      } catch (error) {
        status(error.code === 'permission-denied'
          ? 'The rules said no'
          : 'Not saved: ' + (error.code || error.message));
      }
    } else {
      const previousPoints = points;
      if (existingPoint) {
        const index = points.findIndex(function (point) {
          return point.id === existingPoint.id;
        });
        if (index === -1) {
          status('Saved location could not be found. Reload and try again.');
          return;
        }
        points = points.slice();
        points[index] = {
          ...points[index],
          ...locationData,
          id: points[index].id
        };
      } else {
        points.unshift({
          id: 'p' + Date.now(),
          ...locationData
        });
        selectedPointId = points[0].id;
      }
      if (saveLocal()) {
        draw();
      } else {
        points = previousPoints;
      }
    }
  }

  async function removePoint(id) {
    infoWindow.close();
    if (shared) {
      try {
        await fb.fs.deleteDoc(
          fb.fs.doc(fb.db, MEMORY.collection, id)
        );
      } catch (error) {
        status('Not deleted: ' + (error.code || error.message));
      }
    } else {
      const before = points;
      points = points.filter(function (point) {
        return point.id !== id;
      });
      if (saveLocal()) {
        draw();
      } else {
        points = before;
      }
    }
  }

  function setAdding(on) {
    adding = on;
    pendingMapSelection += 1;
    const addButton = $('[data-m="add"]');
    addButton.textContent = on ? 'Cancel location selection' : 'Add a location';
    addButton.setAttribute('aria-pressed', String(on));
    map.getDiv().style.cursor = on ? 'crosshair' : '';
    if (on) infoWindow.close();
    markers.forEach(function (marker) {
      marker.setOptions({ clickable: !on });
    });
  }

  $('[data-m="add"]').addEventListener('click', function () {
    setAdding(!adding);
  });

  $('[data-m="previous"]').addEventListener('click', function () {
    selectLocation(
      selectedIndex < 0 ? points.length - 1 : selectedIndex - 1,
      true
    );
  });

  $('[data-m="next"]').addEventListener('click', function () {
    selectLocation(selectedIndex < 0 ? 0 : selectedIndex + 1, true);
  });

  function selectBuilding(location, sourceId, geometry) {
    if (!adding) return false;
    setAdding(false);
    openForm(location, { sourceId: sourceId, geometry: geometry });
    return true;
  }

  function openBuildingForm(location, sourceId, geometry) {
    openForm(location, { sourceId: sourceId, geometry: geometry });
  }

  map.addListener('click', function (event) {
    if (!adding) return;
    const selectionId = ++pendingMapSelection;
    setTimeout(function () {
      if (!adding || selectionId !== pendingMapSelection) return;
      setAdding(false);
      openForm(event.latLng);
    }, 0);
  });

  function openForm(latLng, building) {
    const lat = typeof latLng.lat === 'function' ? latLng.lat() : latLng.lat;
    const lng = typeof latLng.lng === 'function' ? latLng.lng() : latLng.lng;
    const existingPoint = building
      ? findBuildingLocation(building.sourceId, building.geometry)
      : null;
    const form = document.createElement('form');
    const select = document.createElement('select');
    select.setAttribute('aria-label', 'What kind of location?');

    Object.entries(MEMORY.categories).forEach(function (entry) {
      const option = document.createElement('option');
      option.value = entry[0];
      option.textContent = entry[1].label;
      select.append(option);
    });
    if (existingPoint && MEMORY.categories[existingPoint.cat]) {
      select.value = existingPoint.cat;
    }

    const input = document.createElement('input');
    input.maxLength = MEMORY.maxNote;
    input.placeholder = 'Short note; no names or addresses';
    input.setAttribute('aria-label', 'Short note');
    input.style.cssText = 'display:block;margin:6px 0;width:100%';
    input.value = existingPoint ? existingPoint.note || '' : '';

    const saveButton = document.createElement('button');
    saveButton.type = 'submit';
    saveButton.textContent = existingPoint ? 'Save changes' : 'Save';
    form.append(select, input, saveButton);

    form.addEventListener('submit', function (event) {
      event.preventDefault();
      infoWindow.close();
      addPoint(
        lat,
        lng,
        select.value,
        input.value,
        building,
        existingPoint
      );
    });

    infoWindow.setContent(form);
    infoWindow.setPosition(latLng);
    infoWindow.open({ map: map });
    setTimeout(function () {
      select.focus();
    }, 50);
  }

  $('[data-m="export"]').addEventListener('click', function () {
    const geojson = {
      type: 'FeatureCollection',
      features: points.map(function (point) {
        const properties = {
          category: (
            MEMORY.categories[point.cat] || { label: point.cat }
          ).label,
          note: point.note
        };
        if (point.source_id !== undefined) {
          properties.source_id = point.source_id;
        }
        return {
          type: 'Feature',
          geometry: {
            type: 'Point',
            coordinates: [point.lng, point.lat]
          },
          properties: properties
        };
      })
    };
    const link = document.createElement('a');
    link.href = URL.createObjectURL(
      new Blob([JSON.stringify(geojson, null, 2)], {
        type: 'application/geo+json'
      })
    );
    link.download = 'montreal-saved-locations.geojson';
    link.click();
    setTimeout(function () {
      URL.revokeObjectURL(link.href);
    }, 1000);
  });

  if (shared) {
    startShared();
  } else {
    loadLocal();
  }

  return {
    get points() {
      return points;
    },
    get shared() {
      return shared;
    },
    getForBuilding: getBuildingLocation,
    selectBuilding: selectBuilding,
    openBuildingForm: openBuildingForm,
    closePopup: function () {
      infoWindow.close();
    },
    refreshNavigation: updateNavigation,
    clearNavigationSelection: clearNavigationSelection,
    setBuildingFeatures: function (features) {
      buildingFeatures = Array.isArray(features) ? features : [];
    }
  };
}
