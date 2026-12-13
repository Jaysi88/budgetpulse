# Optional cloud sync

The app works with no account and no network. Cloud sync is a spare copy of the same budget, for a phone you sign into. It stays **off** until both `SUPABASE_URL` and `SUPABASE_ANON_KEY` in `config.js` are filled in. Until then the sync code does not contact any server.

Saved budgets on the phone stay under the existing `budgetpulse.*` keys. Turning sync on does not rename them.

## What you create

1. A Supabase project of your own. This repository does not ship a project or any keys.
2. Email sign-in (magic link). It is on by default for new Supabase projects.
3. The table in `supabase/migrations/20261213193000_create_budgets.sql`. Paste that file into the SQL editor and run it.

The table holds **one row per user**. The row is the budget document (`doc`) plus `updated_at`. The document is either plain JSON or a sealed blob (see below).

## Keys

In `config.js` set:

- `SUPABASE_URL` to the project URL (`https://<project>.supabase.co`)
- `SUPABASE_ANON_KEY` to the **anon / publishable** key

Do not put the service-role key, a secret key, or the database password in the app. The page is public. Anyone who can load it can read those two values, which is why the database rules below matter.

## Redirect URL

In the Supabase dashboard, Authentication → URL configuration, add the exact address you open the app on, including a sub-folder if you use one (for example `https://jaysi88.github.io/budgetpulse/`). The sign-in email sends the browser back to that address.

## How a sync decides

Each save on the phone bumps a local revision. After a successful sync the phone remembers the revision it sent and the server time on the row.

- Cloud has no row yet, or only this phone changed: this phone is uploaded.
- Only the cloud changed (another phone saved, this one did not): the cloud copy replaces this phone.
- Both changed since the last sync: the app asks. **Keep this phone** uploads over the cloud. **Use cloud copy** replaces this phone. That is last-write-wins, with a prompt instead of a silent overwrite when both sides moved.

`updated_at` is set by the database on each write, so the clock on the phone is not the tie-break.

## Encryption

Leave the passphrase blank and the row is plain JSON. The database rules still stop other users from reading it, but anyone with your project's service-role key could.

Set a passphrase in Settings and the phone encrypts the document with AES-GCM before upload. The passphrase stays in `budgetpulse.sync` on this phone. It is not in the backup file and not in the row. A phone without the passphrase cannot read that cloud copy. Losing the passphrase means that cloud copy is unreadable; the phone's own copy is unchanged.

## Who can read the row

Row level security is on, and the anon role has no access. A signed-in user can read and write only the row whose `user_id` is their own account id. See the migration file for the policies.

## Limits

- One document per account, not a history of every edit. The phone keeps the last three local snapshots separately.
- Two phones that both edit offline will be asked to pick one copy. They do not merge field by field.
- The sign-in email has to be delivered. There is no password.
- Sync needs a network. With sync left off, or with the network down, the app is the same offline budget as before.
- This file is the setup. It does not create a Supabase project for you.
