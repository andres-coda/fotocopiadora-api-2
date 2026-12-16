import { Injectable, Logger, ServiceUnavailableException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';

interface PasswordResetMail {
  to: string;
  nombre: string;
  codigo: string;
}

const RESEND_URL = 'https://api.resend.com/emails';
const REQUEST_TIMEOUT_MS = 10_000;

/**
 * Envio de correos transaccionales con la API HTTP de Resend.
 *
 * Se usa fetch nativo (Node 22) para no sumar una dependencia. La API key y
 * el remitente se leen de ConfigService y nunca se exponen al frontend.
 */
@Injectable()
export class MailService {
  private readonly logger = new Logger(MailService.name);

  constructor(private readonly config: ConfigService) {}

  async sendPasswordResetCode({ to, nombre, codigo }: PasswordResetMail): Promise<void> {
    const apiKey = this.config.get<string>('RESEND_API_KEY');
    const from = this.config.get<string>('MAIL_FROM');

    if (!apiKey || !from) {
      this.logger.error('Faltan RESEND_API_KEY o MAIL_FROM en el entorno');
      throw new ServiceUnavailableException('El servicio de correo no está configurado');
    }

    const nombreSeguro = this.escapeHtml(nombre);
    const html = `
      <div style="font-family: Arial, sans-serif; line-height: 1.5; color: #222;">
        <p>Hola ${nombreSeguro},</p>
        <p>Tu código para recuperar la contraseña es:</p>
        <p style="font-size: 24px; font-weight: bold; letter-spacing: 4px;">${codigo}</p>
        <p>Vence en 15 minutos. Si no pediste este cambio, ignorá este mensaje.</p>
        <p>Tu usuario para iniciar sesión es <strong>${nombreSeguro}</strong>.</p>
      </div>
    `;
    const text = [
      `Hola ${nombre},`,
      '',
      `Tu código para recuperar la contraseña es: ${codigo}`,
      'Vence en 15 minutos. Si no pediste este cambio, ignorá este mensaje.',
      '',
      `Tu usuario para iniciar sesión es ${nombre}.`,
    ].join('\n');

    let res: Response;
    try {
      res = await fetch(RESEND_URL, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${apiKey}`,
          'Content-Type': 'application/json',
          // Resend rechaza con 403/1010 los requests HTTP directos sin SDK
          // que no identifican un User-Agent.
          'User-Agent': 'foto-api/1.0',
        },
        body: JSON.stringify({
          from,
          to: [to],
          subject: 'Código para recuperar tu contraseña',
          html,
          text,
        }),
        signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
      });
    } catch (error) {
      this.logger.error(
        `Error de red al enviar el mail de recuperación: ${(error as Error).message}`,
      );
      throw new ServiceUnavailableException('No se pudo enviar el correo de recuperación');
    }

    if (!res.ok) {
      this.logger.error(`Resend respondió ${res.status}: ${await this.leerError(res)}`);
      throw new ServiceUnavailableException('No se pudo enviar el correo de recuperación');
    }
  }

  /** Extrae un detalle corto del error de Resend sin filtrar el código. */
  private async leerError(res: Response): Promise<string> {
    try {
      const data = (await res.json()) as { message?: string; name?: string };
      return [data.name, data.message].filter(Boolean).join(' - ') || res.statusText;
    } catch {
      return res.statusText;
    }
  }

  private escapeHtml(value: string): string {
    return value
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }
}
