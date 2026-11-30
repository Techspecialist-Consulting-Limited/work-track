/**
 * Development-only mock sign-in. Loaded only outside production builds (see
 * auth.ts), and inert unless mockAuthEnabled() holds. It supplies an identity;
 * roles still come from the database through the unchanged authorisation code.
 */
import Credentials from "next-auth/providers/credentials";
import { mockAuthEnabled } from "../../env/environment.mjs";
import { DEV_ACCOUNTS, DEV_PROVIDER_ID, DEV_TENANT_ID } from "./accounts.mjs";

export function devIdentity(account: unknown) {
  if (!mockAuthEnabled()) return null;
  if (typeof account !== "string" || !Object.hasOwn(DEV_ACCOUNTS, account)) return null;
  const found = DEV_ACCOUNTS[account as keyof typeof DEV_ACCOUNTS];
  return { id: found.oid, tid: DEV_TENANT_ID, name: found.name, email: found.email };
}

export function devProviders() {
  if (!mockAuthEnabled()) return [];
  return [
    Credentials({
      id: DEV_PROVIDER_ID,
      name: "Development accounts",
      credentials: { account: {} },
      authorize: (credentials) => devIdentity(credentials?.account),
    }),
  ];
}
