import {describe, expect, it} from 'vitest';
import {buildWhatsAppMessage, buildWhatsAppUrl, isIOSDevice, normalizeWhatsAppPhone} from './whatsapp';

describe('whatsapp helpers', () => {
  it('normaliza teléfonos locales argentinos, internacionales y vacíos', () => {
    expect(normalizeWhatsAppPhone('')).toEqual({ok: true, digits: ''});
    expect(normalizeWhatsAppPhone('   ')).toEqual({ok: true, digits: ''});
    expect(normalizeWhatsAppPhone('11 5555-1234')).toEqual({ok: true, digits: '5491155551234'});
    expect(normalizeWhatsAppPhone('011 5555-1234')).toEqual({ok: true, digits: '5491155551234'});
    expect(normalizeWhatsAppPhone('+54 9 11 5555-1234')).toEqual({ok: true, digits: '5491155551234'});
    expect(normalizeWhatsAppPhone('00598 99 123 456')).toEqual({ok: true, digits: '59899123456'});
    expect(normalizeWhatsAppPhone('5491155551234')).toEqual({ok: true, digits: '5491155551234'});
  });

  it('rechaza teléfonos no vacíos con formato inválido', () => {
    expect(normalizeWhatsAppPhone('abc').ok).toBe(false);
    expect(normalizeWhatsAppPhone('12345').ok).toBe(false);
    expect(normalizeWhatsAppPhone('12345678901234567').ok).toBe(false);
  });

  it('arma el mensaje prearmado a nombre del electricista con link temporal y código de validación', () => {
    const shareUrl = 'https://emon.ejemplo.com/p/token123';
    const msg = buildWhatsAppMessage({
      clientName: 'Martín',
      projectName: 'Cambio de tablero cocina',
      totalCents: 6500000,
      issuerName: 'Gabriel Electricidad',
      issuerPhone: '11 5555-1234',
      pdfUrl: shareUrl,
      accessCode: 'K7M9P2',
    });
    expect(msg).toContain('Hola, Martín.');
    expect(msg).toContain('Cambio de tablero cocina');
    expect(msg).toContain(`Podés verlo y descargar el PDF acá: ${shareUrl}\n`);
    expect(msg).toContain('Código de validación: K7M9P2\n');
    expect(msg).not.toContain(`${shareUrl}.`);
    expect(msg).toContain('Gabriel Electricidad');
    expect(msg).toContain('11 5555-1234');
    expect(msg).toMatch(/65\.000,00/);

    const sinEmisor = buildWhatsAppMessage({
      clientName: 'Cliente',
      projectName: 'Instalación luces',
    });
    expect(sinEmisor).toMatch(/^Hola\. /);
    expect(sinEmisor).toContain('Instalación luces');
    expect(sinEmisor).toContain('PDF adjunto');
    expect(sinEmisor).not.toContain('Saludos');
  });

  it('construye la URL de wa.me y usa whatsapp://send en iOS cuando no hay número', () => {
    const withPhone = buildWhatsAppUrl('Hola Martín', '5491155551234');
    expect(withPhone).toBe('https://wa.me/5491155551234?text=Hola%20Mart%C3%ADn');

    const withPhoneIOS = buildWhatsAppUrl('Hola Martín', '5491155551234', {ios: true});
    expect(withPhoneIOS).toBe('https://wa.me/5491155551234?text=Hola%20Mart%C3%ADn');

    const withoutPhone = buildWhatsAppUrl('Hola Martín', '');
    expect(withoutPhone).toBe('https://wa.me/?text=Hola%20Mart%C3%ADn');

    const withoutPhoneIOS = buildWhatsAppUrl('Hola Martín', '', {ios: true});
    expect(withoutPhoneIOS).toBe('whatsapp://send?text=Hola%20Mart%C3%ADn');

    expect(isIOSDevice('Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X)', 'iPhone', 5)).toBe(true);
    expect(isIOSDevice('Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7)', 'MacIntel', 5)).toBe(true);
    expect(isIOSDevice('Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7)', 'MacIntel', 0)).toBe(false);
    expect(isIOSDevice('Mozilla/5.0 (Linux; Android 14; Pixel 8)', 'Linux armv8l', 5)).toBe(false);
  });
});
