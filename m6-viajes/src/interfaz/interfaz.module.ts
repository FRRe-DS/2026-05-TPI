import { Logger, Module } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { JwtService } from '@nestjs/jwt';
import { EMISOR_TOKENS_PRUEBA, InterfazController, PEDIDOR_QR } from './interfaz.controller';
import { PedidorQr, pedidorQrDesdeEntorno } from './qr-m8';
import { EmisorTokensDePrueba, TokensDePruebaKeycloak, TokensDePruebaSecreto } from './tokens-de-prueba';

/**
 * Interfaz del cliente en `/cliente`. Si INTERFAZ_PRUEBAS=true, también los tokens de su panel de
 * pruebas, y si VALIDADOR_QR=m8, el pedido del QR real a M8.
 */
@Module({
  controllers: [InterfazController],
  providers: [
    {
      provide: EMISOR_TOKENS_PRUEBA,
      inject: [ConfigService, JwtService],
      useFactory: (config: ConfigService, jwt: JwtService): EmisorTokensDePrueba | null => {
        if (config.get('INTERFAZ_PRUEBAS') !== 'true') return null;
        new Logger('Interfaz').warn(
          'INTERFAZ_PRUEBAS=true: /cliente/tokens entrega tokens de cualquier rol. Usar sólo en desarrollo.',
        );
        const emisor = config.get<string>('JWT_EMISOR')?.replace(/\/+$/, '') || undefined;
        if (config.get('AUTENTICACION', 'secreto') === 'keycloak') {
          return new TokensDePruebaKeycloak(emisor as string, 10_000, config.get<string>('KEYCLOAK_CLAVE') || undefined);
        }
        return new TokensDePruebaSecreto(jwt, emisor, config.get<string>('JWT_AUDIENCIA') || undefined);
      },
    },
    {
      provide: PEDIDOR_QR,
      inject: [ConfigService],
      useFactory: (config: ConfigService): PedidorQr | null => pedidorQrDesdeEntorno((nombre) => config.get<string>(nombre)),
    },
  ],
})
export class InterfazModule {}
