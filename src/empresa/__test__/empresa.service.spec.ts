import { afterEach, beforeEach, describe, expect, it, jest } from '@jest/globals';
import { Test, TestingModule } from '@nestjs/testing';
import { DataSource, FindManyOptions, ILike, QueryRunner, Repository } from 'typeorm';
import { Empresa } from '../entity/empresa.entity';
import { EmpresaService } from '../empresa.service';
import { ErroresService } from '@src/error/error.service';
import { GatewayGateway } from '@src/gateway/gateway.gateway';
import { PrecioEmpresaService } from '@src/precio/precio_empresa.service';
import { UserService } from '@src/user/user.service';
import { getRepositoryToken } from '@nestjs/typeorm';
import { mockErrores } from 'test/mock/error.mocks';
import { mockGateway } from 'test/mock/gateway.mocks';
import { createMockRepository } from 'test/mock/repo.mocks';
import { createMockDataSource, createMockQueryRunner } from 'test/mock/qR.mock';
import { EmpresaRetorno } from '../retorno/empresa.retorno';

describe('EmpresaService', () => {
  let service: EmpresaService;
  let qr: jest.Mocked<QueryRunner>;
  let findAndCount: jest.Mock<(entity: unknown, options?: FindManyOptions<Empresa>) => Promise<[Empresa[], number]>>;

  beforeEach(async () => {
    const qrMock = createMockQueryRunner<Empresa>();
    findAndCount = jest.fn();
    (qrMock.manager as unknown as { findAndCount: typeof findAndCount }).findAndCount = findAndCount;
    qr = qrMock.qr;

    const module: TestingModule = await Test.createTestingModule({
      providers: [
        EmpresaService,
        { provide: getRepositoryToken(Empresa), useValue: createMockRepository<Empresa>() },
        { provide: DataSource, useValue: createMockDataSource(qrMock.qr) },
        { provide: ErroresService, useValue: mockErrores },
        { provide: GatewayGateway, useValue: mockGateway },
        { provide: PrecioEmpresaService, useValue: {} },
        { provide: UserService, useValue: {} },
      ],
    }).compile();

    service = module.get<EmpresaService>(EmpresaService);
    jest.clearAllMocks();
  });

  afterEach(() => { jest.restoreAllMocks(); });

  it('should be defined', () => {
    expect(service).toBeDefined();
  });

  it('buscarEmpresas filtra por nombre con ILIKE parcial y excluye eliminadas', async () => {
    const empresa = {
      id: '1',
      nombre: 'Fotocopia Norte',
      telefono: '123456',
      email: 'norte@foto.com',
      deleted: false,
    } as Empresa;

    let criterio: FindManyOptions<Empresa> | undefined;
    findAndCount.mockImplementation(async (_entity, options) => {
      criterio = options;
      return [[empresa], 1];
    });

    const respuesta = await service.buscarEmpresas('foto', 10, 5, qr);

    expect(findAndCount).toHaveBeenCalledWith(Empresa, expect.anything());
    expect(criterio?.take).toBe(10);
    expect(criterio?.skip).toBe(5);
    expect(criterio?.where).toEqual({ nombre: ILike('%foto%'), deleted: false });
    expect(respuesta.total).toBe(1);
    expect(respuesta.datos).toHaveLength(1);
    expect(respuesta.datos[0]).toBeInstanceOf(EmpresaRetorno);
    expect(respuesta.datos[0]?.nombre).toBe('Fotocopia Norte');
  });

  it('getEmpresasByLibro excluye eliminadas y devuelve total numerico', async () => {
    const fila = {
      id: 'empresa-1',
      nombre: 'Fotocopia Norte',
      telefono: '1234567890',
      email: 'norte@foto.com',
      total: '2',
    };
    const queryMock = jest.fn(async (_sql: string, _params?: unknown[]) => [fila]);
    const qrConQuery = { query: queryMock } as unknown as QueryRunner;

    const respuesta = await service.getEmpresasByLibro('libro-1', 10, 5, qrConQuery);

    expect(queryMock).toHaveBeenCalledTimes(1);
    const [sql, params] = queryMock.mock.calls[0];
    expect(sql).toContain('e.deleted = false');
    expect(sql).toContain('le.deleted = false');
    expect(params).toEqual(['libro-1', 10, 5]);
    expect(respuesta.total).toBe(2);
    expect(respuesta.datos).toHaveLength(1);
    expect(respuesta.datos[0]).toBeInstanceOf(EmpresaRetorno);
    expect(respuesta.datos[0]?.nombre).toBe('Fotocopia Norte');
  });
});
