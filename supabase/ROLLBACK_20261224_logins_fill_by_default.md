# Rollback: logins fill by default

This undoes `supabase/migrations/20261224000000_logins_fill_by_default.sql`. No tool runs it as a migration. Run it by hand in the Supabase SQL editor, as one piece, as the database owner, only if the saved HDFC and PNB logins have to go back to "I type the login".

## What changes

Each login the migration moved to filling goes back to `user_types`, but only if it is still at `autofill`. A login whose person has since chosen another mode in Settings keeps that choice. Caps and cool-offs are not touched. New logins saved by the app still start at filling, because the app sets that, not the database. To stop that too, put back the app from before this change.

## Put the old modes back

```sql
begin;

update public.provider_logins l
set login_mode = b.login_mode
from public.migration_20261224_login_mode_before b
where b.login_id = l.id and l.login_mode = 'autofill';

truncate table public.migration_20261224_login_mode_before;

commit;
```

The empty list table stays. It marks that the migration has run, so running the migrations folder again in name order, as README.md says for an existing project, does not move these logins back to filling. To apply the migration again on purpose, drop the table by hand first. It still stops while any HDFC or PNB login fills, which after a rollback is usual, because the app keeps saving new logins at filling. Then move the logins by hand instead.

## Check

`supabase/verify_20261224_logins_fill_by_default.sql` checks the migration, not the rollback, and the rollback empties its list. Check by hand instead. This lists the HDFC and PNB logins still at filling. After the rollback, each one should be a login its person moved to filling in Settings, or one the app saved after the release.

```sql
select id, provider, created_at from public.provider_logins
where provider in ('hdfc', 'pnb') and login_mode = 'autofill'
order by created_at;
```

## Keep the release

Once the release is kept, empty the list table. Do not drop it: it marks that the migration has run, and without it a second run would move logins a person set to "I type the login" back to filling.

```sql
truncate table public.migration_20261224_login_mode_before;
```
