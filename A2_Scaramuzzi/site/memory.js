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

function addMemory(map) {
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
  let adding = false;
  let markers = [];
  let myUid = 'me';
  let fb = null;
  const infoWindow = new google.maps.InfoWindow();

  panel.className = 'memory-panel';
  panel.innerHTML =
    '<button type="button" data-m="add">Add a location</button>' +
    '<div data-m="status" role="status">Loading...</div>' +
    '<ul data-m="legend"></ul>' +
    '<button type="button" data-m="view">View saved locations</button>' +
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

  function popup(point) {
    const box = document.createElement('div');
    const heading = document.createElement('strong');
    heading.textContent =
      (MEMORY.categories[point.cat] || { label: point.cat }).label;
    const note = document.createElement('div');
    note.textContent = point.note || '(no note)';
    box.append(heading, note);

    if (!shared || point.uid === myUid) {
      const removeButton = document.createElement('button');
      removeButton.type = 'button';
      removeButton.textContent = 'Delete my location';
      removeButton.style.marginTop = '6px';
      removeButton.addEventListener('click', function () {
        removePoint(point.id);
      });
      box.append(removeButton);
    }
    return box;
  }

  function draw() {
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
        icon: {
          path: google.maps.SymbolPath.CIRCLE,
          scale: 9,
          strokeColor: '#ffffff',
          strokeWeight: 2,
          fillColor: category.colour,
          fillOpacity: 0.9
        }
      });
      marker.addListener('click', function () {
        infoWindow.setContent(popup(point));
        infoWindow.open({ map: map, anchor: marker });
      });
      markers.push(marker);
    });
    status(
      (shared ? 'Shared: ' : 'Saved in this browser: ') +
      points.length + ' location' + (points.length === 1 ? '' : 's')
    );
  }

  function loadLocal() {
    try {
      points = JSON.parse(localStorage.getItem(storageKey) || '[]');
    } catch (error) {
      points = [];
    }
    draw();
  }

  function saveLocal() {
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

  async function addPoint(lat, lng, category, note) {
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

    if (shared) {
      if (!fb) {
        status('Not connected yet');
        return;
      }
      try {
        await fb.fs.addDoc(
          fb.fs.collection(fb.db, MEMORY.collection),
          {
            lat: lat,
            lng: lng,
            cat: category,
            note: note,
            uid: myUid,
            ts: fb.fs.serverTimestamp()
          }
        );
      } catch (error) {
        status(error.code === 'permission-denied'
          ? 'The rules said no'
          : 'Not saved: ' + (error.code || error.message));
      }
    } else {
      points.unshift({
        id: 'p' + Date.now(),
        lat: lat,
        lng: lng,
        cat: category,
        note: note,
        uid: 'me',
        ts: Date.now()
      });
      if (saveLocal()) {
        draw();
      } else {
        points.shift();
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
    $('[data-m="add"]').textContent = on
      ? 'Now click the map (or press again to cancel)'
      : 'Add a location';
    map.getDiv().style.cursor = on ? 'crosshair' : '';
  }

  $('[data-m="add"]').addEventListener('click', function () {
    setAdding(!adding);
  });

  $('[data-m="view"]').addEventListener('click', function () {
    if (!points.length) {
      status('No saved locations yet');
      return;
    }
    const bounds = new google.maps.LatLngBounds();
    points.forEach(function (point) {
      bounds.extend({ lat: point.lat, lng: point.lng });
    });
    map.fitBounds(bounds, 60);
    google.maps.event.addListenerOnce(map, 'idle', function () {
      if (markers.length) {
        infoWindow.setContent(popup(points[0]));
        infoWindow.open({ map: map, anchor: markers[0] });
      }
    });
  });

  map.addListener('click', function (event) {
    if (!adding) return;
    setAdding(false);
    openForm(event.latLng);
  });

  function openForm(latLng) {
    const form = document.createElement('form');
    const select = document.createElement('select');
    select.setAttribute('aria-label', 'What kind of location?');

    Object.entries(MEMORY.categories).forEach(function (entry) {
      const option = document.createElement('option');
      option.value = entry[0];
      option.textContent = entry[1].label;
      select.append(option);
    });

    const input = document.createElement('input');
    input.maxLength = MEMORY.maxNote;
    input.placeholder = 'Short note; no names or addresses';
    input.setAttribute('aria-label', 'Short note');
    input.style.cssText = 'display:block;margin:6px 0;width:100%';

    const saveButton = document.createElement('button');
    saveButton.type = 'submit';
    saveButton.textContent = 'Save';
    form.append(select, input, saveButton);

    form.addEventListener('submit', function (event) {
      event.preventDefault();
      infoWindow.close();
      addPoint(
        latLng.lat(),
        latLng.lng(),
        select.value,
        input.value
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
        return {
          type: 'Feature',
          geometry: {
            type: 'Point',
            coordinates: [point.lng, point.lat]
          },
          properties: {
            category: (
              MEMORY.categories[point.cat] || { label: point.cat }
            ).label,
            note: point.note
          }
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
    }
  };
}
