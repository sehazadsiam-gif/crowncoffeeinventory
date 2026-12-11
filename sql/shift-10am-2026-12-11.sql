-- Duty hours change (2026-12-11): morning shift moves from 11:00 AM to 10:00 AM.
-- Shifts are now 10:00 AM and 1:00 PM; the duty day runs 10 AM – 11 PM.
-- Run once in the database SQL editor. Past attendance is not touched.

-- 1. Staff default shift
UPDATE staff SET shift_start = '10:00:00' WHERE shift_start = '11:00:00';

-- 2. Rostered days from today onward
UPDATE duty_roster SET shift_start = '10:00:00'
WHERE shift_start = '11:00:00' AND day_date >= (now() AT TIME ZONE 'Asia/Dhaka')::date;
