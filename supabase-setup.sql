create table if not exists public.workspace_members (
  user_id uuid primary key references auth.users(id) on delete cascade,
  name text not null,
  email text not null unique,
  role text not null check (role in ('Admin', 'Manager', 'HR', 'Staff', 'Employee', 'Viewer')),
  status text not null default 'Active' check (status in ('Active', 'Inactive')),
  permissions jsonb not null default '[]'::jsonb,
  job_title text,
  department text,
  manager text,
  phone text,
  expires date
);

create table if not exists public.workspace_state (
  id smallint primary key check (id = 1),
  payload jsonb not null,
  updated_at timestamptz not null default now()
);

create or replace function public.current_workspace_role()
returns text
language sql
stable
security definer
set search_path = ''
as $$
  select wm.role
  from public.workspace_members as wm
  where wm.user_id = (select auth.uid())
    and wm.status = 'Active'
    and (wm.expires is null or wm.expires >= current_date)
  limit 1
$$;

revoke all on function public.current_workspace_role() from public, anon;
grant execute on function public.current_workspace_role() to authenticated;

create or replace function public.current_workspace_data_keys()
returns text[]
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  member_role text;
  member_permissions jsonb;
  page_name text;
  allowed text[] := array[]::text[];
begin
  select role, permissions
    into member_role, member_permissions
    from public.workspace_members
   where user_id = (select auth.uid())
     and status = 'Active'
     and (expires is null or expires >= current_date);

  if member_role is null then
    return allowed;
  end if;

  if member_role = 'Admin' or member_permissions @> '["All pages"]'::jsonb then
    return array['products', 'customers', 'orders', 'suppliers', 'campaigns',
                 'clients', 'projects', 'employees', 'tasks', 'invoices', 'feedback'];
  end if;

  if member_permissions = '[]'::jsonb then
    case member_role
      when 'Manager' then
        return array['products', 'customers', 'orders', 'suppliers', 'campaigns',
                     'clients', 'projects', 'employees', 'tasks', 'invoices', 'feedback'];
      when 'HR' then
        return array['employees', 'tasks', 'feedback'];
      when 'Staff' then
        return array['orders', 'customers', 'projects', 'tasks', 'feedback'];
      when 'Employee' then
        return array['orders', 'customers', 'projects', 'tasks', 'feedback'];
      when 'Viewer' then
        return array['projects', 'tasks'];
      else
        return allowed;
    end case;
  end if;

  for page_name in select jsonb_array_elements_text(member_permissions)
  loop
    case page_name
      when 'overview', 'reports' then
        allowed := allowed || array['products', 'customers', 'orders', 'suppliers',
                                    'campaigns', 'clients', 'projects', 'employees',
                                    'tasks', 'invoices', 'feedback'];
      when 'ecommerce' then
        allowed := allowed || array['products', 'customers', 'orders', 'suppliers', 'campaigns'];
      when 'agency' then
        allowed := allowed || array['clients', 'projects', 'employees', 'tasks', 'invoices'];
      when 'orders' then allowed := allowed || array['orders'];
      when 'products' then allowed := allowed || array['products'];
      when 'customers' then allowed := allowed || array['customers'];
      when 'suppliers' then allowed := allowed || array['suppliers'];
      when 'campaigns' then allowed := allowed || array['campaigns'];
      when 'clients' then allowed := allowed || array['clients'];
      when 'projects' then allowed := allowed || array['projects'];
      when 'tasks' then allowed := allowed || array['tasks'];
      when 'employees' then allowed := allowed || array['employees'];
      when 'invoices' then allowed := allowed || array['invoices'];
      when 'feedback' then allowed := allowed || array['feedback'];
      when 'finance' then
        allowed := allowed || array['orders', 'campaigns', 'employees', 'invoices'];
    end case;
  end loop;

  return array(select distinct module_name from unnest(allowed) as modules(module_name));
end
$$;

create or replace function public.current_workspace_can_manage_team()
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select wm.role in ('Admin', 'Manager', 'HR')
     and (wm.permissions = '[]'::jsonb
          or wm.permissions ? 'All pages'
          or wm.permissions ? 'team')
    from public.workspace_members as wm
   where wm.user_id = (select auth.uid())
     and wm.status = 'Active'
     and (wm.expires is null or wm.expires >= current_date)
$$;

create or replace function public.save_workspace_data(workspace_payload jsonb)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  member_role text := public.current_workspace_role();
  allowed_modules text[] := public.current_workspace_data_keys();
  existing_payload jsonb;
  merged_db jsonb;
  module_name text;
begin
  if member_role is null then
    raise exception 'Active workspace membership required' using errcode = '42501';
  end if;
  if member_role = 'Viewer' then
    raise exception 'Viewer accounts cannot update workspace data' using errcode = '42501';
  end if;
  if coalesce(jsonb_typeof(workspace_payload -> 'db'), '') <> 'object' then
    raise exception 'Workspace data must contain a database object' using errcode = '22023';
  end if;

  select payload
    into existing_payload
    from public.workspace_state
   where id = 1
   for update;
  if not found then
    raise exception 'Workspace data is not initialized' using errcode = 'P0002';
  end if;

  merged_db := existing_payload -> 'db';
  foreach module_name in array allowed_modules
  loop
    if workspace_payload -> 'db' ? module_name then
      if jsonb_typeof(workspace_payload -> 'db' -> module_name) <> 'array' then
        raise exception 'Workspace module data must be an array' using errcode = '22023';
      end if;
      merged_db := jsonb_set(merged_db, array[module_name],
                             workspace_payload -> 'db' -> module_name, true);
    end if;
  end loop;

  update public.workspace_state
     set payload = jsonb_set(
       jsonb_set(existing_payload, '{db}', merged_db, true),
       '{auditLogs}',
       case
         when member_role in ('Admin', 'Manager', 'HR')
              and jsonb_typeof(workspace_payload -> 'auditLogs') = 'array'
           then workspace_payload -> 'auditLogs'
         else coalesce(existing_payload -> 'auditLogs', '[]'::jsonb)
       end,
       true
     ),
     updated_at = now()
   where id = 1;
end
$$;

revoke all on function public.current_workspace_data_keys() from public, anon;
grant execute on function public.current_workspace_data_keys() to authenticated;
revoke all on function public.current_workspace_can_manage_team() from public, anon;
grant execute on function public.current_workspace_can_manage_team() to authenticated;
revoke all on function public.save_workspace_data(jsonb) from public, anon;
grant execute on function public.save_workspace_data(jsonb) to authenticated;

alter table public.workspace_members enable row level security;
alter table public.workspace_state enable row level security;

grant usage on schema public to authenticated;
revoke all on public.workspace_members from public, anon, authenticated;
grant select on public.workspace_members to authenticated;
revoke all on public.workspace_state from public, anon, authenticated;

drop policy if exists "Members can read permitted profiles" on public.workspace_members;
create policy "Members can read permitted profiles"
  on public.workspace_members for select to authenticated
  using (
    user_id = (select auth.uid())
    or public.current_workspace_can_manage_team()
  );

-- This view exposes only the caller's permitted modules; clients cannot read the base table.
create or replace view public.workspace_state_visible as
select state.id,
       jsonb_build_object(
         'db',
         coalesce(
           (
             select jsonb_object_agg(module.key, module.value)
               from jsonb_each(state.payload -> 'db') as item(key, value)
              where item.key = any(public.current_workspace_data_keys())
           ),
           '{}'::jsonb
         ),
         'auditLogs',
         case
           when public.current_workspace_role() in ('Admin', 'Manager', 'HR')
             then coalesce(state.payload -> 'auditLogs', '[]'::jsonb)
           else '[]'::jsonb
         end
       ) as payload
  from public.workspace_state as state
 where public.current_workspace_role() is not null;

revoke all on public.workspace_state_visible from public, anon, authenticated;
grant select on public.workspace_state_visible to authenticated;

drop policy if exists "Active members can read workspace data" on public.workspace_state;
drop policy if exists "Non-viewers can update workspace data" on public.workspace_state;

insert into public.workspace_state (id, payload)
values (
  1,
  jsonb_build_object(
    'db', jsonb_build_object(
      'products', '[]'::jsonb,
      'customers', '[]'::jsonb,
      'orders', '[]'::jsonb,
      'suppliers', '[]'::jsonb,
      'campaigns', '[]'::jsonb,
      'clients', '[]'::jsonb,
      'projects', '[]'::jsonb,
      'employees', '[]'::jsonb,
      'tasks', '[]'::jsonb,
      'invoices', '[]'::jsonb,
      'feedback', '[]'::jsonb
    ),
    'auditLogs', '[]'::jsonb
  )
)
on conflict (id) do nothing;
