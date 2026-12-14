import { HttpException, HttpStatus, Injectable } from '@nestjs/common';

/**
 * Cuerpo unico de error de la API.
 *
 * - `status`: codigo HTTP real del fallo.
 * - `message`: que se estaba haciendo y donde se rompio, con el contexto del
 *   metodo de la peticion y el del primer `catch` que atrapo el error.
 * - `error`: la causa concreta, con el error de base de datos ya traducido.
 */
export interface ErrorApi {
  status: number;
  message: string;
  error?: string;
}

/** Opciones del embudo de errores. */
export interface OpcionesError {
  /**
   * Mensaje propio por nombre de constraint (`uk_email`, `uq_nombre`, ...).
   * Gana sobre el detalle generico que se pueda parsear del error de Postgres.
   */
  mensajesPorConstraint?: Record<string, string>;
  /** Status a usar cuando el error no trae uno propio. */
  statusPorDefecto?: number;
}

/** Error normalizado antes de componer la respuesta. */
interface CausaError {
  status: number;
  /** Contextos ya compuestos por este embudo (vacio si el error es ajeno). */
  contexto: string;
  /** Causa concreta: mensaje de la excepcion original o detalle de base traducido. */
  causa: string;
}

/** Codigo SQLSTATE y sus propiedades relevantes. */
interface ErrorBase {
  code?: string;
  constraint?: string;
  detail?: string;
  message?: string;
}

/** Status y mensaje por defecto de cada SQLSTATE que la API sabe explicar. */
const MENSAJES_POR_CODIGO: Record<string, { status: number; mensaje: string }> = {
  '23505': { status: HttpStatus.CONFLICT, mensaje: 'Ya existe un registro con esos datos' },
  '23503': { status: HttpStatus.CONFLICT, mensaje: 'El registro referenciado no existe o esta en uso' },
  '23502': { status: HttpStatus.BAD_REQUEST, mensaje: 'Falta completar un dato obligatorio' },
  '23514': { status: HttpStatus.BAD_REQUEST, mensaje: 'Los datos no cumplen una regla de la base de datos' },
  '22P02': { status: HttpStatus.BAD_REQUEST, mensaje: 'Alguno de los datos tiene un formato invalido' },
  '22001': { status: HttpStatus.BAD_REQUEST, mensaje: 'Un texto supera el largo permitido' },
  '42501': { status: HttpStatus.FORBIDDEN, mensaje: 'No tenes permiso para acceder a este registro' },
  'P0001': { status: HttpStatus.BAD_REQUEST, mensaje: 'La base de datos rechazo la operacion' },
  '40001': { status: HttpStatus.CONFLICT, mensaje: 'La operacion choco con otra en paralelo, volve a intentar' },
  '40P01': { status: HttpStatus.CONFLICT, mensaje: 'La operacion choco con otra en paralelo, volve a intentar' },
  '57014': { status: HttpStatus.GATEWAY_TIMEOUT, mensaje: 'La consulta tardo demasiado' },
};

/** Un SQLSTATE son exactamente cinco caracteres alfanumericos (`23505`, `P0001`). */
const SQLSTATE = /^[0-9A-Z]{5}$/;

@Injectable()
export class ErroresService {
  /**
   * Unico embudo de errores de la API: traduce el error, compone el mensaje y
   * lanza una `HttpException` con la forma `{ status, message, error }`.
   *
   * @param error error atrapado en el `catch` (excepcion de Nest, error de
   *              Postgres envuelto por TypeORM, o cualquier cosa).
   * @param contexto que se estaba haciendo en este metodo, en infinitivo.
   *                 Ej: `Error al intentar crear el pedido`.
   * @param opciones mensajes por constraint y status por defecto.
   */
  public handleExceptions(error: any, contexto: string, opciones: OpcionesError = {}): never {
    const causa = this.describir(error, opciones);
    const respuesta: ErrorApi = {
      status: causa.status,
      message: this.componer(contexto, causa.contexto),
    };

    if (causa.causa) respuesta.error = causa.causa;

    throw new HttpException(respuesta, respuesta.status);
  }

  /**
   * Compone `message` con el contexto del metodo actual y el del primer `catch`
   * que atrapo el error.
   *
   * El mensaje de un error propio ya trae sus contextos compuestos, y su ultima
   * clausula es siempre el primer `catch`. Se toma solo esa, asi el mensaje
   * nunca crece mas alla de dos clausulas por mas que la cadena de `catch` sea
   * profunda.
   */
  private componer(contexto: string, contextoPrevio: string): string {
    const nuevo = this.aTexto(contexto);
    const previo = this.ultimaClausula(contextoPrevio);

    if (!nuevo) return previo;
    if (!previo || previo === nuevo) return nuevo;
    if (previo.includes(nuevo)) return previo;
    if (nuevo.includes(previo)) return nuevo;

    return `${nuevo}; ${previo}`;
  }

  /** Ultima clausula de un mensaje compuesto (`"a; b"` -> `"b"`). */
  private ultimaClausula(mensaje: string): string {
    const partes: string[] = this.aTexto(mensaje)
      .split(';')
      .map((parte) => parte.trim())
      .filter(Boolean);

    return partes.length ? partes[partes.length - 1] : '';
  }

  /** Normaliza el error a status, contextos previos y causa concreta. */
  private describir(error: any, opciones: OpcionesError): CausaError {
    if (error instanceof HttpException) {
      const respuesta = error.getResponse();

      // Un error propio ya trae los contextos en `message` y la causa en `error`.
      if (this.esRespuestaPropia(respuesta)) {
        return {
          status: error.getStatus(),
          contexto: this.aTexto(respuesta.message),
          causa: this.aTexto(respuesta.error),
        };
      }

      // Un `HttpException` ajeno (NotFoundException, UnauthorizedException, ...)
      // aporta la causa, no el contexto: el contexto lo pone el metodo que lo atrapa.
      return {
        status: error.getStatus(),
        contexto: '',
        causa: this.aTexto(respuesta) || this.aTexto(error.message),
      };
    }

    const base = this.errorBase(error);
    if (base?.code) return this.traducirBase(base, opciones);

    return {
      status: opciones.statusPorDefecto ?? HttpStatus.INTERNAL_SERVER_ERROR,
      contexto: '',
      causa: this.aTexto(error?.message) || this.aTexto(error),
    };
  }

  /** Detecta la respuesta que arma este embudo (usa `status`, no `statusCode`). */
  private esRespuestaPropia(respuesta: string | object): respuesta is ErrorApi {
    return (
      typeof respuesta === 'object' &&
      respuesta !== null &&
      'status' in respuesta &&
      'message' in respuesta &&
      !('statusCode' in respuesta)
    );
  }

  /**
   * Extrae el error del driver de Postgres. TypeORM copia las propiedades del
   * driver sobre el `QueryFailedError`, asi que sirven las dos formas.
   */
  private errorBase(error: any): ErrorBase | undefined {
    const base: ErrorBase | undefined = error?.driverError ?? error;

    return base && typeof base.code === 'string' && SQLSTATE.test(base.code) ? base : undefined;
  }

  /** Traduce un SQLSTATE conocido a status, mensaje y causa legible. */
  private traducirBase(base: ErrorBase, opciones: OpcionesError): CausaError {
    const codigo = base.code as string;
    const especifico = base.constraint
      ? opciones.mensajesPorConstraint?.[base.constraint]
      : undefined;
    const entrada = MENSAJES_POR_CODIGO[codigo];

    if (!entrada) {
      return {
        status: opciones.statusPorDefecto ?? HttpStatus.INTERNAL_SERVER_ERROR,
        contexto: '',
        causa: this.aTexto(base.detail) || 'Error interno al comunicarse con la base de datos',
      };
    }

    return {
      status: entrada.status,
      contexto: '',
      causa: especifico ?? this.detalleBase(codigo, base, entrada.mensaje),
    };
  }

  /** Traduce el detalle tecnico de Postgres a una causa legible. */
  private detalleBase(codigo: string, base: ErrorBase, porDefecto: string): string {
    const detalle = this.aTexto(base.detail);
    const mensaje = this.aTexto(base.message);

    switch (codigo) {
      case '23505':
        return detalle || porDefecto;

      case '23503': {
        const faltante = /^Key \((.+?)\)=\((.+?)\) is not present in table "(.+?)"\.$/.exec(detalle);
        if (faltante) {
          return `La tabla ${faltante[3]} no tiene un registro con ${faltante[1]} = ${faltante[2]}`;
        }

        const enUso = /^Key \((.+?)\)=\((.+?)\) is still referenced from table "(.+?)"\.$/.exec(detalle);
        if (enUso) {
          return `El registro con ${enUso[1]} = ${enUso[2]} sigue en uso en ${enUso[3]}`;
        }

        return detalle || porDefecto;
      }

      case '23502': {
        const nulo = /null value in column "(.+?)"/.exec(detalle) ?? /null value in column "(.+?)"/.exec(mensaje);
        return nulo ? `Falta completar el campo ${nulo[1]}` : porDefecto;
      }

      case '23514':
        return base.constraint ? `Los datos no cumplen la regla ${base.constraint}` : porDefecto;

      case '22P02': {
        const formato = /invalid input syntax for type (\w+): "(.+?)"/.exec(mensaje);
        return formato
          ? `El valor "${formato[2]}" no es un ${formato[1]} valido`
          : porDefecto;
      }

      case '22001': {
        const largo = /value too long for type (.+)$/.exec(mensaje);
        return largo ? `Un texto supera el largo permitido (${largo[1].trim()})` : porDefecto;
      }

      case '42501': {
        const tabla = /table "(.+?)"/.exec(mensaje);
        return tabla ? `No tenes permiso para esta operacion sobre ${tabla[1]}` : porDefecto;
      }

      case 'P0001':
        // `RAISE EXCEPTION` de una funcion: el mensaje ya es para el usuario.
        return mensaje || porDefecto;

      default:
        return detalle || porDefecto;
    }
  }

  /** Convierte cualquier valor de error a texto plano, sin objetos ni arrays. */
  private aTexto(valor: unknown): string {
    if (valor === null || valor === undefined) return '';
    if (typeof valor === 'string') return valor.trim();
    if (typeof valor === 'number' || typeof valor === 'boolean') return String(valor);
    if (Array.isArray(valor)) {
      return valor.map((item) => this.aTexto(item)).filter(Boolean).join('. ');
    }

    if (typeof valor === 'object') {
      const objeto = valor as { message?: unknown; error?: unknown };
      const mensaje = this.aTexto(objeto.message);
      if (mensaje) return mensaje;

      const detalle = this.aTexto(objeto.error);
      if (detalle) return detalle;

      try {
        return JSON.stringify(valor);
      } catch {
        return '';
      }
    }

    return '';
  }
}
