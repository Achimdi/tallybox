-- pgTAP: branches. Stock, sales, restocks and voids per branch, the limits the
-- developer sets, closing branches, and the audit log.

begin;

select plan(66);

select tests.create_user('dev@tallybox.test', '{"role":"super_admin"}', 'aaaaaaaa-0000-0000-0000-000000000001');
select tests.create_user('owner-a@a.test', '{"role":"owner","business_id":"b0000000-0000-0000-0000-00000000000a"}', 'aaaaaaaa-0000-0000-0000-0000000000a1');
select tests.create_user('staff@a.test', '{"role":"staff","business_id":"b0000000-0000-0000-0000-00000000000a"}', 'aaaaaaaa-0000-0000-0000-0000000000a2');
select tests.create_user('owner-b@b.test', '{"role":"owner","business_id":"b0000000-0000-0000-0000-00000000000b"}', 'aaaaaaaa-0000-0000-0000-0000000000b1');

insert into public.businesses (id, name, business_code, owner_id, timezone) values
  ('b0000000-0000-0000-0000-00000000000a', 'Shop A', 'shop-a', 'aaaaaaaa-0000-0000-0000-0000000000a1', 'UTC'),
  ('b0000000-0000-0000-0000-00000000000b', 'Shop B', 'shop-b', 'aaaaaaaa-0000-0000-0000-0000000000b1', 'UTC');

insert into public.profiles (id, business_id, role, username, display_name) values
  ('aaaaaaaa-0000-0000-0000-0000000000a1', 'b0000000-0000-0000-0000-00000000000a', 'owner', null, 'Owner A'),
  ('aaaaaaaa-0000-0000-0000-0000000000a2', 'b0000000-0000-0000-0000-00000000000a', 'staff', 'ada', 'Ada'),
  ('aaaaaaaa-0000-0000-0000-0000000000b1', 'b0000000-0000-0000-0000-00000000000b', 'owner', null, 'Owner B');

select set_config('tests.main_a',
  (select id::text from public.branches where business_id = 'b0000000-0000-0000-0000-00000000000a'), true);
select set_config('tests.main_b',
  (select id::text from public.branches where business_id = 'b0000000-0000-0000-0000-00000000000b'), true);

-- ---------------------------------------------------------------------------
-- Every business starts with one branch
-- ---------------------------------------------------------------------------

select results_eq(
  $$ select business_id::text, name, code, is_default, active from public.branches order by business_id $$,
  $$ values ('b0000000-0000-0000-0000-00000000000a', 'Main branch', 'main', true, true),
            ('b0000000-0000-0000-0000-00000000000b', 'Main branch', 'main', true, true) $$,
  'a new business gets its main branch, and only that'
);
select results_eq(
  $$ select branches_enabled, max_branches from public.businesses order by id $$,
  $$ values (false, 1), (false, 1) $$,
  'more branches are off until the developer switches them on'
);

-- Water counts its own stock; Coke uses a shared bottle. All at the main branch,
-- saved the way an app from before branches saves them (no branch given).
select tests.authenticate_as('aaaaaaaa-0000-0000-0000-0000000000a1');
select public.upsert_supply('d0000000-0000-0000-0000-000000000001', 'Bottle', 'bottle', 500, 1, 20);
select public.upsert_item('c0000000-0000-0000-0000-000000000001', 'Water', null, null, 20000, 15000, 2, 10, true, '[]');
select public.upsert_item('c0000000-0000-0000-0000-000000000002', 'Coke', null, null, 50000, null, 2, 0, false,
  '[{"supply_id":"d0000000-0000-0000-0000-000000000001","units_per_sale":1}]');

select results_eq(
  $$ select branch_id::text, quantity from public.branch_item_stock
     where item_id = 'c0000000-0000-0000-0000-000000000001' $$,
  $$ values (current_setting('tests.main_a'), 10) $$,
  'an opening count with no branch goes to the main branch'
);
select is(
  (select quantity from public.items where id = 'c0000000-0000-0000-0000-000000000001'),
  10,
  'and the item''s own quantity still shows the main branch, for older apps'
);

-- ---------------------------------------------------------------------------
-- Limits: only the developer switches branches on
-- ---------------------------------------------------------------------------

select throws_ok(
  $$ select public.create_branch('e0000000-0000-0000-0000-000000000002', 'Lekki', 'lekki', null, null) $$,
  'P0001', 'branches_not_enabled', 'an owner can''t add a branch until branches are switched on'
);
select throws_ok(
  $$ select public.admin_set_branch_limits('b0000000-0000-0000-0000-00000000000a', true, 5) $$,
  'P0001', 'not_found', 'an owner can''t change their own limits'
);

select tests.authenticate_as('aaaaaaaa-0000-0000-0000-000000000001');
select lives_ok(
  $$ select public.admin_set_branch_limits('b0000000-0000-0000-0000-00000000000a', true, 2) $$,
  'the developer switches branches on, up to 2'
);
select throws_ok(
  $$ select public.admin_set_branch_limits('b0000000-0000-0000-0000-00000000000a', true, 0) $$,
  'P0001', 'validation', 'a limit is at least 1'
);

select tests.authenticate_as('aaaaaaaa-0000-0000-0000-0000000000a2');
select throws_ok(
  $$ select public.create_branch('e0000000-0000-0000-0000-000000000002', 'Lekki', 'lekki', null, null) $$,
  'P0001', 'permission_denied', 'staff can''t add branches'
);

select tests.authenticate_as('aaaaaaaa-0000-0000-0000-0000000000a1');
select throws_ok(
  $$ select public.create_branch('e0000000-0000-0000-0000-000000000002', 'Lekki', 'Lekki Branch!', null, null) $$,
  'P0001', 'validation', 'a code is letters, digits and hyphens'
);
select is(
  public.create_branch('e0000000-0000-0000-0000-000000000002', ' Lekki ', 'LEKKI', '1 Admiralty Way', null),
  'e0000000-0000-0000-0000-000000000002'::uuid,
  'the owner adds a branch'
);
select is(
  public.create_branch('e0000000-0000-0000-0000-000000000002', 'Lekki', 'lekki', null, null),
  'e0000000-0000-0000-0000-000000000002'::uuid,
  'saving the same branch again adds nothing'
);
select results_eq(
  $$ select name, code, address, is_default, active from public.branches
     where id = 'e0000000-0000-0000-0000-000000000002' $$,
  $$ values ('Lekki'::text, 'lekki'::text, '1 Admiralty Way'::text, false, true) $$,
  'names are trimmed and codes lowercased'
);
select throws_ok(
  $$ select public.create_branch('e0000000-0000-0000-0000-000000000003', 'Ikeja', 'ikeja', null, null) $$,
  'P0001', 'branch_limit', 'no more open branches than the limit'
);

select tests.authenticate_as('aaaaaaaa-0000-0000-0000-000000000001');
select public.admin_set_branch_limits('b0000000-0000-0000-0000-00000000000a', true, 3);
select tests.authenticate_as('aaaaaaaa-0000-0000-0000-0000000000a1');
select throws_ok(
  $$ select public.create_branch('e0000000-0000-0000-0000-000000000003', 'LEKKI', 'ikeja', null, null) $$,
  'P0001', 'branch_name_taken', 'two branches can''t share a name'
);
select throws_ok(
  $$ select public.create_branch('e0000000-0000-0000-0000-000000000003', 'Ikeja', 'lekki', null, null) $$,
  'P0001', 'branch_code_taken', 'or a code'
);
select public.create_branch('e0000000-0000-0000-0000-000000000003', 'Ikeja', 'ikeja', null, null);
-- Ada works at every branch.
select public.set_staff_branches('aaaaaaaa-0000-0000-0000-0000000000a2', array[
  current_setting('tests.main_a')::uuid,
  'e0000000-0000-0000-0000-000000000002'::uuid,
  'e0000000-0000-0000-0000-000000000003'::uuid
]);

-- ---------------------------------------------------------------------------
-- Stock is kept per branch
-- ---------------------------------------------------------------------------

select lives_ok(
  $$ select public.record_restock('f1000000-0000-0000-0000-000000000001', (now() at time zone 'UTC')::date, 'Depot', null,
       '[{"item_id":"c0000000-0000-0000-0000-000000000001","quantity":4},
         {"supply_id":"d0000000-0000-0000-0000-000000000001","quantity":1}]',
       'e0000000-0000-0000-0000-000000000002') $$,
  'a delivery is recorded at Lekki'
);
select results_eq(
  $$ select b.code, s.quantity from public.branch_item_stock s join public.branches b on b.id = s.branch_id
     where s.item_id = 'c0000000-0000-0000-0000-000000000001' order by b.code $$,
  $$ values ('lekki'::text, 4), ('main'::text, 10) $$,
  'it adds to Lekki''s stock only'
);
select is(
  (select branch_id from public.restocks where client_id = 'f1000000-0000-0000-0000-000000000001'),
  'e0000000-0000-0000-0000-000000000002'::uuid,
  'and the delivery belongs to Lekki'
);
select is(
  (select quantity from public.items where id = 'c0000000-0000-0000-0000-000000000001'),
  10,
  'the item''s own quantity still shows the main branch'
);

select throws_ok(
  $$ select public.create_order('f2000000-0000-0000-0000-000000000001',
       '[{"item_id":"c0000000-0000-0000-0000-000000000001","quantity":5}]',
       'cash', null, true, null, null, null, null, 'e0000000-0000-0000-0000-000000000002') $$,
  'P0001', 'insufficient_stock', 'Lekki can''t sell more Water than Lekki has, whatever the main branch has'
);

-- Ada sells at Lekki: 3 Water and 2 Coke. Lekki has 1 bottle.
select tests.authenticate_as('aaaaaaaa-0000-0000-0000-0000000000a2');
select set_config('tests.lekki_order', public.create_order('f2000000-0000-0000-0000-000000000002',
  '[{"item_id":"c0000000-0000-0000-0000-000000000001","quantity":3},
    {"item_id":"c0000000-0000-0000-0000-000000000002","quantity":2}]',
  'cash', null, true, null, null, null, null, 'e0000000-0000-0000-0000-000000000002')::text, true);
select tests.clear_authentication();

select is(
  (select branch_id from public.orders where id = current_setting('tests.lekki_order')::uuid),
  'e0000000-0000-0000-0000-000000000002'::uuid,
  'the order belongs to Lekki'
);
select results_eq(
  $$ select b.code, s.quantity from public.branch_item_stock s join public.branches b on b.id = s.branch_id
     where s.item_id = 'c0000000-0000-0000-0000-000000000001' order by b.code $$,
  $$ values ('lekki'::text, 1), ('main'::text, 10) $$,
  'it takes Lekki''s Water only'
);
select results_eq(
  $$ select b.code, s.quantity from public.branch_supply_stock s join public.branches b on b.id = s.branch_id
     where s.supply_id = 'd0000000-0000-0000-0000-000000000001' order by b.code $$,
  $$ values ('lekki'::text, 0), ('main'::text, 20) $$,
  'Lekki''s one bottle is used and stops at 0; the main branch keeps its 20'
);
select results_eq(
  $$ select branch_id::text, type, delta from public.stock_movements
     where order_id = current_setting('tests.lekki_order')::uuid order by item_id nulls last $$,
  $$ values ('e0000000-0000-0000-0000-000000000002', 'sale', -3),
            ('e0000000-0000-0000-0000-000000000002', 'sale', -1) $$,
  'each ledger entry says which branch it happened at'
);
select results_eq(
  $$ select b.code, d.total_sales, d.order_count from public.daily_summaries d
     join public.branches b on b.id = d.branch_id
     where d.business_id = 'b0000000-0000-0000-0000-00000000000a' order by b.code $$,
  $$ values ('lekki'::text, 160000::bigint, 1) $$,
  'the day''s totals are kept per branch'
);

-- A sale with no branch, from an app opened before branches: the main branch.
select tests.authenticate_as('aaaaaaaa-0000-0000-0000-0000000000a2');
select set_config('tests.main_order', public.create_order('f2000000-0000-0000-0000-000000000003',
  '[{"item_id":"c0000000-0000-0000-0000-000000000001","quantity":2}]',
  'card', null, true, null, null, null, null)::text, true);
select tests.clear_authentication();
select is(
  (select branch_id::text from public.orders where id = current_setting('tests.main_order')::uuid),
  current_setting('tests.main_a'),
  'an order with no branch belongs to the main branch'
);
select is(
  (select quantity from public.items where id = 'c0000000-0000-0000-0000-000000000001'),
  8,
  'and the item''s own quantity follows the main branch'
);

-- Voids give stock back where it was taken.
select tests.authenticate_as('aaaaaaaa-0000-0000-0000-0000000000a1');
select public.void_order(current_setting('tests.lekki_order')::uuid, 'Rang up twice');
select tests.clear_authentication();
select results_eq(
  $$ select b.code, s.quantity from public.branch_item_stock s join public.branches b on b.id = s.branch_id
     where s.item_id = 'c0000000-0000-0000-0000-000000000001' order by b.code $$,
  $$ values ('lekki'::text, 4), ('main'::text, 8) $$,
  'a void gives Lekki its Water back, not the main branch'
);
select results_eq(
  $$ select b.code, s.quantity from public.branch_supply_stock s join public.branches b on b.id = s.branch_id
     where s.supply_id = 'd0000000-0000-0000-0000-000000000001' order by b.code $$,
  $$ values ('lekki'::text, 1), ('main'::text, 20) $$,
  'and only the bottle Lekki really gave'
);
select results_eq(
  $$ select b.code, d.total_sales, d.order_count, d.voided_count from public.daily_summaries d
     join public.branches b on b.id = d.branch_id
     where d.business_id = 'b0000000-0000-0000-0000-00000000000a' order by b.code $$,
  $$ values ('lekki'::text, 0::bigint, 0, 1), ('main'::text, 40000::bigint, 1, 0) $$,
  'the void comes off Lekki''s day'
);

-- Counting stock at a branch compares with that branch.
select tests.authenticate_as('aaaaaaaa-0000-0000-0000-0000000000a1');
select throws_ok(
  $$ select public.adjust_stock('c0000000-0000-0000-0000-000000000001', null, 3, 8, 'damaged', null,
       'e0000000-0000-0000-0000-000000000002') $$,
  'P0001', 'conflict', 'a count at Lekki starts from Lekki''s stock'
);
select is(
  public.adjust_stock('c0000000-0000-0000-0000-000000000001', null, 3, 4, 'damaged', null,
    'e0000000-0000-0000-0000-000000000002'),
  3,
  'the owner counts 3 Water at Lekki'
);
select results_eq(
  $$ select b.code, s.quantity from public.branch_item_stock s join public.branches b on b.id = s.branch_id
     where s.item_id = 'c0000000-0000-0000-0000-000000000001' order by b.code $$,
  $$ values ('lekki'::text, 3), ('main'::text, 8) $$,
  'and only Lekki changes'
);

-- A new item's opening count can go to any branch.
select public.upsert_item('c0000000-0000-0000-0000-000000000003', 'Bread', null, null, 80000, null, 1, 6, true, '[]',
  'e0000000-0000-0000-0000-000000000003');
select results_eq(
  $$ select b.code, s.quantity from public.branch_item_stock s join public.branches b on b.id = s.branch_id
     where s.item_id = 'c0000000-0000-0000-0000-000000000003' $$,
  $$ values ('ikeja'::text, 6) $$,
  'a new item''s opening count goes to the branch chosen'
);
select is(
  (select quantity from public.items where id = 'c0000000-0000-0000-0000-000000000003'),
  0,
  'the main branch has none of it'
);

select tests.clear_authentication();
select is_empty(
  $$ select * from private.stock_mismatches('b0000000-0000-0000-0000-00000000000a') $$,
  'every branch''s stock equals its own ledger'
);
select tests.authenticate_as('aaaaaaaa-0000-0000-0000-0000000000a1');

-- ---------------------------------------------------------------------------
-- Reports: one branch or all
-- ---------------------------------------------------------------------------

select is(
  (public.owner_dashboard('e0000000-0000-0000-0000-000000000002') -> 'today' ->> 'voided')::int,
  1,
  'the dashboard shows one branch'
);
select is(
  (public.owner_dashboard() -> 'today' ->> 'sales')::bigint,
  40000::bigint,
  'or every branch together'
);
select is(
  jsonb_array_length(public.sales_report((now() at time zone 'UTC')::date, (now() at time zone 'UTC')::date) -> 'by_branch'),
  1,
  'the report splits sales by branch'
);
select is(
  (public.sales_report((now() at time zone 'UTC')::date, (now() at time zone 'UTC')::date, 'e0000000-0000-0000-0000-000000000002') ->> 'orders')::int,
  0,
  'a branch''s report counts only its own sales'
);

select tests.authenticate_as('aaaaaaaa-0000-0000-0000-0000000000b1');
select throws_ok(
  $$ select public.owner_dashboard('e0000000-0000-0000-0000-000000000002') $$,
  'P0001', 'not_found', 'another business''s branch can''t be asked about'
);
select throws_ok(
  $$ select public.record_restock('f1000000-0000-0000-0000-0000000000b1', (now() at time zone 'UTC')::date, null, null,
       '[{"item_id":"c0000000-0000-0000-0000-000000000001","quantity":4}]',
       'e0000000-0000-0000-0000-000000000002') $$,
  'P0001', 'not_found', 'or stocked'
);

-- ---------------------------------------------------------------------------
-- Closing a branch, and moving the main branch
-- ---------------------------------------------------------------------------

select tests.authenticate_as('aaaaaaaa-0000-0000-0000-0000000000a1');
select throws_ok(
  format($$ select public.set_branch_active(%L, false) $$, current_setting('tests.main_a')),
  'P0001', 'branch_is_default', 'the main branch can''t be closed'
);
select lives_ok(
  $$ select public.set_branch_active('e0000000-0000-0000-0000-000000000003', false) $$,
  'the owner closes Ikeja'
);

select tests.authenticate_as('aaaaaaaa-0000-0000-0000-0000000000a2');
select throws_ok(
  $$ select public.create_order('f2000000-0000-0000-0000-000000000004',
       '[{"item_id":"c0000000-0000-0000-0000-000000000003","quantity":1}]',
       'cash', null, true, null, null, null, null, 'e0000000-0000-0000-0000-000000000003') $$,
  'P0001', 'branch_inactive', 'nothing more is sold at a closed branch'
);
select is(
  (select count(*)::int from public.branches),
  2,
  'staff see only open branches'
);
select is(
  jsonb_array_length(public.get_session_state() -> 'branches'),
  2,
  'and only open ones come with their session'
);
select is(
  public.create_offline_order('f2000000-0000-0000-0000-000000000005', 'OFF-K7QM-0001', now(),
    '[{"item_id":"c0000000-0000-0000-0000-000000000003","quantity":1,"unit_price":80000,"name":"Bread"}]',
    'cash', null, null, null, null, 'e0000000-0000-0000-0000-000000000003') ->> 'branch_id',
  'e0000000-0000-0000-0000-000000000003',
  'a sale made offline at Ikeja before it closed is still recorded there'
);
select throws_ok(
  $$ select public.create_offline_order('f2000000-0000-0000-0000-000000000006', 'OFF-K7QM-0002', now(),
       '[{"item_id":"c0000000-0000-0000-0000-000000000001","quantity":1,"unit_price":20000,"name":"Water"}]',
       'cash', null, null, null, null, 'e0000000-0000-0000-0000-0000000000ff') $$,
  'P0001', 'validation', 'an offline sale is never moved to another branch: an unknown one is refused'
);

select tests.authenticate_as('aaaaaaaa-0000-0000-0000-0000000000a1');
select is((select count(*)::int from public.branches), 3, 'the owner sees closed branches too');
select throws_ok(
  $$ select public.set_default_branch('e0000000-0000-0000-0000-000000000003') $$,
  'P0001', 'branch_inactive', 'a closed branch can''t be the main branch'
);
select tests.authenticate_as('aaaaaaaa-0000-0000-0000-000000000001');
select public.admin_set_branch_limits('b0000000-0000-0000-0000-00000000000a', true, 1);
select tests.authenticate_as('aaaaaaaa-0000-0000-0000-0000000000a1');
select results_eq(
  $$ select count(*)::int from public.branches where active $$,
  $$ values (2) $$,
  'lowering the limit closes nothing'
);
select throws_ok(
  $$ select public.set_branch_active('e0000000-0000-0000-0000-000000000003', true) $$,
  'P0001', 'branch_limit', 'but opening a branch again needs a free slot'
);

select lives_ok(
  $$ select public.set_default_branch('e0000000-0000-0000-0000-000000000002') $$,
  'Lekki becomes the main branch'
);
select is(
  (select quantity from public.items where id = 'c0000000-0000-0000-0000-000000000001'),
  3,
  'the item''s own quantity now shows Lekki'
);
select results_eq(
  $$ select code from public.branches where is_default $$,
  $$ values ('lekki'::text) $$,
  'there is still exactly one main branch'
);

select tests.authenticate_as('aaaaaaaa-0000-0000-0000-000000000001');
select results_eq(
  $$ select (r ->> 'branches_enabled')::boolean, (r ->> 'max_branches')::int,
            (r ->> 'open_branch_count')::int, (r ->> 'order_count')::int
     from (select public.admin_get_business('b0000000-0000-0000-0000-00000000000a') as r) x $$,
  $$ values (true, 1, 2, 3) $$,
  'the developer sees the branches, and the real number of orders'
);

-- ---------------------------------------------------------------------------
-- The audit log
-- ---------------------------------------------------------------------------

select tests.clear_authentication();
select results_eq(
  $$ select distinct action, actor_name, actor_role from public.audit_log
     where business_id = 'b0000000-0000-0000-0000-00000000000a'
       and action in ('business.branch_limits', 'branch.create', 'order.create', 'stock.adjust')
     order by action $$,
  $$ values ('branch.create'::text, 'Owner A'::text, 'owner'::text),
            ('business.branch_limits', 'Tallybox support', 'super_admin'),
            ('order.create', 'Ada', 'staff'),
            ('stock.adjust', 'Owner A', 'owner') $$,
  'who did each thing is worked out by the database'
);
select ok(
  (select bool_and(e) from (values
    (exists (select 1 from public.audit_log where action = 'order.create' and actor_name = 'Ada'
       and branch_id = 'e0000000-0000-0000-0000-000000000002')),
    (exists (select 1 from public.audit_log where action = 'order.void' and actor_name = 'Owner A'
       and metadata ->> 'reason' = 'Rang up twice')),
    (exists (select 1 from public.audit_log where action = 'stock.adjust'
       and before_data = '{"quantity":4}' and after_data = '{"quantity":3}')),
    (exists (select 1 from public.audit_log where action = 'order.offline_sync'
       and branch_id = 'e0000000-0000-0000-0000-000000000003')),
    (exists (select 1 from public.audit_log where action = 'branch.set_default')),
    (exists (select 1 from public.audit_log where action = 'stock.restock'))
  ) as t (e)),
  'sales, voids, counts, deliveries and branch changes are all recorded'
);
select throws_ok(
  $$ update public.audit_log set description = 'nothing happened' where true $$,
  'P0001', 'append_only', 'the audit log can''t be changed'
);
select throws_ok(
  $$ delete from public.audit_log where true $$,
  'P0001', 'append_only', 'or emptied'
);

select tests.authenticate_as('aaaaaaaa-0000-0000-0000-0000000000a1');
select ok((select count(*) from public.audit_log) > 0, 'the owner reads their audit log');
select tests.authenticate_as('aaaaaaaa-0000-0000-0000-0000000000a2');
select is((select count(*)::int from public.audit_log), 0, 'staff don''t');
select tests.authenticate_as('aaaaaaaa-0000-0000-0000-0000000000b1');
select is(
  (select count(*)::int from public.audit_log where business_id = 'b0000000-0000-0000-0000-00000000000a'),
  0,
  'and no other business does'
);
select is(
  (select count(*)::int from public.branch_item_stock where business_id = 'b0000000-0000-0000-0000-00000000000a'),
  0,
  'nor sees its branch stock'
);

select * from finish();

rollback;
