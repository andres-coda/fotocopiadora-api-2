import { Transform } from 'class-transformer';
import { IsEmail, IsString, Matches, MaxLength, MinLength } from 'class-validator';

const trim = ({ value }: { value: unknown }) =>
  typeof value === 'string' ? value.trim() : value;

export class ForgotPasswordDto {
  @Transform(trim)
  @IsString()
  @IsEmail({}, { message: 'El email no es válido' })
  @MaxLength(50, { message: 'El email no puede superar los 50 caracteres' })
  email!: string;
}

export class ResetPasswordDto {
  @Transform(trim)
  @IsString()
  @IsEmail({}, { message: 'El email no es válido' })
  @MaxLength(50, { message: 'El email no puede superar los 50 caracteres' })
  email!: string;

  @Transform(trim)
  @IsString()
  @Matches(/^\d{6}$/, { message: 'El código debe tener 6 dígitos' })
  codigo!: string;

  @IsString()
  @MinLength(6, { message: 'La contraseña debe tener al menos 6 caracteres' })
  @MaxLength(255, { message: 'La contraseña no puede superar los 255 caracteres' })
  nuevaPassword!: string;
}
