import {
  ArgumentsHost,
  Catch,
  ExceptionFilter,
  HttpException,
  HttpStatus,
  Logger,
} from '@nestjs/common';
import { Response } from 'express';
import { ErrorApi } from './error.service';

/**
 * Normaliza al contrato `{ status, message, error }` toda excepcion que no paso
 * por `ErroresService`: `ValidationPipe`, guards, rutas inexistentes y errores
 * no atrapados por ningun servicio.
 *
 * El embudo marca sus respuestas con la clave `status`; Nest marca con
 * `statusCode`. Esa diferencia es la que permite distinguir un cuerpo ya armado
 * de uno que hay que normalizar, sin volver a envolverlo.
 */
@Catch()
export class ErrorApiFilter implements ExceptionFilter {
  private readonly logger = new Logger(ErrorApiFilter.name);

  catch(exception: unknown, host: ArgumentsHost): void {
    // Sockets y demas contextos no hablan HTTP: no hay respuesta que escribir.
    if (host.getType() !== 'http') {
      this.logger.error(
        'Excepcion fuera del contexto HTTP',
        exception instanceof Error ? exception.stack : String(exception),
      );
      return;
    }

    const respuesta = host.switchToHttp().getResponse<Response>();
    const cuerpo = this.normalizar(exception);

    if (cuerpo.status >= HttpStatus.INTERNAL_SERVER_ERROR) {
      this.logger.error(
        `${cuerpo.status} ${cuerpo.message}`,
        exception instanceof Error ? exception.stack : String(exception),
      );
    }

    if (respuesta.headersSent) return;

    respuesta.status(cuerpo.status).json(cuerpo);
  }

  /** Arma el cuerpo del contrato a partir de la excepcion atrapada. */
  private normalizar(exception: unknown): ErrorApi {
    if (exception instanceof HttpException) {
      const status = exception.getStatus();
      const respuesta = exception.getResponse();

      // El embudo ya armo el cuerpo: no se reescribe.
      if (this.esPropia(respuesta)) return respuesta;

      return { status, message: this.mensajeDe(respuesta, exception.message) };
    }

    // Un error que no es `HttpException` es un bug: el detalle va al log, no al cliente.
    return {
      status: HttpStatus.INTERNAL_SERVER_ERROR,
      message: 'Error interno del servidor',
    };
  }

  /** Cuerpo que ya respeta el contrato (usa `status`, no `statusCode`). */
  private esPropia(respuesta: string | object): respuesta is ErrorApi {
    return (
      typeof respuesta === 'object' &&
      respuesta !== null &&
      'status' in respuesta &&
      'message' in respuesta &&
      !('statusCode' in respuesta)
    );
  }

  /** Mensaje legible, aplanando el array de errores de validacion a un texto. */
  private mensajeDe(respuesta: string | object, porDefecto: string): string {
    if (typeof respuesta === 'string') return respuesta;

    const crudo = (respuesta as { message?: unknown }).message;

    if (Array.isArray(crudo)) {
      const detalle = crudo
        .map((item) => String(item).trim())
        .filter(Boolean)
        .join('. ');

      return detalle ? `Error de validacion: ${detalle}` : porDefecto;
    }

    return typeof crudo === 'string' && crudo.trim() ? crudo.trim() : porDefecto;
  }
}
