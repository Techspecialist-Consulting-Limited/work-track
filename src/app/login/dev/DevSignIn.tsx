import { DEV_ACCOUNTS } from "@/lib/auth/dev/accounts.mjs";
import { mockAuthEnabled } from "@/lib/env/environment.mjs";
import { signInAsDevAccount } from "./actions";

/** Development only. Never part of a production build. */
export function DevSignIn() {
  if (!mockAuthEnabled()) return null;
  return (
    <form action={signInAsDevAccount} className="wt-auth__dev" aria-labelledby="wt-dev-heading">
      <p id="wt-dev-heading">Development accounts with made-up data</p>
      <div className="wt-auth__dev-accounts">
        {Object.entries(DEV_ACCOUNTS).map(([key, account]) => (
          <button key={key} type="submit" name="account" value={key} className="wt-ghost">
            Continue as {account.label}
          </button>
        ))}
      </div>
    </form>
  );
}
