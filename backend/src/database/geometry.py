"""Small helpers for the GeoJSON geometry stored in the database."""
import math

EARTH_RADIUS_M = 6371008.8


def _distance_m(a, b):
    """Great-circle distance between two [longitude, latitude] positions."""
    lon1, lat1, lon2, lat2 = map(math.radians, (a[0], a[1], b[0], b[1]))
    h = (math.sin((lat2 - lat1) / 2) ** 2
         + math.cos(lat1) * math.cos(lat2) * math.sin((lon2 - lon1) / 2) ** 2)
    return 2 * EARTH_RADIUS_M * math.asin(math.sqrt(h))


def line_length_m(geometry):
    """Return the length in metres of a GeoJSON LineString or MultiLineString.

    Returns None for no geometry or any other geometry type.
    """
    if not geometry:
        return None
    if geometry['type'] == 'LineString':
        lines = [geometry['coordinates']]
    elif geometry['type'] == 'MultiLineString':
        lines = geometry['coordinates']
    else:
        return None
    total = sum(_distance_m(a, b) for line in lines for a, b in zip(line, line[1:]))
    return round(total, 2)
