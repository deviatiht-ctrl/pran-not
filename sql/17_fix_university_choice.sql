create or replace function public.pran_not_choose_university(p_name text)
returns table (id text, short_name text, name text)
language plpgsql
security definer
set search_path = public
as $$
declare
  v_user uuid := auth.uid();
  v_label text := left(btrim(coalesce(p_name, '')), 160);
  v_name text;
  v_norm text;
  v_short text;
  v_id text;
  v_label_norm text;
  v_existing public.pran_not_universities;
  v_match text[];
begin
  if v_user is null then
    raise exception 'not_authenticated' using errcode = '28000';
  end if;
  if char_length(v_label) < 3 then
    raise exception 'university_name_required' using errcode = '22023';
  end if;

  -- Datalist entries are displayed as "SIGLE — Nom"; accept that exact label too.
  v_name := btrim(regexp_replace(v_label, '^[^—]{1,40}—\s*', ''));
  if v_name = '' then v_name := v_label; end if;
  v_name := regexp_replace(v_name, '\s*\([^()]{1,40}\)\s*$', '');
  v_norm := public.pran_not_norm_key(v_name);
  v_label_norm := public.pran_not_norm_key(v_label);
  v_match := regexp_match(v_label, '\(([^()]{2,40})\)\s*$');
  if v_norm = '' or v_norm = any(array['PAPRESIZE','PASPRECISE','NONPRECISE','UNIVERSITENONPRECISEE','UNKNOWN','INCONNUE','OTHER','AUTRE','UNIVERSITE','INIVSITE','INIVESITE','NONE','NA','SANSUNIVERSITE']) then
    raise exception 'choose_a_real_university' using errcode = '22023';
  end if;

  select u.* into v_existing
    from public.pran_not_universities u
   where u.is_active and (
     public.pran_not_norm_key(u.name) = v_norm
     or public.pran_not_norm_key(u.short_name) = v_norm
     or v_norm = any(u.aliases)
     or v_label_norm = any(u.aliases)
   )
   order by u.position
   limit 1;

  if v_existing.id is null then
    v_short := coalesce(nullif(btrim(v_match[1]), ''), left(v_name, 40));
    v_id := 'student_' || substr(md5(v_norm), 1, 20);
    insert into public.pran_not_universities (id, short_name, name, city, aliases, position, is_active)
    values (
      v_id,
      v_short,
      v_name,
      null,
      array[v_norm, public.pran_not_norm_key(v_label), public.pran_not_norm_key(v_short)],
      coalesce((select max(position) + 1 from public.pran_not_universities), 100),
      true
    )
    on conflict on constraint pran_not_universities_pkey do nothing;

    select u.* into v_existing from public.pran_not_universities u where u.id = v_id;
  end if;

  update public.pran_not_profiles
     set university = v_existing.name,
         university_id = v_existing.id
   where pran_not_profiles.id = v_user;
  if not found then
    raise exception 'profile_not_found' using errcode = 'P0002';
  end if;

  return query select v_existing.id, v_existing.short_name, v_existing.name;
end;
$$;


