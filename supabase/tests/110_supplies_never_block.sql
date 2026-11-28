-- pgTAP: shared supplies never stop a sale. A sale takes what is counted and
-- the count stops at 0 (never negative), a restock owes nothing, a void gives
-- back only what that order took, and only an item's own stock can refuse.

begin;

select plan(17);

select tests.create_user('owner-a@a.test', '{"role":"owner","business_id":"b0000000-0000-0000-0000-00000000000a"}', 'aaaaaaaa-0000-0000-0000-0000000000a1');
select tests.create_user('staff@a.test', '{"role":"staff","business_id":"b0000000-0000-0000-0000-00000000000a"}', 'aaaaaaaa-0000-0000-0000-0000000000a2');

insert into public.businesses (id, name, business_code, owner_id) values
  ('b0000000-0000-0000-0000-00000000000a', 'Drinks A', 'drinks-a', 'aaaaaaaa-0000-0000-0000-0000000000a1');

insert into public.profiles (id, business_id, role, username, display_name) values
  ('aaaaaaaa-0000-0000-0000-0000000000a1', 'b0000000-0000-0000-0000-00000000000a', 'owner', null, 'Owner A'),
  ('aaaaaaaa-0000-0000-0000-0000000000a2', 'b0000000-0000-0000-0000-00000000000a', 'staff', 'ada', 'Ada');

-- 15 bottles counted. Coke and Fanta use one each; juice also counts its own 3.
select tests.authenticate_as('aaaaaaaa-0000-0000-0000-0000000000a1');
select public.upsert_supply('d0000000-0000-0000-0000-000000000001', 'Bottle', 'bottle', 500, 10, 15);
select public.upsert_item('c0000000-0000-0000-0000-000000000001', 'Coke', null, null, 50000, null, 5, 0, false,
  '[{"supply_id":"d0000000-0000-0000-0000-000000000001","units_per_sale":1}]');
select public.upsert_item('c0000000-0000-0000-0000-000000000002', 'Fanta', null, null, 40000, null, 5, 0, false,
  '[{"supply_id":"d0000000-0000-0000-0000-000000000001","units_per_sale":1}]');
select public.upsert_item('c0000000-0000-0000-0000-000000000003', 'Juice', null, null, 60000, null, 1, 3, true,
  '[{"supply_id":"d0000000-0000-0000-0000-000000000001","units_per_sale":1}]');

select tests.authenticate_as('aaaaaaaa-0000-0000-0000-0000000000a2');

-- 20 bottles needed, 15 counted: it still sells.
select lives_ok(
  $$ select set_config('tests.first', public.create_order(gen_random_uuid(),
       '[{"item_id":"c0000000-0000-0000-0000-000000000001","quantity":10},
         {"item_id":"c0000000-0000-0000-0000-000000000002","quantity":10}]',
       'cash', null, true, null, null, null)::text, true) $$,
  'an order needing more of a supply than is counted still goes through'
);
select is(
  (select total from public.orders where id = current_setting('tests.first')::uuid),
  900000::bigint,
  'and is priced in full'
);
select is(
  (select quantity from public.supplies where id = 'd0000000-0000-0000-0000-000000000001'),
  0,
  'the count stops at 0'
);
-- Staff can't read the ledger, so look as the database itself.
select tests.clear_authentication();
select results_eq(
  $$ select source_item_name, delta, quantity_before, quantity_after from public.stock_movements
     where order_id = current_setting('tests.first')::uuid order by quantity_before desc $$,
  $$ values ('Coke'::text, -10, 15, 5), ('Fanta'::text, -5, 5, 0) $$,
  'Coke takes 10, Fanta the last 5: each entry is what really came off'
);

-- None counted: sales go on, and leave the count and the ledger alone.
select tests.authenticate_as('aaaaaaaa-0000-0000-0000-0000000000a2');
select lives_ok(
  $$ select set_config('tests.second', public.create_order(gen_random_uuid(),
       '[{"item_id":"c0000000-0000-0000-0000-000000000001","quantity":3}]',
       'cash', null, true, null, null, null)::text, true) $$,
  'an order still goes through with none of its supply counted'
);
select is(
  (select quantity from public.supplies where id = 'd0000000-0000-0000-0000-000000000001'),
  0,
  'the count stays at 0'
);
select tests.clear_authentication();
select is(
  (select count(*)::integer from public.stock_movements where order_id = current_setting('tests.second')::uuid),
  0,
  'and that order has no supply entry'
);

-- Only an item's own stock can refuse.
select tests.authenticate_as('aaaaaaaa-0000-0000-0000-0000000000a2');
select throws_ok(
  $$ select public.create_order(gen_random_uuid(), '[{"item_id":"c0000000-0000-0000-0000-000000000003","quantity":4}]',
       'cash', null, true, null, null, null) $$,
  'P0001', 'insufficient_stock', 'more than an item''s own stock is still refused'
);
select lives_ok(
  $$ select public.create_order(gen_random_uuid(), '[{"item_id":"c0000000-0000-0000-0000-000000000003","quantity":3}]',
       'cash', null, true, null, null, null) $$,
  'its own stock sells, though no bottles are counted'
);
select is(
  (select quantity from public.items where id = 'c0000000-0000-0000-0000-000000000003'),
  0,
  'and its own stock goes down'
);

-- A restock owes nothing.
select tests.authenticate_as('aaaaaaaa-0000-0000-0000-0000000000a1');
select lives_ok(
  $$ select public.record_restock(gen_random_uuid(), current_date, null, null,
       '[{"supply_id":"d0000000-0000-0000-0000-000000000001","quantity":100}]') $$,
  'a delivery of 100 bottles'
);
select is(
  (select quantity from public.supplies where id = 'd0000000-0000-0000-0000-000000000001'),
  100,
  'makes exactly 100: nothing was owed'
);

-- A void gives back only what that order took.
select lives_ok(
  $$ select public.void_order(current_setting('tests.first')::uuid, 'Test') $$,
  'the first order is voided'
);
select is(
  (select quantity from public.supplies where id = 'd0000000-0000-0000-0000-000000000001'),
  115,
  'it gives back the 15 it took, not the 20 it used'
);
select lives_ok(
  $$ select public.void_order(current_setting('tests.second')::uuid, 'Test') $$,
  'the second order is voided'
);
select is(
  (select quantity from public.supplies where id = 'd0000000-0000-0000-0000-000000000001'),
  115,
  'it took nothing, so it gives nothing back'
);

select tests.clear_authentication();
select ok(
  (select s.quantity = coalesce(sum(m.delta), 0) and coalesce(min(m.quantity_after), 0) >= 0
   from public.supplies s
   left join public.stock_movements m on m.supply_id = s.id
   where s.id = 'd0000000-0000-0000-0000-000000000001'
   group by s.quantity),
  'the count equals the sum of its ledger, and never went below 0'
);

select * from finish();

rollback;
