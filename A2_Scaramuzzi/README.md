
## Project purpose
This project identifies Montréal economic-activity areas near mapped greenspaces to highlight likely locations for possible green rehabilitation and other urban greening initiatives.

## Core action
A city or environmental planner can explore which economic areas are closest to mapped greenspace and use that proximity as a screening step for prioritizing future green rehabilitation opportunities.

## How to run
1. Open the project folder in VS Code.
2. Open `site/google-maps-config.json` and replace the value of `"apiKey"`—currently `"PASTE_YOUR_RESTRICTED_GOOGLE_MAPS_API_KEY_HERE"`—with your restricted Maps JavaScript API key. If that local file is missing, copy `site/google-maps-config.example.json` first. The local config is ignored by Git; do not commit it. The key is necessarily visible to visitors in a browser, so keep its website and API restrictions enabled.
3. In the same Google Cloud project, enable **Places API (New)** and **Geocoding API**. If the key is API-restricted, allow both APIs alongside Maps JavaScript API. Places searches run only after a building roof is selected and are limited to 10 m; reverse geocoding runs only when those Places results have no address.
4. If testing locally, add the Live Server origin (for example `http://127.0.0.1:5500/*`) to the key's allowed website referrers in Google Cloud. The existing GitHub Pages restriction alone will reject local requests.
5. Start Live Server from `site/index.html` (do not open the HTML file directly).
6. Use the map layer controls to compare roof outlines, local green spaces, and broad economic planning zones for context.
7. Click a roof outline or its zoomed-out marker to see its details and nearby-place suggestions. Suggestions are possibilities only, not confirmation that a place occupies that building.
8. Use the maximum-distance slider or enter a minimum and maximum from 0–250 m and apply the range. Applying a range replaces the slider filter; moving the slider switches back.
9. Choose **Add a location** to save a roof-outline location for later investigation. Add a short note and save.
10. Choose **View saved locations** to fit the map to all remembered locations and open the first saved popup. Saved locations remain in this browser after reload and can be deleted or exported as GeoJSON.

## GitHub Pages deployment
The Pages workflow publishes `A2_Scaramuzzi/site` and `A2_Scaramuzzi/Data` at their existing paths, and generates `site/google-maps-config.json` only in the deployment artifact. Before the first deployment:
1. In the repository's **Settings → Secrets and variables → Actions**, add an Actions secret named `GOOGLE_MAPS_API_KEY` with your existing restricted browser key.
2. In **Settings → Pages**, set the build and deployment source to **GitHub Actions**.
3. Push to `main` or run the `Deploy GitHub Pages` workflow manually.

The workflow does not modify the ignored local config. A Maps JavaScript API key must be delivered to the browser and is therefore visible in the deployed site; the Actions secret keeps it out of Git history, while Google Cloud website and API restrictions limit its use.

Run `python3 -m pip install pyshp shapely` if these Python packages are not installed. Run `python3 Notebooks/process_building_footprints.py` to download Montréal's source data, classify roof outlines, and regenerate `Data/buildings/building_footprints_in_economic_zones.geojson`. Then start Live Server from `site/index.html` (do not open the HTML file directly). The existing analysis notebook is in `Notebooks/project.ipynb`.

The processing keeps a roof outline when at least 50% of its area overlaps the union of the economic-activity zones. Its greenspace distance is measured edge-to-edge from that roof outline to the nearest mapped greenspace. The website separates these distances into within 100 m, over 100 m through 500 m, and over 500 m. The source may group adjacent roof surfaces, so its features are not guaranteed to correspond one-to-one with buildings. Planning zones remain available as an optional context layer.

## Layer B check
- **Value and legend:** Roof outlines are coloured by distance to mapped greenspace, in metres. The legend uses the same classes as the map: 0–100 m, over 100 through 500 m, and over 500 m. All three classes contain roof outlines in the current data.
- **Layer switcher:** The roof-distance layers can be toggled alongside the local greenspace dataset and the economic planning zones.
- **Second-layer receipt:** The local greenspace layer uses the supplied `Data/affect_espacevertlocal/affect_espacevertlocal.json` dataset (1,232 features in EPSG:32188). `site/app.js` converts its coordinates to WGS 84 and exposes it as “Local green spaces” in the map layer controls.

## After the demo
**Status: not tested yet.** Ask a neighbour to look at the map for five seconds, then replace these prompts with their actual answers:
- What did they think the map was showing? **[Record their answer.]**
- What did they think the roof-outline colours meant? **[Record their answer.]**
- What question or confusion did they have? **[Record their answer.]**

## Data sources
- Industrial & greenspace data: [Ville de Montréal — PUM 2050, intensification, density and land use](https://donnees.montreal.ca/dataset/niveaux-intensification-urbaine-densite-affectation-sol-pum-2050).
- Building roof outlines: [Ville de Montréal — Bâtiments 2D 2016](https://donnees.montreal.ca/dataset/batiment-2d), licensed under [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/). The mapped data vintage is 2016; it represents roof outlines and may not reflect later changes.
- Basemap: Google Maps Platform (with Google-provided map attribution).

## Saved-location privacy
The personal memory feature stores saved coordinates, category labels and notes in the reader's browser using `localStorage`. It is not sent to a server, is not visible in another browser or private window, and can be removed by deleting points or clearing the browser's site data. The interface asks readers not to enter names or addresses. Notes are limited to 80 characters and displayed as text rather than HTML.

## Not in this iteration
- Identifying individual businesses inside a building.
- Determining whether an economic area is vacant, abandoned, underused, publicly accessible, or suitable for green-space rehabilitation.
- Assessing green-space quality, access, ownership, or the practical feasibility of rehabilitation.
- A public website or a full site suitability score.

## AI disclosure
I used ChatGPT (GPT-6) and the integrated VS Copilot to help me develop my project. I asked it to help me troubleshoot my Python code, filter Montréal's land-use GeoJSON to identify economic-activity areas, and connect the processed data to my Leaflet webpage. I also asked for help incorporating green spaces and a 500-metre proximity analysis, improving the website layout and making the map layers easier to distinguish. 

I reviewed the suggestions and tested the map in my browser. I noticed that some economic-activity polygons covered large areas that appeared to include streets, so I added Montréal's 2016 building roof outlines as a more specific mapping layer. The outlines make mapped roof shapes easier to inspect, but they do not represent property parcels or identify businesses, and the older source data needs verification against current conditions.

I made the project decisions, including the intended audience, the purpose of the map, and the features I wanted to include. I used AI-generated explanations and code suggestions as assistance, rather than assuming they were automatically correct. The project still requires verification of the distance calculations, the green-space data source and licence, and the final output before submission.

## After the demo
The map shows economic areas located near mapped greenspaces.
The different colours represent different distance bands from greenspace for screening likely rehabilitation opportunities.

# Layer B 

Orange mapped features are within 100 m of greenspace, yellow features are over 100 m through 500 m away, and gray features are over 500 m away.

The second, computed roof-distance layer is created by `Notebooks/process_building_footprints.py`: it keeps 2016 roof outlines with at least 50% overlap with economic-activity zones and calculates each outline's edge-to-edge distance to the nearest mapped greenspace in metres. The total check is 4,780 outlines: 278 within 100 m + 1,778 over 100 through 500 m + 2,724 over 500 m = 4,780.

## Key question
Which economic areas are nearest to mapped greenspaces, and where are the strongest opportunities for possible green rehabilitation?

## Testing
Test 1. I set the maximum distance to 100 m.
Expected: Only economic areas near greenspace within 100 m are highlighted.

Result: PASSED — The map displayed the nearest economic areas and updated the count correctly.

Test 2. I increase the maximum distance to 500 m.
Expected: More nearby economic areas appear as the search radius expands.

Result: PASSED — The map displayed additional nearby economic areas and updated the count accordingly.

Test 3. I set the maximum distance to 0 m.
Expected: Only the economic areas at zero distance are shown, and no-results messaging appears when none match.

Result: PASSED — The map correctly filtered to the nearest matches and showed a clear no-results message when appropriate.
