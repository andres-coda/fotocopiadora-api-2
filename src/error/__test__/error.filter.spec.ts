import { afterAll, beforeAll, beforeEach, describe, expect, it, jest } from '@jest/globals';
import {
  ArgumentsHost,
  BadRequestException,
  Body,
  Controller,
  Get,
  HttpException,
  HttpStatus,
  INestApplication,
  Logger,
  Post,
  UnauthorizedException,
  ValidationPipe,
} from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { IsString } from 'class-validator';
import request from 'supertest';
import { ErrorApiFilter } from '../error.filter';

interface RespuestaMock {
  headersSent: boolean;
  status: jest.Mock;
  json: jest.Mock;
}

/** `ArgumentsHost` de HTTP con una respuesta de express mockeada. */
const crearHost = (): { host: ArgumentsHost; respuesta: RespuestaMock } => {
  const respuesta: RespuestaMock = {
    headersSent: false,
    status: jest.fn(),
    json: jest.fn(),
  };
  respuesta.status.mockReturnValue(respuesta);

  const host = {
    getType: () => 'http',
    switchToHttp: () => ({
      getResponse: () => respuesta,
      getRequest: () => ({ url: '/pedido' }),
    }),
  } as unknown as ArgumentsHost;

  return { host, respuesta };
};

/** Cuerpo enviado al cliente. */
const enviado = (respuesta: RespuestaMock): unknown => (respuesta.json as jest.Mock).mock.calls[0]?.[0];

describe('ErrorApiFilter', () => {
  let filter: ErrorApiFilter;

  beforeEach(() => {
    filter = new ErrorApiFilter();
    jest.spyOn(Logger.prototype, 'error').mockImplementation(() => undefined);
  });

  it('deja intacto el cuerpo que ya armo el embudo', () => {
    const { host, respuesta } = crearHost();
    const propia = new HttpException(
      { status: 409, message: 'Error al crear el usuario; Ya existe un usuario con ese email', error: 'Key (email)=(a@b.com) already exists.' },
      HttpStatus.CONFLICT,
    );

    filter.catch(propia, host);

    expect(respuesta.status).toHaveBeenCalledWith(HttpStatus.CONFLICT);
    expect(enviado(respuesta)).toEqual({
      status: 409,
      message: 'Error al crear el usuario; Ya existe un usuario con ese email',
      error: 'Key (email)=(a@b.com) already exists.',
    });
  });

  it('aplana el array de ValidationPipe a un mensaje unico', () => {
    const { host, respuesta } = crearHost();
    const validacion = new BadRequestException({
      statusCode: 400,
      message: ['Debe proporcionar telefono', 'El nombre no puede estar vacio'],
      error: 'Bad Request',
    });

    filter.catch(validacion, host);

    expect(respuesta.status).toHaveBeenCalledWith(HttpStatus.BAD_REQUEST);
    expect(enviado(respuesta)).toEqual({
      status: 400,
      message: 'Error de validacion: Debe proporcionar telefono. El nombre no puede estar vacio',
    });
  });

  it('normaliza un 401 de guard con statusCode a status', () => {
    const { host, respuesta } = crearHost();

    filter.catch(new UnauthorizedException('Token invalido'), host);

    expect(respuesta.status).toHaveBeenCalledWith(HttpStatus.UNAUTHORIZED);
    expect(enviado(respuesta)).toEqual({ status: 401, message: 'Token invalido' });
  });

  it('normaliza el 404 de una ruta inexistente', () => {
    const { host, respuesta } = crearHost();

    filter.catch(new HttpException({ statusCode: 404, message: 'Cannot GET /nada' }, HttpStatus.NOT_FOUND), host);

    expect(respuesta.status).toHaveBeenCalledWith(HttpStatus.NOT_FOUND);
    expect(enviado(respuesta)).toEqual({ status: 404, message: 'Cannot GET /nada' });
  });

  it('no filtra el detalle de un error inesperado', () => {
    const { host, respuesta } = crearHost();

    filter.catch(new Error('Cannot read properties of undefined'), host);

    expect(respuesta.status).toHaveBeenCalledWith(HttpStatus.INTERNAL_SERVER_ERROR);
    expect(enviado(respuesta)).toEqual({
      status: 500,
      message: 'Error interno del servidor',
    });
    expect(Logger.prototype.error).toHaveBeenCalled();
  });

  it('no escribe la respuesta si las cabeceras ya se enviaron', () => {
    const { host, respuesta } = crearHost();
    respuesta.headersSent = true;

    filter.catch(new BadRequestException('ya enviada'), host);

    expect(respuesta.status).not.toHaveBeenCalled();
    expect(respuesta.json).not.toHaveBeenCalled();
  });

  it('no toca contextos que no son HTTP', () => {
    const { respuesta } = crearHost();
    const hostSocket = {
      getType: () => 'ws',
      switchToHttp: () => {
        throw new Error('no deberia llamarse');
      },
    } as unknown as ArgumentsHost;

    filter.catch(new Error('boom'), hostSocket);

    expect(respuesta.status).not.toHaveBeenCalled();
    expect(respuesta.json).not.toHaveBeenCalled();
  });
});

class DtoPrueba {
  @IsString({ message: 'El nombre debe ser un texto' })
  nombre!: string;
}

@Controller('prueba')
class ControllerPrueba {
  @Post()
  crear(@Body() dto: DtoPrueba): DtoPrueba {
    return dto;
  }

  @Get('bug')
  romper(): never {
    throw new Error('se rompio de verdad');
  }
}

describe('ErrorApiFilter en una app Nest real', () => {
  let app: INestApplication;

  beforeAll(async () => {
    jest.spyOn(Logger.prototype, 'error').mockImplementation(() => undefined);

    const modulo = await Test.createTestingModule({ controllers: [ControllerPrueba] }).compile();
    app = modulo.createNestApplication();
    app.useGlobalPipes(new ValidationPipe({ whitelist: true }));
    app.useGlobalFilters(new ErrorApiFilter());
    await app.init();
  });

  afterAll(async () => {
    await app.close();
  });

  it('responde el contrato ante un error de validacion', async () => {
    const respuesta = await request(app.getHttpServer()).post('/prueba').send({});

    expect(respuesta.status).toBe(HttpStatus.BAD_REQUEST);
    expect(respuesta.body).toEqual({
      status: 400,
      message: 'Error de validacion: El nombre debe ser un texto',
    });
  });

  it('responde el contrato ante un error inesperado', async () => {
    const respuesta = await request(app.getHttpServer()).get('/prueba/bug');

    expect(respuesta.status).toBe(HttpStatus.INTERNAL_SERVER_ERROR);
    expect(respuesta.body).toEqual({
      status: 500,
      message: 'Error interno del servidor',
    });
  });
});
