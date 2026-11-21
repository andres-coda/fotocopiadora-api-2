import { afterEach, beforeEach, describe, expect, it } from '@jest/globals';
import { ConflictException, HttpException, HttpStatus } from '@nestjs/common';
import { QueryFailedError } from 'typeorm';
import { ErroresService } from '../error.service';

describe('ErroresService', () => {
  let service: ErroresService;

  beforeEach(() => {
    service = new ErroresService();
  });

  afterEach(() => {
    jest.restoreAllMocks();
  });

  it('debería mapear ConflictException a HttpException 409', () => {
    const error = new ConflictException('conflict');

    expect(() => service.handleExceptions(error, 'msg')).toThrow(HttpException);
    try {
      service.handleExceptions(error, 'msg');
    } catch (e) {
      expect((e as HttpException).getStatus()).toBe(HttpStatus.CONFLICT);
    }
  });

  it('debería relanzar HttpException sin modificar', () => {
    const error = new HttpException('boom', HttpStatus.BAD_REQUEST);

    expect(() => service.handleExceptions(error, 'msg')).toThrow(error);
  });

  it('debería mapear error genérico a HttpException 500', () => {
    const error = new Error('generic');

    try {
      service.handleExceptions(error, 'msg');
    } catch (e) {
      expect((e as HttpException).getStatus()).toBe(HttpStatus.INTERNAL_SERVER_ERROR);
      expect((e as HttpException).message).toContain('msg');
    }
  });

  it('debería manejar error sin message (fallback)', () => {
    try {
      service.handleExceptions(null, 'msg');
    } catch (e) {
      expect((e as HttpException).getStatus()).toBe(HttpStatus.INTERNAL_SERVER_ERROR);
    }
  });
});

describe('ErroresService.traducirConflicto', () => {
  let service: ErroresService;

  beforeEach(() => {
    service = new ErroresService();
  });

  it('traduce un QueryFailedError 23505 con constraint conocido a 409 con mensaje especifico', () => {
    const driver = Object.assign(new Error('duplicate key value violates unique constraint'), {
      code: '23505',
      constraint: 'uk_email',
      detail: 'Key (email)=(a@b.com) already exists.',
    });
    const error = new QueryFailedError('insert into usuario ...', [], driver as any);

    const resultado = service.traducirConflicto(error, 'mensaje por defecto', {
      uk_email: 'Ya existe un usuario con ese email',
    });

    // Es un HttpException y NO un ConflictException: handleExceptions reemplaza
    // el message de un ConflictException por el mensaje generico.
    expect(resultado).toBeInstanceOf(HttpException);
    expect(resultado).not.toBeInstanceOf(ConflictException);
    expect(resultado.getStatus()).toBe(HttpStatus.CONFLICT);

    const respuesta = resultado.getResponse() as { status: number; message: string; error?: string };
    expect(respuesta.message).toBe('Ya existe un usuario con ese email');
    expect(respuesta.error).toBe('Key (email)=(a@b.com) already exists.');
  });

  it('cae en mensajePorDefecto cuando el constraint no esta en el mapa', () => {
    const driver = Object.assign(new Error('duplicate key value violates unique constraint'), {
      code: '23505',
      constraint: 'uq_otra_cosa',
      detail: 'Key (otra)=(x) already exists.',
    });
    const error = new QueryFailedError('insert into usuario ...', [], driver as any);

    const resultado = service.traducirConflicto(error, 'mensaje por defecto', {
      uk_email: 'Ya existe un usuario con ese email',
    });

    expect(resultado).toBeInstanceOf(HttpException);
    expect(resultado.getStatus()).toBe(HttpStatus.CONFLICT);

    const respuesta = resultado.getResponse() as { status: number; message: string; error?: string };
    expect(respuesta.message).toBe('mensaje por defecto');
  });

  it('devuelve el mismo objeto cuando el error no es 23505', () => {
    const error = new Error('boom');

    const resultado = service.traducirConflicto(error, 'mensaje por defecto', {});

    expect(resultado).toBe(error);
  });

  it('devuelve intacto un QueryFailedError cuyo codigo no es 23505', () => {
    const driver = Object.assign(new Error('permission denied'), {
      code: '42501',
      constraint: undefined,
      detail: undefined,
    });
    const error = new QueryFailedError('insert into usuario ...', [], driver as any);

    const resultado = service.traducirConflicto(error, 'mensaje por defecto', {
      uk_email: 'Ya existe un usuario con ese email',
    });

    expect(resultado).toBe(error);
  });

  it('traduce un error crudo de pg sin envolver', () => {
    const error = {
      code: '23505',
      constraint: 'uq_nombre',
      detail: 'Key (nombre, id_empresa)=(ana, 1) already exists.',
    };

    const resultado = service.traducirConflicto(error, 'mensaje por defecto', {
      uq_nombre: 'Ya existe un usuario con ese nombre en tu empresa',
    });

    expect(resultado).toBeInstanceOf(HttpException);
    expect(resultado).not.toBeInstanceOf(ConflictException);
    expect(resultado.getStatus()).toBe(HttpStatus.CONFLICT);

    const respuesta = resultado.getResponse() as { status: number; message: string; error?: string };
    expect(respuesta.message).toBe('Ya existe un usuario con ese nombre en tu empresa');
    expect(respuesta.error).toBe('Key (nombre, id_empresa)=(ana, 1) already exists.');
  });
});
