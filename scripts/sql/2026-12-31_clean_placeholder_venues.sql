-- Events whose venue or address is a placeholder a model wrote ("<UNKNOWN>", "N/A", "TBA"...).
-- They showed as "<UNKNOWN>" on the landing page and event cards. The importer and the flyer reader now
-- clean these on the way in; this fixes the events already saved. Safe to re-run.

update public.events
set venue_name = 'Venue to be announced'
where venue_name ~* '^\s*<?\s*(unknown|n/?a|tba|tbd|none|null|undefined|-+|\?+)\s*>?\s*$';

update public.events
set venue_address = null
where venue_address ~* '^\s*<?\s*(unknown|n/?a|tba|tbd|none|null|undefined|-+|\?+)\s*>?\s*$';

-- Check: should be 0.
select count(*) as placeholder_venues_left
from public.events
where venue_name ~* '^\s*<?\s*(unknown|n/?a|tba|tbd|none|null|undefined|-+|\?+)\s*>?\s*$'
   or venue_address ~* '^\s*<?\s*(unknown|n/?a|tba|tbd|none|null|undefined|-+|\?+)\s*>?\s*$';
