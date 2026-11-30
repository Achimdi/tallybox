-- Deleting an archived item or supply for good, for something added by
-- mistake.
--
--   - Owner only, and only once it is archived.
--   - Never something that was sold (its sales stay on the books), an item in
--     a held order, or a supply an item still uses: those stay archived.
--   - It goes with its stock at every branch, its cost price, its supply links
--     and its own stock entries (opening count, deliveries, counts). The audit
--     log keeps a record of what was deleted.
--
-- History stays append-only: the guards below refuse any change or removal,
-- except removing the rows of the one item or supply being deleted, inside
-- the function that deletes it (which says so for its own transaction only).

create function private.guard_history() returns trigger
language plpgsql
set search_path = ''
as $$
declare
  v_removing text := current_setting('tallybox.removing', true);
  v_row jsonb;
begin
  if tg_op = 'DELETE' and coalesce(v_removing, '') <> '' then
    v_row := to_jsonb(old);
    if coalesce(v_row ->> 'item_id', v_row ->> 'supply_id', v_row ->> 'id') = v_removing
      and coalesce(v_row ->> 'type', '') not in ('sale', 'void') then
      return old;
    end if;
  end if;
  raise exception 'append_only' using errcode = 'P0001';
end;
$$;

drop trigger items_no_delete on public.items;
create trigger items_no_delete
  before delete on public.items
  for each row execute function private.guard_history();

drop trigger supplies_no_delete on public.supplies;
create trigger supplies_no_delete
  before delete on public.supplies
  for each row execute function private.guard_history();

drop trigger stock_movements_append_only on public.stock_movements;
create trigger stock_movements_append_only
  before update or delete on public.stock_movements
  for each row execute function private.guard_history();

drop trigger stock_mode_changes_append_only on public.stock_mode_changes;
create trigger stock_mode_changes_append_only
  before update or delete on public.stock_mode_changes
  for each row execute function private.guard_history();

-- Deletes an archived item that was never sold and is in no held order.
create function public.delete_item(p_item_id uuid) returns void
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_user_id uuid := (select auth.uid());
  v_business_id uuid := private.require_owner(v_user_id);
  v_item public.items%rowtype;
  v_cost bigint;
  v_stock jsonb;
begin
  select * into v_item from public.items i
  where i.id = p_item_id and i.business_id = v_business_id
  for update;
  if not found then
    perform private.fail('not_found');
  end if;
  if v_item.active then
    perform private.fail('archive_first');
  end if;
  if exists (select 1 from public.order_lines l where l.item_id = p_item_id)
    or exists (
      select 1 from public.stock_movements m
      where (m.item_id = p_item_id or m.source_item_id = p_item_id) and m.type in ('sale', 'void')
    ) then
    perform private.fail('has_sales');
  end if;
  if exists (select 1 from public.held_order_lines h where h.item_id = p_item_id) then
    perform private.fail('in_held_order');
  end if;

  select c.cost_price into v_cost from public.item_costs c where c.item_id = p_item_id;
  select coalesce(jsonb_object_agg(s.branch_id, s.quantity), '{}'::jsonb) into v_stock
  from public.branch_item_stock s where s.item_id = p_item_id;

  perform set_config('tallybox.removing', p_item_id::text, true);
  delete from public.stock_movements m where m.item_id = p_item_id;
  delete from public.stock_mode_changes c where c.item_id = p_item_id;
  delete from public.item_supplies u where u.item_id = p_item_id;
  delete from public.branch_item_stock s where s.item_id = p_item_id;
  delete from public.item_costs c where c.item_id = p_item_id;
  delete from public.items i where i.id = p_item_id;
  perform set_config('tallybox.removing', '', true);

  perform private.audit(
    v_business_id, null, v_user_id, 'item.delete', 'item', p_item_id::text,
    'Deleted ' || v_item.name,
    jsonb_build_object('name', v_item.name, 'category', v_item.category, 'unit', v_item.unit,
      'price', v_item.price, 'cost_price', v_cost, 'stock_by_branch', v_stock),
    null
  );
end;
$$;

-- Deletes an archived supply that was never used by a sale and that no item
-- (on sale or archived) uses.
create function public.delete_supply(p_supply_id uuid) returns void
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_user_id uuid := (select auth.uid());
  v_business_id uuid := private.require_owner(v_user_id);
  v_supply public.supplies%rowtype;
  v_cost bigint;
  v_stock jsonb;
begin
  select * into v_supply from public.supplies s
  where s.id = p_supply_id and s.business_id = v_business_id
  for update;
  if not found then
    perform private.fail('not_found');
  end if;
  if v_supply.active then
    perform private.fail('archive_first');
  end if;
  if exists (select 1 from public.item_supplies u where u.supply_id = p_supply_id) then
    perform private.fail('supply_in_use');
  end if;
  if exists (
    select 1 from public.stock_movements m
    where m.supply_id = p_supply_id and m.type in ('sale', 'void')
  ) then
    perform private.fail('has_sales');
  end if;

  select c.cost_price into v_cost from public.supply_costs c where c.supply_id = p_supply_id;
  select coalesce(jsonb_object_agg(s.branch_id, s.quantity), '{}'::jsonb) into v_stock
  from public.branch_supply_stock s where s.supply_id = p_supply_id;

  perform set_config('tallybox.removing', p_supply_id::text, true);
  delete from public.stock_movements m where m.supply_id = p_supply_id;
  delete from public.branch_supply_stock s where s.supply_id = p_supply_id;
  delete from public.supply_costs c where c.supply_id = p_supply_id;
  delete from public.supplies s where s.id = p_supply_id;
  perform set_config('tallybox.removing', '', true);

  perform private.audit(
    v_business_id, null, v_user_id, 'supply.delete', 'supply', p_supply_id::text,
    'Deleted the supply ' || v_supply.name,
    jsonb_build_object('name', v_supply.name, 'unit', v_supply.unit,
      'cost_price', v_cost, 'stock_by_branch', v_stock),
    null
  );
end;
$$;

grant execute on function public.delete_item(uuid) to authenticated;
grant execute on function public.delete_supply(uuid) to authenticated;
