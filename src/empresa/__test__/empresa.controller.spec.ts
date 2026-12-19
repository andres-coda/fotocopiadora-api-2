import { afterEach, beforeEach, describe, expect, it, jest } from '@jest/globals';
import { Test, TestingModule } from '@nestjs/testing';
import { EmpresaController } from '../empresa.controller';
import { EmpresaService } from '../empresa.service';
import { UsuarioGuard } from '@src/auth/guard/user.guard';
import { SuperAdminGuard } from '@src/auth/guard/superAdmin.guard';

describe('EmpresaController', () => {
  let controller: EmpresaController;
  let getDatoCx: jest.Mock<(args: any) => Promise<{ total: number; datos: any[] }>>;
  let buscarEmpresas: jest.Mock<(busqueda: string, limite: number, offset: number, qR: any) => Promise<{ total: number; datos: any[] }>>;

  const req = { queryRunner: {} } as any;

  beforeEach(async () => {
    getDatoCx = jest.fn();
    buscarEmpresas = jest.fn();

    const module: TestingModule = await Test.createTestingModule({
      controllers: [EmpresaController],
      providers: [
        {
          provide: EmpresaService,
          useValue: { getDatoCx, buscarEmpresas },
        },
      ],
    })
      .overrideGuard(UsuarioGuard)
      .useValue({ canActivate: () => true } as any)
      .overrideGuard(SuperAdminGuard)
      .useValue({ canActivate: () => true } as any)
      .compile();

    controller = module.get<EmpresaController>(EmpresaController);
  });

  afterEach(() => { jest.restoreAllMocks(); });

  it('should be defined', () => {
    expect(controller).toBeDefined();
  });

  it('busca por nombre cuando q tiene 3 o más caracteres', async () => {
    const datos = [{ id: '1', nombre: 'Fotocopia Norte' }];
    buscarEmpresas.mockResolvedValue({ total: 1, datos });

    const respuesta = await controller.buscar('foto', undefined, undefined, req);

    expect(buscarEmpresas).toHaveBeenCalledWith('foto', 20, 0, req.queryRunner);
    expect(getDatoCx).not.toHaveBeenCalled();
    expect(respuesta).toEqual({
      total: 1,
      limite: 20,
      pagina: 1,
      datos,
      query: 'foto',
    });
  });

  it('devuelve el listado paginado cuando no hay q', async () => {
    const datos = [{ id: '1' }, { id: '2' }];
    getDatoCx.mockResolvedValue({ total: 2, datos });

    const respuesta = await controller.buscar(undefined, undefined, undefined, req);

    expect(buscarEmpresas).not.toHaveBeenCalled();
    expect(getDatoCx).toHaveBeenCalledWith(expect.objectContaining({
      limite: 20,
      offset: 0,
      qR: req.queryRunner,
    }));
    expect(respuesta).toEqual({
      total: 2,
      limite: 20,
      pagina: 1,
      datos,
      query: '',
    });
  });

  it('devuelve el listado cuando q tiene menos de 3 caracteres', async () => {
    const datos = [{ id: '1' }];
    getDatoCx.mockResolvedValue({ total: 1, datos });

    const respuesta = await controller.buscar('fo', '2', '10', req);

    expect(buscarEmpresas).not.toHaveBeenCalled();
    expect(getDatoCx).toHaveBeenCalledWith(expect.objectContaining({
      limite: 10,
      offset: 10,
      qR: req.queryRunner,
    }));
    expect(respuesta).toMatchObject({
      total: 1,
      limite: 10,
      pagina: 2,
      datos,
      query: 'fo',
    });
  });
});
