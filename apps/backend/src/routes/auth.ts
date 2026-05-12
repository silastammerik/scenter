import { Router, type Request, type Response, type NextFunction } from 'express';
import { z } from 'zod';
import type { AuthResponse, UserDTO, UserPreferences, UserRole } from '@repo/types';
import { prisma } from '@/lib/prisma';
import { hashPassword, signToken, verifyPassword } from '@/lib/auth';
import { HttpError, ValidationError } from '@/lib/errors';
import { requireAuth } from '@/middlewares/requireAuth';

const router = Router();

class InvalidCredentialsError extends HttpError {
  constructor() {
    super(401, 'email ou senha inválidos');
  }
}

interface DbUser {
  id: number;
  email: string;
  passwordHash: string;
  name: string;
  role: string;
  preferencesJson: string | null;
  createdAt: Date;
}

function toUserDTO(u: DbUser): UserDTO {
  return {
    id: u.id,
    email: u.email,
    name: u.name,
    role: (u.role === 'admin' ? 'admin' : 'user') as UserRole,
    createdAt: u.createdAt.toISOString(),
  };
}

const loginSchema = z.object({
  email: z.string().email().max(255),
  password: z.string().min(1).max(255),
});

router.post('/login', async (req: Request, res: Response, next: NextFunction) => {
  try {
    const parsed = loginSchema.safeParse(req.body);
    if (!parsed.success) throw new ValidationError('payload inválido', parsed.error.flatten());
    const { email, password } = parsed.data;

    const user = await prisma.user.findUnique({ where: { email: email.toLowerCase() } });
    if (!user) throw new InvalidCredentialsError();
    const ok = await verifyPassword(password, user.passwordHash);
    if (!ok) throw new InvalidCredentialsError();

    const dto = toUserDTO(user);
    const token = signToken({ uid: user.id, email: user.email, role: dto.role });
    const response: AuthResponse = { token, user: dto };
    res.json(response);
  } catch (err) {
    next(err);
  }
});

// Logout is client-side (just discard the token). The endpoint exists so the
// frontend can hit it for telemetry / consistency, and so we have a place to
// add a token blocklist later.
router.post('/logout', requireAuth, (_req: Request, res: Response) => {
  res.json({ ok: true });
});

router.get('/me', requireAuth, async (req: Request, res: Response, next: NextFunction) => {
  try {
    const user = await prisma.user.findUnique({ where: { id: req.user!.uid } });
    if (!user) throw new InvalidCredentialsError();
    res.json(toUserDTO(user));
  } catch (err) {
    next(err);
  }
});

// ── Preferences ─────────────────────────────────────────────────────

const DEFAULT_PREFS: UserPreferences = {
  dark: true,
  accent: '#f97316',
  displayFont: 'Lilita One',
};

router.get('/me/preferences', requireAuth, async (req: Request, res: Response, next: NextFunction) => {
  try {
    const user = await prisma.user.findUnique({ where: { id: req.user!.uid } });
    if (!user) throw new InvalidCredentialsError();
    const prefs: UserPreferences = user.preferencesJson
      ? { ...DEFAULT_PREFS, ...(JSON.parse(user.preferencesJson) as Partial<UserPreferences>) }
      : DEFAULT_PREFS;
    res.json(prefs);
  } catch (err) {
    next(err);
  }
});

const prefsSchema = z.object({
  dark: z.boolean().optional(),
  accent: z.string().regex(/^#[0-9a-fA-F]{6}$/).optional(),
  displayFont: z.string().max(80).optional(),
});

router.patch('/me/preferences', requireAuth, async (req: Request, res: Response, next: NextFunction) => {
  try {
    const parsed = prefsSchema.safeParse(req.body);
    if (!parsed.success) throw new ValidationError('preferências inválidas', parsed.error.flatten());

    const user = await prisma.user.findUnique({ where: { id: req.user!.uid } });
    if (!user) throw new InvalidCredentialsError();

    const current: UserPreferences = user.preferencesJson
      ? { ...DEFAULT_PREFS, ...(JSON.parse(user.preferencesJson) as Partial<UserPreferences>) }
      : DEFAULT_PREFS;
    const merged: UserPreferences = { ...current, ...parsed.data };

    await prisma.user.update({
      where: { id: user.id },
      data: { preferencesJson: JSON.stringify(merged) },
    });
    res.json(merged);
  } catch (err) {
    next(err);
  }
});

// ── Change password ──────────────────────────────────────────────────

const changePasswordSchema = z
  .object({
    currentPassword: z.string().min(1).max(255),
    newPassword: z
      .string()
      .min(8, 'mínimo 8 caracteres')
      .max(255, 'máximo 255 caracteres'),
  })
  .refine((d) => d.currentPassword !== d.newPassword, {
    message: 'a nova senha precisa ser diferente da atual',
    path: ['newPassword'],
  });

router.post('/me/password', requireAuth, async (req: Request, res: Response, next: NextFunction) => {
  try {
    const parsed = changePasswordSchema.safeParse(req.body);
    if (!parsed.success) throw new ValidationError('senha inválida', parsed.error.flatten());

    const user = await prisma.user.findUnique({ where: { id: req.user!.uid } });
    if (!user) throw new InvalidCredentialsError();

    // Re-check the current password — same user could have been kicked from
    // another device. Always verify against the current hash.
    const ok = await verifyPassword(parsed.data.currentPassword, user.passwordHash);
    if (!ok) throw new InvalidCredentialsError();

    const passwordHash = await hashPassword(parsed.data.newPassword);
    await prisma.user.update({
      where: { id: user.id },
      data: { passwordHash },
    });
    // Existing JWTs stay valid until expiry (7d default). Adding a token
    // blocklist when we do refresh tokens; not worth the complexity now.
    res.json({ ok: true });
  } catch (err) {
    next(err);
  }
});

// ── Bootstrap initial admin ─────────────────────────────────────────
// Called on backend boot. If User table is empty AND env vars are set,
// creates the admin. After that, the env vars are ignored (idempotent).

export async function bootstrapAdmin(): Promise<void> {
  const email = (process.env.ADMIN_EMAIL ?? '').trim().toLowerCase();
  const password = (process.env.ADMIN_PASSWORD ?? '').trim();
  const name = (process.env.ADMIN_NAME ?? 'Admin').trim();

  if (!email || !password) {
    console.log('[auth] bootstrap pulado: ADMIN_EMAIL/ADMIN_PASSWORD não configurados');
    return;
  }
  const count = await prisma.user.count();
  if (count > 0) return; // already bootstrapped

  const passwordHash = await hashPassword(password);
  await prisma.user.create({
    data: { email, passwordHash, name, role: 'admin' },
  });
  console.log(`✓ admin inicial criado · ${email}`);
}

export default router;
