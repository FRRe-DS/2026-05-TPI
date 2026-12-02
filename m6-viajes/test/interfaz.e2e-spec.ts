import { INestApplication } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import request from 'supertest';
import { TokensDePruebaSecreto } from '../src/interfaz/tokens-de-prueba';
import { crearApp, cuerpoCrearViaje } from './app-de-prueba';
import { SECRETO_TESTS } from './entorno';

describe('Interfaz del cliente (/cliente)', () => {
  describe('con el panel de pruebas apagado (valor por defecto)', () => {
    let app: INestApplication;
    let http: ReturnType<typeof request>;

    beforeAll(async () => {
      ({ app } = await crearApp());
      http = request(app.getHttpServer());
    });

    afterAll(() => app.close());

    it('sirve la página sin token y con la política de seguridad de la API', async () => {
      const res = await http.get('/cliente').expect(200);
      expect(res.headers['content-type']).toContain('text/html');
      expect(res.text).toContain('<script src="/cliente/app.js"></script>');
      // Sin scripts en línea: la política sólo admite scripts del mismo origen.
      expect(res.headers['content-security-policy']).toContain("script-src 'self'");
    });

    it('sirve el script y los estilos con su tipo', async () => {
      const js = await http.get('/cliente/app.js').expect(200);
      expect(js.headers['content-type']).toContain('application/javascript');
      const css = await http.get('/cliente/estilos.css').expect(200);
      expect(css.headers['content-type']).toContain('text/css');
    });

    it('no sirve otros archivos de la carpeta ni sale de ella', async () => {
      await http.get('/cliente/index.html').expect(404);
      await http.get('/cliente/..%2Fpackage.json').expect(404);
    });

    it('informa que el panel está apagado y no entrega tokens', async () => {
      const config = await http.get('/cliente/configuracion').expect(200);
      expect(config.body).toEqual({ panelDePruebas: false, autenticacion: 'secreto', validadorQr: 'simulado' });
      const res = await http.post('/cliente/tokens').send({ rol: 'CLIENT' }).expect(404);
      expect(res.body.code).toBe('ROUTE_NOT_FOUND');
    });
  });

  describe('con el panel de pruebas encendido', () => {
    let app: INestApplication;
    let http: ReturnType<typeof request>;

    beforeAll(async () => {
      ({ app } = await crearApp({ emisorTokensPrueba: new TokensDePruebaSecreto(new JwtService({ secret: SECRETO_TESTS })) }));
      http = request(app.getHttpServer());
    });

    afterAll(() => app.close());

    const pedirToken = async (rol: string, id?: string) =>
      (await http.post('/cliente/tokens').send({ rol, ...(id && { id }) }).expect(200)).body as { token: string; id: string };

    it('recorre el viaje con los tokens del panel, como lo hace la página', async () => {
      const [m5, cliente, conductor] = await Promise.all([pedirToken('SYSTEM'), pedirToken('CLIENT'), pedirToken('DRIVER')]);
      const creado = await http
        .post('/api/v1/trips')
        .set('Authorization', `Bearer ${m5.token}`)
        .send({ ...cuerpoCrearViaje(), clientId: cliente.id, driverId: conductor.id })
        .expect(201);
      const id = creado.body.id as string;

      await http.post(`/api/v1/trips/${id}/arrived`).set('Authorization', `Bearer ${conductor.token}`).expect(200);
      const visto = await http.get(`/api/v1/trips/${id}`).set('Authorization', `Bearer ${cliente.token}`).expect(200);
      expect(visto.body.state).toBe('DRIVER_ARRIVED');

      // La cancelación del cliente con una versión vieja se rechaza: es el caso "No se pudo cancelar" de la página.
      await http.post(`/api/v1/trips/${id}/start`).set('Authorization', `Bearer ${conductor.token}`).send({ verificationToken: `QR-${id}` }).expect(200);
      const rechazo = await http
        .post(`/api/v1/trips/${id}/cancel`)
        .set('Authorization', `Bearer ${cliente.token}`)
        .set('If-Match', `"${visto.body.version}"`)
        .send({ reason: 'CHANGE_OF_PLANS' })
        .expect(412);
      expect(rechazo.body.code).toBe('PRECONDITION_FAILED');
    });

    it('renueva el token con el mismo id, así el viaje sigue siendo del mismo cliente', async () => {
      const primero = await pedirToken('CLIENT');
      const renovado = await pedirToken('CLIENT', primero.id);
      expect(renovado.id).toBe(primero.id);
    });

    it('valida el rol pedido', async () => {
      const res = await http.post('/cliente/tokens').send({ rol: 'ADMIN' }).expect(400);
      expect(res.body.code).toBe('VALIDATION');
    });
  });
});
