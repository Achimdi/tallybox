-- pgTAP: deleting archived items and supplies added by mistake.

begin;

select plan(41);

select tests.create_user('owner-a@a.test', '{"role":"owner","business_id":"b0000000-0000-0000-0000-00000000000a"}', 'aaaaaaaa-0000-0000-0000-0000000000a1');
select tests.create_user('staff@a.test', '{"role":"staff","business_id":"b0000000-0000-0000-0000-00000000000a"}', 'aaaaaaaa-0000-0000-0000-0000000000a2');
select tests.create_user('owner-b@b.test', '{"role":"owner","business_id":"b0000000-0000-0000-0000-00000000000b"}', 'aaaaaaaa-0000-0000-0000-0000000000b1');

insert into public.businesses (id, name, business_code, owner_id, timezone) values
  ('b0000000-0000-0000-0000-00000000000a', 'Shop A', 'shop-a', 'aaaaaaaa-0000-0000-0000-0000000000a1', 'UTC'),
  ('b0000000-0000-0000-0000-00000000000b', 'Shop B', 'shop-b', 'aaaaaaaa-0000-0000-0000-0000000000b1', 'UTC');

insert into public.profiles (id, business_id, role, username, display_name, created_at) values
  ('aaaaaaaa-0000-0000-0000-0000000000a1', 'b0000000-0000-0000-0000-00000000000a', 'owner', null, 'Owner A', now() - interval '30 days'),
  ('aaaaaaaa-0000-0000-0000-0000000000a2', 'b0000000-0000-0000-0000-00000000000a', 'staff', 'ada', 'Ada', now() - interval '30 days'),
  ('aaaaaaaa-0000-0000-0000-0000000000b1', 'b0000000-0000-0000-0000-00000000000b', 'owner', null, 'Owner B', now() - interval '30 days');

-- A typo (Watre) with stock, a cost, a delivery and a count; Water, which sold;
-- Juice, held; a bottle supply used by Juice, and a spare supply added by
-- mistake; Soda (in Juices), which sold with a cap.
select tests.authenticate_as('aaaaaaaa-0000-0000-0000-0000000000a1');
select public.upsert_supply('d0000000-0000-0000-0000-000000000001', 'Bottle', 'bottle', 500, 1, 5);
select public.upsert_supply('d0000000-0000-0000-0000-000000000002', 'Botle', 'bottle', 500, 1, 7);
select public.upsert_supply('d0000000-0000-0000-0000-000000000003', 'Cap', 'cap', 50, 1, 5);
select public.upsert_item('c0000000-0000-0000-0000-000000000001', 'Watre', null, null, 20000, 15000, 2, 10, true, '[]');
select public.upsert_item('c0000000-0000-0000-0000-000000000002', 'Water', null, null, 20000, null, 2, 10, true, '[]');
select public.upsert_item('c0000000-0000-0000-0000-000000000003', 'Juice', null, null, 50000, null, 2, 5, true,
  '[{"supply_id":"d0000000-0000-0000-0000-000000000001","units_per_sale":1}]');
select public.upsert_item('c0000000-0000-0000-0000-000000000004', 'Soda', 'Juices', null, 30000, null, 2, 5, true,
  '[{"supply_id":"d0000000-0000-0000-0000-000000000003","units_per_sale":1}]');
select public.record_restock('f1000000-0000-0000-0000-000000000001', current_date, null, null,
  '[{"item_id":"c0000000-0000-0000-0000-000000000001","quantity":4},
    {"item_id":"c0000000-0000-0000-0000-000000000002","quantity":4},
    {"supply_id":"d0000000-0000-0000-0000-000000000002","quantity":3}]');
select public.adjust_stock('c0000000-0000-0000-0000-000000000001', null, 13, 14, 'miscount', null);

select tests.authenticate_as('aaaaaaaa-0000-0000-0000-0000000000a2');
select public.create_order('f2000000-0000-0000-0000-000000000001',
  '[{"item_id":"c0000000-0000-0000-0000-000000000002","quantity":1}]', 'cash', null, true, null, null, null, null);
select public.create_order('f2000000-0000-0000-0000-000000000002',
  '[{"item_id":"c0000000-0000-0000-0000-000000000004","quantity":1}]', 'cash', null, true, null, null, null, null);
select public.save_held_order(null, '[{"item_id":"c0000000-0000-0000-0000-000000000003","quantity":1}]', null, null, null);

-- ---------------------------------------------------------------------------
-- Only archived, only the owner's, never what was sold or held
-- ---------------------------------------------------------------------------

select throws_ok(
  $$ select public.delete_item('c0000000-0000-0000-0000-000000000001') $$,
  'P0001', 'permission_denied', 'staff can''t delete items'
);

select tests.authenticate_as('aaaaaaaa-0000-0000-0000-0000000000a1');
select throws_ok(
  $$ select public.delete_item('c0000000-0000-0000-0000-000000000001') $$,
  'P0001', 'archive_first', 'an item on sale must be archived first'
);
select public.archive_item('c0000000-0000-0000-0000-000000000001');
select public.archive_item('c0000000-0000-0000-0000-000000000002');
select public.archive_item('c0000000-0000-0000-0000-000000000003');
select is(
  public.delete_item('c0000000-0000-0000-0000-000000000002'),
  'removed',
  'something sold is removed from the lists instead'
);
select tests.clear_authentication();
select results_eq(
  $$ select removed_at is not null, (select count(*)::int from public.order_lines where item_id = i.id)
     from public.items i where id = 'c0000000-0000-0000-0000-000000000002' $$,
  $$ values (true, 1) $$,
  'it stays in the records, with its sale'
);
select results_eq(
  $$ select quantity from public.branch_item_stock where item_id = 'c0000000-0000-0000-0000-000000000002' $$,
  $$ values (0) $$,
  'its stock left is counted down to 0'
);
select results_eq(
  $$ select type, delta, reason, note from public.stock_movements
     where item_id = 'c0000000-0000-0000-0000-000000000002' order by created_at desc, delta limit 1 $$,
  $$ values ('adjustment'::text, -13, 'other'::text, 'Deleted from the item list'::text) $$,
  'with a ledger entry saying why'
);
select tests.authenticate_as('aaaaaaaa-0000-0000-0000-0000000000a1');
select throws_ok(
  $$ select public.restore_item('c0000000-0000-0000-0000-000000000002') $$,
  'P0001', 'not_found', 'a removed item can''t be put back on sale'
);
select throws_ok(
  $$ select public.adjust_stock('c0000000-0000-0000-0000-000000000002', null, 3, 0, 'miscount', null) $$,
  'P0001', 'not_found', 'or counted'
);
select throws_ok(
  $$ select public.upsert_item('c0000000-0000-0000-0000-000000000002', 'Still water', null, null, 20000, null, 2, 0, true, '[]') $$,
  'P0001', 'not_found', 'or edited'
);
select lives_ok(
  $$ select public.upsert_item('c0000000-0000-0000-0000-000000000009', 'Water', null, null, 25000, null, 2, 0, true, '[]') $$,
  'and its name can be used for a new item'
);
select throws_ok(
  $$ select public.delete_item('c0000000-0000-0000-0000-000000000003') $$,
  'P0001', 'in_held_order', 'an item in a held order can''t be deleted'
);

select tests.authenticate_as('aaaaaaaa-0000-0000-0000-0000000000b1');
select throws_ok(
  $$ select public.delete_item('c0000000-0000-0000-0000-000000000001') $$,
  'P0001', 'not_found', 'another business''s item is not found'
);

-- ---------------------------------------------------------------------------
-- Deleting the typo
-- ---------------------------------------------------------------------------

select tests.authenticate_as('aaaaaaaa-0000-0000-0000-0000000000a1');
select lives_ok(
  $$ select public.delete_item('c0000000-0000-0000-0000-000000000001') $$,
  'the owner deletes the archived typo'
);
select tests.clear_authentication();
select is((select count(*)::int from public.items where id = 'c0000000-0000-0000-0000-000000000001'), 0, 'it is gone');
select is((select count(*)::int from public.stock_movements where item_id = 'c0000000-0000-0000-0000-000000000001'), 0,
  'with its opening count, delivery and count');
select is((select count(*)::int from public.branch_item_stock where item_id = 'c0000000-0000-0000-0000-000000000001'), 0,
  'its stock at every branch');
select is((select count(*)::int from public.item_costs where item_id = 'c0000000-0000-0000-0000-000000000001'), 0,
  'and its cost price');
select is(
  (select count(*)::int from public.stock_movements where restock_id = (select id from public.restocks where client_id = 'f1000000-0000-0000-0000-000000000001')),
  2,
  'the rest of that delivery stays'
);
select is(
  (select count(*)::int from public.items where id = 'c0000000-0000-0000-0000-000000000002'),
  1,
  'the item that sold stays in the records'
);
select results_eq(
  $$ select action, before_data ->> 'name', (before_data ->> 'cost_price')::bigint from public.audit_log where action = 'item.delete' $$,
  $$ values ('item.delete'::text, 'Watre'::text, 15000::bigint) $$,
  'the audit log keeps a record of what was deleted'
);
select is_empty(
  $$ select * from private.stock_mismatches('b0000000-0000-0000-0000-00000000000a') $$,
  'every branch''s stock still equals its ledger'
);

-- History stays append-only everywhere else.
select throws_ok(
  $$ delete from public.stock_movements where item_id = 'c0000000-0000-0000-0000-000000000002' $$,
  'P0001', 'append_only', 'other stock entries still can''t be removed'
);
select throws_ok(
  $$ delete from public.items where id = 'c0000000-0000-0000-0000-000000000002' $$,
  'P0001', 'append_only', 'nor items, outside the delete'
);
select throws_ok(
  $$ select set_config('tallybox.removing', 'c0000000-0000-0000-0000-000000000002', true);
     delete from public.stock_movements where item_id = 'c0000000-0000-0000-0000-000000000002' and type = 'sale' $$,
  'P0001', 'append_only', 'and sales are never removed, whatever the setting'
);
select set_config('tallybox.removing', '', true);

-- ---------------------------------------------------------------------------
-- Supplies
-- ---------------------------------------------------------------------------

select tests.authenticate_as('aaaaaaaa-0000-0000-0000-0000000000a1');
select throws_ok(
  $$ select public.delete_supply('d0000000-0000-0000-0000-000000000002') $$,
  'P0001', 'archive_first', 'a supply in use must be archived first'
);
select public.archive_supply('d0000000-0000-0000-0000-000000000002');
-- Juice (archived) still uses the bottle.
select public.archive_supply('d0000000-0000-0000-0000-000000000001');
select throws_ok(
  $$ select public.delete_supply('d0000000-0000-0000-0000-000000000001') $$,
  'P0001', 'supply_in_use', 'a supply an item still uses stays'
);
select lives_ok(
  $$ select public.delete_supply('d0000000-0000-0000-0000-000000000002') $$,
  'the owner deletes the spare supply added by mistake'
);
select tests.clear_authentication();
select is((select count(*)::int from public.supplies where id = 'd0000000-0000-0000-0000-000000000002'), 0, 'it is gone');
select is((select count(*)::int from public.stock_movements where supply_id = 'd0000000-0000-0000-0000-000000000002'), 0,
  'with its own stock entries');
select is((select count(*)::int from public.audit_log where action = 'supply.delete'), 1, 'and it is in the audit log');

-- Soda sold with a cap: once Soda is removed, nothing uses the cap.
select tests.authenticate_as('aaaaaaaa-0000-0000-0000-0000000000a1');
select public.archive_item('c0000000-0000-0000-0000-000000000004');
select is(public.delete_item('c0000000-0000-0000-0000-000000000004'), 'removed',
  'an item that sold with a supply is removed');
select public.archive_supply('d0000000-0000-0000-0000-000000000003');
select is(public.delete_supply('d0000000-0000-0000-0000-000000000003'), 'removed',
  'and the supply used in that sale is removed too');
select throws_ok(
  $$ select public.upsert_supply('d0000000-0000-0000-0000-000000000003', 'Cap', 'cap', 50, 1, 0) $$,
  'P0001', 'not_found', 'a removed supply can''t be edited'
);
select tests.clear_authentication();
select results_eq(
  $$ select s.quantity, m.delta, m.note
     from public.branch_supply_stock s
     join public.stock_movements m on m.supply_id = s.supply_id and m.type = 'adjustment'
     where s.supply_id = 'd0000000-0000-0000-0000-000000000003' $$,
  $$ values (0, -4, 'Deleted from the supply list'::text) $$,
  'its leftover stock is counted down to 0'
);

-- ---------------------------------------------------------------------------
-- Categories
-- ---------------------------------------------------------------------------

select tests.authenticate_as('aaaaaaaa-0000-0000-0000-0000000000a1');
select public.upsert_item('c0000000-0000-0000-0000-000000000011', 'Orange juice', 'Juices', null, 100, null, 1, 0, true, '[]');
select public.upsert_item('c0000000-0000-0000-0000-000000000012', 'Apple juice', 'Juices', null, 100, null, 1, 0, true, '[]');
select public.upsert_item('c0000000-0000-0000-0000-000000000013', 'Cola', 'Drinks', null, 100, null, 1, 0, true, '[]');
select public.archive_item('c0000000-0000-0000-0000-000000000012');
select is(
  public.rename_category('Juices', 'drinks'),
  2,
  'renaming a category moves every item in it, archived ones too'
);
select results_eq(
  $$ select distinct category from public.items where id in (
       'c0000000-0000-0000-0000-000000000011', 'c0000000-0000-0000-0000-000000000012',
       'c0000000-0000-0000-0000-000000000013') $$,
  $$ values ('Drinks'::text) $$,
  'into the category of that name, spelled as it is'
);
select is(
  (select category from public.items where id = 'c0000000-0000-0000-0000-000000000004'),
  'Juices',
  'a removed item keeps its category as it was'
);
select is(public.rename_category('Drinks', ''), 3, 'removing a category');
select is(
  (select count(*)::int from public.items
   where category is not null and removed_at is null and business_id = 'b0000000-0000-0000-0000-00000000000a'),
  0,
  'leaves its items with no category'
);
select throws_ok(
  $$ select public.rename_category('Snacks', 'Food') $$,
  'P0001', 'not_found', 'an unknown category is not found'
);
select tests.authenticate_as('aaaaaaaa-0000-0000-0000-0000000000a2');
select throws_ok(
  $$ select public.rename_category('Drinks', 'Juices') $$,
  'P0001', 'permission_denied', 'only the owner changes categories'
);

select * from finish();

rollback;
