
# Economic Areas Near Greenspace for Green Rehabilitation

This Google Maps application shows Montréal roof outlines near mapped greenspace. It is a screening tool for exploring possible urban greening opportunities, not a site-suitability assessment.

## Run locally

1. If `site/google-maps-config.json` does not already exist, copy the example from the `A2_Scaramuzzi` directory:

   ```sh
   cp site/google-maps-config.example.json site/google-maps-config.json
   ```

2. Replace the example value of `apiKey` with a restricted Google Maps browser key. The local config is ignored by Git; do not commit it. Browser keys are visible to site visitors, so restrict the key by website referrer and API.
3. In the same Google Cloud project, enable Maps JavaScript API, Places API (New), and Geocoding API. Allow these APIs in the key's API restrictions.
4. For local testing, add the Live Server origin (for example, `http://127.0.0.1:5500/*`) to the key's allowed website referrers.
5. Start Live Server from `site/index.html`; do not open the page as a `file://` URL.

The map layer controls toggle roof outlines, local green-space designations, and economic planning zones. The distance slider supports 0–250 m in 50 m steps; the min–max form also accepts values from 0 to 250 m. Applying a range replaces the slider filter, and moving the slider returns to maximum-distance filtering.

Roof-outline colours show distance to mapped greenspace:

- Orange: 0–50 m
- Yellow: greater than 50 m through 100 m
- Gray: greater than 100 m

Click a roof outline or its zoomed-out marker for details. The application searches for nearby Places within 10 m. Places results are possible nearby business suggestions, not verified occupants. An address from Places or reverse Geocoding is a research lead, not an independently verified building address.

Use **Add a location** to save a roof or map location and a short note. Existing saved locations can be edited from a building popup; use the saved-location panel's **Previous** and **Next** controls to navigate. Saved locations can be deleted from their popup or downloaded as GeoJSON.

## Data and methodology

The existing processing workflow is the notebook [`Notebooks/project.ipynb`](Notebooks/project.ipynb). Run its cells from top to bottom to filter economic activity areas, download and process the roof source data, and regenerate the building GeoJSON. It requires `pyshp`, `shapely`, and `pyproj`; install them with `python3 -m pip install pyshp shapely pyproj` if needed. All processing code is in the notebook.

The building dataset keeps roof outlines with at least 50% overlap with economic activity zones. Roof area is calculated from the polygon geometry, and greenspace distance is measured edge-to-edge from each roof outline to the nearest mapped green-space polygon. The interface displays only outlines within its 250 m maximum filter.

The roof source can represent contiguous roof surfaces rather than one feature per building or property. The green-space layer is a planning designation and does not guarantee public access, maintenance, or current suitability. Nearby Places results do not confirm a business occupies a roof outline; Geocoding addresses are also research leads. The map does not determine vacancy, ownership, green-space quality, or rehabilitation feasibility.

## Data sources and attribution

- Economic activity areas and local green-space designations: [Ville de Montréal — PUM 2050, intensification, density and land use](https://donnees.montreal.ca/dataset/niveaux-intensification-urbaine-densite-affectation-sol-pum-2050), licensed under [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/).
- Building roof outlines: [Ville de Montréal — Bâtiments 2D 2016](https://donnees.montreal.ca/dataset/batiment-2d), licensed under [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/). The source is updated irregularly.
- Basemap: Google Maps Platform, with Google-provided map attribution.

## Saved-location privacy

In the current local-storage setup, saved coordinates, categories, and notes are stored in this browser and are not sent to a server. They are not shared with another browser or private window. Notes are limited to 80 characters and displayed as text; do not enter names or addresses.

## Manual testing recorded

The project records checks at maximum distances of 100 m and 0 m. The filtered features and count updated as expected, and the no-results message is available when a filter has no matches. The current interface does not support a 500 m slider setting.

## AI disclosure

I used ChatGPT (GPT-6) and integrated VS Copilot to troubleshoot Python processing, filter Montréal land-use data, connect the data to Google Maps, and improve the interface. I reviewed suggestions and made the project decisions.
