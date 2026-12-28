-- The Emails page: people who signed up for the beta app (or "Stay informed") are on the list too, as "Beta app sign-up".
-- Run AFTER supabase/free-month-3.sql. Safe to run twice. It only changes what the Emails page shows. Nobody is emailed.
do $do$
declare d text := pg_get_functiondef('public.admin_email_list()'::regprocedure);
begin
  if position('public.early_access' in d) > 0 then return; end if;
  if position(E'      from public.purchases p where p.email is not null and p.email <> \'\'\n' in d) = 0 then
    raise exception 'email-lists.sql: admin_email_list is not what was expected';
  end if;
  execute replace(d, E'      from public.purchases p where p.email is not null and p.email <> \'\'\n',
    E'      from public.purchases p where p.email is not null and p.email <> \'\'\n    union all\n    select lower(trim(b.email)), null, b.created_at, \'Beta app sign-up\', null, null, false, false\n      from public.early_access b where b.email is not null and b.email <> \'\'\n');
end;
$do$;
