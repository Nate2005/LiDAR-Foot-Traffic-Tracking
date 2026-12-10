"""Sensor, traffic reading and traffic status endpoints.

A sensor is attached to exactly one pathway (walkway) or one intersection
(node). Each reading is the number of people a sensor counted at a moment in
time. The status endpoints turn the newest readings into a traffic level the
frontend can poll, e.g. every 30 seconds:

    GET /traffic/pathways          one request for every pathway with sensors
    GET /traffic/pathways/{id}     one pathway

Times are UTC. Times sent without a timezone are taken as UTC.
"""
import csv
import io
import sqlite3
from datetime import datetime, timedelta, timezone
from typing import Callable, Literal, NamedTuple, Optional

from fastapi import Depends, FastAPI, HTTPException, Query, Response
from pydantic import BaseModel, Field, model_validator

from database import CampusDB

# --- Settings ---

TrafficLevel = Literal['unknown', 'low', 'moderate', 'high']


class TrafficSettings(NamedTuple):
    """How readings become a traffic level.

    max_age_s: readings older than this many seconds are ignored, so a sensor
        that stops reporting turns the level back to 'unknown'.
    moderate_from: people count at or above which traffic is 'moderate'.
    high_from: people count at or above which traffic is 'high'.
    """
    max_age_s: int = 300
    moderate_from: float = 5
    high_from: float = 15


def utc_now():
    return datetime.now(timezone.utc)


# --- Time handling ---

DB_TIME_FORMAT = '%Y-%m-%dT%H:%M:%S.%fZ'


def to_utc(value):
    """Return a timezone-aware UTC datetime; naive values are taken as UTC."""
    if value.tzinfo is None:
        return value.replace(tzinfo=timezone.utc)
    return value.astimezone(timezone.utc)


def to_db_time(value):
    """Format a datetime the way TrafficReading.timestamp stores it (fixed width,
    so text order is time order)."""
    return None if value is None else to_utc(value).strftime(DB_TIME_FORMAT)


def from_db_time(text):
    return None if text is None else datetime.strptime(text, DB_TIME_FORMAT).replace(
        tzinfo=timezone.utc)


# --- Traffic level calculation ---

def traffic_level(people_count, settings):
    """Map a people count (None when nothing is reporting) to a traffic level."""
    if people_count is None:
        return 'unknown'
    if people_count >= settings.high_from:
        return 'high'
    if people_count >= settings.moderate_from:
        return 'moderate'
    return 'low'


def summarize(rows, settings):
    """Turn CampusDB.latest_readings rows into one status dict per location.

    Sensors on the same walkway mostly see the same people, so the location's
    count is the highest current count among its sensors rather than the sum.

    Returns a dict keyed by location_id.
    """
    statuses = {}
    for row in rows:
        status = statuses.setdefault(row['location_id'], {
            'level': 'unknown', 'people_count': None, 'sensors': 0,
            'reporting_sensors': 0, 'updated_at': None,
        })
        status['sensors'] += 1
        if row['timestamp'] is None:
            continue
        status['reporting_sensors'] += 1
        if status['people_count'] is None or row['people_count'] > status['people_count']:
            status['people_count'] = row['people_count']
        reading_time = from_db_time(row['timestamp'])
        if status['updated_at'] is None or reading_time > status['updated_at']:
            status['updated_at'] = reading_time
    for status in statuses.values():
        status['level'] = traffic_level(status['people_count'], settings)
    return statuses


def empty_status():
    return {'level': 'unknown', 'people_count': None, 'sensors': 0,
            'reporting_sensors': 0, 'updated_at': None}


# --- Models ---

SENSOR_NAME_DOC = "Unique sensor name, e.g. 'quad-north-1'. Matches the name the device reports"
SENSOR_STATUS_DOC = "Free-text device status, e.g. 'online', 'offline', 'maintenance'"
SENSOR_PATHWAY_DOC = "Pathway the sensor watches (set this or intersection_id, not both)"
SENSOR_INTERSECTION_DOC = "Intersection the sensor watches (set this or pathway_id, not both)"
TIMESTAMP_DOC = "When the reading was taken (UTC; ISO 8601). Defaults to the time of upload"
COUNT_DOC = "People counted by the sensor; may be fractional if the device averages"


class SensorIn(BaseModel):
    sensor_name: str = Field(min_length=1, description=SENSOR_NAME_DOC)
    status: Optional[str] = Field(default=None, description=SENSOR_STATUS_DOC)
    pathway_id: Optional[int] = Field(default=None, description=SENSOR_PATHWAY_DOC)
    intersection_id: Optional[int] = Field(default=None, description=SENSOR_INTERSECTION_DOC)

    @model_validator(mode='after')
    def one_location(self):
        if (self.pathway_id is None) == (self.intersection_id is None):
            raise ValueError("set exactly one of pathway_id and intersection_id")
        return self


class SensorPatch(BaseModel):
    sensor_name: Optional[str] = Field(default=None, min_length=1, description=SENSOR_NAME_DOC)
    status: Optional[str] = Field(default=None, description=SENSOR_STATUS_DOC)
    pathway_id: Optional[int] = Field(
        default=None, description=SENSOR_PATHWAY_DOC + "; setting it detaches the intersection")
    intersection_id: Optional[int] = Field(
        default=None, description=SENSOR_INTERSECTION_DOC + "; setting it detaches the pathway")

    @model_validator(mode='after')
    def one_location(self):
        if self.pathway_id is not None and self.intersection_id is not None:
            raise ValueError("set pathway_id or intersection_id, not both")
        return self


class SensorOut(BaseModel):
    sensor_id: int
    sensor_name: str = Field(description=SENSOR_NAME_DOC)
    status: Optional[str] = Field(default=None, description=SENSOR_STATUS_DOC)
    pathway_id: Optional[int] = Field(default=None, description=SENSOR_PATHWAY_DOC)
    intersection_id: Optional[int] = Field(default=None, description=SENSOR_INTERSECTION_DOC)


class ReadingIn(BaseModel):
    timestamp: Optional[datetime] = Field(default=None, description=TIMESTAMP_DOC)
    people_count: float = Field(ge=0, description=COUNT_DOC)


class ReadingPatch(BaseModel):
    timestamp: Optional[datetime] = Field(default=None, description=TIMESTAMP_DOC)
    people_count: Optional[float] = Field(default=None, ge=0, description=COUNT_DOC)


class ReadingOut(BaseModel):
    reading_id: int
    sensor_id: int
    timestamp: datetime = Field(description="When the reading was taken (UTC)")
    people_count: float = Field(description=COUNT_DOC)


class DeletedCount(BaseModel):
    deleted: int


LEVEL_DOC = ("'unknown' when no sensor has reported within max_age_s, "
             "otherwise 'low', 'moderate' or 'high'")


class TrafficStatus(BaseModel):
    level: TrafficLevel = Field(description=LEVEL_DOC)
    people_count: Optional[float] = Field(
        default=None, description="Highest current count among the sensors; null if none report")
    sensors: int = Field(description="Sensors attached here")
    reporting_sensors: int = Field(description="Sensors with a reading within max_age_s")
    updated_at: Optional[datetime] = Field(default=None, description="Newest reading used")


class PathwayTraffic(TrafficStatus):
    pathway_id: int


class IntersectionTraffic(TrafficStatus):
    intersection_id: int


MAX_UPLOAD = 10_000
MAX_DOWNLOAD = 100_000

ReadingFormat = Literal['json', 'csv']


# --- Helpers ---

def _reading_out(row):
    return {**row, 'timestamp': from_db_time(row['timestamp'])}


def _get_sensor(db, sensor_id):
    row = db.get_by_id('SensorNode', sensor_id)
    if row is None:
        raise HTTPException(status_code=404, detail="Sensor not found")
    return row


def _get_reading(db, reading_id):
    row = db.get_by_id('TrafficReading', reading_id)
    if row is None:
        raise HTTPException(status_code=404, detail="Reading not found")
    return row


def _require(db, table, label, row_id):
    if db.get_by_id(table, row_id) is None:
        raise HTTPException(status_code=404, detail=f"{label} not found")


def _check_location(db, values):
    """422 if the sensor points at a pathway or intersection that does not exist."""
    for column, table in (('pathway_id', 'PathwaySegment'),
                          ('intersection_id', 'Intersection')):
        if values.get(column) is not None and db.get_by_id(table, values[column]) is None:
            raise HTTPException(status_code=422,
                                detail=f"{column} {values[column]} does not exist")


def _sensor_conflict(error):
    message = str(error)
    if 'SensorNode.sensor_name' in message:
        return HTTPException(status_code=409, detail="sensor_name already exists")
    if 'chk_sensor_location' in message:
        return HTTPException(status_code=422, detail=(
            "a sensor must be attached to exactly one pathway or intersection"))
    return HTTPException(status_code=409, detail="Sensor conflicts with an existing row")


def _check_range(start, end):
    if start is not None and end is not None and to_utc(start) >= to_utc(end):
        raise HTTPException(status_code=422, detail="start must be before end")


def _readings_response(rows, fmt, filename):
    """Return readings as JSON (ReadingOut list) or as a CSV file download."""
    if fmt == 'json':
        return [_reading_out(row) for row in rows]
    buffer = io.StringIO()
    writer = csv.writer(buffer)
    writer.writerow(['reading_id', 'sensor_id', 'timestamp', 'people_count'])
    for row in rows:
        writer.writerow([row['reading_id'], row['sensor_id'], row['timestamp'],
                         row['people_count']])
    return Response(content=buffer.getvalue(), media_type='text/csv', headers={
        'Content-Disposition': f'attachment; filename="{filename}.csv"'})


# --- Routes ---

def register_traffic_routes(app: FastAPI, get_db: Callable):
    """Add the sensor, reading and traffic status routes to app.

    Uses app.state.clock (returns the current datetime) and
    app.state.traffic_settings (a TrafficSettings).
    """

    def reading_filters(
        start: Optional[datetime] = Query(
            default=None, description="Only readings at or after this time (UTC, ISO 8601)"),
        end: Optional[datetime] = Query(
            default=None, description="Only readings before this time (UTC, ISO 8601)"),
        limit: int = Query(default=1000, ge=1, le=MAX_DOWNLOAD,
                           description="Return at most this many readings"),
        order: Literal['asc', 'desc'] = Query(
            default='asc', description="'desc' for newest first, e.g. "
                                       "?order=desc&limit=1 for the latest reading"),
        format: ReadingFormat = Query(
            default='json', description="'csv' to download a CSV file instead"),
    ):
        _check_range(start, end)
        return {'start': to_db_time(start), 'end': to_db_time(end), 'limit': limit,
                'newest_first': order == 'desc', 'format': format}

    def find(db, filters, **location):
        query = {key: value for key, value in filters.items() if key != 'format'}
        return db.find_readings(**location, **query)

    def max_age(max_age_s: Optional[int] = Query(
            default=None, ge=1,
            description="Ignore readings older than this many seconds "
                        "(default set by the server, normally 300)")):
        seconds = max_age_s or app.state.traffic_settings.max_age_s
        return to_db_time(app.state.clock() - timedelta(seconds=seconds))

    def no_cache(response: Response):
        # Status changes from second to second; stop proxies serving old values
        response.headers['Cache-Control'] = 'no-store'

    # --- Sensors ---

    @app.get('/sensors', response_model=list[SensorOut], tags=['sensors'])
    def list_sensors(
        pathway_id: Optional[int] = Query(default=None, description="Only sensors on this pathway"),
        intersection_id: Optional[int] = Query(
            default=None, description="Only sensors at this intersection"),
        db: CampusDB = Depends(get_db),
    ):
        filters = {column: value for column, value in (
            ('pathway_id', pathway_id), ('intersection_id', intersection_id),
        ) if value is not None}
        return db.find('SensorNode', **filters)

    @app.get('/sensors/{sensor_id}', response_model=SensorOut, tags=['sensors'])
    def get_sensor(sensor_id: int, db: CampusDB = Depends(get_db)):
        return _get_sensor(db, sensor_id)

    @app.post('/sensors', response_model=SensorOut, status_code=201, tags=['sensors'])
    def create_sensor(sensor: SensorIn, db: CampusDB = Depends(get_db)):
        values = sensor.model_dump()
        _check_location(db, values)
        try:
            sensor_id = db.create('SensorNode', **values)
        except sqlite3.IntegrityError as error:
            raise _sensor_conflict(error)
        return _get_sensor(db, sensor_id)

    @app.patch('/sensors/{sensor_id}', response_model=SensorOut, tags=['sensors'])
    def update_sensor(sensor_id: int, changes: SensorPatch, db: CampusDB = Depends(get_db)):
        _get_sensor(db, sensor_id)
        values = changes.model_dump(exclude_unset=True)
        if values.get('sensor_name') is None:
            values.pop('sensor_name', None)
        # Moving a sensor to one kind of location detaches it from the other
        if values.get('pathway_id') is not None:
            values['intersection_id'] = None
        elif values.get('intersection_id') is not None:
            values['pathway_id'] = None
        _check_location(db, values)
        try:
            db.update('SensorNode', sensor_id, **values)
        except sqlite3.IntegrityError as error:
            raise _sensor_conflict(error)
        return _get_sensor(db, sensor_id)

    @app.delete('/sensors/{sensor_id}', status_code=204, tags=['sensors'])
    def delete_sensor(sensor_id: int, db: CampusDB = Depends(get_db)):
        """Delete a sensor **and all of its readings and scans**."""
        if not db.delete('SensorNode', sensor_id):
            raise HTTPException(status_code=404, detail="Sensor not found")
        return Response(status_code=204)

    # --- Readings ---

    @app.get('/sensors/{sensor_id}/readings', response_model=list[ReadingOut],
             tags=['readings'], responses={200: {'content': {'text/csv': {}}}})
    def sensor_readings(sensor_id: int, filters: dict = Depends(reading_filters),
                        db: CampusDB = Depends(get_db)):
        _get_sensor(db, sensor_id)
        rows = find(db, filters, sensor_id=sensor_id)
        return _readings_response(rows, filters['format'], f'sensor_{sensor_id}_readings')

    @app.post('/sensors/{sensor_id}/readings', response_model=list[ReadingOut],
              status_code=201, tags=['readings'])
    def upload_readings(
        sensor_id: int,
        readings: list[ReadingIn],
        db: CampusDB = Depends(get_db),
    ):
        """Add 1 to 10,000 readings for a sensor (all or nothing)."""
        _get_sensor(db, sensor_id)
        if not 1 <= len(readings) <= MAX_UPLOAD:
            raise HTTPException(status_code=422,
                                detail=f"send between 1 and {MAX_UPLOAD} readings")
        now = app.state.clock()
        ids = db.add_readings(sensor_id, [
            (to_db_time(reading.timestamp or now), reading.people_count)
            for reading in readings
        ])
        return [_reading_out(db.get_by_id('TrafficReading', reading_id)) for reading_id in ids]

    @app.delete('/sensors/{sensor_id}/readings', response_model=DeletedCount,
                tags=['readings'])
    def delete_sensor_readings(
        sensor_id: int,
        start: Optional[datetime] = Query(
            default=None, description="Only delete readings at or after this time"),
        end: Optional[datetime] = Query(
            default=None, description="Only delete readings before this time"),
        db: CampusDB = Depends(get_db),
    ):
        """Delete a sensor's readings; with no start or end, deletes all of them."""
        _get_sensor(db, sensor_id)
        _check_range(start, end)
        return {'deleted': db.delete_readings(sensor_id, to_db_time(start), to_db_time(end))}

    @app.get('/pathways/{pathway_id}/readings', response_model=list[ReadingOut],
             tags=['readings'], responses={200: {'content': {'text/csv': {}}}})
    def pathway_readings(pathway_id: int, filters: dict = Depends(reading_filters),
                         db: CampusDB = Depends(get_db)):
        """Readings from every sensor currently on the pathway."""
        _require(db, 'PathwaySegment', 'Pathway', pathway_id)
        rows = find(db, filters, pathway_id=pathway_id)
        return _readings_response(rows, filters['format'], f'pathway_{pathway_id}_readings')

    @app.get('/intersections/{intersection_id}/readings', response_model=list[ReadingOut],
             tags=['readings'], responses={200: {'content': {'text/csv': {}}}})
    def intersection_readings(intersection_id: int, filters: dict = Depends(reading_filters),
                              db: CampusDB = Depends(get_db)):
        """Readings from every sensor currently at the intersection."""
        _require(db, 'Intersection', 'Intersection', intersection_id)
        rows = find(db, filters, intersection_id=intersection_id)
        return _readings_response(rows, filters['format'],
                                  f'intersection_{intersection_id}_readings')

    @app.get('/readings/{reading_id}', response_model=ReadingOut, tags=['readings'])
    def get_reading(reading_id: int, db: CampusDB = Depends(get_db)):
        return _reading_out(_get_reading(db, reading_id))

    @app.patch('/readings/{reading_id}', response_model=ReadingOut, tags=['readings'])
    def update_reading(reading_id: int, changes: ReadingPatch,
                       db: CampusDB = Depends(get_db)):
        """Correct a reading's time or count; null fields are left as they are."""
        _get_reading(db, reading_id)
        values = {key: value for key, value in changes.model_dump(exclude_unset=True).items()
                  if value is not None}
        if 'timestamp' in values:
            values['timestamp'] = to_db_time(values['timestamp'])
        db.update('TrafficReading', reading_id, **values)
        return _reading_out(_get_reading(db, reading_id))

    @app.delete('/readings/{reading_id}', status_code=204, tags=['readings'])
    def delete_reading(reading_id: int, db: CampusDB = Depends(get_db)):
        if not db.delete('TrafficReading', reading_id):
            raise HTTPException(status_code=404, detail="Reading not found")
        return Response(status_code=204)

    # --- Traffic status (for polling) ---

    @app.get('/traffic/pathways', response_model=list[PathwayTraffic], tags=['traffic'],
             dependencies=[Depends(no_cache)])
    def pathway_traffic(since: str = Depends(max_age), db: CampusDB = Depends(get_db)):
        """Traffic on every pathway that has a sensor. Pathways left out have no
        sensors; treat them as 'unknown'."""
        statuses = summarize(db.latest_readings('pathway_id', since),
                             app.state.traffic_settings)
        return [{'pathway_id': key, **status} for key, status in statuses.items()]

    @app.get('/traffic/pathways/{pathway_id}', response_model=PathwayTraffic,
             tags=['traffic'], dependencies=[Depends(no_cache)])
    def one_pathway_traffic(pathway_id: int, since: str = Depends(max_age),
                            db: CampusDB = Depends(get_db)):
        _require(db, 'PathwaySegment', 'Pathway', pathway_id)
        statuses = summarize(db.latest_readings('pathway_id', since, pathway_id),
                             app.state.traffic_settings)
        return {'pathway_id': pathway_id, **statuses.get(pathway_id, empty_status())}

    @app.get('/traffic/intersections', response_model=list[IntersectionTraffic],
             tags=['traffic'], dependencies=[Depends(no_cache)])
    def intersection_traffic(since: str = Depends(max_age), db: CampusDB = Depends(get_db)):
        """Traffic at every intersection that has a sensor. Intersections left
        out have no sensors; treat them as 'unknown'."""
        statuses = summarize(db.latest_readings('intersection_id', since),
                             app.state.traffic_settings)
        return [{'intersection_id': key, **status} for key, status in statuses.items()]

    @app.get('/traffic/intersections/{intersection_id}', response_model=IntersectionTraffic,
             tags=['traffic'], dependencies=[Depends(no_cache)])
    def one_intersection_traffic(intersection_id: int, since: str = Depends(max_age),
                                 db: CampusDB = Depends(get_db)):
        _require(db, 'Intersection', 'Intersection', intersection_id)
        statuses = summarize(db.latest_readings('intersection_id', since, intersection_id),
                             app.state.traffic_settings)
        return {'intersection_id': intersection_id,
                **statuses.get(intersection_id, empty_status())}
