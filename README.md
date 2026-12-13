## Project overview

The Montréal Building and Greenspace Explorer is a two-page research platform. Its project homepage introduces the spatial question, datasets and methods; the separate interactive map lets visitors explore building rooftops in relation to local greenspaces and economic planning zones for potential greenspace rehabilitation.

The project aims to make geographic information about Montréal's urban environment easier to explore. Users can investigate buildings, examine their proximity to greenspaces, view nearby places, and save locations of interest.

**Project homepage:** https://gianniscaramuzzi.github.io/Montreal_Economic_Greenspace_Explorer/CurrentBuild/site/

**Interactive map:** https://gianniscaramuzzi.github.io/Montreal_Economic_Greenspace_Explorer/CurrentBuild/site/map.html

**GitHub repository:** https://github.com/gianniscaramuzzi/Montreal_Economic_Greenspace_Explorer

## Data sources

The project's geographic datasets are published by the Ville de Montréal under the Creative Commons Attribution 4.0 International licence (CC BY 4.0).

- **Building footprints (2016):** [Bâtiments – Données Québec](https://donnees.montreal.ca/dataset/batiment-2d)
- **Economic planning zones:** [PUM 2050 – Land-use and urban intensification](https://donnees.montreal.ca/dataset/niveaux-intensification-urbaine-densite-affectation-sol-pum-2050)
- **Local greenspaces:** [PUM 2050 – Local green space GeoJSON](https://donnees.montreal.ca/dataset/niveaux-intensification-urbaine-densite-affectation-sol-pum-2050)
- **Borough boundaries:** [Administrative boundaries of the Montréal agglomeration](https://donnees.montreal.ca/dataset/limites-administratives-agglomeration)
- **Civic address points:** [Adresse ponctuelle](https://donnees.montreal.ca/dataset/adresses-ponctuelles)

The datasets are processed using Python and combined for spatial analysis. The building footprints are transformed from EPSG:2950 to EPSG:32188, which is used as the common analysis coordinate system.

The analysis calculates rooftop areas, building overlap with economic zones, and distances to nearby greenspaces. The resulting data is exported as GeoJSON for the web application.

The building dropdown's civic addresses come from the City's `Adresse ponctuelle` CSV. The notebook runs [the address lookup generator](./CurrentBuild/Notebooks/generate_building_address_lookup.py), which writes a separate `building_address_lookup.json` keyed by the existing rooftop `source_id`. It does not modify the building GeoJSON. Address points are matched only when strictly contained by exactly one rooftop polygon in EPSG:32188; no nearest-point assignment is used. One contained point with usable address fields produces a street address, multiple points produce “Multiple addresses,” and no point (or an unformattable address) produces “Address unidentified.” Since the address and rooftop datasets have different update schedules and not every roof has a matching point, unidentified or multiple results are expected.

To refresh the lookup without rerunning the roof-processing notebook, run `python3 CurrentBuild/Notebooks/generate_building_address_lookup.py` from the repository root. The script downloads the official address CSV to a temporary directory, reads the existing roof GeoJSON, and replaces only the separate lookup file.


## Implementation and design

The application uses Python for geographic data processing and HTML, CSS and JavaScript for the interactive website. Google Maps JavaScript API provides the map, while Google Places API (New) retrieves nearby place information when a building is selected.

Users can:
- Explore building rooftop outlines and geographic layers.
- Filter buildings, greenspaces and economic planning zones by Montréal borough using the provided administrative boundary dataset.
- Filter buildings by distance to greenspaces.
- Navigate between buildings and view their information.
- Investigate nearby places as possible identification leads.
- Save locations with personal notes.

Nearby businesses are presented as research leads, not confirmed building occupants. This avoids making unsupported assumptions about building identification.

## Stored user data

Saved locations, categories and notes are stored in the browser's localStorage. They remain specific to the browser and device and are not automatically synchronized between users or devices.

Resetting the map does not delete saved locations. Google Places information is not permanently stored in the project's geographic datasets or saved-location records. Dropdown addresses are generated from the City's open address data; Google Places and reverse-geocoding lookups remain limited to individual building interactions.

## Limitations

Building identification is not always possible, and nearby Places results do not guarantee that a business occupies a selected building, rather a research lead. Saved locations are browser-specific, and the application depends on Google Maps and Places services.

## AI disclosure

ChatGPT (OpenAI, GPT-6) and GitHub Copilot in Visual Studio Code were used as development assistants. They helped with planning, programming, debugging, understanding geographic concepts, and improving documentation.

AI-generated suggestions were reviewed and adapted to the project's requirements rather than accepted automatically. Development decisions remained the student's responsibility. Results were checked through code review, Python and JavaScript validation, geographic data checks, application testing, and deployment verification.
