import {
  Controller,
  Delete,
  Get,
  HttpCode,
  Param,
  Post,
  Req,
  UseGuards,
} from '@nestjs/common';
import { SessionsService } from './sessions.service';
import { SessionGuard } from '../../auth/session.guard';
import { parseSub } from '../../auth/cookie.service';

interface SessionRequest {
  session?: { sub?: string; type?: string; sid?: string };
}

function getUserId(req: SessionRequest): number {
  const sub = req.session?.sub;
  if (!sub) throw new Error('no userId in session');
  const { type, numericId } = parseSub(sub);
  if (type !== 'user') throw new Error('no userId in session');
  return numericId;
}

/**
 * Backend `SessionRow` shape, plus the FE-facing fields the controller
 * surfaces. Kept inline (not imported) so the BFF doesn't reach into backend
 * source. Date instances or ISO strings are both tolerated on the wire — the
 * mapper normalises to ISO string.
 */
interface BackendSessionRow {
  id: string;
  userId: number;
  userAgent: string | null;
  ip: string | null;
  createdAt: string | Date;
  lastSeenAt: string | Date;
  revokedAt: string | Date | null;
}

interface SessionSummary {
  id: string;
  userAgent: string | null;
  ip: string | null;
  createdAt: string;
  lastSeenAt: string;
  current: boolean;
}

function isoString(v: string | Date): string {
  return v instanceof Date ? v.toISOString() : v;
}

/**
 * Active-sessions surface (EPIC-02 §2.2.4 / T26 BFF half). Lets a user see
 * every device currently logged in under their account and revoke any one
 * of them. The `id` here is the server-minted UUID stored in `user_sessions`
 * (cookie-addressable, not enumerable) — NOT the numeric user id, so the
 * route param stays a string and skips `ParseIntPipe`.
 *
 * Global prefix `api/v1` is applied by `main.ts`.
 */
@Controller('sessions')
@UseGuards(SessionGuard)
export class SessionsController {
  constructor(private readonly service: SessionsService) {}

  /**
   * FE-facing active-sessions snapshot — wraps backend `SessionRow[]` into
   * `{ sessions: SessionSummary[] }` matching `frontend/src/lib/sessions.ts`.
   * Drops backend-internal fields (`userId`, `revokedAt`) and adds `current`.
   *
   * `current` flags the caller's own row: the session cookie now carries the
   * `sid` (`user_sessions.id`) bound at login and preserved across refreshes,
   * so the row whose `id === req.session.sid` is "This device". Cookies minted
   * before `sid` shipped simply have no current row (back-compat).
   */
  @Get()
  async list(@Req() req: SessionRequest): Promise<{ sessions: SessionSummary[] }> {
    const currentSid = req.session?.sid;
    const raw = (await this.service.listForUser(getUserId(req))) as
      | { sessions?: BackendSessionRow[] }
      | BackendSessionRow[]
      | null
      | undefined;
    const rows: BackendSessionRow[] = Array.isArray(raw)
      ? raw
      : Array.isArray(raw?.sessions)
        ? raw!.sessions!
        : [];
    const sessions: SessionSummary[] = rows.map((r) => ({
      id: r.id,
      userAgent: r.userAgent,
      ip: r.ip,
      createdAt: isoString(r.createdAt),
      lastSeenAt: isoString(r.lastSeenAt),
      current: currentSid != null && r.id === currentSid,
    }));
    return { sessions };
  }

  @Delete(':id')
  @HttpCode(204)
  async revoke(@Param('id') id: string, @Req() req: SessionRequest): Promise<void> {
    await this.service.revoke({ sessionId: id, userId: getUserId(req) });
  }

  /**
   * FE "Revoke all sessions" button. Revokes every non-revoked row for
   * the caller (their current session included — the BFF cookie has no
   * `sid` claim today so we can't spare a specific row). The FE is
   * expected to chain its logout flow right after to clear local state;
   * the cookie is effectively invalidated within one validateToken
   * probe either way.
   *
   * Returns `{ revokedCount }` so the UI can show "Signed out of N
   * devices". Declared BEFORE `@Delete(':id')` style routes not
   * because of ordering (different verbs) but to keep the bulk op
   * visibly separate in the class body.
   */
  @Post('revoke-all')
  @HttpCode(200)
  async revokeAll(@Req() req: SessionRequest): Promise<{ revokedCount: number }> {
    const result = await this.service.revokeAll(getUserId(req));
    return { revokedCount: result?.revokedCount ?? 0 };
  }
}
