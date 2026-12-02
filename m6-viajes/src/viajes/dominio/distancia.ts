/**
 * Distancia estimada del viaje (RF-6.5, contrato 4.1.0 compartido con el Grupo 12).
 *
 * Se usa sólo cuando el conductor no informa `distanceKm` al finalizar. Sin GPS que registre el
 * recorrido, se aproxima con la línea recta (Haversine) entre el origen y el punto final, por un
 * factor de desvío de 1,3, redondeada a un decimal y con un mínimo de 0,1 km. Es la misma fórmula
 * que usa el Grupo 12, así los dos M6 dan el mismo resultado.
 */
export interface Punto {
  latitude: number;
  longitude: number;
}

const RADIO_TIERRA_KM = 6371;
/** En ciudad, el recorrido por calles suele ser entre 1,2 y 1,4 veces la línea recta. */
export const FACTOR_DESVIO = 1.3;
export const DISTANCIA_MINIMA_KM = 0.1;

const radianes = (grados: number) => (grados * Math.PI) / 180;

/** Distancia en línea recta entre dos puntos, en km (fórmula de Haversine). */
export function distanciaHaversineKm(a: Punto, b: Punto): number {
  const dLat = radianes(b.latitude - a.latitude);
  const dLon = radianes(b.longitude - a.longitude);
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(radianes(a.latitude)) * Math.cos(radianes(b.latitude)) * Math.sin(dLon / 2) ** 2;
  return 2 * RADIO_TIERRA_KM * Math.asin(Math.min(1, Math.sqrt(h)));
}

export function estimarDistanciaViajeKm(origen: Punto, fin: Punto): number {
  const estimada = Math.round(distanciaHaversineKm(origen, fin) * FACTOR_DESVIO * 10) / 10;
  return Math.max(DISTANCIA_MINIMA_KM, estimada);
}
