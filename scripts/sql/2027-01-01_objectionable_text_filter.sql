-- Objectionable-text filter (App Store guideline 1.2: "a method for filtering objectionable
-- material from being posted"). Blocks slurs, explicit sexual solicitation and "kill yourself"
-- style abuse in chat messages, references, events and profile names/bios. It runs in the
-- database, so it covers every way of posting (web, iPhone app, API). Safe to re-run.
--
-- The member sees: "This contains language that isn't allowed on ConXion. Please rephrase it."
-- To add a word:    insert into public.moderation_blocked_terms (term) values ('word');
-- To remove a word: delete from public.moderation_blocked_terms where term = 'word';
-- Words match whole words only (so "class" never matches "ass"), in any letter case.

create table if not exists public.moderation_blocked_terms (
  term text primary key,
  created_at timestamptz not null default now(),
  constraint moderation_blocked_terms_term_check check (term = lower(term) and char_length(term) between 2 and 40)
);

-- Only the database owner and the service role read this list; members never see it.
alter table public.moderation_blocked_terms enable row level security;
revoke all on public.moderation_blocked_terms from anon, authenticated;

insert into public.moderation_blocked_terms (term) values
  -- Hate slurs (English)
  ('nigger'), ('niggers'), ('nigga'), ('niggas'), ('faggot'), ('faggots'), ('fag'), ('fags'),
  ('kike'), ('kikes'), ('spic'), ('spics'), ('chink'), ('chinks'), ('wetback'), ('wetbacks'),
  ('tranny'), ('trannies'), ('retard'), ('retards'), ('gook'), ('gooks'), ('raghead'), ('towelhead'),
  ('beaner'), ('beaners'),
  -- Hate slurs and insults (Spanish)
  ('maricón'), ('maricon'), ('maricones'), ('sudaca'), ('sudacas'), ('negrata'), ('hijo de puta'), ('hijos de puta'),
  -- Sexual harassment and solicitation
  ('cunt'), ('cunts'), ('whore'), ('whores'), ('slut'), ('sluts'), ('send nudes'), ('nudes'), ('nude pics'),
  ('dick pic'), ('dick pics'), ('blowjob'), ('handjob'), ('suck my dick'), ('porn'), ('pornhub'), ('onlyfans'),
  ('sex for money'), ('pay for sex'), ('chúpamela'), ('chupamela'),
  -- Self-harm abuse
  ('kill yourself'), ('kys'), ('mátate'), ('matate')
on conflict (term) do nothing;

create or replace function public.cx_text_is_objectionable(p_text text)
returns boolean
language plpgsql
stable
security definer
set search_path = public
as $function$
declare
  v_pattern text;
begin
  if p_text is null or length(btrim(p_text)) < 2 then
    return false;
  end if;
  -- Whole words only: \m and \M are word boundaries; spaces inside a term match any run of spaces.
  select '\m(' || string_agg(regexp_replace(term, '\s+', '\\s+', 'g'), '|') || ')\M'
    into v_pattern
  from public.moderation_blocked_terms;
  if v_pattern is null then
    return false;
  end if;
  return lower(p_text) ~ v_pattern;
end;
$function$;

revoke all on function public.cx_text_is_objectionable(text) from public, anon, authenticated;

-- Trigger: checks the columns named in the trigger arguments; on edits only when the text changed,
-- so old content never blocks unrelated updates (suspending a member, verifying a profile...).
create or replace function public.cx_block_objectionable_text()
returns trigger
language plpgsql
security definer
set search_path = public
as $function$
declare
  v_col text;
  v_new text;
begin
  foreach v_col in array tg_argv loop
    v_new := to_jsonb(new) ->> v_col;
    if tg_op = 'UPDATE' and v_new is not distinct from (to_jsonb(old) ->> v_col) then
      continue;
    end if;
    if public.cx_text_is_objectionable(v_new) then
      raise exception using
        errcode = 'P0001',
        message = 'This contains language that isn''t allowed on ConXion. Please rephrase it.',
        hint = 'objectionable_content';
    end if;
  end loop;
  return new;
end;
$function$;

do $$
begin
  if to_regclass('public.thread_messages') is not null then
    drop trigger if exists cx_objectionable_text on public.thread_messages;
    create trigger cx_objectionable_text before insert or update on public.thread_messages
      for each row execute function public.cx_block_objectionable_text('body');
  end if;

  if to_regclass('public.messages') is not null then
    drop trigger if exists cx_objectionable_text on public.messages;
    create trigger cx_objectionable_text before insert or update on public.messages
      for each row execute function public.cx_block_objectionable_text('body');
  end if;

  if to_regclass('public.references') is not null then
    drop trigger if exists cx_objectionable_text on public."references";
    create trigger cx_objectionable_text before insert or update on public."references"
      for each row execute function public.cx_block_objectionable_text('body', 'content', 'feedback', 'reply_text');
  end if;

  if to_regclass('public.events') is not null then
    drop trigger if exists cx_objectionable_text on public.events;
    create trigger cx_objectionable_text before insert or update on public.events
      for each row execute function public.cx_block_objectionable_text('title', 'description');
  end if;

  if to_regclass('public.profiles') is not null then
    drop trigger if exists cx_objectionable_text on public.profiles;
    create trigger cx_objectionable_text before insert or update on public.profiles
      for each row execute function public.cx_block_objectionable_text('display_name', 'bio');
  end if;

  if to_regclass('public.groups') is not null then
    drop trigger if exists cx_objectionable_text on public.groups;
    create trigger cx_objectionable_text before insert or update on public.groups
      for each row execute function public.cx_block_objectionable_text('name', 'title', 'description');
  end if;
end;
$$;

-- Check: should return true, then false.
select
  public.cx_text_is_objectionable('send nudes please') as blocks_bad_text,
  public.cx_text_is_objectionable('Classic bachata class at Casa de Baile, Saturday') as blocks_normal_text;
