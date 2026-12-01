import { Logger, OnApplicationShutdown } from '@nestjs/common';
import { ChannelModel, ConfirmChannel, connect } from 'amqplib';
import { SobreEvento } from '../aplicacion/eventos';
import { PublicadorEventos } from '../aplicacion/puertos';

/** Exchange del contrato compartido con el Grupo 12. Se puede cambiar con RABBITMQ_EXCHANGE. */
export const EXCHANGE_EVENTOS = 'm6.events';

/** Identifica a esta implementación de M6 en las propiedades del mensaje (no va en el cuerpo). */
const APP_ID = 'm6-viajes-g05';

/**
 * Publica los eventos en RabbitMQ (RNF-10), en el exchange `m6.events` de tipo topic.
 *
 * - Usa un "canal con confirmaciones": `publicar` termina recién cuando RabbitMQ confirma que
 *   recibió el mensaje. Si no confirma, falla, y el evento queda pendiente en la bandeja de salida.
 * - Los mensajes son persistentes: sobreviven a un reinicio del broker si la cola es durable.
 * - Si la conexión se cae, se reconecta sola en el próximo intento.
 * - Con timeout: nunca se queda esperando indefinidamente (RNF-13).
 */
export class PublicadorEventosRabbitMQ implements PublicadorEventos, OnApplicationShutdown {
  private readonly logger = new Logger('RabbitMQ');
  private conexion?: ChannelModel;
  private canal?: ConfirmChannel;
  private conectando?: Promise<ConfirmChannel>;

  constructor(
    private readonly url: string,
    private readonly timeoutMs = 5000,
    private readonly exchange = EXCHANGE_EVENTOS,
  ) {}

  async publicar(evento: SobreEvento, routingKey: string): Promise<void> {
    const canal = await this.obtenerCanal();
    const contenido = Buffer.from(JSON.stringify(evento));
    const confirmado = new Promise<void>((resolver, rechazar) => {
      canal.publish(
        this.exchange,
        routingKey,
        contenido,
        {
          persistent: true,
          contentType: 'application/json',
          messageId: evento.eventId,
          correlationId: evento.correlationId,
          type: evento.eventType,
          appId: APP_ID,
          timestamp: Math.floor(Date.parse(evento.occurredAt) / 1000),
        },
        (error) => (error ? rechazar(error) : resolver()),
      );
    });
    await conTimeout(confirmado, this.timeoutMs, 'RabbitMQ no confirmó la publicación a tiempo');
  }

  /** Para /health/details: conecta si hace falta y falla si RabbitMQ no responde a tiempo. */
  async verificarConexion(): Promise<void> {
    await this.obtenerCanal();
  }

  async onApplicationShutdown(): Promise<void> {
    await this.conexion?.close().catch(() => undefined);
  }

  private obtenerCanal(): Promise<ConfirmChannel> {
    if (this.canal) return Promise.resolve(this.canal);
    this.conectando ??= this.conectar().finally(() => (this.conectando = undefined));
    return this.conectando;
  }

  private async conectar(): Promise<ConfirmChannel> {
    const conexion = await conTimeout(
      connect(this.url, { timeout: this.timeoutMs }),
      this.timeoutMs,
      'No se pudo conectar a RabbitMQ a tiempo',
    );
    const olvidar = () => {
      this.canal = undefined;
      this.conexion = undefined;
    };
    // Sin estos manejadores, un error de conexión tiraría abajo todo el proceso.
    conexion.on('error', (error) => this.logger.warn(`Error de conexión: ${String(error)}`));
    conexion.on('close', olvidar);

    const canal = await conexion.createConfirmChannel();
    canal.on('error', (error) => this.logger.warn(`Error del canal: ${String(error)}`));
    canal.on('close', olvidar);
    await canal.assertExchange(this.exchange, 'topic', { durable: true });

    this.conexion = conexion;
    this.canal = canal;
    this.logger.log(`Conectado; publicando en el exchange ${this.exchange}`);
    return canal;
  }
}

function conTimeout<T>(promesa: Promise<T>, ms: number, message: string): Promise<T> {
  let temporizador: NodeJS.Timeout;
  const limite = new Promise<never>((_, rechazar) => {
    temporizador = setTimeout(() => rechazar(new Error(message)), ms);
  });
  return Promise.race([promesa, limite]).finally(() => clearTimeout(temporizador));
}
