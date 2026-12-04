import path from "node:path";

function required(name: string): string {
  const value = process.env[name];
  if (!value) throw new Error(`Missing required environment variable: ${name}`);
  return value;
}

export const config = {
  vault: path.resolve(required("CHRONICLER_VAULT")),
  host: process.env.HOST ?? "0.0.0.0",
  port: Number(process.env.PORT ?? 8080),
  sessionHours: Number(process.env.SESSION_HOURS ?? 720),
  users: parseUsers(required("CHRONICLER_USERS")),
  masterUser: process.env.CHRONICLER_MASTER_USER ?? "master",
  masterOnlyDirs: (process.env.CHRONICLER_MASTER_ONLY_DIRS ?? "").split(",").map(x => x.trim().replaceAll("\\", "/").replace(/^\/+|\/+$/g, "")).filter(Boolean)
};

function parseUsers(raw: string): Map<string, string> {
  const users = new Map<string, string>();
  for (const item of raw.split(",")) {
    const index = item.indexOf(":");
    if (index <= 0) throw new Error("CHRONICLER_USERS must use username:password pairs");
    users.set(item.slice(0, index), item.slice(index + 1));
  }
  return users;
}
