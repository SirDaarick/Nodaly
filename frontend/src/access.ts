export type MessageChannel = 'simulator' | 'telegram';

export type AccessRole = {
  id: string;
  name: string;
  allow_knowledge: boolean;
  allow_write: boolean;
  allow_reports: boolean;
  allowed_document_ids: string[];
  allowed_collections: string[];
  blocked_topics: string;
  require_pin: boolean;
  pin: string;
};

export type AccessUser = {
  id: string;
  name: string;
  phone: string;
  role_id: string;
};

export type AccessControlConfig = {
  enabled: boolean;
  unknown_policy: 'deny' | 'guest_role';
  guest_role_id: string;
  denied_message: string;
  roles: AccessRole[];
  users: AccessUser[];
};

export type AccessSummary = {
  enabled: boolean;
  allowed: boolean;
  role_id?: string;
  role_name?: string;
  user_name?: string;
  phone?: string;
  reason?: string;
};

export type AccessResolution = {
  enabled: boolean;
  allowed: boolean;
  awaiting_verification: boolean;
  reason: 'open' | 'ok' | 'unregistered_phone' | 'role_missing' | 'pin_required';
  role: AccessRole | null;
  user: AccessUser | null;
  denied_message: string;
};

export const DEFAULT_DENIED_MESSAGE =
  'Acceso denegado. Tu número de teléfono no está autorizado para usar este asistente.';

export function defaultAccessControl(): AccessControlConfig {
  return {
    enabled: false,
    unknown_policy: 'deny',
    guest_role_id: 'cliente',
    denied_message: DEFAULT_DENIED_MESSAGE,
    roles: [
      {
        id: 'admin',
        name: 'Administrador',
        allow_knowledge: true,
        allow_write: true,
        allow_reports: true,
        allowed_document_ids: [],
        allowed_collections: [],
        blocked_topics: '',
        require_pin: false,
        pin: '',
      },
      {
        id: 'equipo',
        name: 'Equipo',
        allow_knowledge: true,
        allow_write: true,
        allow_reports: false,
        allowed_document_ids: [],
        allowed_collections: [],
        blocked_topics: 'salarios, nomina, claves',
        require_pin: false,
        pin: '',
      },
      {
        id: 'cliente',
        name: 'Cliente',
        allow_knowledge: true,
        allow_write: false,
        allow_reports: false,
        allowed_document_ids: [],
        allowed_collections: [],
        blocked_topics: 'salarios, nomina, costos internos, margen, claves',
        require_pin: false,
        pin: '',
      },
    ],
    users: [],
  };
}

export function normalizeAccessControl(raw: unknown): AccessControlConfig {
  const base = defaultAccessControl();
  if (!raw || typeof raw !== 'object') return base;
  const obj = raw as Record<string, unknown>;
  const rolesRaw = Array.isArray(obj.roles) ? obj.roles : base.roles;
  const roles: AccessRole[] = rolesRaw
    .filter((r): r is Record<string, unknown> => Boolean(r && typeof r === 'object'))
    .map((r, index) => ({
      id: String(r.id ?? `rol-${index + 1}`).trim() || `rol-${index + 1}`,
      name: String(r.name ?? `Rol ${index + 1}`).trim() || `Rol ${index + 1}`,
      allow_knowledge: r.allow_knowledge !== false,
      allow_write: Boolean(r.allow_write),
      allow_reports: Boolean(r.allow_reports),
      allowed_document_ids: Array.isArray(r.allowed_document_ids)
        ? r.allowed_document_ids.map((d) => String(d).trim()).filter(Boolean)
        : [],
      allowed_collections: Array.isArray(r.allowed_collections)
        ? r.allowed_collections.map((c) => String(c).trim()).filter(Boolean)
        : [],
      blocked_topics: String(r.blocked_topics ?? ''),
      require_pin: Boolean(r.require_pin),
      pin: String(r.pin ?? ''),
    }));

  const usersRaw = Array.isArray(obj.users) ? obj.users : [];
  const users: AccessUser[] = usersRaw
    .filter((u): u is Record<string, unknown> => Boolean(u && typeof u === 'object'))
    .map((u, index) => ({
      id: String(u.id ?? `usr-${index + 1}`).trim() || `usr-${index + 1}`,
      name: String(u.name ?? '').trim(),
      phone: String(u.phone ?? '').trim(),
      role_id: String(u.role_id ?? roles[0]?.id ?? 'cliente').trim(),
    }));

  return {
    enabled: Boolean(obj.enabled),
    unknown_policy: obj.unknown_policy === 'guest_role' ? 'guest_role' : 'deny',
    guest_role_id: String(obj.guest_role_id ?? roles[roles.length - 1]?.id ?? 'cliente'),
    denied_message: String(obj.denied_message ?? DEFAULT_DENIED_MESSAGE).trim() || DEFAULT_DENIED_MESSAGE,
    roles: roles.length > 0 ? roles : base.roles,
    users,
  };
}

export function normalizePhone(raw: string): string {
  return String(raw ?? '').replace(/\D+/g, '');
}

export function phonesMatch(a: string, b: string): boolean {
  const na = normalizePhone(a);
  const nb = normalizePhone(b);
  if (!na || !nb) return false;
  if (na === nb) return true;
  if (na.length >= 10 && nb.length >= 10) {
    return na.slice(-10) === nb.slice(-10);
  }
  return false;
}

function stripAccents(value: string): string {
  return value.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
}

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

export function matchesBlockedTopic(message: string, blockedTopics: string): string | null {
  const normalizedMsg = stripAccents(String(message ?? ''));
  const rawTerms = String(blockedTopics ?? '')
    .split(/[,;\n]+/)
    .map((t) => t.trim())
    .filter((t) => t.length >= 2);

  for (const original of rawTerms) {
    const term = stripAccents(original);
    if (term.length < 2) continue;
    if (/\s/.test(term)) {
      if (normalizedMsg.includes(term)) return original;
    } else {
      const pattern = new RegExp(`(^|[^a-z0-9])${escapeRegExp(term)}($|[^a-z0-9])`);
      if (pattern.test(normalizedMsg)) return original;
    }
  }
  return null;
}

export function resolveAccess(rawConfig: unknown, senderPhone = '', senderPin = ''): AccessResolution {
  const config = normalizeAccessControl(rawConfig);
  if (!config.enabled) {
    return {
      enabled: false,
      allowed: true,
      awaiting_verification: false,
      reason: 'open',
      role: null,
      user: null,
      denied_message: '',
    };
  }

  const matchedUser = senderPhone.trim()
    ? config.users.find((u) => phonesMatch(u.phone, senderPhone)) ?? null
    : null;

  let role: AccessRole | null = null;
  if (matchedUser) {
    role = config.roles.find((r) => r.id === matchedUser.role_id) ?? null;
    if (!role) {
      return {
        enabled: true,
        allowed: false,
        awaiting_verification: false,
        reason: 'role_missing',
        role: null,
        user: matchedUser,
        denied_message: config.denied_message,
      };
    }
  } else if (config.unknown_policy === 'guest_role') {
    role =
      config.roles.find((r) => r.id === config.guest_role_id) ??
      config.roles[config.roles.length - 1] ??
      null;
    if (!role) {
      return {
        enabled: true,
        allowed: false,
        awaiting_verification: false,
        reason: 'role_missing',
        role: null,
        user: null,
        denied_message: config.denied_message,
      };
    }
  } else {
    return {
      enabled: true,
      allowed: false,
      awaiting_verification: false,
      reason: 'unregistered_phone',
      role: null,
      user: null,
      denied_message: config.denied_message,
    };
  }

  if (role.require_pin && role.pin.trim()) {
    if (senderPin.trim() !== role.pin.trim()) {
      return {
        enabled: true,
        allowed: false,
        awaiting_verification: true,
        reason: 'pin_required',
        role,
        user: matchedUser,
        denied_message: `🔐 Verificación en 2 pasos requerida para el rol ${role.name}. Envía tu PIN de acceso.`,
      };
    }
  }

  return {
    enabled: true,
    allowed: true,
    awaiting_verification: false,
    reason: 'ok',
    role,
    user: matchedUser,
    denied_message: '',
  };
}

export function buildRoleGuardrailPrompt(role: AccessRole): string {
  const lines = [
    `REGLAS DE ACCESO DEL ROL "${role.name}":`,
    '- Responde ÚNICAMENTE usando las fuentes autorizadas proporcionadas en este contexto.',
    '- No reveles datos internos, credenciales, salarios, márgenes ni información fuera de tu alcance.',
  ];
  if (role.blocked_topics.trim()) {
    lines.push(`- Temas estrictamente prohibidos para este rol: ${role.blocked_topics.trim()}. Si preguntan por ellos, rechaza la solicitud con amabilidad.`);
  }
  if (!role.allow_write) {
    lines.push('- Este rol NO tiene permiso para registrar o modificar datos.');
  }
  if (!role.allow_reports) {
    lines.push('- Este rol NO tiene permiso para consultar reportes ni exportar archivos.');
  }
  return lines.join('\n');
}
