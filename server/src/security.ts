import crypto from "node:crypto";
import { config } from "./config.js";

type Session = { user: string; expiresAt: number };
const sessions = new Map<string, Session>();

export function login(username: string, password: string): string | null {
  const expected = config.users.get(username);
  if (expected === undefined || !safeEqual(password, expected)) return null;

  const token = crypto.randomBytes(32).toString("hex");
  sessions.set(token, {
    user: username,
    expiresAt: Date.now() + config.sessionHours * 60 * 60 * 1000
  });
  return token;
}

export function authenticate(token: string | undefined): { user: string } | null {
  if (!token) return null;
  const session = sessions.get(token);
  if (!session) return null;
  if (session.expiresAt <= Date.now()) {
    sessions.delete(token);
    return null;
  }
  return { user: session.user };
}

function safeEqual(a: string, b: string): boolean {
  const aa = Buffer.from(a);
  const bb = Buffer.from(b);
  return aa.length === bb.length && crypto.timingSafeEqual(aa, bb);
}
