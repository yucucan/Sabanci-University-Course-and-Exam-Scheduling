-- Look up a planner's semesters and a planner's own operations without scanning every row.
CREATE INDEX IF NOT EXISTS members_planner ON defterdar.members(planner);
CREATE INDEX IF NOT EXISTS revisions_actor_operation ON defterdar.revisions(actor, operation);
