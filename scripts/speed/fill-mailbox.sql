-- Fill one test account with sample mail for timing. Local test database only.
insert into emails (owner_id, folder, category, from_name, from_email, to_email, subject, body, received_at, read, starred)
select $1,
  case when i % 40 = 7 then 'sent' when i % 40 = 9 then 'done' when i % 80 = 11 then 'trash' else 'inbox' end,
  case when i % 5 = 0 then 'other' else 'important' end,
  'Sender ' || (i % 180), 'sender' || (i % 180) || '@example.com', 'you@shreemail.example',
  'Message ' || i || ': ' || (array['plan for the week','invoice and delivery dates','notes from the call','question about the order','draft for review'])[1 + i % 5],
  'Hello,' || E'\n\n' || repeat('This is line ' || i || ' of a longer sample message used to time the reader. ', 3 + (i % 9) * 6) || E'\n\nRegards,\nSender ' || (i % 180),
  now() - (i * interval '37 minutes'), i % 4 <> 0, i % 25 = 0
from generate_series(1, $2::int) i
