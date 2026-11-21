import { ConflictException, HttpException, HttpStatus, Injectable } from '@nestjs/common';

@Injectable()
export class ErroresService {
  public handleExceptions(error: any, customMessage: string): never {
    if (error instanceof ConflictException) {
      throw new HttpException(
        { status: HttpStatus.CONFLICT, message: customMessage, error: error.message },
        HttpStatus.CONFLICT
      );
    } else if (error instanceof HttpException) {
      throw error;
    } else {
      throw new HttpException(
        {
          status: HttpStatus.INTERNAL_SERVER_ERROR,
          message: `${customMessage}`,
          error: error?.message || error
        },
        HttpStatus.INTERNAL_SERVER_ERROR
      );
    }
  }

  /**
   * Traduce un unique violation de Postgres (SQLSTATE 23505) a un 409 con un
   * mensaje especifico por constraint.
   *
   * Se devuelve un HttpException y no un ConflictException porque
   * handleExceptions reemplaza el message de un ConflictException por el
   * mensaje generico: aca queremos que el texto especifico llegue en `message`.
   *
   * Si no es un 23505 se devuelve el error intacto, para que handleExceptions
   * siga haciendo su trabajo.
   */
  public traducirConflicto(
    error: any,
    mensajePorDefecto: string,
    mensajes: Record<string, string> = {},
  ): any {
    const driverError = error?.driverError ?? error;

    if (driverError?.code === '23505') {
      return new HttpException(
        {
          status: HttpStatus.CONFLICT,
          message: mensajes[driverError.constraint] ?? mensajePorDefecto,
          error: driverError.detail,
        },
        HttpStatus.CONFLICT,
      );
    }

    return error;
  }
}
