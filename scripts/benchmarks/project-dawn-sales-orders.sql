-- Read-only inspection. This query is scoped to the dedicated synthetic slug.
SELECT
  o.id AS organization_id,
  o.slug,
  count(so.id) AS order_count,
  count(DISTINCT so.id) AS distinct_order_count,
  count(*) FILTER (WHERE so.status = 'DRAFT') AS draft_count,
  count(*) FILTER (WHERE so.status = 'CANCELLED') AS cancelled_count,
  min(so.created_at) AS first_created_at,
  max(so.created_at) AS last_created_at
FROM organizations o
LEFT JOIN sales_orders so ON so.organization_id = o.id
WHERE o.slug = 'project-dawn-synthetic'
GROUP BY o.id, o.slug;

-- Sample rows in the baseline deterministic order; does not modify data.
SELECT so.id, so.number, so.status, so.created_at, so.customer_id, so.warehouse_id,
       so.currency, so.subtotal, so.total
FROM sales_orders so
JOIN organizations o ON o.id = so.organization_id
WHERE o.slug = 'project-dawn-synthetic'
ORDER BY so.created_at DESC, so.id DESC
LIMIT 100;
