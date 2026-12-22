-- Migration 038: stop keeping myProject fields that only the ticket drawer shows.
--
-- The drawer now reads these six live from myProject when a ticket is opened. The stored copies
-- could only grow stale. updated_at stays as it is: nobody edited these tickets.

UPDATE work_items
   SET data = data - ARRAY['solution', 'testFailDetail', 'testFailTypes', 'immediateId', 'effectFromImmediate', 'opUnitTest']
 WHERE data ?| ARRAY['solution', 'testFailDetail', 'testFailTypes', 'immediateId', 'effectFromImmediate', 'opUnitTest'];
