insert into public.workspace_members (
  user_id, name, email, role, status, permissions
)
select
  id, 'Talha Azad', email, 'Admin', 'Active', '["All pages"]'::jsonb
from auth.users
where lower(email) = lower('admin@digisolvo.co')
on conflict (user_id) do update
set name = excluded.name,
    email = excluded.email,
    role = excluded.role,
    status = excluded.status,
    permissions = excluded.permissions,
    password = excluded.password;
