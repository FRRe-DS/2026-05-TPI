import { INestApplication } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import request from 'supertest';
import { PedidorQr, RespuestaM8 } from '../src/interfaz/qr-m8';
import { TokensDePruebaSecreto } from '../src/interfaz/tokens-de-prueba';
import { DependenciaNoDisponibleError } from '../src/viajes/aplicacion/errores';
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

    it('no pide QR a M8 si M6 no valida contra M8 (QR simulado)', async () => {
      await http
        .post('/cliente/qr/2b1f0c9e-7d4a-4c1b-9f3e-6a5d8c7b9e10')
        .set('Authorization', 'Bearer x')
        .send({ clienteId: '9a8b7c6d-5e4f-4a3b-8c2d-1e0f9a8b7c6d' })
        .expect(404);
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

  describe('con VALIDADOR_QR=m8 (QR real de M8)', () => {
    const VIAJE = '2b1f0c9e-7d4a-4c1b-9f3e-6a5d8c7b9e10';
    const CLIENTE = '9a8b7c6d-5e4f-4a3b-8c2d-1e0f9a8b7c6d';
    let app: INestApplication;
    let http: ReturnType<typeof request>;
    const pedidos: { viajeId: string; clienteId: string; autorizacion: string }[] = [];
    let respuesta: RespuestaM8 | Error = { status: 201, cuerpo: { token: 'qr_abc', imagenPng: 'iVBORw0' } };
    const m8: PedidorQr = {
      nombre: 'M8 de prueba',
      generar: (viajeId, clienteId, autorizacion) => {
        pedidos.push({ viajeId, clienteId, autorizacion });
        return respuesta instanceof Error ? Promise.reject(respuesta) : Promise.resolve(respuesta);
      },
    };

    beforeAll(async () => {
      ({ app } = await crearApp({ pedidorQr: m8 }));
      http = request(app.getHttpServer());
    });

    afterAll(() => app.close());

    it('reenvía el pedido a M8 con el token del cliente y devuelve su respuesta', async () => {
      const res = await http
        .post(`/cliente/qr/${VIAJE}`)
        .set('Authorization', 'Bearer token-del-cliente')
        .send({ clienteId: CLIENTE })
        .expect(201);
      expect(res.body).toEqual({ token: 'qr_abc', imagenPng: 'iVBORw0' });
      expect(pedidos.at(-1)).toEqual({ viajeId: VIAJE, clienteId: CLIENTE, autorizacion: 'Bearer token-del-cliente' });
    });

    it('devuelve el rechazo de M8 tal cual (por ejemplo, el viaje es de otro cliente)', async () => {
      respuesta = { status: 403, cuerpo: { status: 403, detail: 'Sin permiso' } };
      const res = await http.post(`/cliente/qr/${VIAJE}`).set('Authorization', 'Bearer otro').send({ clienteId: CLIENTE }).expect(403);
      expect(res.body.detail).toBe('Sin permiso');
    });

    it('responde 503 si M8 no está disponible', async () => {
      respuesta = new DependenciaNoDisponibleError('M8 (Grupo 10)');
      const res = await http.post(`/cliente/qr/${VIAJE}`).set('Authorization', 'Bearer t').send({ clienteId: CLIENTE }).expect(503);
      expect(res.body.code).toBe('DEPENDENCY_UNAVAILABLE');
    });

    it('exige el token del cliente y datos válidos, sin llamar a M8', async () => {
      const antes = pedidos.length;
      const sinToken = await http.post(`/cliente/qr/${VIAJE}`).send({ clienteId: CLIENTE }).expect(401);
      expect(sinToken.body.code).toBe('UNAUTHENTICATED');
      await http.post('/cliente/qr/no-es-un-id').set('Authorization', 'Bearer t').send({ clienteId: CLIENTE }).expect(400);
      await http.post(`/cliente/qr/${VIAJE}`).set('Authorization', 'Bearer t').send({}).expect(400);
      expect(pedidos.length).toBe(antes);
    });
  });
});
