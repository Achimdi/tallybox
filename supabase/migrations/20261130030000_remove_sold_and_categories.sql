-- Deleting things that were sold, without losing any record; and renaming or
-- removing categories.
--
--   - Deleting an archived item or supply that was ever sold now removes it
--     from every list for good, instead of refusing: its past sales, orders,
--     receipts and reports stay exactly as they were (orders keep their own
--     copy of names and prices). Any stock left is counted down to 0 with
--     ledger entries, and its name is free to use again. Something never sold
--     is still deleted completely.
--   - A category is only a name on items: renaming one renames it on every
--     item (and merges it into a category of that name, if there is one);
--     removing one leaves its items with no category. Removed items keep
--     theirs, as they were when sold.

alter table public.items add column removed_at timestamptz;
alter table public.supplies add column removed_at timestamptz;

-- A removed item's or supply's name can be used again.
alter table public.items drop constraint items_business_id_name_lower_key;
create unique index items_business_id_name_lower_key on public.items (business_id, name_lower)
  where removed_at is null;
alter table public.supplies drop constraint supplies_business_id_name_lower_key;
create unique index supplies_business_id_name_lower_key on public.supplies (business_id, name_lower)
  where removed_at is null;

-- A removed item or supply is kept only for its past sales: nothing about it
-- can change any more (its stock is 0 everywhere, so a main branch change
-- that rewrites quantities still passes).
create function private.keep_removed() returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if old.removed_at is not null
    and (to_jsonb(new) - 'quantity' - 'updated_at')
      is distinct from (to_jsonb(old) - 'quantity' - 'updated_at') then
    perform private.fail('not_found');
  end if;
  return new;
end;
$$;

create trigger items_keep_removed
  before update on public.items
  for each row execute function private.keep_removed();
create trigger supplies_keep_removed
  before update on public.supplies
  for each row execute function private.keep_removed();

-- Removed items and supplies can't be put back on sale or counted.
create or replace function private.set_item_active(p_item_id uuid, p_active boolean) returns void
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_business_id uuid := private.require_owner((select auth.uid()));
begin
  update public.items i
  set active = p_active
  where i.id = p_item_id and i.business_id = v_business_id and i.removed_at is null;

  if not found then
    perform private.fail('not_found');
  end if;
end;
$$;

create or replace function public.restore_supply(p_supply_id uuid) returns void
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_business_id uuid := private.require_owner((select auth.uid()));
begin
  update public.supplies s
  set active = true
  where s.id = p_supply_id and s.business_id = v_business_id and s.removed_at is null;
  if not found then
    perform private.fail('not_found');
  end if;
end;
$$;

create or replace function public.adjust_stock(
  p_item_id uuid,
  p_supply_id uuid,
  p_counted_quantity integer,
  p_expected_quantity integer,
  p_reason text,
  p_note text,
  p_branch_id uuid default null
) returns integer
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_user_id uuid := (select auth.uid());
  v_profile public.profiles := private.require_member(v_user_id);
  v_business_id uuid := v_profile.business_id;
  v_note text := private.clean_text(p_note);
  v_branch_id uuid;
  v_item public.items%rowtype;
  v_supply public.supplies%rowtype;
  v_current integer;
  v_name text;
begin
  if (p_item_id is null) = (p_supply_id is null)
    or p_counted_quantity is null
    or p_counted_quantity not between 0 and 1000000000
    or p_expected_quantity is null
    or p_reason is null
    or p_reason not in ('damaged', 'expired', 'lost_or_stolen', 'miscount', 'other')
    or char_length(coalesce(v_note, '')) > 200
    or (p_reason = 'other' and v_note is null) then
    perform private.fail('validation');
  end if;
  v_branch_id := private.use_branch(v_business_id, p_branch_id);
  perform private.require_branch(v_profile, v_branch_id, 'stock');

  if p_supply_id is not null then
    select * into v_supply
    from public.supplies s
    where s.id = p_supply_id and s.business_id = v_business_id
    for update;
    if not found or v_supply.removed_at is not null then
      perform private.fail('not_found');
    end if;
    v_current := private.lock_supply_stock(v_business_id, v_branch_id, p_supply_id);
    v_name := v_supply.name;
  else
    select * into v_item
    from public.items i
    where i.id = p_item_id and i.business_id = v_business_id
    for update;
    if not found or v_item.removed_at is not null then
      perform private.fail('not_found');
    end if;
    if not v_item.tracks_own_stock then
      perform private.fail('stock_not_counted');
    end if;
    v_current := private.lock_item_stock(v_business_id, v_branch_id, p_item_id);
    v_name := v_item.name;
  end if;

  if v_current <> p_expected_quantity then
    perform private.fail('conflict');
  end if;
  if p_counted_quantity = v_current then
    perform private.fail('validation');
  end if;

  if p_supply_id is not null then
    perform private.change_supply_stock(
      v_business_id, v_branch_id, p_supply_id, v_name, 'adjustment', p_counted_quantity - v_current,
      v_user_id, private.display_name(v_user_id), private.business_today(v_business_id),
      null, null, null, null, p_reason, v_note
    );
  else
    perform private.change_item_stock(
      v_business_id, v_branch_id, p_item_id, v_name, 'adjustment', p_counted_quantity - v_current,
      v_user_id, private.display_name(v_user_id), private.business_today(v_business_id),
      null, null, null, null, p_reason, v_note
    );
  end if;

  perform private.audit(
    v_business_id, v_branch_id, v_user_id, 'stock.adjust',
    case when p_supply_id is null then 'item' else 'supply' end,
    coalesce(p_item_id, p_supply_id)::text,
    'Counted ' || v_name || ': ' || v_current || ' to ' || p_counted_quantity,
    jsonb_build_object('quantity', v_current),
    jsonb_build_object('quantity', p_counted_quantity),
    jsonb_build_object('reason', p_reason, 'note', v_note, 'difference', p_counted_quantity - v_current)
  );

  return p_counted_quantity;
end;
$$;


-- ---------------------------------------------------------------------------
-- Deleting: completely if never sold, otherwise removed from every list
-- ---------------------------------------------------------------------------

drop function public.delete_item(uuid);

-- Returns 'deleted' (gone completely) or 'removed' (sold before: gone from
-- every list, its sales kept).
create function public.delete_item(p_item_id uuid) returns text
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_user_id uuid := (select auth.uid());
  v_business_id uuid := private.require_owner(v_user_id);
  v_user_name text := private.display_name(v_user_id);
  v_today date := private.business_today(v_business_id);
  v_item public.items%rowtype;
  v_cost bigint;
  v_stock jsonb;
  v_row record;
begin
  select * into v_item from public.items i
  where i.id = p_item_id and i.business_id = v_business_id
  for update;
  if not found or v_item.removed_at is not null then
    perform private.fail('not_found');
  end if;
  if v_item.active then
    perform private.fail('archive_first');
  end if;
  if exists (select 1 from public.held_order_lines h where h.item_id = p_item_id) then
    perform private.fail('in_held_order');
  end if;

  select c.cost_price into v_cost from public.item_costs c where c.item_id = p_item_id;
  select coalesce(jsonb_object_agg(s.branch_id, s.quantity), '{}'::jsonb) into v_stock
  from public.branch_item_stock s where s.item_id = p_item_id;

  if exists (select 1 from public.order_lines l where l.item_id = p_item_id)
    or exists (
      select 1 from public.stock_movements m
      where (m.item_id = p_item_id or m.source_item_id = p_item_id) and m.type in ('sale', 'void')
    ) then
    -- Sold before: its records stay. Stock left is counted down to 0.
    for v_row in
      select s.branch_id, s.quantity from public.branch_item_stock s
      where s.item_id = p_item_id and s.quantity > 0
      order by s.branch_id
    loop
      perform private.change_item_stock(
        v_business_id, v_row.branch_id, p_item_id, v_item.name, 'adjustment', -v_row.quantity,
        v_user_id, v_user_name, v_today, null, null, null, null, 'other', 'Deleted from the item list'
      );
    end loop;
    delete from public.item_supplies u where u.item_id = p_item_id;
    update public.items i set removed_at = now() where i.id = p_item_id;

    perform private.audit(
      v_business_id, null, v_user_id, 'item.remove', 'item', p_item_id::text,
      'Deleted ' || v_item.name || ' from the item list (its sales are kept)',
      jsonb_build_object('name', v_item.name, 'price', v_item.price, 'cost_price', v_cost,
        'stock_by_branch', v_stock),
      null
    );
    return 'removed';
  end if;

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
  return 'deleted';
end;
$$;

drop function public.delete_supply(uuid);

-- Returns 'deleted' or 'removed', as for items. Still refused while an item
-- (on sale or archived, not deleted) uses it.
create function public.delete_supply(p_supply_id uuid) returns text
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_user_id uuid := (select auth.uid());
  v_business_id uuid := private.require_owner(v_user_id);
  v_user_name text := private.display_name(v_user_id);
  v_today date := private.business_today(v_business_id);
  v_supply public.supplies%rowtype;
  v_cost bigint;
  v_stock jsonb;
  v_row record;
begin
  select * into v_supply from public.supplies s
  where s.id = p_supply_id and s.business_id = v_business_id
  for update;
  if not found or v_supply.removed_at is not null then
    perform private.fail('not_found');
  end if;
  if v_supply.active then
    perform private.fail('archive_first');
  end if;
  if exists (
    select 1 from public.item_supplies u
    join public.items i on i.id = u.item_id
    where u.supply_id = p_supply_id and i.removed_at is null
  ) then
    perform private.fail('supply_in_use');
  end if;

  select c.cost_price into v_cost from public.supply_costs c where c.supply_id = p_supply_id;
  select coalesce(jsonb_object_agg(s.branch_id, s.quantity), '{}'::jsonb) into v_stock
  from public.branch_supply_stock s where s.supply_id = p_supply_id;

  if exists (
    select 1 from public.stock_movements m
    where m.supply_id = p_supply_id and m.type in ('sale', 'void')
  ) then
    for v_row in
      select s.branch_id, s.quantity from public.branch_supply_stock s
      where s.supply_id = p_supply_id and s.quantity > 0
      order by s.branch_id
    loop
      perform private.change_supply_stock(
        v_business_id, v_row.branch_id, p_supply_id, v_supply.name, 'adjustment', -v_row.quantity,
        v_user_id, v_user_name, v_today, null, null, null, null, 'other', 'Deleted from the supply list'
      );
    end loop;
    delete from public.item_supplies u where u.supply_id = p_supply_id;
    update public.supplies s set removed_at = now() where s.id = p_supply_id;

    perform private.audit(
      v_business_id, null, v_user_id, 'supply.remove', 'supply', p_supply_id::text,
      'Deleted the supply ' || v_supply.name || ' from the list (its use in sales is kept)',
      jsonb_build_object('name', v_supply.name, 'cost_price', v_cost, 'stock_by_branch', v_stock),
      null
    );
    return 'removed';
  end if;

  perform set_config('tallybox.removing', p_supply_id::text, true);
  delete from public.stock_movements m where m.supply_id = p_supply_id;
  delete from public.item_supplies u where u.supply_id = p_supply_id;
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
  return 'deleted';
end;
$$;

-- ---------------------------------------------------------------------------
-- Categories
-- ---------------------------------------------------------------------------

-- Renames a category on every item that has it (merging it into a category of
-- that name, spelled as that one is); an empty new name removes the category,
-- leaving those items with none. Returns how many items changed.
create function public.rename_category(p_from text, p_to text) returns integer
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_user_id uuid := (select auth.uid());
  v_business_id uuid := private.require_owner(v_user_id);
  v_from text := private.clean_text(p_from);
  v_to text := private.clean_text(p_to);
  v_count integer;
begin
  if v_from is null or char_length(coalesce(v_to, '')) > 40 then
    perform private.fail('validation');
  end if;
  -- An existing category of the new name keeps its own spelling.
  if v_to is not null then
    v_to := coalesce((
      select x.category from public.items x
      where x.business_id = v_business_id
        and x.removed_at is null
        and lower(x.category) = lower(v_to)
        and x.category <> v_from
      order by x.category
      limit 1
    ), v_to);
  end if;

  update public.items i
  set category = v_to
  where i.business_id = v_business_id and i.category = v_from and i.removed_at is null;
  get diagnostics v_count = row_count;
  if v_count = 0 then
    perform private.fail('not_found');
  end if;

  perform private.audit(
    v_business_id, null, v_user_id,
    case when v_to is null then 'category.remove' else 'category.rename' end,
    'category', v_from,
    case when v_to is null then 'Removed the category ' || v_from
         else 'Renamed the category ' || v_from || ' to ' || v_to end,
    jsonb_build_object('category', v_from), jsonb_build_object('category', v_to),
    jsonb_build_object('items', v_count)
  );
  return v_count;
end;
$$;

grant execute on function public.delete_item(uuid) to authenticated;
grant execute on function public.delete_supply(uuid) to authenticated;
grant execute on function public.rename_category(text, text) to authenticated;
