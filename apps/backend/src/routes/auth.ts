import { isSupportedLocale, t } from '@/lib/i18n';
import { Router, type Request, type Response, type NextFunction } from 'express';
import { z } from 'zod';
import type { AuthResponse, UserDTO, UserPreferences, UserRole } from '@repo/types';
import { prisma } from '@/lib/prisma';
import {
  hashPassword,
  isAdminPasswordStrong,
  newJti,
  remainingSecondsFromExp,
  signAccessToken,
  signRefreshToken,
  signToken,
  verifyPassword,
  verifyRefreshToken,
} from '@/lib/auth';
import {
  clearAuthCookies,
  COOKIE_REFRESH,
  setAccessCookie,
  setRefreshCookie,
} from '@/lib/cookies';
import {
  blacklistJti,
  getUserCutoff,
  isJtiBlacklisted,
  revokeAllUserSessions,
} from '@/lib/sessionStore';
import { ConflictError, HttpError, ValidationError } from '@/lib/errors';
import { requireAuth } from '@/middlewares/requireAuth';
import { getEntitlements } from '@/lib/entitlements';
import {
  resendVerification,
  sendVerificationEmail,
  startOrReplaceVerification,
  VERIFICATION_LIMITS,
  verifyAndConsume,
} from '@/lib/signupVerification';
import { pickEmailLocaleFromRequest } from '@/lib/emailI18n';
import { getGoogleSettings, isGoogleEnabled, verifyGoogleIdToken } from '@/lib/googleOAuth';

const router = Router();

class InvalidCredentialsError extends HttpError {
  constructor() {
    super(401, t('backend-api:auth.invalid_credentials'));
  }
}

interface DbUser {
  id: number;
  email: string;
  passwordHash: string | null;
  name: string;
  role: string;
  preferencesJson: string | null;
  avatarUrl: string | null;
  createdAt: Date;
}

function toUserDTO(u: DbUser): UserDTO {
  return {
    id: u.id,
    email: u.email,
    name: u.name,
    role: (u.role === 'admin' ? 'admin' : 'user') as UserRole,
    avatarUrl: u.avatarUrl,
    createdAt: u.createdAt.toISOString(),
  };
}

const loginSchema = z.object({
  email: z.string().email().max(255),
  password: z.string().min(1).max(255),
});

/**
 * Endpoint público (sem auth) que devolve o IP "visto" pelo backend
 * + timestamp. Usado pelas telas de Login/Signup pra exibir trust
 * signals ("seu IP é X, todas as ações serão auditadas"). Não retorna
 * nada sensível.
 *
 * Honra `X-Forwarded-For` (Cloudflare/proxy) — pega o primeiro IP
 * da cadeia, que é o cliente real.
 */
router.get('/whoami', (req: Request, res: Response) => {
  const xff = req.headers['x-forwarded-for'];
  const cfIp = req.headers['cf-connecting-ip'] as string | undefined;
  const ip =
    cfIp?.trim() ||
    (typeof xff === 'string' ? xff.split(',')[0]?.trim() : null) ||
    req.socket.remoteAddress ||
    null;
  res.json({
    ip,
    userAgent: req.headers['user-agent'] ?? null,
    timestamp: new Date().toISOString(),
  });
});

/**
 * Emite par access + refresh em cookies HttpOnly. Retorna também o token
 * legado no body pra manter compat com clients antigos durante a
 * transição (depois do rollout, remover o `token` do payload).
 */
function issueAuthCookies(
  res: Response,
  claims: { uid: number; email: string; role: UserRole; wid: number },
): { legacyToken: string } {
  setAccessCookie(res, signAccessToken(claims));
  setRefreshCookie(res, signRefreshToken(claims, newJti()));
  return { legacyToken: signToken(claims) };
}

router.post('/login', async (req: Request, res: Response, next: NextFunction) => {
  try {
    const parsed = loginSchema.safeParse(req.body);
    if (!parsed.success) throw new ValidationError(t('backend-api:common.invalid_payload'), parsed.error.flatten());
    const { email, password } = parsed.data;

    const user = await prisma.user.findUnique({
      where: { email: email.toLowerCase() },
      include: { workspace: { select: { deletedAt: true } } },
    });
    if (!user) throw new InvalidCredentialsError();
    // Conta criada apenas via Google OAuth — sem senha local.
    if (!user.passwordHash) throw new InvalidCredentialsError();
    const ok = await verifyPassword(password, user.passwordHash);
    if (!ok) throw new InvalidCredentialsError();
    // Workspace desativado pelo admin (soft-delete) — bloqueia acesso.
    if (user.workspace.deletedAt) throw new HttpError(403, t('backend-api:auth.account_disabled'));

    const dto = toUserDTO(user);
    const { legacyToken } = issueAuthCookies(res, {
      uid: user.id,
      email: user.email,
      role: dto.role,
      wid: user.workspaceId,
    });
    const response: AuthResponse = { token: legacyToken, user: dto };
    res.json(response);
  } catch (err) {
    next(err);
  }
});

/**
 * Endpoint público (sem auth) que devolve a config necessária pro front
 * inicializar o botão "Continuar com Google". O `clientId` NÃO é segredo
 * — qualquer site que use GIS embute no HTML — então pode sair daqui sem
 * problema. Quando `enabled=false`, o front esconde o botão.
 */
router.get('/google/config', async (_req: Request, res: Response, next: NextFunction) => {
  try {
    const s = await getGoogleSettings();
    res.json({
      enabled: s.active && !!s.clientId,
      clientId: s.active ? s.clientId : null,
    });
  } catch (err) {
    next(err);
  }
});

// ── Google OAuth (Sign in with Google) ──────────────────────────────
//
// Fluxo: o front carrega Google Identity Services (GIS), o user clica
// "Continuar com Google" e o GIS devolve um `credential` (ID token JWT
// assinado pelo Google). O front posta esse credential aqui. A gente:
//   1. Verifica assinatura/audience/expiração via google-auth-library.
//   2. Match por `googleSub` → login direto.
//   3. Senão match por `email` (só se email_verified=true do Google)
//      → vincula `googleSub` ao user existente e loga.
//   4. Senão → auto-signup: cria Workspace + User role=owner +
//      WorkspaceSubscription Pro trialing 14d (mesmo SLA do /signup/verify).
//
// Não emite código de verificação por email — o próprio Google já
// confirmou a posse do email (`email_verified`).

const googleLoginSchema = z.object({
  credential: z.string().min(20).max(8192),
});

router.post('/google', async (req: Request, res: Response, next: NextFunction) => {
  try {
    if (!(await isGoogleEnabled())) {
      throw new HttpError(503, t('backend-api:auth.google_not_configured'));
    }
    const parsed = googleLoginSchema.safeParse(req.body);
    if (!parsed.success) throw new ValidationError(t('backend-api:common.invalid_payload'), parsed.error.flatten());

    let profile;
    try {
      profile = await verifyGoogleIdToken(parsed.data.credential);
    } catch (err) {
      throw new HttpError(401, t('backend-api:auth.google_token_invalid', { message: err instanceof Error ? err.message : String(err) }));
    }

    // 1) Match por googleSub.
    let user = await prisma.user.findUnique({ where: { googleSub: profile.sub } });

    // 2) Match por email — vincula se Google confirmou o email.
    if (!user) {
      const byEmail = await prisma.user.findUnique({ where: { email: profile.email } });
      if (byEmail) {
        if (!profile.emailVerified) {
          throw new HttpError(
            409,
            t('backend-api:auth.google_email_unverified_existing'),
          );
        }
        user = await prisma.user.update({
          where: { id: byEmail.id },
          data: {
            googleSub: profile.sub,
            avatarUrl: profile.picture ?? byEmail.avatarUrl,
          },
        });
      }
    }

    // 3) Auto-signup — cria Workspace + User + Subscription Free.
    //    Sem trial automático: o usuário entra no Free e pode iniciar um
    //    trial Pro depois (POST /billing/trial/start), se o admin habilitou.
    let workspaceId: number;
    if (!user) {
      if (!profile.emailVerified) {
        throw new HttpError(400, t('backend-api:auth.google_email_unverified'));
      }
      const freePlan = await prisma.plan.findUnique({ where: { code: 'free' } });
      if (!freePlan) throw new HttpError(500, t('backend-api:common.plan_catalog_not_initialized'));

      const workspaceName = profile.name || profile.email.split('@')[0] || 'Workspace';
      const slug = await uniqueSlug(slugify(workspaceName));

      const created = await prisma.$transaction(async (tx) => {
        const workspace = await tx.workspace.create({
          data: {
            name: workspaceName,
            slug,
            plan: 'free',
            serverLimit: freePlan.maxServers,
          },
        });
        const newUser = await tx.user.create({
          data: {
            workspaceId: workspace.id,
            email: profile.email,
            // passwordHash null — conta Google-only por enquanto.
            passwordHash: null,
            name: profile.name,
            role: 'owner',
            googleSub: profile.sub,
            avatarUrl: profile.picture,
          },
        });
        await tx.workspaceSubscription.create({
          data: {
            workspaceId: workspace.id,
            planId: freePlan.id,
            status: 'active',
            lifetime: false,
          },
        });
        return { workspace, user: newUser };
      });
      user = created.user;
      workspaceId = created.workspace.id;
    } else {
      workspaceId = user.workspaceId;
      // Workspace desativado pelo admin (soft-delete) — bloqueia acesso.
      const ws = await prisma.workspace.findUnique({
        where: { id: workspaceId },
        select: { deletedAt: true },
      });
      if (ws?.deletedAt) throw new HttpError(403, t('backend-api:auth.account_disabled'));
      // Atualiza avatar a cada login (Google pode ter trocado).
      if (profile.picture && profile.picture !== user.avatarUrl) {
        await prisma.user.update({
          where: { id: user.id },
          data: { avatarUrl: profile.picture },
        });
      }
    }

    const dto = toUserDTO(user);
    const { legacyToken } = issueAuthCookies(res, {
      uid: user.id,
      email: user.email,
      role: dto.role,
      wid: workspaceId,
    });
    res.json({ token: legacyToken, user: dto } satisfies AuthResponse);
  } catch (err) {
    next(err);
  }
});

/**
 * Logout — limpa cookies, e se houver refresh token, blacklista o jti.
 * NÃO exige requireAuth pra funcionar mesmo com access expirado (caso
 * comum: usuário ficou inativo, access morreu, ele clica em "sair").
 */
router.post('/logout', async (req: Request, res: Response) => {
  try {
    const refreshRaw: unknown = req.cookies?.[COOKIE_REFRESH];
    if (typeof refreshRaw === 'string' && refreshRaw.length > 0) {
      const decoded = verifyRefreshToken(refreshRaw);
      if (decoded) {
        await blacklistJti(decoded.jti, remainingSecondsFromExp(decoded.exp));
      }
    }
  } catch {
    // best-effort: nunca falha logout
  }
  clearAuthCookies(res);
  res.json({ ok: true });
});

/**
 * Refresh — recebe refresh token via cookie, valida, rotaciona (emite
 * novo par access+refresh com jti novo) e blacklista o anterior.
 *
 * Segurança:
 *   • verifica kind=refresh
 *   • verifica blacklist (token já foi usado?)
 *   • verifica cutoff do usuário (logout-everywhere?)
 *   • se válido: rota emite novo par, blacklista o jti antigo
 *   • se inválido: limpa cookies, 401
 *
 * Não detecta reuse explicitamente (TODO Fase B+): pra detectar, teríamos
 * que guardar o jti emitido por sessão e comparar — fora do escopo agora.
 * O blacklist do antigo + cutoff já cobre 95% dos casos.
 */
router.post('/refresh', async (req: Request, res: Response, next: NextFunction) => {
  try {
    const raw: unknown = req.cookies?.[COOKIE_REFRESH];
    if (typeof raw !== 'string' || raw.length === 0) {
      throw new HttpError(401, t('backend-api:auth.refresh_cookie_missing'));
    }
    const decoded = verifyRefreshToken(raw);
    if (!decoded) {
      clearAuthCookies(res);
      throw new HttpError(401, t('backend-api:auth.refresh_token_invalid'));
    }
    if (await isJtiBlacklisted(decoded.jti)) {
      // Reuse detectado. Por precaução, revoga TODAS as sessões do user
      // — se alguém roubou esse token, todas as outras emissões viram pó.
      await revokeAllUserSessions(decoded.uid);
      clearAuthCookies(res);
      throw new HttpError(401, t('backend-api:auth.refresh_token_reused'));
    }
    const cutoff = await getUserCutoff(decoded.uid);
    if (cutoff !== null && decoded.iat < cutoff) {
      clearAuthCookies(res);
      throw new HttpError(401, t('backend-api:auth.session_revoked'));
    }

    // Valida que o user ainda existe e o workspace não foi desativado.
    const user = await prisma.user.findUnique({
      where: { id: decoded.uid },
      include: { workspace: { select: { deletedAt: true } } },
    });
    if (!user) {
      clearAuthCookies(res);
      throw new HttpError(401, t('backend-api:auth.user_missing'));
    }
    if (user.workspace.deletedAt) {
      clearAuthCookies(res);
      throw new HttpError(401, t('backend-api:auth.account_inactive'));
    }

    // Rotação: blacklista o jti antigo e emite par novo.
    await blacklistJti(decoded.jti, remainingSecondsFromExp(decoded.exp));
    issueAuthCookies(res, {
      uid: decoded.uid,
      email: decoded.email,
      role: decoded.role,
      wid: decoded.wid,
    });
    res.status(204).end();
  } catch (err) {
    next(err);
  }
});

/**
 * Logout-everywhere — revoga TODAS as sessões do usuário atual.
 *
 * Como funciona:
 *   1. Seta um cutoff timestamp em Redis (sct:auth:cutoff:<uid>)
 *   2. No próximo refresh de qualquer dispositivo, se o refresh.iat < cutoff,
 *      é rejeitado → cookie limpo → login screen
 *   3. Para o dispositivo atual, limpa cookies imediatamente (ele já sente)
 *
 * Casos de uso: usuário esqueceu sessão num computador público, suspeita
 * de invasão, troca de senha, ou só quer "limpar geral".
 *
 * Importante: o access token do dispositivo atual (15min) continua válido
 * até expirar, mas como o cookie foi limpo, ele não é mais enviado. Outros
 * dispositivos podem usar o access deles por até 15min — esse é o preço
 * da arquitetura stateless. Para fechar essa janela completamente seria
 * necessário validar access tokens contra o cutoff também (deixei como
 * TODO; não bloqueia).
 */
router.post('/logout-all', requireAuth, async (req: Request, res: Response, next: NextFunction) => {
  try {
    if (!req.user) throw new HttpError(401, t('backend-api:common.unauthenticated'));
    await revokeAllUserSessions(req.user.uid);
    // Bonus: também blacklista o refresh do dispositivo atual pra que
    // ele não consiga rotacionar nem por engano (mesmo que iat caia
    // exatamente no segundo do cutoff).
    const refreshRaw: unknown = req.cookies?.[COOKIE_REFRESH];
    if (typeof refreshRaw === 'string' && refreshRaw.length > 0) {
      const decoded = verifyRefreshToken(refreshRaw);
      if (decoded) {
        await blacklistJti(decoded.jti, remainingSecondsFromExp(decoded.exp));
      }
    }
    clearAuthCookies(res);
    res.json({ ok: true });
  } catch (err) {
    next(err);
  }
});

// ── Signup público (2 etapas) ────────────────────────────────────────
//
// Fluxo:
//   1. POST /signup       → persiste cadastro pendente em
//      SignupVerification + envia código 9 dígitos por email. NÃO cria
//      User/Workspace ainda.
//   2. POST /signup/verify → valida o código, e SÓ AÍ cria Workspace +
//      User (role=owner) + WorkspaceSubscription Pro trialing 14d numa
//      transaction. Retorna AuthResponse (token + user) → auto-login.
//   3. POST /signup/resend → regera código + reenvia (limite 3x).
//
// Pré-checagens em /signup:
//   • email já cadastrado como User? 409.
//   • catálogo de planos não inicializado? 500.
//   • SMTP desativado? 503 (não persiste — sem email não vai chegar).

const signupSchema = z.object({
  name: z.string().trim().min(2).max(120),
  workspaceName: z.string().trim().min(2).max(120),
  email: z.string().email().max(255),
  password: z.string().min(8, 'backend-api:validation.min_8_chars').max(255),
});

function slugify(s: string): string {
  return s
    .toLowerCase()
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 40) || 'workspace';
}

async function uniqueSlug(base: string): Promise<string> {
  let candidate = base;
  for (let i = 0; i < 25; i++) {
    const existing = await prisma.workspace.findUnique({ where: { slug: candidate } });
    if (!existing) return candidate;
    candidate = `${base}-${Math.random().toString(36).slice(2, 6)}`;
  }
  throw new HttpError(500, t('backend-api:auth.slug_generation_failed'));
}

router.post('/signup', async (req: Request, res: Response, next: NextFunction) => {
  try {
    const parsed = signupSchema.safeParse(req.body);
    if (!parsed.success) throw new ValidationError(t('backend-api:common.invalid_payload'), parsed.error.flatten());
    const { name, workspaceName, email, password } = parsed.data;
    const emailLower = email.toLowerCase();

    const existing = await prisma.user.findUnique({ where: { email: emailLower } });
    if (existing) throw new ConflictError(t('backend-api:auth.email_taken'));

    const proPlan = await prisma.plan.findUnique({ where: { code: 'pro' } });
    if (!proPlan) {
      throw new HttpError(500, t('backend-api:common.plan_catalog_not_initialized'));
    }

    const passwordHash = await hashPassword(password);
    const ip =
      (req.headers['x-forwarded-for'] as string | undefined)?.split(',')[0]?.trim() ||
      req.socket.remoteAddress ||
      null;

    const rec = await startOrReplaceVerification({
      email: emailLower,
      name,
      workspaceName,
      passwordHash,
      ip,
    });

    const locale = pickEmailLocaleFromRequest(req);
    const sent = await sendVerificationEmail(rec, { sourceIp: ip, locale });
    if (!sent.ok) {
      // SMTP fora do ar / desativado. Não conseguimos avisar o user
      // por email — não adianta deixar a verificação pendente. 503
      // pra o frontend mostrar mensagem clara.
      throw new HttpError(
        503,
        t('backend-api:auth.verification_email_failed', { reason: sent.error ?? t('backend-api:common.unknown_error') }),
      );
    }

    res.status(202).json({
      ok: true,
      email: emailLower,
      expiresInMinutes: VERIFICATION_LIMITS.ttlMinutes,
      codeLength: VERIFICATION_LIMITS.codeLength,
    });
  } catch (err) {
    next(err);
  }
});

const verifySchema = z.object({
  email: z.string().email().max(255),
  code: z.string().regex(/^\d{9}$/, 'backend-api:validation.code_9_digits'),
});

router.post('/signup/verify', async (req: Request, res: Response, next: NextFunction) => {
  try {
    const parsed = verifySchema.safeParse(req.body);
    if (!parsed.success) throw new ValidationError(t('backend-api:common.invalid_payload'), parsed.error.flatten());
    const { email, code } = parsed.data;
    const emailLower = email.toLowerCase();

    // Recheck — race: alguém pode ter criado conta com esse email
    // entre /signup e /verify (improvável mas defensivo).
    const existingUser = await prisma.user.findUnique({ where: { email: emailLower } });
    if (existingUser) throw new ConflictError(t('backend-api:auth.email_taken'));

    // Signup entra no Free. Sem trial automático — a oferta de trial Pro
    // é opcional (admin habilita) e disparada depois via
    // POST /billing/trial/start. Upgrade pago continua via checkout.
    const freePlan = await prisma.plan.findUnique({ where: { code: 'free' } });
    if (!freePlan) throw new HttpError(500, t('backend-api:common.plan_catalog_not_initialized'));

    let rec;
    try {
      rec = await verifyAndConsume(emailLower, code);
    } catch (err) {
      // Mensagens do verifyAndConsume são amigáveis — propaga como 400.
      throw new ValidationError(err instanceof Error ? err.message : String(err));
    }

    const slug = await uniqueSlug(slugify(rec.workspaceName));

    const { workspace, user } = await prisma.$transaction(async (tx) => {
      const workspace = await tx.workspace.create({
        data: {
          name: rec.workspaceName,
          slug,
          plan: 'free',
          serverLimit: freePlan.maxServers,
        },
      });
      const user = await tx.user.create({
        data: {
          workspaceId: workspace.id,
          email: rec.email,
          passwordHash: rec.passwordHash,
          name: rec.name,
          role: 'owner',
        },
      });
      await tx.workspaceSubscription.create({
        data: {
          workspaceId: workspace.id,
          planId: freePlan.id,
          status: 'active',
          lifetime: false,
        },
      });
      return { workspace, user };
    });

    const dto = toUserDTO(user);
    const { legacyToken } = issueAuthCookies(res, {
      uid: user.id,
      email: user.email,
      role: dto.role,
      wid: workspace.id,
    });
    res.status(201).json({ token: legacyToken, user: dto } satisfies AuthResponse);
  } catch (err) {
    next(err);
  }
});

const resendSchema = z.object({ email: z.string().email().max(255) });

router.post('/signup/resend', async (req: Request, res: Response, next: NextFunction) => {
  try {
    const parsed = resendSchema.safeParse(req.body);
    if (!parsed.success) throw new ValidationError(t('backend-api:common.invalid_payload'), parsed.error.flatten());
    const emailLower = parsed.data.email.toLowerCase();
    let rec;
    try {
      rec = await resendVerification(emailLower);
    } catch (err) {
      throw new ValidationError(err instanceof Error ? err.message : String(err));
    }
    const resendIp =
      (req.headers['x-forwarded-for'] as string | undefined)?.split(',')[0]?.trim() ||
      req.socket.remoteAddress ||
      null;
    const resendLocale = pickEmailLocaleFromRequest(req);
    const sent = await sendVerificationEmail(rec, { sourceIp: resendIp, locale: resendLocale });
    if (!sent.ok) {
      throw new HttpError(503, t('backend-api:auth.resend_email_failed', { reason: sent.error ?? t('backend-api:common.unknown_error') }));
    }
    res.json({
      ok: true,
      email: emailLower,
      expiresInMinutes: VERIFICATION_LIMITS.ttlMinutes,
      resendsRemaining: VERIFICATION_LIMITS.maxResends - rec.resendCount,
    });
  } catch (err) {
    next(err);
  }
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

/**
 * Plano + features ativas do workspace logado. Lido pelo hook
 * `useEntitlements` no frontend a cada login + a cada N min via
 * polling. Pra invalidar imediatamente após mudança de subscription,
 * chame `invalidate(wid)` na lib + force refetch no client.
 */
router.get('/me/entitlements', requireAuth, async (req: Request, res: Response, next: NextFunction) => {
  try {
    const ent = await getEntitlements(req.user!.wid);
    // Internal struct usa server.id (int). Pra UI, converte pra
    // publicId (string) — é o que o frontend tem em ServerDTO.id.
    const internalIds = Object.keys(ent.addonsByServer).map((k) => Number(k));
    let pidByInternal: Record<number, string> = {};
    if (internalIds.length > 0) {
      const rows = await prisma.server.findMany({
        where: { workspaceId: req.user!.wid, id: { in: internalIds } },
        select: { id: true, publicId: true },
      });
      pidByInternal = Object.fromEntries(rows.map((r) => [r.id, r.publicId]));
    }
    const addonsByServer: Record<string, string[]> = {};
    for (const [intId, features] of Object.entries(ent.addonsByServer)) {
      const pid = pidByInternal[Number(intId)];
      if (pid) addonsByServer[pid] = features;
    }
    res.json({
      ...ent,
      addonsByServer,
    });
  } catch (err) {
    next(err);
  }
});

// ── Preferences ─────────────────────────────────────────────────────

const DEFAULT_PREFS: UserPreferences = {
  dark: true,
  accent: '#f97316',
  displayFont: 'Lilita One',
  vulnNotifySeverities: ['critical'],
  sessionIdleTimeoutMin: 30,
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
  activityViewMaxCount: z.number().int().positive().max(10_000).optional(),
  activityViewMaxDays: z.number().int().positive().max(365).optional(),
  vulnNotifySeverities: z
    .array(z.enum(['critical', 'high', 'medium', 'low']))
    .max(4)
    .optional(),
  // Qualquer idioma que exista em locales/ (a lista cresce sem mexer aqui).
  locale: z.string().max(35).refine(isSupportedLocale, 'backend-api:validation.locale_unavailable').optional(),
  // Auto-logout por inatividade (min). Range 5–480; teto duro do refresh (7d) vale por cima.
  sessionIdleTimeoutMin: z.number().int().min(5).max(480).optional(),
  changelogLastSeenVersion: z.string().max(40).optional(),
  notificationsLastSeenAt: z.string().datetime().optional(),
  notificationsBrowserEnabled: z.boolean().optional(),
  notificationsLastDigestAt: z.string().datetime().optional(),
});

router.patch('/me/preferences', requireAuth, async (req: Request, res: Response, next: NextFunction) => {
  try {
    const parsed = prefsSchema.safeParse(req.body);
    if (!parsed.success) throw new ValidationError(t('backend-api:auth.invalid_preferences'), parsed.error.flatten());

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
      .min(8, 'backend-api:validation.min_8_chars')
      .max(255, 'backend-api:validation.max_255_chars'),
  })
  .refine((d) => d.currentPassword !== d.newPassword, {
    message: 'backend-api:validation.new_password_same',
    path: ['newPassword'],
  });

router.post('/me/password', requireAuth, async (req: Request, res: Response, next: NextFunction) => {
  try {
    const parsed = changePasswordSchema.safeParse(req.body);
    if (!parsed.success) throw new ValidationError(t('backend-api:auth.invalid_password'), parsed.error.flatten());

    const user = await prisma.user.findUnique({ where: { id: req.user!.uid } });
    if (!user) throw new InvalidCredentialsError();
    if (!user.passwordHash) {
      // Conta Google-only ainda não tem senha — usuário precisa do fluxo
      // "definir senha" (não implementado ainda). Por ora bloqueamos.
      throw new HttpError(400, t('backend-api:auth.google_account_no_password'));
    }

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

  // Defense in depth: o boot já falha antes (index.ts) quando o admin
  // inicial seria criado com senha fraca. Se alguém chamar bootstrap
  // diretamente (script/teste), não criamos admin fraco — só logamos.
  if (!isAdminPasswordStrong(password)) {
    console.error(
      '[auth] ADMIN_PASSWORD fraco no 1º boot — admin NÃO criado. ' +
        'Use 12+ caracteres com maiúscula, número e especial.',
    );
    return;
  }

  const freePlan = await prisma.plan.findUnique({ where: { code: 'free' } });
  if (!freePlan) {
    // Catálogo de planos não inicializado (1º boot: o boot roda
    // ensureBillingCatalog antes do bootstrap — se falhou, retry no
    // próximo boot). Não criar admin sem subscription: /me/entitlements
    // e o admin de billing esperam o registro.
    console.error(
      '[auth] bootstrap pulado: catálogo de planos ainda não inicializado',
    );
    return;
  }

  const passwordHash = await hashPassword(password);
  // Workspace próprio + subscription, no MESMO padrão do signup
  // (Workspace + User + WorkspaceSubscription em 1 transação). Em banco
  // novo não existe workspace id=1 (default do workspaceId do User) —
  // criar o admin sem workspace dava P2003 na FK User_workspaceId_fkey.
  await prisma.$transaction(async (tx) => {
    const workspace = await tx.workspace.create({
      data: {
        name: 'sCenter',
        slug: await uniqueSlug(slugify('scenter')),
        plan: 'free',
        serverLimit: freePlan.maxServers,
      },
    });
    await tx.user.create({
      data: {
        workspaceId: workspace.id,
        email,
        passwordHash,
        name,
        role: 'admin',
      },
    });
    await tx.workspaceSubscription.create({
      data: {
        workspaceId: workspace.id,
        planId: freePlan.id,
        status: 'active',
        lifetime: false,
      },
    });
  });
  console.log(`✓ admin inicial criado · ${email}`);
}

export default router;
