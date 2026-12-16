import {
  BadRequestException,
  ForbiddenException,
  HttpException,
  HttpStatus,
  Injectable,
  NotFoundException,
  ServiceUnavailableException,
  UnauthorizedException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { JwtService } from '@nestjs/jwt';
import { AuthParcialDto } from './dto/authParcial.dto';
import { Request } from 'express';
import { InjectDataSource } from '@nestjs/typeorm';
import { DataSource, QueryFailedError, QueryRunner } from 'typeorm';
import { Role } from './rol/rol.enum';
import { MailService } from '../mail/mail.service';
import { createHmac, randomInt } from 'node:crypto';

const RESET_CODE_DIGITS = 6;
const RESET_CODE_TTL_MINUTES = 15;

interface ResetSolicitudRow {
  estado: string;
  id_usuario: string | null;
  nombre: string | null;
  email: string | null;
}

@Injectable()
export class AuthService {
  constructor(
    @InjectDataSource() private readonly dataSource: DataSource,
    private jwtService: JwtService,
    private readonly config: ConfigService,
    private readonly mailService: MailService,
  ) { }

  async signIn(nombre: string, password: string): Promise<{ access_token: string }> {
    let rows: any[];

    try {
      rows = await this.dataSource.query(
        `SELECT * FROM fc_login($1, $2)`,
        [nombre, password],
      );
    } catch (error) {
      // fc_login señala credenciales inválidas con RAISE EXCEPTION (SQLSTATE P0001).
      // Sin este mapeo Nest responde 500 "Internal server error" y se pierde el
      // mensaje de negocio que la DB ya construyó.
      const driverError =
        error instanceof QueryFailedError
          ? (error.driverError as { code?: string; message?: string })
          : null;

      if (driverError?.code === 'P0001') {
        throw new UnauthorizedException(driverError.message);
      }

      throw error;
    }

    const [row] = rows;

    if (!row) throw new UnauthorizedException('Credenciales inválidas');

    const user = row;

    const payload: AuthParcialDto = {
      sub: user.id,
      nombre: user.nombre,
      role: user.rol as Role,
      idEmpresa: user.id_empresa ?? null,
    };

    return {
      access_token: await this.jwtService.signAsync(payload),
    };
  }

  /**
   * Solicita un código de recuperación. La función de la base decide el estado
   * (ok, baja, no_existe, cooldown) y recién si es ok se envía el mail.
   *
   * Corre dentro del QueryRunner del request: si Resend falla, el interceptor
   * hace rollback y no queda un código activo que el usuario nunca recibió.
   */
  async forgotPassword(email: string, qR: QueryRunner): Promise<{ message: string }> {
    const emailNormalizado = email.trim();
    const codigo = this.generarCodigo();
    const codigoHash = this.hashResetCode(emailNormalizado, codigo);

    const filas = (await qR.query(
      `select estado, id_usuario, nombre, email
         from public.fc_password_reset_solicitar($1, $2, $3)`,
      [emailNormalizado, codigoHash, RESET_CODE_TTL_MINUTES],
    )) as ResetSolicitudRow[];

    const fila = filas[0];

    switch (fila?.estado) {
      case 'ok':
        await this.mailService.sendPasswordResetCode({
          to: fila.email ?? emailNormalizado,
          nombre: fila.nombre ?? '',
          codigo,
        });
        return { message: 'Te enviamos un código de recuperación al email' };
      case 'baja':
        throw new ForbiddenException('Ese usuario fue dado de baja');
      case 'no_existe':
        throw new NotFoundException('No existe una cuenta con ese email');
      case 'cooldown':
        throw new HttpException(
          'Esperá un minuto antes de pedir otro código',
          HttpStatus.TOO_MANY_REQUESTS,
        );
      default:
        throw new ServiceUnavailableException('No se pudo procesar la solicitud de recuperación');
    }
  }

  /**
   * Valida el código y cambia la contraseña en una sola función atómica.
   *
   * Usa `dataSource.query` (auto-commit) y no el QueryRunner del request: si el
   * código es incorrecto la función incrementa `intentos` y después Nest lanza
   * el 400. Con el QueryRunner del request, ese throw haría rollback y el
   * intento se perdería.
   */
  async resetPassword(
    email: string,
    codigo: string,
    nuevaPassword: string,
  ): Promise<{ message: string }> {
    const emailNormalizado = email.trim();
    const codigoHash = this.hashResetCode(emailNormalizado, codigo);

    const filas = await this.dataSource.query<{ ok: boolean }[]>(
      `select public.fc_password_reset_confirmar($1, $2, $3) as ok`,
      [emailNormalizado, codigoHash, nuevaPassword],
    );

    if (filas[0]?.ok !== true) {
      throw new BadRequestException('El código es inválido o expiró');
    }

    return { message: 'Contraseña actualizada. Ya podés iniciar sesión.' };
  }

  getUserFromRequest(request: Request): AuthParcialDto {
    const authHeader = request.headers['authorization'];
    if (!authHeader) throw new UnauthorizedException('Token no provisto');

    const [bearer, token] = authHeader.split(' ');
    if (bearer !== 'Bearer' || !token) {
      throw new UnauthorizedException('Formato de token inválido');
    }

    try {
      return this.jwtService.verify<AuthParcialDto>(token);
    } catch {
      throw new UnauthorizedException('Token inválido o expirado');
    }
  }

  private generarCodigo(): string {
    return randomInt(0, 10 ** RESET_CODE_DIGITS)
      .toString()
      .padStart(RESET_CODE_DIGITS, '0');
  }

  private hashResetCode(email: string, codigo: string): string {
    const secret = this.config.get<string>('RESET_CODE_SECRET');
    if (!secret) {
      throw new ServiceUnavailableException('La recuperación de contraseña no está configurada');
    }

    return createHmac('sha256', secret).update(`${email}:${codigo}`).digest('hex');
  }
}
