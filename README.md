# DigiSolvo

DigiSolvo is a static dashboard hosted on GitHub Pages. Supabase provides
password authentication and shared database storage; no password or Supabase
service-role key is stored in the website.

## One-time Supabase setup

1. Create a Supabase project. In **SQL Editor**, run `supabase-setup.sql`.
2. In **Authentication > Users**, create the first user and confirm its email.
   In SQL Editor, add its admin profile, replacing the example email:

   ```sql
   insert into public.workspace_members (user_id, name, email, role, permissions)
   select id, 'Workspace Admin', email, 'Admin', '["All pages"]'::jsonb
   from auth.users
   where email = 'your-admin-email@example.com'
   on conflict (user_id) do update
   set name = excluded.name, email = excluded.email,
       role = excluded.role, permissions = excluded.permissions;
   ```

3. In Supabase **Project Settings > API**, copy the project URL and anon or
   publishable key into `supabase-config.js`. These values are public; never
   put a service-role key in this file.
4. Set the Supabase Auth site URL to
   `https://mz-612.github.io/Dashboard/`. Disable public sign-ups; create users
   in Supabase Authentication and assign each one a row in
   `workspace_members`.
5. Commit the config file to `main`. GitHub Pages publishes the login-enabled
   app at <https://mz-612.github.io/Dashboard/>.

The SQL setup applies row-level security, returns only data allowed by each
member's role and permissions, and prevents Viewer accounts from writing.
Team accounts and roles are managed in Supabase, not in the dashboard. Do not
commit passwords, user data, or a service-role key.
