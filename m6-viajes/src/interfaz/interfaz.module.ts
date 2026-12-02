import { Logger, Module } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { JwtService } from '@nestjs/jwt';
import { EMISOR_TOKENS_PRUEBA, InterfazController } from './interfaz.controller';
import { EmisorTokensDePrueba, TokensDePruebaKeycloak, TokensDePruebaSecreto } from './tokens-de-prueba';

/** Interfaz del cliente en `/cliente` y, si INTERFAZ_PRUEBAS=true, los tokens de su panel de pruebas. */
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
  ],
})
export class InterfazModule {}
