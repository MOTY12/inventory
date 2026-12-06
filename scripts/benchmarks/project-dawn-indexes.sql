-- Read-only index inventory for the sales-order export and line joins.
SELECT schemaname, tablename, indexname, indexdef
FROM pg_indexes
WHERE schemaname = current_schema()
  AND tablename IN ('sales_orders', 'sales_order_lines', 'sales_order_exports')
ORDER BY tablename, indexname;

-- Read-only active query/lock inspection for this database. Superuser or
-- pg_read_all_stats may be needed to see details for other users' sessions.
SELECT a.pid, a.usename, a.application_name, a.state, a.wait_event_type,
       a.wait_event, now() - a.query_start AS query_age, a.query,
       l.locktype, l.mode, l.granted, c.relname
FROM pg_stat_activity a
LEFT JOIN pg_locks l ON l.pid = a.pid AND l.database = (
  SELECT oid FROM pg_database WHERE datname = current_database()
)
LEFT JOIN pg_class c ON c.oid = l.relation
WHERE a.datname = current_database()
  AND (a.application_name ILIKE '%project-dawn%' OR a.query ILIKE '%sales_orders%')
ORDER BY a.query_start NULLS LAST;
