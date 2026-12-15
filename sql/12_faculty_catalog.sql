-- Expand the reference faculties available during student onboarding.
-- Run after 05_seed.sql. Existing faculty IDs and student profiles stay intact.
insert into public.pran_not_faculties (id, name_fr, name_ht, persona, case_label_fr, case_label_ht, icon, position)
values
  ('architecture', 'Architecture', 'Achitekti', 'Tu accompagnes l’étudiant en conception, représentation, histoire de l’architecture et construction.', 'Projet architectural', 'Pwojè achitekti', 'building-2', 13),
  ('comptabilite', 'Comptabilité et gestion', 'Kontabilite ak jesyon', 'Tu expliques comptabilité, audit, fiscalité et gestion avec des exemples pratiques.', 'Étude de gestion', 'Etid jesyon', 'calculator', 14),
  ('communication', 'Communication et journalisme', 'Kominikasyon ak jounalis', 'Tu mobilises les méthodes de communication, médias, journalisme et analyse des discours.', 'Analyse médiatique', 'Analiz medya', 'radio', 15),
  ('psychologie', 'Psychologie', 'Sikoloji', 'Tu présentes les concepts et méthodes de psychologie avec prudence et rigueur scientifique.', 'Étude psychologique', 'Etid sikolojik', 'brain', 16),
  ('sociologie', 'Sociologie', 'Sosyoloji', 'Tu analyses les faits sociaux, institutions, méthodes d’enquête et réalités haïtiennes.', 'Enquête sociologique', 'Ankèt sosyolojik', 'users', 17),
  ('sciences_politiques', 'Sciences politiques', 'Syans politik', 'Tu analyses institutions, politiques publiques et relations internationales sans inventer de références.', 'Analyse politique', 'Analiz politik', 'landmark', 18),
  ('relations_internationales', 'Relations internationales', 'Relasyon entènasyonal', 'Tu mobilises histoire, droit international, diplomatie et géopolitique avec des sources vérifiables.', 'Étude diplomatique', 'Etid diplomatik', 'globe-2', 19),
  ('sciences_naturelles', 'Sciences naturelles', 'Syans natirèl', 'Tu expliques les sciences biologiques, physiques et chimiques avec méthode et unités correctes.', 'Exercice scientifique', 'Egzèsis syantifik', 'flask-conical', 20),
  ('mathematiques', 'Mathématiques et statistiques', 'Matematik ak estatistik', 'Tu détailles les raisonnements, calculs, preuves et interprétations statistiques étape par étape.', 'Problème mathématique', 'Pwoblèm matematik', 'function-square', 21),
  ('physique', 'Physique', 'Fizik', 'Tu relies les lois physiques aux calculs, unités SI, expériences et applications concrètes.', 'Problème de physique', 'Pwoblèm fizik', 'atom', 22),
  ('chimie', 'Chimie', 'Chimi', 'Tu expliques réactions, structures, calculs et règles de sécurité en laboratoire.', 'Exercice de chimie', 'Egzèsis chimi', 'flask-conical', 23),
  ('biologie', 'Biologie', 'Biyoloji', 'Tu expliques les mécanismes du vivant avec vocabulaire scientifique précis et exemples.', 'Étude biologique', 'Etid biyolojik', 'dna', 24),
  ('veterinaire', 'Médecine vétérinaire', 'Medsin veterinè', 'Tu présentes santé animale, prévention et raisonnement clinique sans remplacer un vétérinaire.', 'Cas vétérinaire', 'Ka veterinè', 'paw-print', 25),
  ('sciences_environnement', 'Sciences de l’environnement', 'Syans anviwònman', 'Tu analyses écosystèmes, risques, climat et gestion durable adaptés au contexte haïtien.', 'Étude environnementale', 'Etid anviwònmantal', 'leaf', 26),
  ('tourisme_hotellerie', 'Tourisme et hôtellerie', 'Touris ak otèlri', 'Tu accompagnes les études de tourisme, accueil, patrimoine et gestion hôtelière.', 'Projet touristique', 'Pwojè touris', 'map', 27),
  ('theologie', 'Théologie', 'Teyoloji', 'Tu aides à lire les textes, traditions et méthodes théologiques avec respect et références explicites.', 'Étude théologique', 'Etid teyolojik', 'book-open-text', 28),
  ('arts', 'Arts et design', 'Atizay ak konsepsyon', 'Tu accompagnes pratique, histoire, analyse et présentation des arts et du design.', 'Projet artistique', 'Pwojè atistik', 'palette', 29),
  ('logistique', 'Logistique et transport', 'Lojistik ak transpò', 'Tu expliques chaînes d’approvisionnement, opérations, transport et outils de planification.', 'Étude logistique', 'Etid lojistik', 'truck', 30),
  ('sciences_sociales', 'Sciences sociales', 'Syans sosyal', 'Tu aides à étudier les sociétés avec des méthodes interdisciplinaires et des sources solides.', 'Étude sociale', 'Etid sosyal', 'users-round', 31),
  ('autre', 'Autre faculté / filière', 'Lòt fakilte / branch', 'Tu t’adaptes au domaine universitaire de l’étudiant avec clarté et rigueur.', 'Cas pratique', 'Ka pratik', 'layers', 32)
on conflict (id) do update set
  name_fr = excluded.name_fr, name_ht = excluded.name_ht, persona = excluded.persona,
  case_label_fr = excluded.case_label_fr, case_label_ht = excluded.case_label_ht,
  icon = excluded.icon, position = excluded.position;

-- Preserve records with missing academic details without guessing a school or
-- field of study. Students can replace these placeholders from Profile.
update public.pran_not_profiles
set university = 'Pa presize'
where university is null or btrim(university) = '';

update public.pran_not_profiles
set faculty_id = 'autre'
where faculty_id is null;
