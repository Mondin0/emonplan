import {pesos} from './money';

export type PhoneNormalization =
  | {ok: true; digits: string}
  | {ok: false; error: string};

const INVALID_PHONE_ERROR =
  'Ingresá un número de WhatsApp válido (o dejalo vacío para elegir el contacto en WhatsApp).';

export function normalizeWhatsAppPhone(raw: string): PhoneNormalization {
  const trimmed = raw.trim();
  if (!trimmed) return {ok: true, digits: ''};

  const hasExplicitInternational = trimmed.startsWith('+') || trimmed.startsWith('00');
  let digits = trimmed.replace(/\D/g, '');
  if (trimmed.startsWith('00')) {
    digits = digits.replace(/^00/, '');
  }

  if (!hasExplicitInternational) {
    if (digits.length === 11 && digits.startsWith('0')) {
      digits = `549${digits.slice(1)}`;
    } else if (digits.length === 10) {
      digits = `549${digits}`;
    }
  }

  if (digits.length < 8 || digits.length > 15) {
    return {ok: false, error: INVALID_PHONE_ERROR};
  }
  return {ok: true, digits};
}

export function buildWhatsAppMessage({
  clientName,
  projectName,
  totalCents,
  issuerName,
  issuerPhone,
  pdfUrl,
  accessCode,
}: {
  clientName?: string;
  projectName: string;
  totalCents?: number;
  issuerName?: string;
  issuerPhone?: string;
  pdfUrl?: string;
  accessCode?: string;
}): string {
  const cleanClient = clientName?.trim() ?? '';
  const greeting = cleanClient && cleanClient !== 'Cliente' ? `Hola, ${cleanClient}.` : 'Hola.';
  const totalPart = totalCents !== undefined ? ` (${pesos.format(totalCents / 100)})` : '';
  const cleanIssuer = issuerName?.trim() ?? '';
  const cleanPhone = issuerPhone?.trim() ?? '';
  const cleanPdfUrl = pdfUrl?.trim() ?? '';
  const cleanCode = accessCode?.trim() ?? '';

  let signature = '';
  if (cleanIssuer && cleanPhone) {
    signature = ` Saludos, ${cleanIssuer} (Tel: ${cleanPhone}).`;
  } else if (cleanIssuer) {
    signature = ` Saludos, ${cleanIssuer}.`;
  } else if (cleanPhone) {
    signature = ` Tel: ${cleanPhone}.`;
  }

  if (cleanPdfUrl) {
    const codeLine = cleanCode ? `Código de validación: ${cleanCode}\n` : '';
    return `${greeting} Te envío el presupuesto para ${projectName.trim()}${totalPart}.\nPodés verlo y descargar el PDF acá: ${cleanPdfUrl}\n${codeLine}Cualquier duda, avisame.${signature}`;
  }

  return `${greeting} Te envío el presupuesto para ${projectName.trim()}${totalPart} en el PDF adjunto. Cualquier duda, avisame.${signature}`;
}

export function isIOSDevice(
  userAgent = typeof navigator !== 'undefined' ? navigator.userAgent : '',
  platform = typeof navigator !== 'undefined' ? navigator.platform : '',
  maxTouchPoints = typeof navigator !== 'undefined' ? navigator.maxTouchPoints : 0,
): boolean {
  if (/iPhone|iPad|iPod/i.test(userAgent)) return true;
  return platform === 'MacIntel' && maxTouchPoints > 1;
}

export function buildWhatsAppUrl(
  message: string,
  normalizedDigits = '',
  options?: {ios?: boolean},
): string {
  const encoded = encodeURIComponent(message);
  if (normalizedDigits) {
    return `https://wa.me/${normalizedDigits}?text=${encoded}`;
  }
  if (options?.ios) {
    return `whatsapp://send?text=${encoded}`;
  }
  return `https://wa.me/?text=${encoded}`;
}
