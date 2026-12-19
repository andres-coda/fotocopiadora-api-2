import { Injectable, NotFoundException } from '@nestjs/common';
import { BaseService } from '@src/base/base.service';
import { Entidad } from '@src/gateway/dto/gatewayDto.dto';
import { Empresa } from './entity/empresa.entity';
import { DtoEmpresaCrear, DtoEmpresaEditar } from './dto/empresa.dto';
import { InjectDataSource, InjectRepository } from '@nestjs/typeorm';
import { DataSource, FindManyOptions, ILike, QueryRunner, Repository } from 'typeorm';
import { ErroresService } from '@src/error/error.service';
import { GatewayGateway } from '@src/gateway/gateway.gateway';
import { GetGenericoByIdProp, RetornoGenericoServiceGet } from '@src/interface/general.interface';
import { EMPRESA_RELATIONS, EMPRESA_SELECTED } from './default/empresa.relacion';
import { CreateProp, EditarProp, UpdateRetorno } from '@src/base/interface/base.interface';
import { PrecioEmpresaService } from '@src/precio/precio_empresa.service';
import { PRECIO_DEFAULT } from '@src/precio/default/precio.default';
import { EmpresaRetorno } from './retorno/empresa.retorno';
import { ConfiguracionEmpresaMia } from './retorno/empresaMia.retorno';
import { ConfiguracionRetorno } from '@src/configuracion/retorno/configuracion.retorno';
import { toRespuestaEmpresa } from './util/toRespuestaEmpresa';
import { EmpresaByLibroRetornoProps } from './dto/empresa.interface';
import { insertarLibroLocalDefault } from '@src/dataBase/seed.libros';
import { UserService } from '@src/user/user.service';
import { Role } from '@src/auth/rol/rol.enum';

@Injectable()
export class EmpresaService extends BaseService<typeof Entidad.EMPRESA, Empresa, DtoEmpresaCrear, DtoEmpresaEditar> {
  constructor(
    @InjectRepository(Empresa) private readonly empresaRepository: Repository<Empresa>,
    @InjectDataSource() protected readonly dataSource: DataSource,
    protected readonly erroresService: ErroresService,
    protected readonly gatewayGateway: GatewayGateway,
    private readonly precioService: PrecioEmpresaService,
    private readonly usuarioService: UserService,

  ) {
    super(empresaRepository, dataSource, erroresService, gatewayGateway)
  }

  /**
   * Búsqueda paginada por nombre (ILIKE parcial).
   */
  async buscarEmpresas(
    busqueda: string,
    limite = 20,
    offset = 0,
    qR: QueryRunner,
  ): Promise<RetornoGenericoServiceGet<EmpresaRetorno>> {
    try {

      const criterio: FindManyOptions<Empresa> = this.crearCriterio<FindManyOptions>({
        relaciones: [EMPRESA_RELATIONS],
        selected: EMPRESA_SELECTED,
        where: { nombre: ILike(`%${busqueda}%`), deleted: false },
        limite,
        offset
      });

      const [datos, total] = await qR.manager.findAndCount(Empresa, criterio);
      return {
        total,
        datos: datos.map((r) => this.remplaceToReturn(r)).filter(r => r != undefined),
      }
    } catch (er) {
      throw this.erroresService.handleExceptions(er, `Error al buscar fotocopiadoras`);
    }
  }

  async getEmpresasByLibro(
    id: string,
    limite = 20,
    offset = 0,
    qR: QueryRunner,
  ): Promise<RetornoGenericoServiceGet<EmpresaRetorno>> {
    try {

      const rows: EmpresaByLibroRetornoProps[] = await qR.query(
        `SELECT *, COUNT(le.id_libro) OVER() AS total
        FROM empresa e
        JOIN libro_empresa le ON le.id_empresa = e.id
        WHERE le.id_libro = $1
          AND e.deleted = false
          AND le.deleted = false
        ORDER BY nombre, id
        LIMIT $2 OFFSET $3`,
        [id, limite, offset],
      );

      return {
        total: Number(rows[0]?.total ?? 0),
        datos: rows.map((r) => this.remplaceToReturn(r)).filter(r => r != undefined),
      }
    } catch (er) {
      throw this.erroresService.handleExceptions(er, `Error al buscar fotocopiadoras`);
    }
  }

  /**
   * Lee una empresa desde vw_empresa_completa.
   * Devuelve la fila con todas las columnas de la vista,
   * o undefined si la empresa no existe.
   */
  async getEmpresaById({ id, qR }: GetGenericoByIdProp): Promise<ConfiguracionEmpresaMia | undefined> {
    try {
      const [dato]: ConfiguracionEmpresaMia[] = await qR.query(
        'SELECT * FROM vw_empresa_completa WHERE id = $1', [id],
      );
      return dato;
    } catch (er) {
      throw this.erroresService.handleExceptions(er, `Error al intentar leer la fotocopiadora ${id} desde vw_empresa_completa`);
    }
  }

  async getDatoByIdCx({ id, qR }: GetGenericoByIdProp): Promise<EmpresaRetorno> {
    try {
      const empresa = await this.getEmpresaById({ id, qR });
      if (!empresa) throw new NotFoundException(`No existe la fotocopiadora con id buscado`);
      return toRespuestaEmpresa({ ...empresa });
    } catch (er) {
      throw this.erroresService.handleExceptions(er, `Error al intentar leer la fotocopiadora ${id} desde vw_empresa_completa`);
    }
  }

  async createDato({ dto, qR, entidad }: CreateProp<DtoEmpresaCrear, typeof Entidad.EMPRESA>): Promise<Empresa> {
    try {

      const empresa: Empresa = new Empresa();
      empresa.nombre = dto.nombre;
      empresa.telefono = dto.telefono;
      empresa.email = dto.email;

      const newEmpresa: Empresa = await qR.manager.save(Empresa, empresa);

      return newEmpresa;
    } catch (er) {
      throw this.erroresService.handleExceptions(
        er,
        `Error al intentar crear la fotocopiadora ${dto.nombre}`,
        {
          mensajesPorConstraint: {
            uq_empresa_email: 'Ya existe una fotocopiadora registrada con ese email.',
            uq_empresa_nombre: 'Ya existe una fotocopiadora registrada con ese nombre.',
            uq_empresa_telefono: 'Ya existe una fotocopiadora registrada con ese telefono.',
          },
        },
      )
    }
  }

  async createDatoCx({ dto, entidad, qR }: CreateProp<DtoEmpresaCrear, typeof Entidad.EMPRESA>): Promise<EmpresaRetorno> {
    try {
      const newElemento: Empresa = await this.createDato({ dto, qR, entidad });

      const precios = await this.precioService.CreatePrecioDefault(PRECIO_DEFAULT, qR, newElemento.id);

      // El catalogo local de libros solo se siembra para la PRIMERA empresa: es
      // el catalogo de la fotocopiadora que ya venia usando la app. Si cada
      // empresa nueva arrancara con 39 libros cargados, el alta terminaria
      // cargando datos de otra empresa y despues hay que borrarlos a mano.
      const [{ total }] = await qR.manager.query<{ total: number }[]>(
        'select count(*)::int as total from empresa',
      );

      if (total === 1) {
        await insertarLibroLocalDefault(qR, newElemento.id);
      }

      // Crear el primer usuario admin de la empresa en la misma transaccion,
      // por la unica via de alta de usuarios: UserService.createUsuario ya
      // hashea con pgcrypto. Sin role: Role.Admin el servicio lo daria de
      // alta como operador.
      await this.usuarioService.createUsuario({
        nombre: dto.adminNombre,
        email: dto.adminEmail,
        password: dto.adminPassword,
        role: Role.Admin,
      }, newElemento.id, qR);

      const retorno = this.remplaceToReturn(newElemento);
      if (!retorno) throw new NotFoundException(`No se pudo crear la fotocopiadora ${dto.nombre}`);
      return retorno;
    } catch (error) {
      throw this.erroresService.handleExceptions(
        error,
        `Error al intentar crear la nueva fotocopiadora`,
      );
    }
  }

  async updateDato({ dto, qR, id, entidadError, relaciones, selected, entidad }: EditarProp<Empresa, DtoEmpresaEditar, typeof Entidad.EMPRESA>): Promise<UpdateRetorno<Empresa>> {
    try {
      const empresa: Empresa = await this.getDatoByIdOrFail({
        id,
        qR,
        entidadError,
        relaciones,
        selected
      });

      dto.telefono = dto.telefono?.trim() || undefined;
      dto.email = dto.email?.trim() || undefined;

      empresa.nombre = dto.nombre || empresa.nombre;
      empresa.telefono = dto.telefono || empresa.telefono;
      empresa.email = dto.email || empresa.email;

      const newEmpresa: Empresa = await qR.manager.save(Empresa, empresa);

      return { dato: newEmpresa, isQr: true }

    } catch (er) {
      throw this.erroresService.handleExceptions(er, `Error al intentar editar el dato ${dto.telefono || id} en el registro de fotocopiadoras`)
    }
  }

  remplaceToReturn(entidad: Empresa): EmpresaRetorno | undefined {
    const empresa = new EmpresaRetorno({ ...entidad })
    return empresa;
  };
}
