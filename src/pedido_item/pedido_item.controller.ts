import { Body, Controller, Delete, Get, HttpCode, NotFoundException, Param, Patch, Post, Put, Query, Request, UseGuards } from '@nestjs/common';
import { UsuarioGuard } from '@src/auth/guard/user.guard';
import { PedidoItemService } from './pedido_item.service';
import { DtoCambiarEstadoItem, DtoCambiarSedeItem, DtoLibroPedidoCrear, DtoPedidoItemCambioEstadoRespuesta, DtoPedidoItemCambioSedeRespuesta, DtoPedidoItemEditar } from './dto/pedido_item.dto';
import type { RequestWithUser } from '../auth/dto/RequestWhitUser.interface';
import { RetornoGenericoControllerGet } from '@src/interface/general.interface';
import { ItemRetorno } from './retorno/item.retorno';
import { PedidoRetorno } from '@src/pedido/retorno/pedido.retorno';
import { EstadoPedido } from '@src/pedido/interface/estadoPedido.enum';
import { parsearPaginado } from '@src/utils/paginado';

export enum OrdenPedidoItem {
  ESTADO = 'estado',
  FECHA_CREACION = 'fecha_creacion',
  ENTREGA = 'fecha_entrega',
}

@Controller('item')
@UseGuards(UsuarioGuard)
export class PedidoItemController {
  constructor(private readonly itemService: PedidoItemService) { }

  @Get()
  @HttpCode(200)
  async getItems(
    @Request() req: RequestWithUser,
    @Query('limite') limiteQuery: string | undefined,
    @Query('pagina') paginaQuery: string | undefined,
    @Query('orden') orden: OrdenPedidoItem = OrdenPedidoItem.ESTADO
  ): Promise<RetornoGenericoControllerGet<ItemRetorno>> {

    const { pagina, limite, offset } = parsearPaginado(paginaQuery, limiteQuery);
    const items = await this.itemService.getItems({
      limite,
      offset,
      qR: req.queryRunner,
      orden
    });

    return {
      total: items.total,
      limite,
      pagina,
      datos: items.datos,
      query: '',
    }
  }



  @Get('pedido/:idPedido')
  @HttpCode(200)
  async getItemsByPedido(
    @Param('idPedido') idPedido: string,
    @Request() req: RequestWithUser,
    @Query('limite') limiteQuery: string | undefined,
    @Query('pagina') paginaQuery: string | undefined,
  ): Promise<RetornoGenericoControllerGet<ItemRetorno>> {
    const id_empresa = req.user.idEmpresa;
    if (!id_empresa) throw new NotFoundException('No puede acceder a los pedidos porque no pertenece a ninguna fotocopiadora')
    const { pagina, limite, offset } = parsearPaginado(paginaQuery, limiteQuery, 1000);
    const items = await this.itemService.getItemByPedido({
      limite,
      id_pedido: idPedido,
      offset,
      qR: req.queryRunner,
      id_empresa
    });

    return {
      total: items.total,
      limite,
      pagina,
      datos: items.datos,
      query: '',
    };
  }

  @Get('/libro/:idLibro')
  @HttpCode(200)
  async getItemsByLibro(
    @Param('idLibro') idLibro: string,
    @Request() req: RequestWithUser,
    @Query('limite') limiteQuery: string | undefined,
    @Query('pagina') paginaQuery: string | undefined,
        @Query('estado') estado: EstadoPedido | undefined = undefined,
  ): Promise<RetornoGenericoControllerGet<ItemRetorno>> {
    const id_empresa = req.user.idEmpresa;
    if (!id_empresa) throw new NotFoundException('No puede acceder a los pedidos porque no pertenece a ninguna fotocopiadora')
    const { pagina, limite, offset } = parsearPaginado(paginaQuery, limiteQuery);
    const items = await this.itemService.getItemsPedidoByLibroId({
      limite,
      id_libro: idLibro,
      offset,
      qR: req.queryRunner,
      id_empresa,
      filtroEstado: estado
    });

    return {
      total: items.total,
      limite,
      pagina,
      datos: items.datos,
      query: '',
    };
  }

  @Post('/:idPedido/pedido')
  @HttpCode(201)
  async create(
    @Param('idPedido') idPedido: string,
    @Body() dto: DtoLibroPedidoCrear,
    @Request() req: RequestWithUser,
  ): Promise<ItemRetorno> {
    const item = await this.itemService.createItemCx(
      { ...dto, pedido_id: idPedido },
      req.queryRunner,
    );
    return item;
  }

  @Put('/:idPedido/pedido/:nroItem')
  @HttpCode(200)
  async update(
    @Param('idPedido') idPedido: string,
    @Param('nroItem') nroItem: number,
    @Body() dto: DtoPedidoItemEditar,
    @Request() req: RequestWithUser,
  ): Promise<ItemRetorno> {
    return this.itemService.updateDatoCx({ idPedido, nro_pedido: Number(nroItem), dto, qR: req.queryRunner });
  }

  @Patch('estado/:idPedido/:nroItem')
  @HttpCode(200)
  async cambiarEstado(
    @Param('nroItem') nroItem: string,
    @Param('idPedido') idPedido: string,
    @Body() dto: DtoCambiarEstadoItem,
    @Request() req: RequestWithUser,
  ): Promise<PedidoRetorno | undefined> {
    const retorno = this.itemService.cambiarEstadoCx({ idPedido, nro_pedido: Number(nroItem), estado: dto.estado, qR: req.queryRunner });

    return retorno;
  }

  @Patch('sede/:idPedido/:nroItem')
  @HttpCode(200)
  async cambiarSede(
    @Param('nroItem') nroItem: string,
    @Param('idPedido') idPedido: string,
    @Body() dto: DtoCambiarSedeItem,
    @Request() req: RequestWithUser,
  ): Promise<ItemRetorno> {
    const retorno = this.itemService.cambiarSedeCx({ idPedido, nro_pedido: Number(nroItem), sedeId: dto.sedeId, qR: req.queryRunner });

    return retorno;
  }

  @Delete('/:idPedido/pedido:nroItem')
  @HttpCode(200)
  async delete(
    @Param('idPedido') idPedido: string,
    @Param('nroItem') nroItem: number,
    @Request() req: RequestWithUser,
  ): Promise<boolean> {
    return this.itemService.deleteItem({ idPedido, nro_pedido: Number(nroItem), qR: req.queryRunner });
  }
}