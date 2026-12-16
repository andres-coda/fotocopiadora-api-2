import { afterEach, beforeEach, describe, expect, it, jest } from '@jest/globals';
import { BadRequestException, ForbiddenException, HttpException, NotFoundException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { JwtService } from '@nestjs/jwt';
import { Test, TestingModule } from '@nestjs/testing';
import { DataSource, QueryRunner } from 'typeorm';
import { MailService } from '../../mail/mail.service';
import { AuthService } from '../auth.service';

describe('AuthService - recuperación de contraseña', () => {
  let service: AuthService;
  let dataSource: { query: ReturnType<typeof jest.fn> };
  let mailService: { sendPasswordResetCode: ReturnType<typeof jest.fn> };
  let qR: { query: ReturnType<typeof jest.fn> };

  beforeEach(async () => {
    dataSource = { query: jest.fn() };
    mailService = { sendPasswordResetCode: jest.fn() };
    qR = { query: jest.fn() };

    const module: TestingModule = await Test.createTestingModule({
      providers: [
        AuthService,
        { provide: DataSource, useValue: dataSource },
        { provide: JwtService, useValue: { sign: jest.fn(), verify: jest.fn() } },
        { provide: ConfigService, useValue: { get: jest.fn(() => 'test-secret') } },
        { provide: MailService, useValue: mailService },
      ],
    }).compile();

    service = module.get<AuthService>(AuthService);
    jest.clearAllMocks();
  });

  afterEach(() => { jest.restoreAllMocks(); });

  it('envía el código cuando el usuario existe y está activo', async () => {
    qR.query.mockResolvedValue([
      { estado: 'ok', id_usuario: 'u1', nombre: 'Ana', email: 'ana@test.com' },
    ]);

    const result = await service.forgotPassword('ana@test.com', qR as unknown as QueryRunner);

    expect(result.message).toContain('Te enviamos');
    expect(mailService.sendPasswordResetCode).toHaveBeenCalledTimes(1);

    const llamada = mailService.sendPasswordResetCode.mock.calls[0][0] as {
      to: string;
      nombre: string;
      codigo: string;
    };
    expect(llamada.to).toBe('ana@test.com');
    expect(llamada.nombre).toBe('Ana');
    expect(llamada.codigo).toMatch(/^\d{6}$/);
  });

  it('rechaza un usuario dado de baja', async () => {
    qR.query.mockResolvedValue([
      { estado: 'baja', id_usuario: null, nombre: null, email: null },
    ]);

    await expect(
      service.forgotPassword('baja@test.com', qR as unknown as QueryRunner),
    ).rejects.toBeInstanceOf(ForbiddenException);
    expect(mailService.sendPasswordResetCode).not.toHaveBeenCalled();
  });

  it('rechaza un email inexistente', async () => {
    qR.query.mockResolvedValue([
      { estado: 'no_existe', id_usuario: null, nombre: null, email: null },
    ]);

    await expect(
      service.forgotPassword('nadie@test.com', qR as unknown as QueryRunner),
    ).rejects.toBeInstanceOf(NotFoundException);
  });

  it('rechaza un segundo pedido dentro del cooldown', async () => {
    qR.query.mockResolvedValue([
      { estado: 'cooldown', id_usuario: null, nombre: null, email: null },
    ]);

    await expect(
      service.forgotPassword('ana@test.com', qR as unknown as QueryRunner),
    ).rejects.toBeInstanceOf(HttpException);
  });

  it('confirma el cambio cuando el código es válido', async () => {
    dataSource.query.mockResolvedValue([{ ok: true }]);

    const result = await service.resetPassword('ana@test.com', '123456', 'nueva-clave');

    expect(result.message).toContain('Contraseña actualizada');
  });

  it('rechaza un código inválido', async () => {
    dataSource.query.mockResolvedValue([{ ok: false }]);

    await expect(
      service.resetPassword('ana@test.com', '000000', 'nueva-clave'),
    ).rejects.toBeInstanceOf(BadRequestException);
  });
});
