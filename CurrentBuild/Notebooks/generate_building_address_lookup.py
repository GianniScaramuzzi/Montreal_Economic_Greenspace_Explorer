import csv
import json
import math
import re
import subprocess
import tempfile
from pathlib import Path

from shapely.geometry import Point, shape
from shapely.strtree import STRtree


PROJECT_DIR = Path(__file__).resolve().parents[1]
BUILDINGS_PATH = (
    PROJECT_DIR / "Data" / "buildings" /
    "building_footprints_in_economic_zones.geojson"
)
OUTPUT_PATH = PROJECT_DIR / "Data" / "buildings" / "building_address_lookup.json"
ADDRESS_CSV_URL = (
    "https://donnees.montreal.ca/dataset/"
    "63317d72-426e-41fa-bfef-b0f28bb06ce1/resource/"
    "fed5fd02-5535-458e-b13f-66e7a31a6d78/download/adresses.csv"
)
ADDRESS_DATASET_URL = "https://donnees.montreal.ca/dataset/adresses-ponctuelles"
EXPECTED_CRS = "urn:ogc:def:crs:EPSG::32188"


def clean_component(value, orientation=False):
    component = (value or "").strip()
    if orientation and component.upper() == "X":
        return ""
    return component


def format_address(record):
    number = clean_component(record.get("TEXTE")).removeprefix("#").strip()
    specific = clean_component(record.get("SPECIFIQUE"))
    generic = clean_component(record.get("GENERIQUE"))
    link = clean_component(record.get("LIEN"))
    orientation = clean_component(record.get("ORIENTATION"), orientation=True)

    if not number or not specific or not generic:
        return None

    ordinal_name = re.fullmatch(
        r"\d+(?:er|re|e|ère|ere|ème|eme|ième|ieme)",
        specific.casefold()
    )
    if ordinal_name:
        street_parts = [specific, generic]
    else:
        street_parts = [generic]
        if link and not specific.casefold().startswith(link.casefold() + " "):
            street_parts.append(link)
        street_parts.append(specific)
    if orientation:
        street_parts.append(orientation)

    return number + " " + " ".join(street_parts)


def main():
    with BUILDINGS_PATH.open(encoding="utf-8") as source:
        building_data = json.load(source)
    if building_data.get("crs", {}).get("properties", {}).get("name") != EXPECTED_CRS:
        raise ValueError("Building GeoJSON must use EPSG:32188.")

    features = building_data.get("features")
    if not isinstance(features, list) or not features:
        raise ValueError("Building GeoJSON must contain rooftop features.")

    source_ids = []
    polygons = []
    for feature in features:
        properties = feature.get("properties") or {}
        source_id = properties.get("source_id")
        if source_id is None:
            raise ValueError("A rooftop feature is missing source_id.")
        source_ids.append(str(source_id))
        polygons.append(shape(feature["geometry"]))
    if len(set(source_ids)) != len(source_ids):
        raise ValueError("Building GeoJSON contains duplicate source_id values.")

    matches = [[] for _ in features]
    tree = STRtree(polygons)
    address_rows = 0
    skipped_coordinates = 0
    ambiguous_points = 0

    with tempfile.TemporaryDirectory(prefix="montreal-addresses-") as directory:
        address_csv = Path(directory) / "adresses.csv"
        subprocess.run(
            [
                "curl",
                "--fail",
                "--location",
                "--retry",
                "2",
                "--silent",
                "--show-error",
                "--user-agent",
                "Mozilla/5.0 (compatible; MontrealBuildingAddressLookup/1.0)",
                "--referer",
                ADDRESS_DATASET_URL,
                "--output",
                str(address_csv),
                ADDRESS_CSV_URL,
            ],
            check=True,
        )

        with address_csv.open(encoding="utf-8-sig", newline="") as source:
            for record in csv.DictReader(source):
                address_rows += 1
                try:
                    x = float(record["X"])
                    y = float(record["Y"])
                except (KeyError, TypeError, ValueError):
                    skipped_coordinates += 1
                    continue
                if not math.isfinite(x) or not math.isfinite(y):
                    skipped_coordinates += 1
                    continue
                point = Point(x, y)
                if not point.is_valid:
                    skipped_coordinates += 1
                    continue
                containing_roofs = tree.query(point, predicate="within")
                if len(containing_roofs) > 1:
                    ambiguous_points += 1
                elif len(containing_roofs) == 1:
                    matches[int(containing_roofs[0])].append(record)

    by_source_id = {}
    for source_id, address_points in zip(source_ids, matches):
        if len(address_points) > 1:
            entry = {
                "status": "multiple",
                "address_point_count": len(address_points),
            }
        elif len(address_points) == 1:
            address = format_address(address_points[0])
            entry = (
                {
                    "status": "address",
                    "address": address,
                    "address_point_count": 1,
                }
                if address
                else {
                    "status": "unidentified",
                    "address_point_count": 1,
                }
            )
        else:
            entry = {
                "status": "unidentified",
                "address_point_count": 0,
            }
        by_source_id[source_id] = entry

    output = {
        "schema_version": 1,
        "source": "Ville de Montréal — Adresse ponctuelle",
        "source_url": ADDRESS_DATASET_URL,
        "matching_crs": "EPSG:32188",
        "matching_method": "strict point-in-polygon; one address point must be contained by exactly one roof",
        "by_source_id": by_source_id,
    }
    OUTPUT_PATH.parent.mkdir(parents=True, exist_ok=True)
    with OUTPUT_PATH.open("w", encoding="utf-8") as destination:
        json.dump(output, destination, ensure_ascii=False, separators=(",", ":"))

    status_counts = {
        status: sum(entry["status"] == status for entry in by_source_id.values())
        for status in ("address", "multiple", "unidentified")
    }
    print(f"Address rows read: {address_rows}")
    print(f"Address points matching multiple roofs (not assigned): {ambiguous_points}")
    print(f"Rows skipped for invalid coordinates: {skipped_coordinates}")
    print(f"Rooftop address statuses: {status_counts}")
    print(f"Source IDs in lookup: {len(by_source_id)}")
    print(f"Saved address lookup: {OUTPUT_PATH}")


if __name__ == "__main__":
    main()
