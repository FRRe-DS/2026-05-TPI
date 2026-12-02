import { distanciaHaversineKm, estimarDistanciaViajeKm } from './distancia';

const ORIGEN = { latitude: -34.6037, longitude: -58.3816 };

describe('distancia estimada (RF-6.5, contrato 4.1.0)', () => {
  it('un grado de longitud en el ecuador mide unos 111 km en línea recta', () => {
    expect(distanciaHaversineKm({ latitude: 0, longitude: 0 }, { latitude: 0, longitude: 1 })).toBeCloseTo(111.19, 1);
  });

  it('línea recta × 1,3, redondeada a un decimal', () => {
    expect(estimarDistanciaViajeKm(ORIGEN, { latitude: -34.5889, longitude: -58.3974 })).toBe(2.8);
    expect(estimarDistanciaViajeKm(ORIGEN, { latitude: -34.6, longitude: -58.38 })).toBe(0.6);
  });

  it('nunca menos de 0,1 km, aunque termine en el mismo lugar', () => {
    expect(estimarDistanciaViajeKm(ORIGEN, ORIGEN)).toBe(0.1);
  });
});
