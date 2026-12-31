-- Staging: why the auth admin API fails with "Database error finding users".
-- Usual cause: users inserted with plain SQL (test seeds) have NULL in token columns that
-- Supabase Auth expects to be text. Run this first: it only counts.

select
  count(*) as users,
  count(*) filter (where confirmation_token is null) as null_confirmation_token,
  count(*) filter (where recovery_token is null) as null_recovery_token,
  count(*) filter (where email_change_token_new is null) as null_email_change_token_new,
  count(*) filter (where email_change is null) as null_email_change
from auth.users;

-- If any of the null_* numbers is above 0, run the repair below (select it and Run).
-- It only turns NULL into an empty string in those columns; nothing else changes.
--
-- update auth.users set
--   confirmation_token         = coalesce(confirmation_token, ''),
--   recovery_token             = coalesce(recovery_token, ''),
--   email_change_token_new     = coalesce(email_change_token_new, ''),
--   email_change               = coalesce(email_change, ''),
--   email_change_token_current = coalesce(email_change_token_current, ''),
--   phone_change               = coalesce(phone_change, ''),
--   phone_change_token         = coalesce(phone_change_token, ''),
--   reauthentication_token     = coalesce(reauthentication_token, '')
-- where confirmation_token is null
--    or recovery_token is null
--    or email_change_token_new is null
--    or email_change is null
--    or email_change_token_current is null
--    or phone_change is null
--    or phone_change_token is null
--    or reauthentication_token is null;
