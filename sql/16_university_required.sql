-- Oblige students without a linked higher-ed institution to choose/submit one.
-- Execute after sql/12_network.sql and sql/15_university_picker.sql.

-- Let old profile spellings map back to an exact catalog entry before we prompt.
create or replace function public.pran_not_match_university(p_raw text)
returns text
language sql
stable
security definer
set search_path = public
as $$
  with raw_name as (
    select public.pran_not_norm_key(btrim(regexp_replace(
      regexp_replace(coalesce(p_raw, ''), '^[^—]{1,40}—\s*', ''),
      '\s*\([^()]{1,40}\)\s*$', ''))) as normalized
  )
  select u.id
    from public.pran_not_universities u, raw_name r
   where u.is_active and (
     public.pran_not_norm_key(p_raw) = any(u.aliases)
     or public.pran_not_norm_key(p_raw) = public.pran_not_norm_key(u.short_name)
     or public.pran_not_norm_key(p_raw) = public.pran_not_norm_key(u.name)
     or r.normalized = any(u.aliases)
     or r.normalized = public.pran_not_norm_key(u.short_name)
     or r.normalized = public.pran_not_norm_key(u.name)
   )
   order by u.position
   limit 1;
$$;

-- Alias the UAC name used in the current directory to its existing record.
update public.pran_not_universities
   set aliases = array(select distinct x from unnest(aliases || array[
     'UNIVERSITEAMERICAINEDESCAYES', 'UNIVERSITEAMERICAINEDELACARAIBE'
   ]) as a(x))
 where id = 'auc';

-- Seed the complete university-focused fallback directory in the network catalog.
-- The source list is the FNUIPH rendering of DESRS (July 2023), kept indicative;
-- future institutions can still be added by students through the chooser below.
with university_seed(raw_name, short_name, name, seq) as (
values
  ('Université d’État d’Haïti (UEH)', 'UEH', 'Université d’État d’Haïti', 1),
  ('Université Adventiste d’Haïti (UNAH)', 'UNAH', 'Université Adventiste d’Haïti', 2),
  ('Université Américaine des Cayes (UAC)', 'UAC', 'Université Américaine des Cayes', 3),
  ('Université Américaine des Sciences Modernes d’Haïti (UNASMOH)', 'UNASMOH', 'Université Américaine des Sciences Modernes d’Haïti', 4),
  ('Université Autonome de Port-au-Prince (UNAP)', 'UNAP', 'Université Autonome de Port-au-Prince', 5),
  ('Université Autonome Charlemagne Péralte (UNACP)', 'UNACP', 'Université Autonome Charlemagne Péralte', 6),
  ('Université Bellevue (UNIBEL)', 'UNIBEL', 'Université Bellevue', 7),
  ('Université Caraïbe (UC)', 'UC', 'Université Caraïbe', 8),
  ('Université Chrétienne du Nord d’Haïti (UCNH)', 'UCNH', 'Université Chrétienne du Nord d’Haïti', 9),
  ('Université Chrétienne de la Communauté de Caïman (UCCC)', 'UCCC', 'Université Chrétienne de la Communauté de Caïman', 10),
  ('Université de la Concorde (CCHEC-CUMES)', 'CCHEC-CUMES', 'Université de la Concorde', 11),
  ('Université de la Fondation Aristide (UFA)', 'UFA', 'Université de la Fondation Aristide', 12),
  ('Université de Port-au-Prince (UP)', 'UP', 'Université de Port-au-Prince', 13),
  ('Université des Sciences Administratives et de la Santé (UNISAS)', 'UNISAS', 'Université des Sciences Administratives et de la Santé', 14),
  ('Université d’Études Internationales (UDEI)', 'UDEI', 'Université d’Études Internationales', 15),
  ('Université Évangélique d’Haïti (UNEH)', 'UNEH', 'Université Évangélique d’Haïti', 16),
  ('Université Épiscopale d’Haïti (UNEPH)', 'UNEPH', 'Université Épiscopale d’Haïti', 17),
  ('Université GOC', 'Université GOC', 'Université GOC', 18),
  ('Université Intégrée de la Caraïbe (UNICA)', 'UNICA', 'Université Intégrée de la Caraïbe', 19),
  ('Université Jean-Price Mars (UJPM)', 'UJPM', 'Université Jean-Price Mars', 20),
  ('Université Lumière (UL)', 'UL', 'Université Lumière', 21),
  ('Université Libre d’Haïti (ULH)', 'ULH', 'Université Libre d’Haïti', 22),
  ('Université Métropole d’Haïti (UMH)', 'UMH', 'Université Métropole d’Haïti', 23),
  ('Université Métropolitaine Anacaona (UMA)', 'UMA', 'Université Métropolitaine Anacaona', 24),
  ('Université Notre Dame d’Haïti (UND’H)', 'UND’H', 'Université Notre Dame d’Haïti', 25),
  ('Université Polyvalente d’Haïti (UPH)', 'UPH', 'Université Polyvalente d’Haïti', 26),
  ('Université Providence d’Haïti (UPROH)', 'UPROH', 'Université Providence d’Haïti', 27),
  ('Université Quisqueya (UNIQ)', 'UNIQ', 'Université Quisqueya', 28),
  ('Université Roi Henry Christophe (URHC)', 'URHC', 'Université Roi Henry Christophe', 29),
  ('Université Ruben Leconte (URL)', 'URL', 'Université Ruben Leconte', 30),
  ('Université Saint-Gérard (USG)', 'USG', 'Université Saint-Gérard', 31),
  ('Université Saint François d’Assise d’Haïti (USFAH)', 'USFAH', 'Université Saint François d’Assise d’Haïti', 32),
  ('Université de l’Académie Haïtienne (UAH)', 'UAH', 'Université de l’Académie Haïtienne', 33),
  ('Université Fondwa (UNIF)', 'UNIF', 'Université Fondwa', 34),
  ('Université Ponds d’Espoir d’Haïti (UPOESAH)', 'UPOESAH', 'Université Ponds d’Espoir d’Haïti', 35),
  ('Université Joseph Lafortune (UJLF)', 'UJLF', 'Université Joseph Lafortune', 36),
  ('Université La Pléiade d’Haïti (UPLEH)', 'UPLEH', 'Université La Pléiade d’Haïti', 37),
  ('Université Royale d’Haïti (URH)', 'URH', 'Université Royale d’Haïti', 38),
  ('Université Mont Everest d’Haïti (UNEDH)', 'UNEDH', 'Université Mont Everest d’Haïti', 39),
  ('Université Nouvelle Grande-Anse (UNOGA)', 'UNOGA', 'Université Nouvelle Grande-Anse', 40),
  ('Université Polytechnique Notre Dame du Rosaire (UPONDRO)', 'UPONDRO', 'Université Polytechnique Notre Dame du Rosaire', 41),
  ('Université de Léogane (UNIVEL)', 'UNIVEL', 'Université de Léogane', 42),
  ('Université Sainte Géneviève', 'Université Sainte Géneviève', 'Université Sainte Géneviève', 43),
  ('Université Innovatrice d’Haïti (UNIH)', 'UNIH', 'Université Innovatrice d’Haïti', 44),
  ('Université Franco-Haïtienne du Cap-Haïtien (UFCH)', 'UFCH', 'Université Franco-Haïtienne du Cap-Haïtien', 45),
  ('Université Nobel d’Haïti (UNH)', 'UNH', 'Université Nobel d’Haïti', 46),
  ('Université Valparaiso (UV)', 'UV', 'Université Valparaiso', 47),
  ('Université Chrétienne d’Haïti - Mission Évangélique des Gonaïves', 'Université Chrétienne d’Haïti - Mission ', 'Université Chrétienne d’Haïti - Mission Évangélique des Gonaïves', 48),
  ('Université de Jérémie (UJ)', 'UJ', 'Université de Jérémie', 49),
  ('Université Atlantique d’Haïti (UNIVERSAH)', 'UNIVERSAH', 'Université Atlantique d’Haïti', 50),
  ('Université Chrétienne Renaissance du Centre d’Haïti (UCRECH)', 'UCRECH', 'Université Chrétienne Renaissance du Centre d’Haïti', 51),
  ('Université Moderne d’Haïti (UMDH)', 'UMDH', 'Université Moderne d’Haïti', 52),
  ('Université Michel Nord Isaac', 'Université Michel Nord Isaac', 'Université Michel Nord Isaac', 53),
  ('Université Nissage Saget (UNISSA)', 'UNISSA', 'Université Nissage Saget', 54),
  ('Université La Ferrière Joseph', 'Université La Ferrière Joseph', 'Université La Ferrière Joseph', 55),
  ('Université de Pétion-Ville (UNP)', 'UNP', 'Université de Pétion-Ville', 56),
  ('Université Indépendante de l’Artibonite (UIA)', 'UIA', 'Université Indépendante de l’Artibonite', 57),
  ('Université Les Encyclopédistes d’Haïti', 'Université Les Encyclopédistes d’Haïti', 'Université Les Encyclopédistes d’Haïti', 58),
  ('Université de Bas Artibonite (UNIBA)', 'UNIBA', 'Université de Bas Artibonite', 59),
  ('Université Soleil d’Haïti (USH)', 'USH', 'Université Soleil d’Haïti', 60),
  ('Université Azure (AU)', 'AU', 'Université Azure', 61),
  ('Université Internationale Burnett (BIU)', 'BIU', 'Université Internationale Burnett', 62),
  ('Université Spring Hill (SHU)', 'SHU', 'Université Spring Hill', 63),
  ('Université André Laroche (UAL)', 'UAL', 'Université André Laroche', 64),
  ('Université Anténor Firmin (UNAF)', 'UNAF', 'Université Anténor Firmin', 65),
  ('Université Alexandre Dumas (UNAD)', 'UNAD', 'Université Alexandre Dumas', 66),
  ('Université Espoir de Calvary Chapel (UECC)', 'UECC', 'Université Espoir de Calvary Chapel', 67),
  ('Université Emmaüs', 'Université Emmaüs', 'Université Emmaüs', 68),
  ('Université de Technologie d’Haïti (UNITECH)', 'UNITECH', 'Université de Technologie d’Haïti', 69),
  ('Université Edouard Genner', 'Université Edouard Genner', 'Université Edouard Genner', 70),
  ('Université INUKA', 'Université INUKA', 'Université INUKA', 71),
  ('Université Internationale d’Hispaniola (UNIDHI)', 'UNIDHI', 'Université Internationale d’Hispaniola', 72),
  ('Université Patronale d’Haïti (UNPH)', 'UNPH', 'Université Patronale d’Haïti', 73),
  ('Université Internationale de la Caraïbe', 'Université Internationale de la Caraïbe', 'Université Internationale de la Caraïbe', 74),
  ('Université Nelson Mandela (UNM)', 'UNM', 'Université Nelson Mandela', 75),
  ('Université la Renaissance d’Haïti (URH)', 'URH', 'Université la Renaissance d’Haïti', 76),
  ('Université Américaine des Sciences et du Développement International (UNASDI)', 'UNASDI', 'Université Américaine des Sciences et du Développement International', 77),
  ('Université Libre du Sud-Est', 'Université Libre du Sud-Est', 'Université Libre du Sud-Est', 78),
  ('Université du SEED International Institute of Tropical Agriculture (USITA)', 'USITA', 'Université du SEED International Institute of Tropical Agriculture', 79),
  ('Université du Grand Sud d’Haïti (UGSH)', 'UGSH', 'Université du Grand Sud d’Haïti', 80),
  ('Université de Technologies et Sciences (UTS)', 'UTS', 'Université de Technologies et Sciences', 81),
  ('Université Yahvé Nissi (UNYN)', 'UNYN', 'Université Yahvé Nissi', 82),
  ('Université Publique du Nord au Cap-Haïtien (UPNCH)', 'UPNCH', 'Université Publique du Nord au Cap-Haïtien', 83),
  ('Université Publique de l’Artibonite aux Gonaïves (UPAG)', 'UPAG', 'Université Publique de l’Artibonite aux Gonaïves', 84),
  ('Université Publique du Sud aux Cayes (UPSAC)', 'UPSAC', 'Université Publique du Sud aux Cayes', 85),
  ('Université Publique du Sud-Est à Jacmel (UPSEJ)', 'UPSEJ', 'Université Publique du Sud-Est à Jacmel', 86),
  ('Université Publique du Nord-Ouest à Port-de-Paix (UPNOPP)', 'UPNOPP', 'Université Publique du Nord-Ouest à Port-de-Paix', 87),
  ('Université Publique du Centre à Hinche et Mirebalais (UPCHM)', 'UPCHM', 'Université Publique du Centre à Hinche et Mirebalais', 88),
  ('Université Publique des Nippes (UPNIP)', 'UPNIP', 'Université Publique des Nippes', 89),
  ('Université Publique du Nord-Est (UPNE)', 'UPNE', 'Université Publique du Nord-Est', 90),
  ('Université Publique de la Grand-Anse (UPGA)', 'UPGA', 'Université Publique de la Grand-Anse', 91),
  ('Université Publique du Bas Artibonite à Saint-Marc', 'Université Publique du Bas Artibonite à ', 'Université Publique du Bas Artibonite à Saint-Marc', 92)
)
insert into public.pran_not_universities (id, short_name, name, city, aliases, position, is_active)
select 'catalog_' || substr(md5(public.pran_not_norm_key(s.name)), 1, 20),
       s.short_name, s.name, null,
       array[public.pran_not_norm_key(s.raw_name), public.pran_not_norm_key(s.name), public.pran_not_norm_key(s.short_name)],
       100 + s.seq, true
  from university_seed s
 where not exists (
   select 1 from public.pran_not_universities u
    where u.is_active and (
      public.pran_not_norm_key(u.name) = public.pran_not_norm_key(s.name)
      or public.pran_not_norm_key(s.raw_name) = any(u.aliases)
      or public.pran_not_norm_key(s.name) = any(u.aliases)
    )
 )
on conflict (id) do nothing;
-- Link profiles that already named a listed institution; only unresolved profiles
-- will be sent to the mandatory chooser by the application guard.
update public.pran_not_profiles
   set university_id = public.pran_not_match_university(university)
 where university_id is null
   and public.pran_not_match_university(university) is not null;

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

revoke all on function public.pran_not_choose_university(text) from public, anon;
grant execute on function public.pran_not_choose_university(text) to authenticated;
