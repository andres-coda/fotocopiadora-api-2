import { beforeEach, describe, expect, it } from '@jest/globals';
import { ConflictException, HttpException, HttpStatus, NotFoundException } from '@nestjs/common';
import { QueryFailedError } from 'typeorm';
import { ErroresService, ErrorApi } from '../error.service';

/** Atrapa la `HttpException` que lanza el embudo. */
const capturar = (fn: () => void): HttpException => {
  try {
    fn();
  } catch (error) {
    return error as HttpException;
  }
  throw new Error('handleExceptions no lanzo ninguna excepcion');
};

/** Cuerpo de la respuesta, ya normalizado al contrato de la API. */
const cuerpo = (excepcion: HttpException): ErrorApi => excepcion.getResponse() as ErrorApi;

/** Envuelve un error de driver como lo hace TypeORM. */
const queryFailed = (driver: Record<string, unknown>): QueryFailedError =>
  new QueryFailedError('insert into tabla ...', [], driver as any);

describe('ErroresService.handleExceptions', () => {
  let service: ErroresService;

  beforeEach(() => {
    service = new ErroresService();
  });

  describe('composicion del mensaje', () => {
    it('usa el contexto del metodo y la causa cuando el error no trae contexto', () => {
      const excepcion = capturar(() =>
        service.handleExceptions(new Error('generic'), 'Error al intentar crear el pedido'),
      );
      const respuesta = cuerpo(excepcion);

      expect(excepcion.getStatus()).toBe(HttpStatus.INTERNAL_SERVER_ERROR);
      expect(respuesta.status).toBe(HttpStatus.INTERNAL_SERVER_ERROR);
      expect(respuesta.message).toBe('Error al intentar crear el pedido');
      expect(respuesta.error).toBe('generic');
    });

    it('antepone el contexto del metodo al primer catch de un error ya compuesto', () => {
      const interno = capturar(() =>
        service.handleExceptions(new NotFoundException('No se encontro el libro'), 'Error al intentar leer el libro de id 42'),
      );

      const externo = capturar(() =>
        service.handleExceptions(interno, 'Error al intentar crear el pedido'),
      );
      const respuesta = cuerpo(externo);

      expect(respuesta.status).toBe(HttpStatus.NOT_FOUND);
      expect(respuesta.message).toBe(
        'Error al intentar crear el pedido; Error al intentar leer el libro de id 42',
      );
      expect(respuesta.error).toBe('No se encontro el libro');
    });

    it('no crece mas de dos clausulas por mas que la cadena de catch sea profunda', () => {
      const nivel1 = capturar(() =>
        service.handleExceptions(new Error('fallo la consulta'), 'Error al leer el dato de libro'),
      );
      const nivel2 = capturar(() => service.handleExceptions(nivel1, 'Error al buscar el libro por id'));
      const nivel3 = capturar(() => service.handleExceptions(nivel2, 'Error al intentar crear el pedido'));

      const respuesta = cuerpo(nivel3);

      expect(respuesta.message).toBe(
        'Error al intentar crear el pedido; Error al leer el dato de libro',
      );
      expect(respuesta.message.split(';')).toHaveLength(2);
      expect(respuesta.error).toBe('fallo la consulta');
    });

    it('no duplica el contexto cuando ya esta en el mensaje', () => {
      const interno = capturar(() =>
        service.handleExceptions(new Error('boom'), 'Error al intentar crear el pedido'),
      );

      const externo = capturar(() =>
        service.handleExceptions(interno, 'Error al intentar crear el pedido'),
      );

      expect(cuerpo(externo).message).toBe('Error al intentar crear el pedido');
    });

    it('mantiene el contexto aunque no haya causa', () => {
      const excepcion = capturar(() => service.handleExceptions(null, 'Error al leer la empresa'));
      const respuesta = cuerpo(excepcion);

      expect(excepcion.getStatus()).toBe(HttpStatus.INTERNAL_SERVER_ERROR);
      expect(respuesta.message).toBe('Error al leer la empresa');
      expect(respuesta.error).toBeUndefined();
    });
  });

  describe('excepciones de Nest', () => {
    it('conserva el status de un ConflictException y mueve su mensaje a error', () => {
      const excepcion = capturar(() =>
        service.handleExceptions(new ConflictException('conflict'), 'Error al crear el usuario'),
      );
      const respuesta = cuerpo(excepcion);

      expect(excepcion.getStatus()).toBe(HttpStatus.CONFLICT);
      expect(respuesta.status).toBe(HttpStatus.CONFLICT);
      expect(respuesta.message).toBe('Error al crear el usuario');
      expect(respuesta.error).toBe('conflict');
    });

    it('conserva el status de un HttpException ajeno', () => {
      const excepcion = capturar(() =>
        service.handleExceptions(
          new HttpException('boom', HttpStatus.BAD_REQUEST),
          'Error al leer el dato',
        ),
      );

      expect(excepcion.getStatus()).toBe(HttpStatus.BAD_REQUEST);
      expect(cuerpo(excepcion).message).toBe('Error al leer el dato');
      expect(cuerpo(excepcion).error).toBe('boom');
    });

    it('aplana un mensaje en array (validacion) a un texto unico', () => {
      const excepcion = capturar(() =>
        service.handleExceptions(
          new HttpException({ message: ['nombre vacio', 'email invalido'] }, HttpStatus.BAD_REQUEST),
          'Error al crear el cliente',
        ),
      );

      expect(cuerpo(excepcion).error).toBe('nombre vacio. email invalido');
    });
  });

  describe('traduccion de errores de base de datos', () => {
    it('traduce 23505 con el mensaje del constraint', () => {
      const error = queryFailed({
        code: '23505',
        constraint: 'uk_email',
        detail: 'Key (email)=(a@b.com) already exists.',
        message: 'duplicate key value violates unique constraint "uk_email"',
      });

      const excepcion = capturar(() =>
        service.handleExceptions(error, 'Error al intentar crear el dato ana en usuario', {
          mensajesPorConstraint: { uk_email: 'Ya existe un usuario con ese email' },
        }),
      );
      const respuesta = cuerpo(excepcion);

      expect(respuesta.status).toBe(HttpStatus.CONFLICT);
      expect(respuesta.message).toBe('Error al intentar crear el dato ana en usuario');
      expect(respuesta.error).toBe('Ya existe un usuario con ese email');
    });

    it('cae al detalle de Postgres cuando el constraint no esta en el mapa', () => {
      const error = queryFailed({
        code: '23505',
        constraint: 'uq_otra_cosa',
        detail: 'Key (otra)=(x) already exists.',
      });

      const respuesta = cuerpo(capturar(() => service.handleExceptions(error, 'Error al crear el dato')));

      expect(respuesta.status).toBe(HttpStatus.CONFLICT);
      expect(respuesta.error).toBe('Key (otra)=(x) already exists.');
    });

    it('traduce 23503 de referencia inexistente', () => {
      const error = queryFailed({
        code: '23503',
        detail: 'Key (id_libro)=(5) is not present in table "libro".',
        message: 'insert or update on table "pedido_item" violates foreign key constraint',
      });

      const respuesta = cuerpo(
        capturar(() => service.handleExceptions(error, 'Error al intentar crear el pedido')),
      );

      expect(respuesta.status).toBe(HttpStatus.CONFLICT);
      expect(respuesta.error).toBe('La tabla libro no tiene un registro con id_libro = 5');
    });

    it('traduce 23503 de registro todavia referenciado', () => {
      const error = queryFailed({
        code: '23503',
        detail: 'Key (id)=(7) is still referenced from table "pedido".',
      });

      const respuesta = cuerpo(
        capturar(() => service.handleExceptions(error, 'Error al intentar eliminar el libro')),
      );

      expect(respuesta.error).toBe('El registro con id = 7 sigue en uso en pedido');
    });

    it('traduce 23502 a un campo obligatorio faltante', () => {
      const error = queryFailed({
        code: '23502',
        detail: 'null value in column "nombre" of relation "usuario" violates not-null constraint',
        message: 'null value in column "nombre" of relation "usuario" violates not-null constraint',
      });

      const respuesta = cuerpo(
        capturar(() => service.handleExceptions(error, 'Error al intentar crear el usuario')),
      );

      expect(respuesta.status).toBe(HttpStatus.BAD_REQUEST);
      expect(respuesta.error).toBe('Falta completar el campo nombre');
    });

    it('traduce 23514 a la regla de la base', () => {
      const error = queryFailed({
        code: '23514',
        constraint: 'chk_importe_positivo',
        detail: 'new row for relation "pedido" violates check constraint "chk_importe_positivo"',
      });

      const respuesta = cuerpo(
        capturar(() => service.handleExceptions(error, 'Error al intentar crear el pedido')),
      );

      expect(respuesta.status).toBe(HttpStatus.BAD_REQUEST);
      expect(respuesta.error).toBe('Los datos no cumplen la regla chk_importe_positivo');
    });

    it('traduce 22P02 de un id con formato invalido', () => {
      const error = queryFailed({
        code: '22P02',
        message: 'invalid input syntax for type uuid: "abc"',
      });

      const respuesta = cuerpo(
        capturar(() => service.handleExceptions(error, 'Error al intentar leer el libro de id abc')),
      );

      expect(respuesta.status).toBe(HttpStatus.BAD_REQUEST);
      expect(respuesta.error).toBe('El valor "abc" no es un uuid valido');
    });

    it('traduce 22001 de texto demasiado largo', () => {
      const error = queryFailed({
        code: '22001',
        message: 'value too long for type character varying(50)',
      });

      const respuesta = cuerpo(
        capturar(() => service.handleExceptions(error, 'Error al intentar crear el libro')),
      );

      expect(respuesta.status).toBe(HttpStatus.BAD_REQUEST);
      expect(respuesta.error).toBe('Un texto supera el largo permitido (character varying(50))');
    });

    it('traduce 42501 del RLS a un 403', () => {
      const error = queryFailed({
        code: '42501',
        message: 'new row violates row-level security policy for table "usuario"',
      });

      const respuesta = cuerpo(
        capturar(() => service.handleExceptions(error, 'Error al intentar crear el usuario')),
      );

      expect(respuesta.status).toBe(HttpStatus.FORBIDDEN);
      expect(respuesta.error).toBe('No tenes permiso para esta operacion sobre usuario');
    });

    it('traduce P0001 con el mensaje del RAISE de la funcion', () => {
      const error = queryFailed({
        code: 'P0001',
        message: 'Credenciales invalidas',
      });

      const respuesta = cuerpo(
        capturar(() => service.handleExceptions(error, 'Error al intentar iniciar sesion')),
      );

      expect(respuesta.status).toBe(HttpStatus.BAD_REQUEST);
      expect(respuesta.error).toBe('Credenciales invalidas');
    });

    it('deja un 500 sin detalle tecnico cuando el SQLSTATE es desconocido y no hay detalle', () => {
      const error = queryFailed({ code: 'XX000', message: 'cache lookup failed' });

      const respuesta = cuerpo(
        capturar(() => service.handleExceptions(error, 'Error al intentar leer el pedido')),
      );

      expect(respuesta.status).toBe(HttpStatus.INTERNAL_SERVER_ERROR);
      expect(respuesta.error).toBe('Error interno al comunicarse con la base de datos');
    });

    it('respeta statusPorDefecto para errores sin codigo', () => {
      const respuesta = cuerpo(
        capturar(() =>
          service.handleExceptions(new Error('boom'), 'Error al leer', { statusPorDefecto: 502 }),
        ),
      );

      expect(respuesta.status).toBe(HttpStatus.BAD_GATEWAY);
    });
  });
});
