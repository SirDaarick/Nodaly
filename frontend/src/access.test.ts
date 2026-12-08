import { describe, expect, it } from 'vitest';
import {
  buildRoleGuardrailPrompt,
  defaultAccessControl,
  matchesBlockedTopic,
  normalizePhone,
  phonesMatch,
  resolveAccess,
} from './access';

describe('access control helpers', () => {
  it('normalizes and matches phone numbers across country prefixes', () => {
    expect(normalizePhone('+52 (55) 1234-5678')).toBe('525512345678');
    expect(phonesMatch('+52 55 1234 5678', '5512345678')).toBe(true);
    expect(phonesMatch('5512345678', '15512345678')).toBe(true);
    expect(phonesMatch('5512345678', '5599999999')).toBe(false);
    expect(phonesMatch('12345', '12345')).toBe(true);
    expect(phonesMatch('', '5512345678')).toBe(false);
  });

  it('matches blocked topics case- and accent-insensitively without false positives', () => {
    expect(matchesBlockedTopic('¿Cuál es la nómina del mes?', 'salarios, nomina, claves')).toBe('nomina');
    expect(matchesBlockedTopic('Quiero saber los costos internos de obra', 'costos internos, margen')).toBe('costos internos');
    expect(matchesBlockedTopic('¿A qué hora abren hoy?', 'salarios, nomina, claves')).toBeNull();
    expect(matchesBlockedTopic('¿Cuál es el precio de la mesa?', 'margen, claves')).toBeNull();
  });

  it('resolves open, denied, guest_role, and 2-step PIN verification', () => {
    const cfg = defaultAccessControl();
    expect(resolveAccess(cfg, '')).toMatchObject({ enabled: false, allowed: true, reason: 'open' });

    cfg.enabled = true;
    cfg.users.push({ id: 'u1', name: 'Ana', phone: '+52 55 1111 2222', role_id: 'admin' });

    // Unknown phone with deny policy
    expect(resolveAccess(cfg, '+52 55 9999 0000')).toMatchObject({
      enabled: true,
      allowed: false,
      awaiting_verification: false,
      reason: 'unregistered_phone',
    });

    // Unknown phone with guest_role policy
    cfg.unknown_policy = 'guest_role';
    const guest = resolveAccess(cfg, '+52 55 9999 0000');
    expect(guest.allowed).toBe(true);
    expect(guest.role?.id).toBe('cliente');

    // Registered user with 2-step PIN required
    const adminRole = cfg.roles.find((r) => r.id === 'admin')!;
    adminRole.require_pin = true;
    adminRole.pin = '4820';

    const missingPin = resolveAccess(cfg, '5511112222', '');
    expect(missingPin.allowed).toBe(false);
    expect(missingPin.awaiting_verification).toBe(true);
    expect(missingPin.reason).toBe('pin_required');

    const validPin = resolveAccess(cfg, '5511112222', '4820');
    expect(validPin.allowed).toBe(true);
    expect(validPin.awaiting_verification).toBe(false);
    expect(validPin.role?.name).toBe('Administrador');
    expect(buildRoleGuardrailPrompt(validPin.role!)).toContain('Administrador');
  });
});
