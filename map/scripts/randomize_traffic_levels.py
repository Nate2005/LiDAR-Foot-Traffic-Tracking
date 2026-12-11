#!/usr/bin/env python3

"""Randomly assign low, medium, or high traffic levels to GeoJSON features."""
"""
to run:
python3 ./map/scripts/randomize_traffic_levels.py   ./frontend/public/walkways.geojson   --output ./frontend/public/walkways.updated.geojson && mv ./frontend/public/walkways.updated.geojson    ./frontend/public/walkways.geojson
"""
import argparse
import json
import random
import tempfile
from pathlib import Path


LEVELS = ("low", "medium", "high")


def main() -> None:
    parser = argparse.ArgumentParser(
        description="Randomly assign a traffic level to every GeoJSON feature."
    )
    parser.add_argument(
        "input",
        type=Path,
        help="Path to the walkway GeoJSON file.",
    )
    parser.add_argument(
        "-o",
        "--output",
        type=Path,
        help="Optional output path. By default, the input file is replaced.",
    )
    parser.add_argument(
        "--seed",
        type=int,
        help="Use a fixed seed for repeatable results.",
    )
    args = parser.parse_args()

    input_path = args.input
    output_path = args.output or input_path

    if args.seed is not None:
        random.seed(args.seed)

    with input_path.open("r", encoding="utf-8") as file:
        data = json.load(file)

    # Validate the top-level GeoJSON structure.
    if not isinstance(data, dict):
        raise ValueError("The GeoJSON root must be an object.")

    if data.get("type") != "FeatureCollection":
        raise ValueError(
            'GeoJSON must have "type": "FeatureCollection".'
        )

    features = data.get("features")

    if not isinstance(features, list):
        raise ValueError(
            'The GeoJSON FeatureCollection must contain a "features" array.'
        )

    counts = {level: 0 for level in LEVELS}

    for index, feature in enumerate(features):
        if not isinstance(feature, dict):
            raise ValueError(f"Feature {index} must be an object.")

        if feature.get("type") != "Feature":
            raise ValueError(
                f'Feature {index} must have "type": "Feature".'
            )

        geometry = feature.get("geometry")

        if not isinstance(geometry, dict):
            raise ValueError(
                f"Feature {index} does not contain a valid geometry object."
            )

        properties = feature.get("properties")

        if not isinstance(properties, dict):
            properties = {}
            feature["properties"] = properties

        level = random.choice(LEVELS)
        properties["traffic_level"] = level
        counts[level] += 1

    # Preserve the .geojson extension unless an explicit .json file is used.
    if output_path.suffix.lower() not in {".geojson", ".json"}:
        raise ValueError(
            "The output file must have a .geojson or .json extension."
        )

    output_path.parent.mkdir(parents=True, exist_ok=True)

    temporary_path: Path | None = None

    try:
        # Write beside the destination so os.replace remains atomic.
        with tempfile.NamedTemporaryFile(
            mode="w",
            encoding="utf-8",
            dir=output_path.parent,
            prefix=f".{output_path.name}.",
            suffix=".tmp",
            delete=False,
        ) as temporary_file:
            json.dump(
                data,
                temporary_file,
                indent=2,
                ensure_ascii=False,
            )
            temporary_file.write("\n")
            temporary_file.flush()
            temporary_path = Path(temporary_file.name)

        # Validate the completed temporary file before replacing the original.
        with temporary_path.open("r", encoding="utf-8") as file:
            saved_data = json.load(file)

        if saved_data.get("type") != "FeatureCollection":
            raise ValueError(
                "Generated output is not a GeoJSON FeatureCollection."
            )

        temporary_path.chmod(0o644)
        temporary_path.replace(output_path)

    except Exception:
        if temporary_path is not None:
            temporary_path.unlink(missing_ok=True)
        raise

    print(
        f"Updated {sum(counts.values())} walkways and saved to: "
        f"{output_path}"
    )
    print(
        ", ".join(
            f"{level}={counts[level]}"
            for level in LEVELS
        )
    )


if __name__ == "__main__":
    main()