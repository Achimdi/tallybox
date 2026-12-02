-- pgTAP: stock transfers between branches. Pending, in transit, received or
-- cancelled; stock moves only when sent and when received; each branch does
-- its own part; what did not arrive is written off with an explanation.

begin;

select plan(53);

select tests.create_user('owner-a@a.test', '{"role":"owner","business_id":"b0000000-0000-0000-0000-00000000000a"}', 'aaaaaaaa-0000-0000-0000-0000000000a1');
select tests.create_user('sam@a.test', '{"role":"staff","business_id":"b0000000-0000-0000-0000-00000000000a"}', 'aaaaaaaa-0000-0000-0000-0000000000a2');
select tests.create_user('mia@a.test', '{"role":"staff","business_id":"b0000000-0000-0000-0000-00000000000a"}', 'aaaaaaaa-0000-0000-0000-0000000000a3');
select tests.create_user('ivy@a.test', '{"role":"staff","business_id":"b0000000-0000-0000-0000-00000000000a"}', 'aaaaaaaa-0000-0000-0000-0000000000a4');
select tests.create_user('vic@a.test', '{"role":"staff","business_id":"b0000000-0000-0000-0000-00000000000a"}', 'aaaaaaaa-0000-0000-0000-0000000000a5');
select tests.create_user('owner-b@b.test', '{"role":"owner","business_id":"b0000000-0000-0000-0000-00000000000b"}', 'aaaaaaaa-0000-0000-0000-0000000000b1');

insert into public.businesses (id, name, business_code, owner_id, timezone, branches_enabled, max_branches) values
  ('b0000000-0000-0000-0000-00000000000a', 'Shop A', 'shop-a', 'aaaaaaaa-0000-0000-0000-0000000000a1', 'UTC', true, 3),
  ('b0000000-0000-0000-0000-00000000000b', 'Shop B', 'shop-b', 'aaaaaaaa-0000-0000-0000-0000000000b1', 'UTC', false, 1);

insert into public.profiles (id, business_id, role, username, display_name, created_at) values
  ('aaaaaaaa-0000-0000-0000-0000000000a1', 'b0000000-0000-0000-0000-00000000000a', 'owner', null, 'Owner A', now() - interval '30 days'),
  ('aaaaaaaa-0000-0000-0000-0000000000a2', 'b0000000-0000-0000-0000-00000000000a', 'staff', 'sam', 'Sam', now() - interval '30 days'),
  ('aaaaaaaa-0000-0000-0000-0000000000a3', 'b0000000-0000-0000-0000-00000000000a', 'staff', 'mia', 'Mia', now() - interval '30 days'),
  ('aaaaaaaa-0000-0000-0000-0000000000a4', 'b0000000-0000-0000-0000-00000000000a', 'staff', 'ivy', 'Ivy', now() - interval '30 days'),
  ('aaaaaaaa-0000-0000-0000-0000000000a5', 'b0000000-0000-0000-0000-00000000000a', 'staff', 'vic', 'Vic', now() - interval '30 days'),
  ('aaaaaaaa-0000-0000-0000-0000000000b1', 'b0000000-0000-0000-0000-00000000000b', 'owner', null, 'Owner B', now() - interval '30 days');

select set_config('tests.main',
  (select id::text from public.branches where business_id = 'b0000000-0000-0000-0000-00000000000a'), true);

-- The owner opens Lekki, stocks Water (10) and Bottles (6) at the main branch,
-- and sets everyone up: Ivy counts stock at the main branch, Mia manages
-- Lekki, Vic views the main branch, Sam sells there.
select tests.authenticate_as('aaaaaaaa-0000-0000-0000-0000000000a1');
select public.create_branch('e0000000-0000-0000-0000-000000000002', 'Lekki', 'lekki', null, null);
select public.upsert_item('c0000000-0000-0000-0000-000000000001', 'Water', null, null, 20000, 15000, 2, 10, true, '[]');
select public.upsert_item('c0000000-0000-0000-0000-000000000002', 'Soap', null, null, 30000, null, 2, 4, true, '[]');
select public.upsert_supply('d0000000-0000-0000-0000-000000000001', 'Bottle', 'bottle', 500, 1, 6);
select public.set_staff_role('aaaaaaaa-0000-0000-0000-0000000000a3', 'manager');
select public.set_staff_role('aaaaaaaa-0000-0000-0000-0000000000a4', 'inventory');
select public.set_staff_role('aaaaaaaa-0000-0000-0000-0000000000a5', 'viewer');
select public.set_staff_branches('aaaaaaaa-0000-0000-0000-0000000000a3',
  array['e0000000-0000-0000-0000-000000000002']::uuid[]);

-- ---------------------------------------------------------------------------
-- Starting one: nothing moves yet
-- ---------------------------------------------------------------------------

select set_config('tests.t1', public.create_transfer('f3000000-0000-0000-0000-000000000001',
  current_setting('tests.main')::uuid, 'e0000000-0000-0000-0000-000000000002', ' Weekend top-up ',
  '[{"item_id":"c0000000-0000-0000-0000-000000000001","quantity":6},
    {"supply_id":"d0000000-0000-0000-0000-000000000001","quantity":2}]')::text, true);

select results_eq(
  $$ select status, transfer_number, note, created_by_name from public.stock_transfers
     where id = current_setting('tests.t1')::uuid $$,
  $$ values ('pending'::text, 1, 'Weekend top-up'::text, 'Owner A'::text) $$,
  'a new transfer is pending, numbered 1, with its note'
);
select results_eq(
  $$ select name, position, quantity_requested, quantity_dispatched, quantity_received
     from public.stock_transfer_lines where transfer_id = current_setting('tests.t1')::uuid
     order by position $$,
  $$ values ('Water'::text, 1, 6, null::integer, null::integer), ('Bottle', 2, 2, null, null) $$,
  'its lines keep the names and the order they were added in'
);
select is(
  public.create_transfer('f3000000-0000-0000-0000-000000000001',
    current_setting('tests.main')::uuid, 'e0000000-0000-0000-0000-000000000002', null,
    '[{"item_id":"c0000000-0000-0000-0000-000000000001","quantity":6}]'),
  current_setting('tests.t1')::uuid,
  'saving the same form again makes nothing new'
);
select is(
  (select quantity from public.branch_item_stock
   where item_id = 'c0000000-0000-0000-0000-000000000001' and branch_id = current_setting('tests.main')::uuid),
  10,
  'nothing moves until it is sent'
);

select throws_ok(
  $$ select public.create_transfer(gen_random_uuid(), current_setting('tests.main')::uuid,
       current_setting('tests.main')::uuid, null, '[{"item_id":"c0000000-0000-0000-0000-000000000001","quantity":1}]') $$,
  'P0001', 'validation', 'the two branches must differ'
);
select throws_ok(
  $$ select public.create_transfer(gen_random_uuid(), current_setting('tests.main')::uuid,
       'e0000000-0000-0000-0000-000000000002', null, '[]') $$,
  'P0001', 'validation', 'a transfer has lines'
);
select throws_ok(
  $$ select public.create_transfer(gen_random_uuid(), current_setting('tests.main')::uuid,
       'e0000000-0000-0000-0000-000000000002', null,
       '[{"item_id":"c0000000-0000-0000-0000-000000000001","quantity":1},
         {"item_id":"c0000000-0000-0000-0000-000000000001","quantity":2}]') $$,
  'P0001', 'validation', 'each item once'
);
select throws_ok(
  $$ select public.create_transfer(gen_random_uuid(), current_setting('tests.main')::uuid,
       'e0000000-0000-0000-0000-000000000002', null, '[{"item_id":"c0000000-0000-0000-0000-000000000001","quantity":0}]') $$,
  'P0001', 'validation', 'in whole quantities from 1'
);

-- ---------------------------------------------------------------------------
-- Sending: the sending branch's stock goes down, once
-- ---------------------------------------------------------------------------

select tests.authenticate_as('aaaaaaaa-0000-0000-0000-0000000000a3');
select throws_ok(
  $$ select public.dispatch_transfer(current_setting('tests.t1')::uuid) $$,
  'P0001', 'permission_denied', 'only the sending branch sends it'
);

select tests.authenticate_as('aaaaaaaa-0000-0000-0000-0000000000a4');
select throws_ok(
  $$ select public.dispatch_transfer(current_setting('tests.t1')::uuid,
       ('[{"line_id":"' || (select id from public.stock_transfer_lines where transfer_id = current_setting('tests.t1')::uuid and position = 1) || '","quantity":7},
         {"line_id":"' || (select id from public.stock_transfer_lines where transfer_id = current_setting('tests.t1')::uuid and position = 2) || '","quantity":2}]')::jsonb) $$,
  'P0001', 'validation', 'never more than was asked for'
);
select lives_ok(
  $$ select public.dispatch_transfer(current_setting('tests.t1')::uuid,
       ('[{"line_id":"' || (select id from public.stock_transfer_lines where transfer_id = current_setting('tests.t1')::uuid and position = 1) || '","quantity":5},
         {"line_id":"' || (select id from public.stock_transfer_lines where transfer_id = current_setting('tests.t1')::uuid and position = 2) || '","quantity":2}]')::jsonb) $$,
  'inventory staff at the sending branch send it, a little less than asked'
);
select results_eq(
  $$ select status, dispatched_by_name from public.stock_transfers where id = current_setting('tests.t1')::uuid $$,
  $$ values ('in_transit'::text, 'Ivy'::text) $$,
  'it is in transit, sent by Ivy'
);
select results_eq(
  $$ select (select quantity from public.branch_item_stock
             where item_id = 'c0000000-0000-0000-0000-000000000001' and branch_id = current_setting('tests.main')::uuid),
            (select quantity from public.branch_supply_stock
             where supply_id = 'd0000000-0000-0000-0000-000000000001' and branch_id = current_setting('tests.main')::uuid) $$,
  $$ values (5, 4) $$,
  'the sending branch has 5 Water and 2 Bottles fewer'
);
select results_eq(
  $$ select type, delta, branch_id::text from public.stock_movements
     where transfer_id = current_setting('tests.t1')::uuid order by delta $$,
  $$ values ('transfer_out'::text, -5, current_setting('tests.main')), ('transfer_out', -2, current_setting('tests.main')) $$,
  'the ledger says where it went, linked to the transfer'
);
select lives_ok(
  $$ select public.dispatch_transfer(current_setting('tests.t1')::uuid) $$,
  'sending it again is harmless'
);
select is(
  (select count(*)::integer from public.stock_movements where transfer_id = current_setting('tests.t1')::uuid),
  2,
  'and moves nothing more'
);

select tests.authenticate_as('aaaaaaaa-0000-0000-0000-0000000000a1');
select throws_ok(
  $$ select public.cancel_transfer(current_setting('tests.t1')::uuid) $$,
  'P0001', 'transfer_dispatched', 'a sent transfer can''t be cancelled'
);

-- ---------------------------------------------------------------------------
-- Receiving: only the receiving branch; anything short needs an explanation
-- ---------------------------------------------------------------------------

select set_config('tests.water_line', (select id::text from public.stock_transfer_lines
  where transfer_id = current_setting('tests.t1')::uuid and position = 1), true);
select set_config('tests.bottle_line', (select id::text from public.stock_transfer_lines
  where transfer_id = current_setting('tests.t1')::uuid and position = 2), true);

select tests.authenticate_as('aaaaaaaa-0000-0000-0000-0000000000a4');
select throws_ok(
  $$ select public.receive_transfer(current_setting('tests.t1')::uuid,
       ('[{"line_id":"' || current_setting('tests.water_line') || '","quantity":5},
          {"line_id":"' || current_setting('tests.bottle_line') || '","quantity":2}]')::jsonb, null) $$,
  'P0001', 'permission_denied', 'the sending branch can''t receive it'
);

select tests.authenticate_as('aaaaaaaa-0000-0000-0000-0000000000a3');
select throws_ok(
  $$ select public.receive_transfer(current_setting('tests.t1')::uuid,
       ('[{"line_id":"' || current_setting('tests.water_line') || '","quantity":4},
          {"line_id":"' || current_setting('tests.bottle_line') || '","quantity":2}]')::jsonb, '  ') $$,
  'P0001', 'validation', 'less than was sent needs an explanation'
);
select throws_ok(
  $$ select public.receive_transfer(current_setting('tests.t1')::uuid,
       ('[{"line_id":"' || current_setting('tests.water_line') || '","quantity":6},
          {"line_id":"' || current_setting('tests.bottle_line') || '","quantity":2}]')::jsonb, null) $$,
  'P0001', 'validation', 'never more than was sent'
);
select throws_ok(
  $$ select public.receive_transfer(current_setting('tests.t1')::uuid,
       ('[{"line_id":"' || current_setting('tests.water_line') || '","quantity":5}]')::jsonb, null) $$,
  'P0001', 'validation', 'every line that was sent is counted'
);
select lives_ok(
  $$ select public.receive_transfer(current_setting('tests.t1')::uuid,
       ('[{"line_id":"' || current_setting('tests.water_line') || '","quantity":4},
          {"line_id":"' || current_setting('tests.bottle_line') || '","quantity":2}]')::jsonb,
       'One bottle of water burst on the way') $$,
  'the manager at Lekki receives it, one short'
);
select results_eq(
  $$ select status, received_by_name, discrepancy_note from public.stock_transfers
     where id = current_setting('tests.t1')::uuid $$,
  $$ values ('received'::text, 'Mia'::text, 'One bottle of water burst on the way'::text) $$,
  'it is received, with why one is missing'
);
select results_eq(
  $$ select quantity_dispatched, quantity_received from public.stock_transfer_lines
     where transfer_id = current_setting('tests.t1')::uuid order by position $$,
  $$ values (5, 4), (2, 2) $$,
  'what was sent and what arrived are both kept'
);
select results_eq(
  $$ select (select quantity from public.branch_item_stock
             where item_id = 'c0000000-0000-0000-0000-000000000001' and branch_id = 'e0000000-0000-0000-0000-000000000002'),
            (select quantity from public.branch_supply_stock
             where supply_id = 'd0000000-0000-0000-0000-000000000001' and branch_id = 'e0000000-0000-0000-0000-000000000002') $$,
  $$ values (4, 2) $$,
  'Lekki gains only what arrived: the missing one is counted at neither branch'
);
select lives_ok(
  $$ select public.receive_transfer(current_setting('tests.t1')::uuid,
       ('[{"line_id":"' || current_setting('tests.water_line') || '","quantity":5},
          {"line_id":"' || current_setting('tests.bottle_line') || '","quantity":2}]')::jsonb, null) $$,
  'receiving it again is harmless'
);
select is(
  (select count(*)::integer from public.stock_movements
   where transfer_id = current_setting('tests.t1')::uuid and type = 'transfer_in'),
  2,
  'and adds nothing more'
);

-- ---------------------------------------------------------------------------
-- Asking for stock, cancelling, and the steps in order
-- ---------------------------------------------------------------------------

-- Mia, at Lekki, asks the main branch for more Soap than it has.
select set_config('tests.t2', public.create_transfer('f3000000-0000-0000-0000-000000000002',
  current_setting('tests.main')::uuid, 'e0000000-0000-0000-0000-000000000002', null,
  '[{"item_id":"c0000000-0000-0000-0000-000000000002","quantity":9}]')::text, true);
select is(
  (select created_by_name from public.stock_transfers where id = current_setting('tests.t2')::uuid),
  'Mia',
  'the receiving branch may ask for stock'
);
select throws_ok(
  $$ select public.receive_transfer(current_setting('tests.t2')::uuid, '[]', null) $$,
  'P0001', 'transfer_not_dispatched', 'it can''t be received before it is sent'
);

select tests.authenticate_as('aaaaaaaa-0000-0000-0000-0000000000a4');
select throws_ok(
  $$ select public.dispatch_transfer(current_setting('tests.t2')::uuid) $$,
  'P0001', 'insufficient_stock', 'the main branch has only 4 Soap'
);
select is(
  (select status from public.stock_transfers where id = current_setting('tests.t2')::uuid),
  'pending',
  'so nothing was sent'
);
select lives_ok(
  $$ select public.cancel_transfer(current_setting('tests.t2')::uuid) $$,
  'either branch may cancel it before it is sent'
);
select throws_ok(
  $$ select public.dispatch_transfer(current_setting('tests.t2')::uuid) $$,
  'P0001', 'transfer_cancelled', 'a cancelled transfer can''t be sent'
);
select is(
  (select count(*)::integer from public.stock_movements where transfer_id = current_setting('tests.t2')::uuid),
  0,
  'a cancelled transfer never moved anything'
);

-- ---------------------------------------------------------------------------
-- Who may do what, and who sees what
-- ---------------------------------------------------------------------------

select tests.authenticate_as('aaaaaaaa-0000-0000-0000-0000000000a2');
select throws_ok(
  $$ select public.create_transfer(gen_random_uuid(), current_setting('tests.main')::uuid,
       'e0000000-0000-0000-0000-000000000002', null, '[{"item_id":"c0000000-0000-0000-0000-000000000001","quantity":1}]') $$,
  'P0001', 'permission_denied', 'sales staff don''t move stock'
);
select is_empty($$ select id from public.stock_transfers $$, 'sales staff see no transfers');

select throws_ok(
  $$ select public.transfer_branches() $$,
  'P0001', 'permission_denied', 'nor the list of branches to send to'
);

select tests.authenticate_as('aaaaaaaa-0000-0000-0000-0000000000a5');
select is((select count(*)::integer from public.stock_transfers), 2, 'viewers see their branch''s transfers');
select results_eq(
  $$ select e ->> 'name', (e ->> 'active')::boolean from jsonb_array_elements(public.transfer_branches()) e $$,
  $$ values ('Main branch'::text, true), ('Lekki', true) $$,
  'and every branch by name, main first, though they work only at the main branch'
);
select is((select count(*)::integer from public.stock_transfer_lines), 3, 'and their lines');
select throws_ok(
  $$ select public.cancel_transfer(current_setting('tests.t1')::uuid) $$,
  'P0001', 'permission_denied', 'but change nothing'
);
select throws_ok(
  $$ insert into public.stock_transfers (business_id, transfer_number, client_id, from_branch_id, to_branch_id, created_by_name)
     values ('b0000000-0000-0000-0000-00000000000a', 99, gen_random_uuid(), current_setting('tests.main')::uuid,
       'e0000000-0000-0000-0000-000000000002', 'Vic') $$,
  '42501', null, 'nobody writes transfers directly'
);

select tests.authenticate_as('aaaaaaaa-0000-0000-0000-0000000000b1');
select is_empty($$ select id from public.stock_transfers $$, 'another business sees none of them');
select throws_ok(
  $$ select public.cancel_transfer(current_setting('tests.t1')::uuid) $$,
  'P0001', 'not_found', 'or touches them'
);

-- ---------------------------------------------------------------------------
-- Closed branches, archived items, and deleting
-- ---------------------------------------------------------------------------

select tests.authenticate_as('aaaaaaaa-0000-0000-0000-0000000000a1');
select public.set_branch_active('e0000000-0000-0000-0000-000000000002', false);
select throws_ok(
  $$ select public.create_transfer(gen_random_uuid(), current_setting('tests.main')::uuid,
       'e0000000-0000-0000-0000-000000000002', null, '[{"item_id":"c0000000-0000-0000-0000-000000000001","quantity":1}]') $$,
  'P0001', 'branch_inactive', 'a closed branch neither sends nor receives'
);
select public.set_branch_active('e0000000-0000-0000-0000-000000000002', true);

select public.archive_item('c0000000-0000-0000-0000-000000000002');
select throws_ok(
  $$ select public.create_transfer(gen_random_uuid(), current_setting('tests.main')::uuid,
       'e0000000-0000-0000-0000-000000000002', null, '[{"item_id":"c0000000-0000-0000-0000-000000000002","quantity":1}]') $$,
  'P0001', 'item_archived', 'archived items aren''t sent'
);

-- Water is on its way again when it is archived: it can't be deleted until it arrives.
select set_config('tests.t3', public.create_transfer('f3000000-0000-0000-0000-000000000003',
  current_setting('tests.main')::uuid, 'e0000000-0000-0000-0000-000000000002', null,
  '[{"item_id":"c0000000-0000-0000-0000-000000000001","quantity":1}]')::text, true);
select public.dispatch_transfer(current_setting('tests.t3')::uuid);
select public.archive_item('c0000000-0000-0000-0000-000000000001');
select throws_ok(
  $$ select public.delete_item('c0000000-0000-0000-0000-000000000001') $$,
  'P0001', 'in_transfer', 'something on its way can''t be deleted'
);
select lives_ok(
  $$ select public.receive_transfer(current_setting('tests.t3')::uuid,
       ('[{"line_id":"' || (select id from public.stock_transfer_lines where transfer_id = current_setting('tests.t3')::uuid) || '","quantity":1}]')::jsonb, null) $$,
  'it still arrives, archived'
);
select is(
  public.delete_item('c0000000-0000-0000-0000-000000000001'),
  'removed',
  'once it has moved, deleting keeps its records'
);
select is(
  (select count(*)::integer from public.stock_movements
   where item_id = 'c0000000-0000-0000-0000-000000000001' and type in ('transfer_out', 'transfer_in')),
  4,
  'its transfer entries stay in the ledger'
);

-- ---------------------------------------------------------------------------
-- The record
-- ---------------------------------------------------------------------------

select results_eq(
  $$ select action, count(*)::integer from public.audit_log
     where business_id = 'b0000000-0000-0000-0000-00000000000a' and action like 'transfer.%'
     group by action order by action $$,
  $$ values ('transfer.cancel'::text, 1), ('transfer.create', 3), ('transfer.dispatch', 2),
            ('transfer.receive', 2) $$,
  'every step is in the audit log'
);
select is(
  (select metadata ->> 'missing' from public.audit_log
   where action = 'transfer.receive' and entity_id = current_setting('tests.t1')),
  '1',
  'with what went missing'
);
select tests.clear_authentication();
select is_empty(
  $$ select * from private.stock_mismatches('b0000000-0000-0000-0000-00000000000a') $$,
  'every branch''s stock still equals its ledger'
);

select * from finish();
rollback;
