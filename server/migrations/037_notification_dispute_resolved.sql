-- Migration 037: the requester hears the outcome of a score review request.
--
-- Until now only the team lead got a bell message (dispute-opened); the person who asked
-- never learned that the request was approved or rejected unless they reopened the page.
-- Adds the message kind 'dispute-resolved' to the kinds the notifications table accepts.

ALTER TABLE notifications DROP CONSTRAINT IF EXISTS notifications_kind_check;
ALTER TABLE notifications ADD CONSTRAINT notifications_kind_check
  CHECK (kind IN ('dispute-opened', 'dispute-resolved', 'rubric-change', 'qa-bounce'));
