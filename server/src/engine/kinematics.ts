import type { GeoPoint, KinematicsFeatures } from './types.js';

const EARTH_RADIUS_KM = 6371.0088;

function toRadians(deg: number): number {
  return (deg * Math.PI) / 180;
}

/**
 * Great-circle distance in kilometers using the Haversine formula.
 */
export function haversineKm(a: { lat: number; lon: number }, b: { lat: number; lon: number }): number {
  const dLat = toRadians(b.lat - a.lat);
  const dLon = toRadians(b.lon - a.lon);
  const lat1 = toRadians(a.lat);
  const lat2 = toRadians(b.lat);

  const sinLat = Math.sin(dLat / 2);
  const sinLon = Math.sin(dLon / 2);
  const h = sinLat * sinLat + Math.cos(lat1) * Math.cos(lat2) * sinLon * sinLon;
  const c = 2 * Math.atan2(Math.sqrt(h), Math.sqrt(Math.max(0, 1 - h)));
  return EARTH_RADIUS_KM * c;
}

interface LastGeoRecord {
  timestamp: number;
  geo: GeoPoint;
}

/**
 * Tracks last seen geolocation per account and computes real physical kinematics
 * (Haversine distance, implied velocity in km/h, impossible travel flag).
 */
export class KinematicsEngine {
  private readonly lastSeenByAccount = new Map<string, LastGeoRecord>();

  public evaluate(accountId: string, timestamp: number, geo: GeoPoint, cardCountry: string): KinematicsFeatures {
    const prev = this.lastSeenByAccount.get(accountId);
    const countryMismatch = geo.country.toUpperCase() !== cardCountry.toUpperCase();

    if (!prev) {
      return {
        hasPriorEvent: false,
        distanceKm: 0,
        elapsedMinutes: 0,
        speedKmh: 0,
        impossibleTravel: false,
        countryMismatch,
        prevCity: null,
        prevCountry: null,
        prevLat: null,
        prevLon: null,
      };
    }

    const distanceKm = haversineKm(prev.geo, geo);
    const elapsedMs = Math.max(1000, timestamp - prev.timestamp);
    const elapsedMinutes = elapsedMs / 60000;
    const elapsedHours = elapsedMs / 3600000;
    const speedKmh = distanceKm > 1 ? distanceKm / elapsedHours : 0;

    // Commercial aviation cruise is ~880-920 km/h; flag impossible travel over >100km
    const impossibleTravel = distanceKm > 100 && speedKmh > 900;

    return {
      hasPriorEvent: true,
      distanceKm: Math.round(distanceKm * 10) / 10,
      elapsedMinutes: Math.round(elapsedMinutes * 10) / 10,
      speedKmh: Math.round(speedKmh * 10) / 10,
      impossibleTravel,
      countryMismatch,
      prevCity: prev.geo.city,
      prevCountry: prev.geo.country,
      prevLat: prev.geo.lat,
      prevLon: prev.geo.lon,
    };
  }

  public record(accountId: string, timestamp: number, geo: GeoPoint): void {
    const existing = this.lastSeenByAccount.get(accountId);
    if (!existing || timestamp >= existing.timestamp) {
      this.lastSeenByAccount.set(accountId, { timestamp, geo });
    }
  }

  public clear(): void {
    this.lastSeenByAccount.clear();
  }
}
