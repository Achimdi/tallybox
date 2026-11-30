-- pgTAP: staff roles and the branches each person works at. What each role
-- may do, at which branches, and what each may read.

begin;

select plan(55);

select tests.create_user('owner-a@a.test', '{"role":"owner","business_id":"b0000000-0000-0000-0000-00000000000a"}', 'aaaaaaaa-0000-0000-0000-0000000000a1');
select tests.create_user('sam@a.test', '{"role":"staff","business_id":"b0000000-0000-0000-0000-00000000000a"}', 'aaaaaaaa-0000-0000-0000-0000000000a2');
select tests.create_user('mia@a.test', '{"role":"staff","business_id":"b0000000-0000-0000-0000-00000000000a"}', 'aaaaaaaa-0000-0000-0000-0000000000a3');
select tests.create_user('ivy@a.test', '{"role":"staff","business_id":"b0000000-0000-0000-0000-00000000000a"}', 'aaaaaaaa-0000-0000-0000-0000000000a4');
select tests.create_user('vic@a.test', '{"role":"staff","business_id":"b0000000-0000-0000-0000-00000000000a"}', 'aaaaaaaa-0000-0000-0000-0000000000a5');
select tests.create_user('kemi@a.test', '{"role":"staff","business_id":"b0000000-0000-0000-0000-00000000000a"}', 'aaaaaaaa-0000-0000-0000-0000000000a6');
select tests.create_user('owner-b@b.test', '{"role":"owner","business_id":"b0000000-0000-0000-0000-00000000000b"}', 'aaaaaaaa-0000-0000-0000-0000000000b1');

insert into public.businesses (id, name, business_code, owner_id, timezone, branches_enabled, max_branches) values
  ('b0000000-0000-0000-0000-00000000000a', 'Shop A', 'shop-a', 'aaaaaaaa-0000-0000-0000-0000000000a1', 'UTC', true, 3),
  ('b0000000-0000-0000-0000-00000000000b', 'Shop B', 'shop-b', 'aaaaaaaa-0000-0000-0000-0000000000b1', 'UTC', false, 1);

-- Everyone joined a month ago.
insert into public.profiles (id, business_id, role, username, display_name, created_at) values
  ('aaaaaaaa-0000-0000-0000-0000000000a1', 'b0000000-0000-0000-0000-00000000000a', 'owner', null, 'Owner A', now() - interval '30 days'),
  ('aaaaaaaa-0000-0000-0000-0000000000a2', 'b0000000-0000-0000-0000-00000000000a', 'staff', 'sam', 'Sam', now() - interval '30 days'),
  ('aaaaaaaa-0000-0000-0000-0000000000a3', 'b0000000-0000-0000-0000-00000000000a', 'staff', 'mia', 'Mia', now() - interval '30 days'),
  ('aaaaaaaa-0000-0000-0000-0000000000a4', 'b0000000-0000-0000-0000-00000000000a', 'staff', 'ivy', 'Ivy', now() - interval '30 days'),
  ('aaaaaaaa-0000-0000-0000-0000000000a5', 'b0000000-0000-0000-0000-00000000000a', 'staff', 'vic', 'Vic', now() - interval '30 days'),
  ('aaaaaaaa-0000-0000-0000-0000000000a6', 'b0000000-0000-0000-0000-00000000000a', 'staff', 'kemi', 'Kemi', now() - interval '30 days'),
  ('aaaaaaaa-0000-0000-0000-0000000000b1', 'b0000000-0000-0000-0000-00000000000b', 'owner', null, 'Owner B', now() - interval '30 days');

select set_config('tests.main',
  (select id::text from public.branches where business_id = 'b0000000-0000-0000-0000-00000000000a'), true);

-- ---------------------------------------------------------------------------
-- Everyone starts as sales staff at the main branch
-- ---------------------------------------------------------------------------

select results_eq(
  $$ select p.username, p.staff_role, s.branch_id::text, s.started_at = p.created_at
     from public.profiles p join public.staff_branches s on s.profile_id = p.id
     where p.business_id = 'b0000000-0000-0000-0000-00000000000a' order by p.username $$,
  $$ values ('ivy'::text, 'sales'::text, current_setting('tests.main'), true),
            ('kemi', 'sales', current_setting('tests.main'), true),
            ('mia', 'sales', current_setting('tests.main'), true),
            ('sam', 'sales', current_setting('tests.main'), true),
            ('vic', 'sales', current_setting('tests.main'), true) $$,
  'new staff are sales staff at the main branch, since they joined'
);
select is(
  (select staff_role from public.profiles where id = 'aaaaaaaa-0000-0000-0000-0000000000a1'),
  null,
  'owners have no staff role'
);

-- The owner opens Lekki, stocks Water at both branches, and sets everyone up.
select tests.authenticate_as('aaaaaaaa-0000-0000-0000-0000000000a1');
select public.create_branch('e0000000-0000-0000-0000-000000000002', 'Lekki', 'lekki', null, null);
select public.upsert_item('c0000000-0000-0000-0000-000000000001', 'Water', null, null, 20000, 15000, 2, 10, true, '[]');
select public.record_restock('f1000000-0000-0000-0000-000000000001', current_date, null, null,
  '[{"item_id":"c0000000-0000-0000-0000-000000000001","quantity":10}]',
  'e0000000-0000-0000-0000-000000000002');

select throws_ok(
  $$ select public.set_staff_role('aaaaaaaa-0000-0000-0000-0000000000a3', 'boss') $$,
  'P0001', 'validation', 'a role is one of manager, sales, inventory or viewer'
);
select lives_ok($$ select public.set_staff_role('aaaaaaaa-0000-0000-0000-0000000000a3', 'manager') $$,
  'the owner makes Mia a manager');
select public.set_staff_role('aaaaaaaa-0000-0000-0000-0000000000a4', 'inventory');
select public.set_staff_role('aaaaaaaa-0000-0000-0000-0000000000a5', 'viewer');
select isnt(
  (select staff_role_changed_at from public.profiles where id = 'aaaaaaaa-0000-0000-0000-0000000000a3'),
  null,
  'and when the role changed is kept'
);

select throws_ok(
  $$ select public.set_staff_branches('aaaaaaaa-0000-0000-0000-0000000000a2', '{}') $$,
  'P0001', 'validation', 'everyone works at one branch at least'
);
select throws_ok(
  format($$ select public.set_staff_branches('aaaaaaaa-0000-0000-0000-0000000000b1', array[%L::uuid]) $$,
    current_setting('tests.main')),
  'P0001', 'not_found', 'only this business''s staff'
);
-- Sam and Mia: Lekki only. Ivy and Vic: the main branch only. Kemi: both.
select lives_ok(
  $$ select public.set_staff_branches('aaaaaaaa-0000-0000-0000-0000000000a2',
       array['e0000000-0000-0000-0000-000000000002'::uuid]) $$,
  'the owner moves Sam to Lekki'
);
select public.set_staff_branches('aaaaaaaa-0000-0000-0000-0000000000a3',
  array['e0000000-0000-0000-0000-000000000002'::uuid]);
select public.set_staff_branches('aaaaaaaa-0000-0000-0000-0000000000a6',
  array[current_setting('tests.main')::uuid, 'e0000000-0000-0000-0000-000000000002'::uuid]);

select results_eq(
  $$ select branch_id::text, ended_at is not null from public.staff_branches
     where profile_id = 'aaaaaaaa-0000-0000-0000-0000000000a2' order by started_at, ended_at nulls last $$,
  $$ values (current_setting('tests.main'), true), ('e0000000-0000-0000-0000-000000000002', false) $$,
  'moving keeps the old branch as history, ended'
);
select is(
  (select count(*)::int from public.audit_log where action in ('staff.role_change', 'staff.branches')),
  6,
  'role and branch changes are in the audit log'
);

select tests.authenticate_as('aaaaaaaa-0000-0000-0000-0000000000a2');
select throws_ok(
  $$ select public.set_staff_role('aaaaaaaa-0000-0000-0000-0000000000a2', 'manager') $$,
  'P0001', 'permission_denied', 'staff can''t change roles'
);
select throws_ok(
  format($$ select public.set_staff_branches('aaaaaaaa-0000-0000-0000-0000000000a2', array[%L::uuid]) $$,
    current_setting('tests.main')),
  'P0001', 'permission_denied', 'or where anyone works'
);

select tests.clear_authentication();
select throws_ok(
  $$ update public.staff_branches set branch_id = branch_id where true $$,
  'P0001', 'append_only', 'branch history can''t be rewritten'
);
select throws_ok(
  $$ delete from public.staff_branches where true $$,
  'P0001', 'append_only', 'or removed'
);

-- ---------------------------------------------------------------------------
-- Selling: sales staff and managers, at their branches only
-- ---------------------------------------------------------------------------

select tests.authenticate_as('aaaaaaaa-0000-0000-0000-0000000000a2');
select throws_ok(
  $$ select public.create_order('f2000000-0000-0000-0000-000000000001',
       '[{"item_id":"c0000000-0000-0000-0000-000000000001","quantity":1}]',
       'cash', null, true, null, null, null, null) $$,
  'P0001', 'permission_denied', 'Sam no longer sells at the main branch'
);
select set_config('tests.sam_order', public.create_order('f2000000-0000-0000-0000-000000000002',
  '[{"item_id":"c0000000-0000-0000-0000-000000000001","quantity":1}]',
  'cash', null, true, null, null, null, null, 'e0000000-0000-0000-0000-000000000002')::text, true);
select ok(current_setting('tests.sam_order', true) <> '', 'Sam sells at Lekki');
select throws_ok(
  $$ select public.save_held_order(null, '[{"item_id":"c0000000-0000-0000-0000-000000000001","quantity":1}]',
       null, null, null) $$,
  'P0001', 'permission_denied', 'or holds an order at the main branch'
);
select throws_ok(
  $$ select public.owner_dashboard('e0000000-0000-0000-0000-000000000002') $$,
  'P0001', 'permission_denied', 'sales staff don''t see the branch dashboard'
);
select throws_ok(
  $$ select public.record_restock('f1000000-0000-0000-0000-000000000002', current_date, null, null,
       '[{"item_id":"c0000000-0000-0000-0000-000000000001","quantity":1}]',
       'e0000000-0000-0000-0000-000000000002') $$,
  'P0001', 'permission_denied', 'or record deliveries'
);
select results_eq(
  $$ select code from public.branches $$,
  $$ values ('lekki'::text) $$,
  'staff see only the branches they work at'
);
select results_eq(
  $$ select branch_id::text from public.branch_item_stock $$,
  $$ values ('e0000000-0000-0000-0000-000000000002'::text) $$,
  'and only their stock'
);
select is(
  public.get_session_state() -> 'branches' -> 0 ->> 'code',
  'lekki',
  'their session lists only those branches'
);
select is(public.get_session_state() ->> 'staff_role', 'sales', 'and says their role');

-- ---------------------------------------------------------------------------
-- Inventory staff: deliveries and counts at their branches, no selling
-- ---------------------------------------------------------------------------

select tests.authenticate_as('aaaaaaaa-0000-0000-0000-0000000000a4');
select lives_ok(
  $$ select public.record_restock('f1000000-0000-0000-0000-000000000003', current_date, null, null,
       '[{"item_id":"c0000000-0000-0000-0000-000000000001","quantity":5}]') $$,
  'Ivy records a delivery at the main branch'
);
select is(
  public.adjust_stock('c0000000-0000-0000-0000-000000000001', null, 14, 15, 'damaged', null),
  14,
  'and counts its stock'
);
select throws_ok(
  $$ select public.record_restock('f1000000-0000-0000-0000-000000000004', current_date, null, null,
       '[{"item_id":"c0000000-0000-0000-0000-000000000001","quantity":5}]',
       'e0000000-0000-0000-0000-000000000002') $$,
  'P0001', 'permission_denied', 'but not at Lekki, where she doesn''t work'
);
select throws_ok(
  $$ select public.create_order('f2000000-0000-0000-0000-000000000003',
       '[{"item_id":"c0000000-0000-0000-0000-000000000001","quantity":1}]',
       'cash', null, true, null, null, null, null) $$,
  'P0001', 'permission_denied', 'inventory staff don''t sell'
);
select throws_ok(
  $$ select public.upsert_item('c0000000-0000-0000-0000-000000000009', 'Juice', null, null, 100, null, 1, 0, true, '[]') $$,
  'P0001', 'permission_denied', 'or change the catalogue'
);
select ok(
  (select count(*) from public.stock_movements) > 0
    and not exists (select 1 from public.stock_movements where branch_id <> current_setting('tests.main')::uuid),
  'they read their branch''s ledger, and only theirs'
);
select is((select count(*)::int from public.orders), 0, 'but no orders');

-- ---------------------------------------------------------------------------
-- Viewers: read their branch, change nothing
-- ---------------------------------------------------------------------------

select tests.authenticate_as('aaaaaaaa-0000-0000-0000-0000000000a5');
select ok(
  (public.owner_dashboard(current_setting('tests.main')::uuid) -> 'today') is not null,
  'Vic sees the main branch''s dashboard'
);
select throws_ok(
  $$ select public.owner_dashboard() $$,
  'P0001', 'permission_denied', 'every branch together is the owner''s'
);
select throws_ok(
  $$ select public.sales_report(current_date, current_date, 'e0000000-0000-0000-0000-000000000002') $$,
  'P0001', 'permission_denied', 'a branch they don''t work at is closed to them'
);
select throws_ok(
  $$ select public.adjust_stock('c0000000-0000-0000-0000-000000000001', null, 1, 14, 'damaged', null) $$,
  'P0001', 'permission_denied', 'viewers change nothing'
);
select is((select count(*)::int from public.orders), 0, 'no orders at the main branch yet');

-- ---------------------------------------------------------------------------
-- Managers: their branches' sales, voids and staff
-- ---------------------------------------------------------------------------

select tests.authenticate_as('aaaaaaaa-0000-0000-0000-0000000000a3');
select results_eq(
  $$ select id::text from public.orders $$,
  $$ values (current_setting('tests.sam_order')) $$,
  'Mia reads Lekki''s orders, all of them'
);
select lives_ok(
  $$ select public.void_order(current_setting('tests.sam_order')::uuid, 'Rang up twice') $$,
  'and voids one'
);
select is(
  (select count(*)::int from public.daily_summaries),
  1,
  'she sees Lekki''s daily totals'
);
select results_eq(
  $$ select username from public.profiles order by username $$,
  $$ values ('kemi'::text), ('mia'), ('sam') $$,
  'and the staff who work at Lekki'
);
select lives_ok(
  $$ select public.set_staff_active('aaaaaaaa-0000-0000-0000-0000000000a2', false) $$,
  'she turns off Sam, who works only at Lekki'
);
-- The password itself is set by the reset-staff-password function, which asks first.
select tests.clear_authentication();
select lives_ok(
  $$ select public.staff_reset_precheck('aaaaaaaa-0000-0000-0000-0000000000a3', 'aaaaaaaa-0000-0000-0000-0000000000a2') $$,
  'and may reset his password'
);
select throws_ok(
  $$ select public.staff_reset_precheck('aaaaaaaa-0000-0000-0000-0000000000a3', 'aaaaaaaa-0000-0000-0000-0000000000a4') $$,
  'P0001', 'permission_denied', 'but not Ivy''s, at another branch'
);
select tests.authenticate_as('aaaaaaaa-0000-0000-0000-0000000000a3');
select throws_ok(
  $$ select public.set_staff_active('aaaaaaaa-0000-0000-0000-0000000000a6', false) $$,
  'P0001', 'permission_denied', 'not Kemi, who also works at a branch Mia doesn''t'
);
select throws_ok(
  $$ select public.set_staff_active('aaaaaaaa-0000-0000-0000-0000000000a4', false) $$,
  'P0001', 'permission_denied', 'nor Ivy, at another branch'
);
select throws_ok(
  $$ select public.staff_reset_precheck('aaaaaaaa-0000-0000-0000-0000000000a3', 'aaaaaaaa-0000-0000-0000-0000000000a4') $$,
  '42501', null, 'the reset check is never callable from a browser'
);
select throws_ok(
  $$ select public.set_branch_active('e0000000-0000-0000-0000-000000000002', false) $$,
  'P0001', 'permission_denied', 'managers don''t manage branches'
);
select is(
  (select count(*)::int from public.audit_log),
  (select count(*)::int from public.audit_log where branch_id = 'e0000000-0000-0000-0000-000000000002'),
  'managers read only their branches'' audit entries'
);

-- ---------------------------------------------------------------------------
-- Offline sales: judged by where the person worked when they sold
-- ---------------------------------------------------------------------------

select tests.authenticate_as('aaaaaaaa-0000-0000-0000-0000000000a1');
select public.set_staff_active('aaaaaaaa-0000-0000-0000-0000000000a2', true);

select tests.authenticate_as('aaaaaaaa-0000-0000-0000-0000000000a2');
select is(
  public.create_offline_order('f2000000-0000-0000-0000-000000000010', 'OFF-K7QM-0010', now() - interval '1 day',
    '[{"item_id":"c0000000-0000-0000-0000-000000000001","quantity":1,"unit_price":20000,"name":"Water"}]',
    'cash', null, null, null, null) ->> 'branch_id',
  current_setting('tests.main'),
  'a sale Sam made offline at the main branch yesterday, when he worked there, is recorded there'
);
select throws_ok(
  $$ select public.create_offline_order('f2000000-0000-0000-0000-000000000011', 'OFF-K7QM-0011', now() - interval '1 day',
       '[{"item_id":"c0000000-0000-0000-0000-000000000001","quantity":1,"unit_price":20000,"name":"Water"}]',
       'cash', null, null, null, null, 'e0000000-0000-0000-0000-000000000002') $$,
  'P0001', 'permission_denied', 'one at Lekki yesterday, before he worked there, is refused, never moved'
);

select tests.authenticate_as('aaaaaaaa-0000-0000-0000-0000000000a5');
select is(
  public.create_offline_order('f2000000-0000-0000-0000-000000000012', 'OFF-K7QM-0012', now() - interval '1 day',
    '[{"item_id":"c0000000-0000-0000-0000-000000000001","quantity":1,"unit_price":20000,"name":"Water"}]',
    'cash', null, null, null, null) ->> 'branch_id',
  current_setting('tests.main'),
  'Vic sold yesterday, as sales staff, before becoming a viewer: recorded'
);
select throws_ok(
  $$ select public.create_offline_order('f2000000-0000-0000-0000-000000000013', 'OFF-K7QM-0013', now(),
       '[{"item_id":"c0000000-0000-0000-0000-000000000001","quantity":1,"unit_price":20000,"name":"Water"}]',
       'cash', null, null, null, null) $$,
  'P0001', 'permission_denied', 'but a viewer can''t sell now'
);

-- Kemi joined a month ago; a phone clock running far behind dates her sale
-- before that: it counts from when she joined, at the branches she started at.
select tests.authenticate_as('aaaaaaaa-0000-0000-0000-0000000000a6');
select is(
  public.create_offline_order('f2000000-0000-0000-0000-000000000014', 'OFF-K7QM-0014', now() - interval '45 days',
    '[{"item_id":"c0000000-0000-0000-0000-000000000001","quantity":1,"unit_price":20000,"name":"Water"}]',
    'cash', null, null, null, null) ->> 'branch_id',
  current_setting('tests.main'),
  'a sale dated before the account existed counts from when it was created'
);

-- ---------------------------------------------------------------------------
-- Other businesses
-- ---------------------------------------------------------------------------

select tests.authenticate_as('aaaaaaaa-0000-0000-0000-0000000000b1');
select is((select count(*)::int from public.staff_branches), 0, 'other businesses see none of it');
select throws_ok(
  $$ select public.set_staff_role('aaaaaaaa-0000-0000-0000-0000000000a2', 'viewer') $$,
  'P0001', 'not_found', 'nor change it'
);

select tests.clear_authentication();
select is_empty(
  $$ select * from private.stock_mismatches('b0000000-0000-0000-0000-00000000000a') $$,
  'every branch''s stock still equals its ledger'
);

select * from finish();

rollback;
