import { Body, Controller, Delete, Get, HttpCode, NotFoundException, Param, Post, Query, Request, UseGuards } from '@nestjs/common';
import { UsuarioGuard } from '@src/auth/guard/user.guard';
import { SuperAdminGuard } from '@src/auth/guard/superAdmin.guard';
import { Role } from '@src/auth/rol/rol.enum';
import type { RequestWithUser } from '@src/auth/dto/RequestWhitUser.interface';
import { BaseController } from '@src/base/base.controller';
import { Entidad } from '@src/gateway/dto/gatewayDto.dto';
import { Empresa } from './entity/empresa.entity';
import { DtoEmpresaCrear, DtoEmpresaEditar } from './dto/empresa.dto';
import { EmpresaService } from './empresa.service';
import { EMPRESA_RELATIONS, EMPRESA_SELECTED } from './default/empresa.relacion';
import { EmpresaRetorno } from './retorno/empresa.retorno';
import { Configuracion } from '@src/configuracion/entity/configuracion.entity';
import { User } from '@src/user/entity/user.entity';
import { RetornoGenericoControllerGet } from '@src/interface/general.interface';
import { parsearPaginado } from '@src/utils/paginado';

@Controller('empresa')
@UseGuards(UsuarioGuard)
export class EmpresaController extends BaseController<typeof Entidad.EMPRESA, Empresa, DtoEmpresaCrear, DtoEmpresaEditar, EmpresaService> {
  constructor(
    protected readonly empresaService: EmpresaService,
  ) {
    super(empresaService, Entidad.EMPRESA, 'empresa', [EMPRESA_RELATIONS], 'nombre', EMPRESA_SELECTED, undefined, EMPRESA_SELECTED)
  }

  /**
   * Listado y búsqueda paginada de fotocopiadoras.
   * Con `q` de 3+ caracteres filtra por nombre con ILIKE parcial.
   * Sin `q` o con menos de 3 caracteres devuelve el listado completo.
   */
  @Get()
  @HttpCode(200)
  async buscar(
    @Query('q') busqueda: string | undefined,
    @Query('pagina') paginaQuery: string | undefined,
    @Query('limite') limiteQuery: string | undefined,
    @Request() req: RequestWithUser,
  ): Promise<RetornoGenericoControllerGet<EmpresaRetorno>> {
    const { pagina, limite, offset } = parsearPaginado(paginaQuery, limiteQuery);

    if (!busqueda || busqueda.length < 3) {
      const datoRetorno = await this.baseService.getDatoCx({
        entidadError: this.entidadError,
        relaciones: this.relacionesGenerales ?? this.relaciones,
        selected: this.selectedGeneral ?? this.selected,
        orden: this.orden,
        limite,
        offset,
        qR: req.queryRunner,
      });

      return {
        total: datoRetorno.total,
        limite,
        pagina,
        datos: datoRetorno.datos,
        query: busqueda ?? '',
      };
    }

    const retorno = await this.empresaService.buscarEmpresas(
      busqueda,
      limite,
      offset,
      req.queryRunner,
    );

    return {
      total: retorno.total,
      limite,
      pagina,
      datos: retorno.datos,
      query: busqueda,
    };
  }

  /**
   * Vista de la empresa del usuario autenticado.
   * Se declara antes del GET ':id' heredado del BaseController para que la
   * ruta fija no sea capturada por el parametro.
   * La empresa se resuelve desde el token: el cliente nunca elige el id.
   * Devuelve el mismo shape que GET /empresa/:id (vw_empresa_completa).
   */
  @Get('mia')
  @HttpCode(200)
  async getEmpresaMia(@Request() req: RequestWithUser): Promise<EmpresaRetorno> {
    const idEmpresa: string | null | undefined = req.user?.idEmpresa;
    if (!idEmpresa) throw new NotFoundException('El usuario no tiene una fotocopiadora asociada');

    return await this.empresaService.getDatoByIdCx({ id: idEmpresa, qR: req.queryRunner });
  }


  @UseGuards(SuperAdminGuard)
  @Get('libro')
  @HttpCode(200)
  async getEmpresaByLibro(
    @Query('q') idLibro: string | undefined,
    @Query('limite') limiteQuery: string | undefined,
    @Query('pagina') paginaQuery: string | undefined,
    @Request() req: RequestWithUser
  ): Promise<RetornoGenericoControllerGet<EmpresaRetorno>> {
    if (!idLibro) throw new NotFoundException('Falta el id del libro')
    const { pagina, limite, offset } = parsearPaginado(paginaQuery, limiteQuery);

    const datoRetorno = await this.empresaService.getEmpresasByLibro(idLibro, limite, offset, req.queryRunner);
    return {
        total: datoRetorno.total,
        limite,
        pagina,
        datos: datoRetorno.datos,
        query: idLibro ?? '',
      }
  }

  /**
   * Crear empresa exige rol super_admin.
   * Se sobreescribe la ruta del BaseController solo para agregar el guard;
   * el resto del comportamiento lo resuelve la implementacion base.
   */
  @Post()
  @UseGuards(SuperAdminGuard)
  async createDato(
    @Body() datos: DtoEmpresaCrear,
    @Request() req: RequestWithUser,
  ): Promise<EmpresaRetorno> {
    return super.createDato(datos, req);
  }

  /**
   * Eliminar (soft delete) una empresa exige rol super_admin.
   * Se sobreescribe la ruta del BaseController para agregar el guard.
   */
  @Delete(':id')
  @UseGuards(SuperAdminGuard)
  async softDeleteConstante(
    @Param('id') id: string,
    @Request() req: RequestWithUser,
  ): Promise<boolean> {
    return super.softDeleteConstante(id, req);
  }
}
