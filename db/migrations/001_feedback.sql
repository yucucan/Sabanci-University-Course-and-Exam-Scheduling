CREATE SCHEMA IF NOT EXISTS defterdar;

CREATE TABLE defterdar.feedback (
    id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    request_id uuid NOT NULL UNIQUE,
    kind text NOT NULL CHECK (kind IN ('improvement', 'bug')),
    summary text NOT NULL CHECK (length(btrim(summary)) BETWEEN 1 AND 120),
    details text NOT NULL CHECK (length(btrim(details)) BETWEEN 1 AND 2000),
    created_at timestamptz NOT NULL DEFAULT now(),
    original_date timestamptz,
    rate_key text NOT NULL,
    hidden boolean NOT NULL DEFAULT false
);
CREATE INDEX feedback_rate_idx ON defterdar.feedback (rate_key, created_at);
CREATE INDEX feedback_visible_idx ON defterdar.feedback (id DESC) WHERE NOT hidden;

CREATE VIEW defterdar.public_feedback AS
SELECT id, kind, summary, details, coalesce(original_date, created_at) AS reported_at
FROM defterdar.feedback WHERE NOT hidden;

CREATE FUNCTION defterdar.submit_feedback(
    request_key uuid, category text, title text, description text, imported_at timestamptz, client_key text
) RETURNS TABLE (report_id bigint, outcome text)
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
    prior defterdar.feedback%ROWTYPE;
BEGIN
    -- Serialize this small public board's inserts so IDs also order committed writes.
    -- An archive cursor can then move backward without missing a late commit.
    LOCK TABLE defterdar.feedback IN SHARE ROW EXCLUSIVE MODE;
    SELECT * INTO prior FROM defterdar.feedback WHERE request_id = request_key;
    IF FOUND THEN
        RETURN QUERY SELECT prior.id, CASE WHEN
            (prior.kind, prior.summary, prior.details, prior.original_date)
            IS NOT DISTINCT FROM (category, title, description, imported_at)
            THEN 'existing' ELSE 'conflict' END;
        RETURN;
    END IF;
    IF (SELECT count(*) FROM defterdar.feedback WHERE rate_key = client_key
        AND created_at >= now() - interval '10 minutes') >= 30 THEN
        RETURN QUERY SELECT NULL::bigint, 'limited'::text;
        RETURN;
    END IF;
    RETURN QUERY INSERT INTO defterdar.feedback (request_id, kind, summary, details, original_date, rate_key)
        VALUES (request_key, category, title, description, imported_at, client_key)
        RETURNING id, 'created'::text;
END
$$;
REVOKE ALL ON SCHEMA defterdar FROM PUBLIC;
REVOKE ALL ON FUNCTION defterdar.submit_feedback(uuid,text,text,text,timestamptz,text) FROM PUBLIC;
