-- An offline sale dated before the seller's account existed can only come
-- from a phone whose clock runs behind: judge it as made when the account was
-- created, instead of refusing a genuine sale.

create or replace function private.could_sell_at(
  p_profile public.profiles,
  p_branch_id uuid,
  p_sold_at timestamptz
) returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  with sale as (select greatest(p_sold_at, p_profile.created_at) as at)
  select
    exists (
      select 1 from public.branches b, sale
      where b.id = p_branch_id and (b.deactivated_at is null or b.deactivated_at >= sale.at)
    )
    and (
      p_profile.role = 'owner'
      or (
        exists (
          select 1 from public.staff_branches s, sale
          where s.profile_id = p_profile.id
            and s.branch_id = p_branch_id
            and s.started_at <= sale.at
            and (s.ended_at is null or s.ended_at > sale.at)
        )
        and (
          private.role_can(p_profile.staff_role, 'sell')
          or coalesce(p_profile.staff_role_changed_at > (select at from sale), false)
        )
      )
    )
$$;
