/**
 * SessionsController (BFF) — thin delegation to SessionsService. Covers:
 *   - GET /sessions returns service list result for the session userId
 *   - DELETE /sessions/:id forwards string UUID + session userId, returns 204
 *   - :id is a string param (UUID, not int)
 *   - missing/non-user session sub throws
 */
jest.mock('../../config/environment', () => ({
  env: {
    SYSTEM_KEY: 'test-sys-key',
    TLS_ENABLED: false,
    BACKEND_TCP_HOST: '127.0.0.1',
    BACKEND_TCP_PORT: 4004,
    AUTH_TCP_HOST: '127.0.0.1',
    AUTH_TCP_PORT: 4003,
    NODE_ENV: 'test',
    SESSION_COOKIE_TTL: 900,
    REFRESH_COOKIE_TTL: 2_592_000,
    SESSION_COOKIE_SECRET: 'test-session-secret',
  },
}));

import 'reflect-metadata';
import { SessionsController } from './sessions.controller';

function makeServiceMock() {
  return {
    listForUser: jest.fn().mockResolvedValue({ sessions: [] }),
    revoke: jest.fn().mockResolvedValue({ ok: true }),
  };
}

function sessionReq(userId: number) {
  return {
    session: { sub: `u:${userId}`, type: 'user' },
  } as any;
}

describe('SessionsController (BFF)', () => {
  let svc: ReturnType<typeof makeServiceMock>;
  let controller: SessionsController;

  beforeEach(() => {
    svc = makeServiceMock();
    controller = new SessionsController(svc as any);
  });

  describe('GET /sessions', () => {
    it('maps backend SessionRow[] to FE SessionSummary[] (drops userId/revokedAt, adds current=false, ISO-formats dates)', async () => {
      const rows = [
        {
          id: '11111111-1111-1111-1111-111111111111',
          userId: 42,
          userAgent: 'curl/8',
          ip: '127.0.0.1',
          createdAt: new Date('2026-04-19T00:00:00Z'),
          lastSeenAt: new Date('2026-04-20T00:00:00Z'),
          revokedAt: null,
        },
      ];
      svc.listForUser.mockResolvedValue({ sessions: rows });

      const out = await controller.list(sessionReq(42));

      expect(svc.listForUser).toHaveBeenCalledWith(42);
      expect(out).toEqual({
        sessions: [
          {
            id: '11111111-1111-1111-1111-111111111111',
            userAgent: 'curl/8',
            ip: '127.0.0.1',
            createdAt: '2026-04-19T00:00:00.000Z',
            lastSeenAt: '2026-04-20T00:00:00.000Z',
            current: false,
          },
        ],
      });
    });

    it('flags the row whose id === session.sid as the current device (and only that one)', async () => {
      // Regression guard for the "This device" badge: the BFF session cookie
      // now carries the active-sessions `sid`, so the controller must mark the
      // matching row current — and leave every other row false.
      const rows = [
        {
          id: 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa',
          userId: 9,
          userAgent: 'Firefox',
          ip: '10.0.0.1',
          createdAt: new Date('2026-05-01T00:00:00Z'),
          lastSeenAt: new Date('2026-05-03T00:00:00Z'),
          revokedAt: null,
        },
        {
          id: 'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb',
          userId: 9,
          userAgent: 'Chrome',
          ip: '10.0.0.2',
          createdAt: new Date('2026-05-01T00:00:00Z'),
          lastSeenAt: new Date('2026-05-02T00:00:00Z'),
          revokedAt: null,
        },
      ];
      svc.listForUser.mockResolvedValue({ sessions: rows });

      const req = {
        session: { sub: 'u:9', type: 'user', sid: 'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb' },
      } as any;
      const out = await controller.list(req);

      const current = out.sessions.find((s) => s.id === 'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb');
      const other = out.sessions.find((s) => s.id === 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa');
      expect(current?.current).toBe(true);
      expect(other?.current).toBe(false);
      expect(out.sessions.filter((s) => s.current)).toHaveLength(1);
    });

    it('marks no row current when the session carries no sid (back-compat cookie)', async () => {
      const rows = [
        {
          id: 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa',
          userId: 9,
          userAgent: 'Firefox',
          ip: '10.0.0.1',
          createdAt: new Date('2026-05-01T00:00:00Z'),
          lastSeenAt: new Date('2026-05-03T00:00:00Z'),
          revokedAt: null,
        },
      ];
      svc.listForUser.mockResolvedValue({ sessions: rows });

      const out = await controller.list(sessionReq(9));
      expect(out.sessions.every((s) => s.current === false)).toBe(true);
    });

    it('tolerates a bare-array backend response (fallback path)', async () => {
      // Older / direct backend wiring may return SessionRow[] without the
      // {sessions: ...} envelope — controller must normalise either shape.
      svc.listForUser.mockResolvedValue([
        {
          id: 'abc',
          userId: 1,
          userAgent: null,
          ip: null,
          createdAt: '2026-04-19T00:00:00.000Z',
          lastSeenAt: '2026-04-20T00:00:00.000Z',
          revokedAt: null,
        },
      ] as any);

      const out = await controller.list(sessionReq(1));
      expect(out.sessions).toHaveLength(1);
      expect(out.sessions[0]).toMatchObject({ id: 'abc', current: false });
    });

    it('throws when session sub is missing', async () => {
      // `list` is async now (awaits the service call) — the userId guard
      // still throws synchronously inside the async function, surfacing as
      // a rejected promise. Test the reject path explicitly.
      await expect(controller.list({ session: {} } as any)).rejects.toThrow(
        'no userId in session',
      );
      expect(svc.listForUser).not.toHaveBeenCalled();
    });
  });

  describe('DELETE /sessions/:id', () => {
    it('forwards string id + session userId and returns void (204)', async () => {
      const id = 'abcdef01-2345-6789-abcd-ef0123456789';
      const out = await controller.revoke(id, sessionReq(42));

      expect(svc.revoke).toHaveBeenCalledWith({ sessionId: id, userId: 42 });
      expect(out).toBeUndefined();
    });

    it('passes id straight through as a string (no int parsing)', async () => {
      // A non-numeric UUID would explode under ParseIntPipe — assert the
      // controller accepts the raw string parameter unchanged.
      const id = 'not-a-number-uuid-style';
      await controller.revoke(id, sessionReq(7));
      expect(svc.revoke).toHaveBeenCalledWith({ sessionId: id, userId: 7 });
    });
  });
});
